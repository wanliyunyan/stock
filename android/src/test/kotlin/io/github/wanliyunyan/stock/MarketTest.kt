package io.github.wanliyunyan.stock

import java.io.File
import java.util.UUID
import kotlinx.coroutines.runBlocking
import org.json.JSONObject
import org.junit.Test
import org.junit.Assert.*

class MarketTest {
    private val market = Market(UUID.randomUUID().toString().replace("-","")) { id ->
        JSONObject(File("../data/$id.json").readText())
    }

    @Test fun realStockFiles() {
        for (id in pools.keys) {
            val src = JSONObject(File("../snapshots/close/$id.json").readText())
            val rows = src.getJSONArray("rows").objects().map(::parseStock)
            assertTrue(rows.isNotEmpty())
            assertTrue(rows.any { it.price!=null && it.report.isNotEmpty() })
            val filters = defaults(rows,id)
            val filtered = rows.filter { r -> filters.indices.all { filters[it].accepts(r.metrics[it]) } }
            println("$id ${rows.size} -> ${filtered.size}")
        }
    }

    @Test fun conversion() {
        assertEquals(1.2e12,amount("1.2万亿|2025年报")!!,1.0)
        assertEquals(15000.0,amount("1.5万")!!,0.0)
        assertNull(amount("-"))
        assertFalse(Range("0.5").accepts(null))
    }

    @Test fun live() {
        if(System.getenv("STOCK_LIVE_TEST")!="1") return
        System.getenv("HTTPS_PROXY")?.let { proxy ->
            val p = java.net.URI(proxy)
            System.setProperty("https.proxyHost",p.host)
            System.setProperty("https.proxyPort",p.port.toString())
        }
        runBlocking {
            for (id in listOf("contract","932309")) {
                val saved = market.stocks(id)
                val page = if(id=="contract") market.refreshPrices(saved) else saved
                val filters = defaults(page.rows,id)
                val visible = page.rows.filter { r -> filters.indices.all { filters[it].accepts(r.metrics[it]) } }
                println("$id ${page.info} ${page.rows.size} -> ${visible.size}")
                assertTrue(visible.isNotEmpty())
            }

            val n=market.notices()
            println("notices "+n.rows.size+" "+n.rows.count { it.has("shares") })
            assertTrue(n.checked.contains("东方财富"))
        }
    }
    @Test fun rolloverAndInvalidData() {
        assertEquals("2026-12-31",cycle(java.time.LocalDateTime.parse("2027-01-01T08:59")))
        assertEquals("2027-01-01",cycle(java.time.LocalDateTime.parse("2027-01-01T09:00")))
        val index=validateList(market.asset("932309"),"932309")
        val list=index.getJSONArray("codes")
        list.put(1,list.getString(0))
        assertTrue(runCatching { validateList(index,"932309") }.isFailure)
        val etf=validateList(market.asset("active-etf"),"active-etf")
        etf.getJSONObject("holdingCounts").put(etf.getJSONArray("codes").getString(0),19)
        assertTrue(runCatching { validateList(etf,"active-etf") }.isFailure)
    }

    @Test fun lists() {
        if(System.getenv("STOCK_LIST_TEST")!="1") return
        System.getenv("HTTPS_PROXY")?.let {
            val p=java.net.URI(it)
            System.setProperty("https.proxyHost",p.host)
            System.setProperty("https.proxyPort",p.port.toString())
        }
        val failures=mutableListOf<String>()
        for(id in pools.keys.filter { it!="contract" }.sorted()) {
            try {
                val fresh=fetchList(id)
                val old=market.asset(id)
                val codes=fresh.getJSONArray("codes")
                println("$id "+fresh.getString("date")+" "+codes.length())
                if(old.getString("date")==fresh.getString("date")) {
                    assertEquals(market.codes(id).toSet(),List(codes.length()){codes.getString(it)}.toSet())
                    if(id=="active-etf") market.codes(id).forEach { assertEquals(old.getJSONObject("holdingCounts").getInt(it),fresh.getJSONObject("holdingCounts").getInt(it)) }
                }
            } catch (e: Exception) {
                failures.add(id+" "+e.toString()+" "+e.stackTrace.firstOrNull { it.fileName=="Composition.kt" })
            }
        }
        assertTrue(failures.joinToString(),failures.isEmpty())
    }
    @Test fun contractCache() = runBlocking {
        val dir=java.nio.file.Files.createTempDirectory("contract").toFile()
        val t=java.time.LocalDateTime.parse("2027-01-01T09:00")
        assertEquals(60000L,nextMorningDelay(t.minusMinutes(1)))
        assertEquals(86400000L,nextMorningDelay(t))
        val raw=JSONObject(File("../snapshots/close/contract.json").readText())
        val page=Page(raw.getJSONArray("rows").objects().map(::parseStock),"测试")
        val first=ContractStore(dir).current(t){page}
        var calls=0
        val later=ContractStore(dir).current(t.plusHours(12)){calls++;page}
        assertEquals(0,calls)
        assertEquals(first.page.rows.map { it.code },later.page.rows.map { it.code })
        assertEquals(first.page.rows.first().metrics,later.page.rows.first().metrics)
        val stale=ContractStore(dir).current(t.plusDays(1)){error("网络失败")}
        assertEquals(first.day,stale.day)
        val updated=ContractStore(dir).current(t.plusDays(1)){calls++;page}
        assertEquals(1,calls)
        assertEquals("2027-01-02",updated.day)
        dir.resolve("contract-v1.json").delete()
        dir.delete()
        Unit
    }
}
