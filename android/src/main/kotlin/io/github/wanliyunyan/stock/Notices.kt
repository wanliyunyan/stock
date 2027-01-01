package io.github.wanliyunyan.stock

import java.net.URLEncoder
import java.time.Instant
import kotlinx.coroutines.*
import org.json.*

private fun encode(text: String) = URLEncoder.encode(text,"UTF-8")
private val exclude = Regex("可转债|债券|质押式|逆回购|员工持股计划.*过户|回购专用.*账户|股东持股情况|回购.*贷款|律师|法律意见|核查意见|独立董事|股东会通知")
private val types = listOf(
    "限制性股票|股权激励.*回购注销" to "激励回购注销", "终止|停止实施" to "终止",
    "首次回购|首次实施.*回购" to "首次回购", "实施结果|完成回购|回购.*(完成|届满|实施完毕|结果)" to "回购结果",
    "进展|回购.*(比例|达到|累计)" to "回购进展","回购.*注销|注销.*回购|回购.*用途" to "用途或注销",
    "回购.*(方案|报告书|提议|预案|价格|计划)|提议.*回购" to "方案或调整"
).map { Regex(it.first) to it.second }

suspend fun Market.notices(): Notices {
    val end = now().toLocalDate()
    val start = end.minusDays(6)
    val lists = pools.keys.filter { it!="contract" }.associateWith { asset(it) }
    val members = lists.flatMap { (id,list) -> codes(id,list) }.toMutableSet()
    val contract = contract()
    members += contract.page.rows.map { it.code }
    val rows = linkedMapOf<String,JSONObject>()
    var received = 0
    for (page in 1..200) {
        val data = http("https://www.cninfo.com.cn/new/hisAnnouncement/query",
            "pageNum=$page&pageSize=30&column=szse&tabName=fulltext&plate=&stock=&searchkey="+encode("回购")+
            "&secid=&category=&trade=&seDate=$start~$end&sortName=&sortType=&isHLtitle=true",true)
        val count = data.getInt("totalAnnouncement")
        if(count==0) break
        val items = data.getJSONArray("announcements").objects()
        check(items.isNotEmpty())
        received+=items.size
        for (n in items) {
            val code = n.text("secCode")
            if(code !in members) continue
            val title = n.text("announcementTitle").replace(Regex("<[^>]*>"),"")
            if(exclude.containsMatchIn(title)) continue
            val type = types.firstOrNull { it.first.containsMatchIn(title) }?.second ?: continue
            val day = Instant.ofEpochMilli(n.getLong("announcementTime")).atZone(china).toLocalDate()
            if(day !in start..end) continue
            rows[n.getString("announcementId")] = JSONObject().put("code",code).put("name",n.text("secName"))
                .put("day",day.toString()).put("status",type)
        }
        if(received>=count) break
        check(page<200)
        delay(350)
    }
    val actual = rows.values.filter { it.text("status") in listOf("首次回购","回购进展","回购结果") }
    val records = mutableListOf<JSONObject>()
    val ok = runCatching {
        val filter = encode("(UPD>='$start')(UPD<='$end')")
        for (p in 1..30) {
            val data = http("https://datacenter-web.eastmoney.com/api/data/v1/get?reportName=RPTA_WEB_GETHGLIST_NEW&columns=DIM_SCODE,UPD,NOTICEDATE,REPURCODE,REPURNUM,REPURPRICELOWER1,REPURPRICECAP1,REPURAMOUNT,SHARETYPE&source=WEB&client=WEB&sortColumns=UPD,REPURCODE&sortTypes=-1,-1&pageNumber=$p&pageSize=500&filter=$filter").getJSONObject("result")
            records += data.getJSONArray("data").objects()
            if(records.size>=data.getInt("count")) {
                check(records.map { it.text("REPURCODE") }.distinct().size==data.getInt("count"))
                break
            }
            check(p<30)
        }
    }.isSuccess
    if(ok) for (n in actual) {
        if(actual.count { it.text("code")==n.text("code") && it.text("day")==n.text("day") }!=1) continue
        val m = records.singleOrNull { it.text("DIM_SCODE")==n.text("code") && it.text("SHARETYPE")=="流通A股"
            && it.text("NOTICEDATE").take(10)==n.text("day") && (it.num("REPURNUM") ?: 0.0)>0 } ?: continue
        n.put("shares",m.getLong("REPURNUM"))
        n.put("low",m.num("REPURPRICELOWER1")?.takeIf { it>0 })
        n.put("high",m.num("REPURPRICECAP1")?.takeIf { it>0 })
    }
    return Notices(rows.values.sortedByDescending { it.text("day") },end.toString(),
        "$start 至 $end · 巨潮资讯"+(if(ok)" / 东方财富" else " · 成交数据暂不可用")+
            (if(contract.day!=cycle(now()) || lists.values.any { it.optBoolean("fallback") }) " · 部分名单沿用上次数据" else ""))
}
