package io.github.wanliyunyan.stock

import java.net.URL
import java.net.HttpURLConnection
import java.time.*
import java.time.format.DateTimeFormatter
import java.util.Locale
import kotlinx.coroutines.*
import org.json.*

val pools = linkedMapOf(
    "contract" to "合同负债增长", "active-etf" to "主动 ETF",
    "931052" to "中证国信价值", "931446" to "中证东方红红利低波动",
    "931526" to "中证企业核心竞争力50", "932309" to "中证红利增长",
    "932315" to "中证全指红利质量", "932365" to "中证全指自由现金流",
    "932366" to "沪深300自由现金流", "932368" to "中证800自由现金流",
    "980081" to "国证价值100", "980092" to "国证自由现金流"
)
val china = ZoneId.of("Asia/Shanghai")
private val clock = DateTimeFormatter.ofPattern("yyyy-MM-dd HH:mm:ss").withZone(china)
fun now() = LocalDateTime.now(china)
fun Double?.fmt() = this?.let { "%.2f".format(Locale.US, it) } ?: "—"
fun Double?.pct() = this?.let { it.fmt()+"%" } ?: "—"
fun JSONObject.text(key: String) = if (isNull(key)) "" else optString(key)
fun JSONObject.num(key: String) = text(key).substringBefore('|').removeSuffix("%")
    .toDoubleOrNull()?.takeIf { it.isFinite() }
fun JSONArray.objects() = List(length()) { getJSONObject(it) }

data class Stock(
    val code: String, val name: String, val market: String, val report: String,
    val price: Double?, val change: Double?, val time: String, val epoch: Long,
    val metrics: List<Double?>, val details: List<Pair<String,String>>,
    val warning: String = ""
) {
    val id get() = "$market.$code"
    fun matches(query: String) = code.contains(query) || name.contains(query, true)
}

val fields = listOf("股息率 %", "ROE %", "动态 PE", "市净率", "毛利率 %", "净利率 %", "三年净现比", "股息支付率 %", "市值（亿）")
data class Range(val min: String = "", val max: String = "") {
    fun accepts(n: Double?): Boolean {
        if (min.isBlank() && max.isBlank()) return true
        return n != null && n >= (min.toDoubleOrNull() ?: Double.NEGATIVE_INFINITY)
            && n <= (max.toDoubleOrNull() ?: Double.POSITIVE_INFINITY)
    }
}
fun defaults(rows: List<Stock>, pool: String): List<Range> {
    val periods = listOf("一季报", "半年报", "三季报", "年报")
    val latest = rows.mapNotNull { r ->
        val i = periods.indexOf(r.report.drop(4))
        r.report.take(4).toIntOrNull()?.takeIf { i >= 0 }?.let { it*4+i }
    }.maxOrNull()
    var quarter = latest?.rem(4) ?: 2
    if (pool != "contract") quarter = 2
    return listOf(Range("2"), Range(listOf("2.5","5","7.5","10")[quarter]), Range(max="35"),
        Range(max="4.5"), Range("16"), Range("8"), Range("0.5"), Range(), Range())
}

fun parseStock(r: JSONObject): Stock {
    val keys = r.keys().asSequence().toList()
    fun key(prefix: String) = keys.filter { it.startsWith(prefix) && !it.endsWith("&&DATE") }.maxOrNull().orEmpty()
    val roe = key("ROE_WEIGHT")
    val cap = r.text("TOAL_MARKET_VALUE<140>")
    val value = when {
        cap.endsWith("万亿") -> cap.dropLast(2).toDoubleOrNull()?.times(10000)
        cap.endsWith("亿") -> cap.dropLast(1).toDoubleOrNull()
        cap.endsWith("万") -> cap.dropLast(1).toDoubleOrNull()?.div(10000)
        else -> cap.toDoubleOrNull()?.div(1e8)
    }
    val details = keys.mapNotNull { k ->
        val v = r.text(k).substringBefore('|')
        when {
            k.startsWith("CONTRACTLIAB{") -> k.substringAfter('{').take(10)+" 合同负债" to v
            k.startsWith("INTERVAL_CHG{") -> "近"+k.split('|').getOrNull(2)+"日涨跌" to r.num(k).pct()
            k.startsWith("PE_TTM_PERCENTILE") -> "市盈率历史分位" to r.num(k).pct()
            k.startsWith("INDEX_PERCENTILE_PB") -> "市净率历史分位" to r.num(k).pct()
            k.startsWith("最新合同负债") && !k.endsWith("DATE") -> k.substringAfter(']') to r.num(k).pct()
            else -> null
        }
    }
    return Stock(r.getString("SECURITY_CODE"), r.getString("SECURITY_SHORT_NAME"), r.getString("MARKET_NUM"),
        r.text(roe).substringAfter('|', ""), r.num("NEWEST_PRICE"), r.num("PCHG"),
        r.text("priceDataTime"), r.optLong("realtimeUpdatedAt",0),
        listOf(r.num(key("DIVIDEND_NEWRATIO_HYY")), r.num(roe), r.num("PE_DYNAMIC"), r.num("PB"),
            r.num(key("XSMLL")), r.num(key("XSJLL")), r.num("CASH_CONVERSION_3Y"),
            r.num(key("DIVIDEND_PAY_RATIO_HYA")), value), details,
        if ((r.optJSONArray("stalePriceKeys")?.length() ?: 0)>0) "部分指标未更新" else "")
}

data class Page(val rows: List<Stock>, val info: String)
data class Notices(val rows: List<JSONObject>, val day: String, val checked: String)
data class Candle(val date: String, val open: Float, val close: Float, val high: Float, val low: Float)

fun candles(stock: Stock, period: Int): List<Candle> {
        val url = "https://push2his.eastmoney.com/api/qt/stock/kline/get?secid=${stock.id}&klt=$period&fqt=1&end=20500101&lmt=80&fields1=f1,f2,f3,f4,f5,f6&fields2=f51,f52,f53,f54,f55,f56,f57,f58,f59,f60,f61"
        val arr = http(url).getJSONObject("data").getJSONArray("klines")
        return List(arr.length()) {
            val v = arr.getString(it).split(',')
            Candle(v[0],v[1].toFloat(),v[2].toFloat(),v[3].toFloat(),v[4].toFloat())
        }.also { check(it.isNotEmpty()) }
    }
