package io.github.wanliyunyan.stock

import java.net.HttpURLConnection
import java.net.URL
import java.util.UUID
import java.time.LocalDate
import kotlinx.coroutines.*
import org.json.*

fun http(url: String, body: String? = null, form: Boolean = false): JSONObject {
    val c = URL(url).openConnection() as HttpURLConnection
    return try {
        c.connectTimeout = 8000
        c.readTimeout = 18000
        c.useCaches = false
        c.setRequestProperty("Accept","application/json, text/plain, */*")
        c.setRequestProperty("User-Agent","Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/130.0 Mobile Safari/537.36")
        val origin = when {
            form -> "https://www.cninfo.com.cn"
            body != null -> "https://xuangu.eastmoney.com"
            url.contains("datacenter-web") -> "https://data.eastmoney.com"
            else -> "https://quote.eastmoney.com"
        }
        c.setRequestProperty("Referer",if(form) "$origin/new/commonUrl/pageOfSearch?url=disclosure/list/search" else "$origin/")
        if(form) c.setRequestProperty("User-Agent","Mozilla/5.0")
        if (body!=null) {
            c.requestMethod="POST"
            c.doOutput=true
            c.setRequestProperty("Origin",origin)
            c.setRequestProperty("Content-Type", if(form) "application/x-www-form-urlencoded;charset=UTF-8" else "application/json;charset=UTF-8")
            c.outputStream.use { it.write(body.toByteArray()) }
        }
        check(c.responseCode==200) { "HTTP ${c.responseCode} ${c.getHeaderField("Location")?.substringBefore('?')}" }
        c.inputStream.bufferedReader().use { JSONObject(it.readText().removePrefix("\uFEFF")) }
    } finally { c.disconnect() }
}

fun amount(value: String): Double? {
    val raw = value.substringBefore('|').replace(",","").removeSuffix("元")
    val unit = listOf("万亿" to 1e12,"亿" to 1e8,"万" to 1e4,"" to 1.0).first { raw.endsWith(it.first) }
    return raw.removeSuffix(unit.first).toDoubleOrNull()?.times(unit.second)
}

fun passesContract(r: JSONObject): Boolean {
    val keys = r.keys().asSequence().filter { it.startsWith("CONTRACTLIAB{") && it.endsWith("}") }
        .sortedDescending().take(5).toList()
    val v = keys.map { amount(r.text(it)) ?: return false }
    return v.size==5 && v.first()>=v.sortedDescending()[1] && v.first()>v.average()
}

private val reports = listOf("一季报","半年报","三季报","年报")
fun periods(rows: List<JSONObject>): List<Pair<String,String>> {
    val latest = rows.mapNotNull { r ->
        val k = r.keys().asSequence().firstOrNull { it.startsWith("ROE_WEIGHT{") && it.endsWith("}") } ?: return@mapNotNull null
        val label = r.text(k).substringAfter('|',"")
        val i = reports.indexOf(label.drop(4))
        label.take(4).toIntOrNull()?.takeIf { i>=0 }?.let { it to i }
    }.maxWithOrNull(compareBy({ it.first },{ it.second })) ?: error("财报期缺失")
    val (y,i) = latest
    val md = listOf("03-31","06-30","09-30","12-31")[i]
    return listOf("${y-2}-12-31" to "年报", "${y-1}-12-31" to "年报", "$y-$md" to reports[i])
}

fun cashRatio(row: JSONObject, periods: List<Pair<String,String>>): Double? {
    var net = 0.0
    var flow = 0.0
    for ((date,_) in periods) {
        net += amount(row.text("NETPROFIT{$date}")) ?: return null
        flow += amount(row.text("NETOPERATECASHFLOW{$date}")) ?: return null
    }
    return if (net>0) flow/net else null
}

const val rule = "合同负债环比增长20%;合同负债同比增长20%;不要ST股及不要退市股;不要北交所;"
private const val metrics = "最新价;市盈率(动);市净率;总市值;涨跌幅;最新报告期净资产收益率;最新报告期净利率;"
data class ResultSet(val rows: List<JSONObject>,val time: String)

class Market(val fingerprint: String, private val store: ContractStore? = null, val asset: (String)->JSONObject) {
    fun query(q: String): ResultSet {
        val b = JSONObject().put("keywordNew",q).put("pageSize",5000).put("pageNo",1)
            .put("fingerprint",fingerprint).put("timestamp",System.currentTimeMillis())
            .put("requestId",UUID.randomUUID().toString()).put("client","WEB")
            .put("gids",JSONArray()).put("dxInfoNew",JSONArray()).put("customDataNew","")
        for (key in listOf("ownSelectAll","allCode","calcAvgChg","shareToGuba","ignoreRightsField",
            "needAmbiguousSuggest","notExecuteCompute")) b.put(key,false)
        val response = http("https://np-tjxg-g.eastmoney.com/api/smart-tag/stock/v3/pw/search-code",b.toString())
        val data = response.getJSONObject("data")
        val result = data.getJSONObject("result")
        val list = result.getJSONArray("dataList").objects()
        check(list.isNotEmpty() && list.size==result.optInt("total",list.size))
        return ResultSet(list,data.text("quoteTime").ifBlank { result.text("quoteTime") })
    }

    fun codes(pool: String, source: JSONObject = asset(pool)): List<String> {
        val list = source.getJSONArray("codes")
        return List(list.length()) { list.getString(it) }
    }

    suspend fun contract(): ContractSnapshot {
        val time = now()
        return store?.current(time) { fetchStocks("contract") }
            ?: ContractSnapshot(time.toString(),fetchStocks("contract"))
    }

    suspend fun stocks(pool: String): Page =
        if(pool=="contract") contract().display(now()) else fetchStocks(pool)

    // Refresh prices by saved code, never rebuild the list from the growth rule here.
    suspend fun refreshPrices(page: Page): Page {
        val times = mutableListOf<String>()
        val rows = mutableListOf<Stock>()
        for(batch in page.rows.chunked(100)) {
            currentCoroutineContext().ensureActive()
            if(rows.isNotEmpty()) delay(350)
            val result=query(batch.joinToString(","){it.code}+";最新价;市盈率(动);市净率;总市值;涨跌幅;")
            val quotes=result.rows.map(::parseStock).associateBy { it.code }
            check(result.time.isNotBlank() && quotes.size==batch.size)
            for(old in batch) {
                val q=quotes.getValue(old.code)
                if(result.time<old.time || q.price==null || q.price<=0) {
                    rows.add(old)
                    times.add(old.time)
                    continue
                }
                times.add(result.time)
                val values=old.metrics.toMutableList()
                for(i in listOf(2,3,8)) values[i]=q.metrics[i]
                rows.add(old.copy(price=q.price,change=q.change,time=result.time,metrics=values))
            }
        }
        return Page(rows,page.info.replace(Regex("东财行情 · [^\\n]+"),"东财行情 · "+times.minOrNull()))
    }

    private suspend fun fetchStocks(pool: String): Page {
        val contract = pool=="contract"
        val source = if(contract) null else asset(pool)
        val members = if(source==null) emptyList() else codes(pool,source)
        val groups = if(contract) listOf(rule) else members.chunked(100).map { it.joinToString(",")+";" }
        val stocks = mutableListOf<Stock>()
        val times = mutableListOf<String>()
        var missed = 0
        for (group in groups) {
            currentCoroutineContext().ensureActive()
            val result = query(group+metrics)
            val rows = if(contract) result.rows.filter(::passesContract) else result.rows
            check(rows.isNotEmpty())
            if(!contract) check(rows.map { it.text("SECURITY_CODE") }.toSet()==group.dropLast(1).split(',').toSet())
            val ps = periods(rows)
            // 单独查毛利率，避免东财从主结果中剔除未披露该指标的金融股。
            delay(350)
            val gross = query(group+"最新报告期毛利率;").rows.associateBy { it.text("SECURITY_CODE") }
            delay(350)
            val dividends = query(group+"最新股息率;最新股利支付率;").rows.associateBy { it.text("SECURITY_CODE") }
            val cashQuery = ps.joinToString("") { (d,label) ->
                val p = d.take(4)+"年"+label
                "${p}经营活动产生的现金流量净额;${p}净利润;"
            }
            delay(350)
            val cash = query(group+cashQuery).rows.associateBy { it.text("SECURITY_CODE") }
            if(result.time.isNotBlank()) times.add(result.time)
            rows.forEach { r ->
                val extra = gross[r.text("SECURITY_CODE")]
                extra?.keys()?.asSequence()?.filter { it.startsWith("XSMLL{") }?.forEach { r.put(it,extra.get(it)) }
                val div = dividends[r.text("SECURITY_CODE")]
                div?.keys()?.asSequence()?.filter { it.startsWith("DIVIDEND_") }?.forEach { r.put(it,div.get(it)) }
                val item = cash[r.text("SECURITY_CODE")]
                if(item==null) missed++
                r.put("CASH_CONVERSION_3Y",item?.let { cashRatio(it,ps) })
                r.put("priceDataTime",result.time)
                stocks.add(parseStock(r))
            }
            if(groups.size>1) delay(350)
        }
        val stamp = times.minOrNull() ?: "时间未返回"
        val info = "东财行情 · $stamp" + (if(source==null) "" else "\n成分名单 · "+source.text("date")) +
            (if(source?.optBoolean("fallback")==true) "（更新失败，沿用上次名单）" else "") +
            (if(missed>0) "\n$missed 只缺少现金流记录" else "")
        return Page(stocks,info)
    }
}
