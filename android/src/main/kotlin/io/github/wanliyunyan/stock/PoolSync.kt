package io.github.wanliyunyan.stock

import android.app.job.JobInfo
import android.app.job.JobParameters
import android.app.job.JobScheduler
import android.app.job.JobService
import android.content.ComponentName
import android.content.Context
import java.time.LocalDateTime
import java.util.concurrent.TimeUnit
import java.util.UUID
import kotlinx.coroutines.*
import org.json.JSONObject

// 09:00 前沿用上一轮。每日按北京时间检查，不用设备本地时区。
fun cycle(time: LocalDateTime) = time.minusHours(9).toLocalDate().toString()

class PoolSync(context: Context) {
    private val app=context.applicationContext
    private val cache=app.getSharedPreferences("pool_lists_v1",Context.MODE_PRIVATE)
    val market by lazy {
        val prefs=app.getSharedPreferences("local",Context.MODE_PRIVATE)
        val id=prefs.getString("id",null) ?: UUID.randomUUID().toString().replace("-","").also {
            prefs.edit().putString("id",it).apply()
        }
        Market(id,ContractStore(app.filesDir),::current)
    }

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

    suspend fun sync(background: Boolean=false): Boolean = coroutineScope {
        val contract = if(background) async(dispatcher) {
            try { market.contract().day==cycle(now()) }
            catch(e: CancellationException) { throw e }
            catch(e: Exception) { false }
        } else null
        locks.keys.map { id ->
            launch(dispatcher) { ensureActive(); current(id) }
        }.joinAll()
        contract?.await() ?: true
    }

    companion object {
        private val locks=pools.keys.filter { it!="contract" }.associateWith { Any() }
        @OptIn(ExperimentalCoroutinesApi::class)
        private val dispatcher=Dispatchers.IO.limitedParallelism(3)
        const val PERIODIC=2101
        private val mornings=listOf(2201,2202)
        fun schedule(context: Context, running: Int?=null) {
            val scheduler=context.getSystemService(JobScheduler::class.java)
            val component=ComponentName(context,PoolJob::class.java)
            // 交替使用两个 ID，避免注册明天的任务时取消正在执行的任务。
            if(mornings.none { it!=running && scheduler.getPendingJob(it)!=null }) {
                val id=mornings.first { it!=running }
                scheduler.schedule(JobInfo.Builder(id,component)
                    .setMinimumLatency(nextMorningDelay(now()))
                    .setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY)
                    .setBackoffCriteria(TimeUnit.MINUTES.toMillis(10),JobInfo.BACKOFF_POLICY_EXPONENTIAL)
                    .setPersisted(true).build())
            }
            if(scheduler.getPendingJob(PERIODIC)!=null) return
            // 系统可延迟任务。成功的名单当日不重复下载，失败的名单在下一轮重试。
            scheduler.schedule(JobInfo.Builder(PERIODIC,component)
                .setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY)
                .setPeriodic(TimeUnit.HOURS.toMillis(3))
                .setPersisted(true).build())
        }
    }
}

class PoolJob : JobService() {
    private val work=mutableMapOf<Int,Job>()
    override fun onStartJob(params: JobParameters): Boolean {
        val id=params.jobId
        PoolSync.schedule(this,id)
        work[id]=CoroutineScope(Dispatchers.Main).launch {
            var success=false
            try { success=PoolSync(this@PoolJob).sync(background=true) }
            finally {
                if(isActive) {
                    work.remove(id)
                    jobFinished(params,!success && id!=PoolSync.PERIODIC)
                }
            }
        }
        return true
    }
    override fun onStopJob(params: JobParameters): Boolean {
        work.remove(params.jobId)?.cancel()
        return params.jobId!=PoolSync.PERIODIC
    }
}
