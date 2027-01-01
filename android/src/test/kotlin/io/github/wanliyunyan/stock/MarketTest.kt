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
                val page = market.stocks(id)
                val filters = defaults(page.rows,id)
                val visible = page.rows.filter { r -> filters.indices.all { filters[it].accepts(r.metrics[it]) } }
                println("$id ${page.info} ${page.rows.size} -> ${visible.size}")
                assertTrue(visible.isNotEmpty())
                if(id=="contract") println("candles "+candles(visible.first(),101).size)
            }

            val n=market.notices()
            println("notices "+n.rows.size+" "+n.rows.count { it.has("shares") })
            assertTrue(n.checked.contains("东方财富"))
        }
    }
}
