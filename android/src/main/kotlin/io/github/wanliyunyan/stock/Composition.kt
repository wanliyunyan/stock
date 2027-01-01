package io.github.wanliyunyan.stock

import java.net.HttpURLConnection
import java.net.URL
import java.time.LocalDate
import java.time.format.DateTimeFormatter
import jxl.Workbook
import jxl.WorkbookSettings
import org.json.JSONArray
import org.json.JSONObject

private val sizes = mapOf("931052" to 100,"931446" to 100,"931526" to 50,"932309" to 50,
    "932315" to 50,"932365" to 100,"932366" to 50,"932368" to 50,"980081" to 100,"980092" to 100)
private val sh = "581000 581010 581020 581030 581050 581060 581070 581080 581090".split(" ")
private val sz = "158900 158901 158902 158903 158905 158906 158907 158908 158909".split(" ")
private val stockCode = Regex("""(?:00|30|60|68|92)\d{4}""")
private val basic = DateTimeFormatter.BASIC_ISO_DATE

private fun download(url: String, referer: String? = null): ByteArray {
    val conn = URL(url).openConnection() as HttpURLConnection
    try {
        conn.connectTimeout=8000
        conn.readTimeout=15000
        conn.useCaches=false
        conn.setRequestProperty("User-Agent","Mozilla/5.0")
        if(referer!=null) conn.setRequestProperty("Referer",referer)
        check(conn.responseCode==200) { "HTTP "+conn.responseCode }
        return conn.inputStream.use { it.readNBytes(2_000_001) }.also { check(it.size in 1..2_000_000) }
    } finally { conn.disconnect() }
}

fun validateList(data: JSONObject, id: String): JSONObject {
    check(data.getString("id")==id)
    LocalDate.parse(data.getString("date"))
    val list=data.getJSONArray("codes")
    val codes=List(list.length()) { list.getString(it) }
    check(codes.isNotEmpty() && codes.all(stockCode::matches) && codes.distinct().size==codes.size)
    if(id=="active-etf") {
        val counts=data.getJSONObject("holdingCounts")
        check(codes.all { counts.getInt(it) in 1..18 })
    } else check(codes.size==sizes.getValue(id))
    return data
}

private fun indexList(id: String): JSONObject {
    val cni=id.startsWith("98")
    val url=if(cni) "https://www.cnindex.com.cn/sample-detail/download?indexcode=$id"
        else "https://oss-ch.csindex.com.cn/static/html/csindex/public/uploads/file/autofile/cons/"+id+"cons.xls"
    val book=Workbook.getWorkbook(download(url).inputStream(),WorkbookSettings().apply {
        setGCDisabled(true)
        setDrawingsDisabled(true)
    })
    try {
        val sheet=book.getSheet(0)
        check(sheet.rows==sizes.getValue(id)+1)
        if(cni) check(sheet.name.startsWith(id+"_cons_"))
        val day=sheet.getCell(0,1).contents.trim()
        val date=LocalDate.parse(day,if(cni) DateTimeFormatter.ISO_LOCAL_DATE else basic)
        val codes=JSONArray()
        for (i in 1 until sheet.rows) {
            check(sheet.getCell(0,i).contents.trim()==day)
            if(!cni) check(sheet.getCell(1,i).contents.trim()==id)
            codes.put(sheet.getCell(if(cni) 1 else 4,i).contents.trim())
        }
        return JSONObject().put("id",id).put("date",date.toString()).put("codes",codes)
    } finally { book.close() }
}

private fun String.tag(key: String) = substringAfter("<$key>","").substringBefore("</$key>").trim()
private val component=Regex("""<Component>(.*?)</Component>""",RegexOption.DOT_MATCHES_ALL)
private val rowPattern=Regex("""^\s*(\d{6})\s+.+?\s+([\d,]+)\s+""")
private val sizePattern=Regex("""全部申购赎回组合证券只数：\s*(\d+)""")
private val spaces=Regex("""\s+""")
private fun etfList(): JSONObject {
    var day=""
    val counts=mutableMapOf<String,Int>()
    for (fund in sh+sz) {
        val members=mutableSetOf<String>()
        var rows=0
        fun add(code: String, qty: Long, cash: Double) {
            rows++
            if(code=="159900") return
            check(stockCode.matches(code))
            if(qty>0 || cash>0) members.add(code)
        }
        if(fund in sh) {
            val xml=download("https://query.sse.com.cn/etfDownload/downloadETF2Bulletin.do?fundCode=$fund",
                "https://www.sse.com.cn/disclosure/fund/etflist/").decodeToString()
            check(xml.tag("FundInstrumentID")==fund)
            if(day.isEmpty()) day=xml.tag("TradingDay")
            check(day.isNotEmpty() && day==xml.tag("TradingDay"))
            for(match in component.findAll(xml)) {
                val part=match.groupValues[1]
                add(part.tag("InstrumentID"),part.tag("Quantity").toLong(),
                    part.tag("SubstitutionCashAmount").ifEmpty { "0" }.toDouble())
            }
            check(rows==xml.tag("RecordNumber").toInt())
        } else {
            val date=LocalDate.parse(day,basic)
            val txt=download("https://reportdocs.static.szse.cn/files/text/etf/ETF$fund$day.txt",
                "https://www.szse.cn/").toString(charset("GBK"))
            check(Regex("""基金代码：\s*$fund""").containsMatchIn(txt) &&
                Regex("""\(\s*$date\s*\)""").containsMatchIn(txt))
            for(line in txt.lineSequence()) {
                val match=rowPattern.find(line) ?: continue
                val (code,qty)=match.destructured
                val cash=if(code=="159900") 0.0 else line.trim().split(spaces).takeLast(3).take(2)
                    .maxOf { it.replace(",","").toDouble() }
                add(code,qty.replace(",","").toLong(),cash)
            }
            check(rows==sizePattern.find(txt)!!.groupValues[1].toInt())
        }
        check(members.isNotEmpty())
        members.forEach { counts[it]=(counts[it] ?: 0)+1 }
    }
    return JSONObject().put("id","active-etf").put("date",LocalDate.parse(day,basic).toString())
        .put("codes",JSONArray(counts.keys.sorted())).put("holdingCounts",JSONObject(counts))
}

fun fetchList(id: String) = validateList(if(id=="active-etf") etfList() else indexList(id),id)
