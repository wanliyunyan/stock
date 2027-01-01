package io.github.wanliyunyan.stock

import java.io.File
import java.nio.file.Files
import java.nio.file.StandardCopyOption
import java.time.Duration
import java.time.LocalDateTime
import java.time.format.DateTimeFormatter
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import org.json.JSONArray
import org.json.JSONObject

fun nextMorningDelay(time: LocalDateTime): Long {
    val morning = time.toLocalDate().atTime(9,0)
    return Duration.between(time, if (time < morning) morning else morning.plusDays(1)).toMillis()
}

data class ContractSnapshot(val built: String, val page: Page) {
    val day get() = cycle(LocalDateTime.parse(built))
    fun display(time: LocalDateTime): Page {
        val state = if (day == cycle(time)) "建池" else "沿用上次建池"
        return page.copy(info = "$state · "+built.replace('T',' ')+"\n"+page.info)
    }
}

// The saved rows include the financial readings used to filter the morning list.
class ContractStore(private val dir: File) {
    private val file = File(dir, "contract-v1.json")
    private var latest: ContractSnapshot? = null
    private companion object { val lock = Mutex() }

    private fun encode(snapshot: ContractSnapshot): String {
        val data = JSONArray()
        for (s in snapshot.page.rows) {
            val values = JSONArray()
            s.metrics.forEach { values.put(it ?: JSONObject.NULL) }
            val details = JSONArray()
            s.details.forEach { details.put(JSONArray().put(it.first).put(it.second)) }
            data.put(JSONObject().put("code",s.code).put("name",s.name).put("market",s.market)
                .put("report",s.report).put("price",s.price).put("change",s.change)
                .put("time",s.time).put("values",values).put("details",details))
        }
        return JSONObject().put("built",snapshot.built).put("info",snapshot.page.info)
            .put("rows",data).toString()
    }

    private fun decode(): ContractSnapshot {
        val json = JSONObject(file.readText())
        val rows = json.getJSONArray("rows").objects().map { r ->
            val values = r.getJSONArray("values")
            val details = r.getJSONArray("details")
            check(values.length()==fields.size)
            Stock(r.getString("code"),r.getString("name"),r.getString("market"),r.getString("report"),
                r.num("price"),r.num("change"),r.getString("time"),0L,
                List(values.length()) { if(values.isNull(it)) null else values.getDouble(it) },
                List(details.length()) { details.getJSONArray(it).let { a -> a.getString(0) to a.getString(1) } })
        }
        check(rows.isNotEmpty())
        return ContractSnapshot(json.getString("built"), Page(rows,json.getString("info"))).also { it.day }
    }

    suspend fun current(time: LocalDateTime, build: suspend () -> Page): ContractSnapshot = lock.withLock {
        val old = latest?.takeIf { it.day==cycle(time) } ?: runCatching { decode() }.getOrNull()
        if (old?.day==cycle(time)) {
            latest=old
            return@withLock old
        }
        try {
            val page=build()
            check(page.rows.isNotEmpty() && page.rows.distinctBy { it.code }.size==page.rows.size)
            check(page.rows.any { row -> row.metrics[6]!=null && row.metrics[0]!=null && row.price!=null })
            val saved=ContractSnapshot(time.format(DateTimeFormatter.ISO_LOCAL_DATE_TIME).take(19),page)
            val temp=File(dir,"contract-v1.tmp")
            temp.writeText(encode(saved))
            Files.move(temp.toPath(), file.toPath(), StandardCopyOption.ATOMIC_MOVE, StandardCopyOption.REPLACE_EXISTING)
            latest=saved
            saved
        } catch (e: kotlinx.coroutines.CancellationException) {
            throw e
        } catch (e: Exception) {
            old ?: throw e
        }
    }
}
