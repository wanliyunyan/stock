package io.github.wanliyunyan.stock

import android.app.job.JobInfo
import android.app.job.JobParameters
import android.app.job.JobScheduler
import android.app.job.JobService
import android.content.ComponentName
import android.content.Context
import java.time.LocalDateTime
import java.util.concurrent.TimeUnit
import kotlinx.coroutines.*
import org.json.JSONObject

// 09:00 前沿用上一轮。每日按北京时间检查，不用设备本地时区。
fun cycle(time: LocalDateTime) = time.minusHours(9).toLocalDate().toString()

class PoolSync(context: Context) {
    private val app=context.applicationContext
    private val cache=app.getSharedPreferences("pool_lists_v1",Context.MODE_PRIVATE)

    fun current(id: String): JSONObject = synchronized(locks.getValue(id)) {
        val time=now()
        val key=cycle(time)
        val saved=runCatching { validateList(JSONObject(cache.getString(id,null)!!),id) }.getOrNull()
        if(saved?.text("checked")==key) return@synchronized saved
        val seed=app.assets.open("$id.json").bufferedReader().use { validateList(JSONObject(it.readText()),id) }
        val previous=if(saved!=null && saved.text("date")>=seed.text("date")) saved else seed
        val millis=System.currentTimeMillis()
        if(millis-cache.getLong("failed-$id",0L) !in 0L..900000L) {
            try {
                val fresh=fetchList(id)
                check(fresh.text("date")>=previous.text("date"))
                fresh.put("checked",key)
                check(cache.edit().putString(id,fresh.toString()).remove("failed-$id").commit())
                return@synchronized fresh
            } catch(e: Exception) {
                cache.edit().putLong("failed-$id",millis).apply()
            }
        }
        previous.put("fallback",true)
    }

    suspend fun sync() = coroutineScope {
        locks.keys.map { id ->
            launch(dispatcher) { ensureActive(); current(id) }
        }.joinAll()
    }

    companion object {
        private val locks=pools.keys.filter { it!="contract" }.associateWith { Any() }
        private val dispatcher=Dispatchers.IO.limitedParallelism(3)
        fun schedule(context: Context) {
            val scheduler=context.getSystemService(JobScheduler::class.java)
            if(scheduler.getPendingJob(2101)!=null) return
            // 系统可延迟任务。成功的名单当日不重复下载，失败的名单在下一轮重试。
            scheduler.schedule(JobInfo.Builder(2101,ComponentName(context,PoolJob::class.java))
                .setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY)
                .setPeriodic(TimeUnit.HOURS.toMillis(3))
                .setPersisted(true).build())
        }
    }
}

class PoolJob : JobService() {
    private var work: Job?=null
    override fun onStartJob(params: JobParameters): Boolean {
        work=CoroutineScope(Dispatchers.Main).launch {
            try { PoolSync(this@PoolJob).sync() }
            finally { if(isActive) jobFinished(params,false) }
        }
        return true
    }
    override fun onStopJob(params: JobParameters): Boolean {
        work?.cancel()
        return false
    }
}
