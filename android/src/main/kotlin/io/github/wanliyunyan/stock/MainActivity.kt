package io.github.wanliyunyan.stock

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.foundation.*
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.*
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.*
import org.json.JSONObject
import java.util.UUID

class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        val prefs = getSharedPreferences("local", MODE_PRIVATE)
        val id = prefs.getString("id",null) ?: UUID.randomUUID().toString().replace("-","").also {
            prefs.edit().putString("id",it).apply()
        }
        val market = Market(id) { pool ->
            assets.open("$pool.json").bufferedReader().use { JSONObject(it.readText()) }
        }
        setContent {
            val colors = if (isSystemInDarkTheme()) darkColorScheme(primary=Color(0xFF98BBFF),
                background=Color(0xFF0D1421),surface=Color(0xFF172235))
            else lightColorScheme(primary=Color(0xFF1858C7),background=Color(0xFFF2F5FA),surface=Color.White)
            MaterialTheme(colorScheme=colors) { Home(market) }
        }
    }
}

@Composable fun Home(market: Market) {
    var tab by rememberSaveable { mutableIntStateOf(0) }
    var refresh by remember { mutableIntStateOf(0) }
    var pool by rememberSaveable { mutableStateOf("contract") }
    var page by remember(pool) { mutableStateOf<Page?>(null) }
    var notices by remember { mutableStateOf<Notices?>(null) }
    var error by remember { mutableStateOf("") }
    var loading by remember { mutableStateOf(false) }
    var stockSearch by rememberSaveable(pool) { mutableStateOf("") }
    var noticeSearch by rememberSaveable { mutableStateOf("") }
    var ranges by remember(pool) { mutableStateOf<List<Range>?>(null) }
    var editing by remember { mutableStateOf(false) }
    var selectPool by remember { mutableStateOf(false) }
    var selected by remember { mutableStateOf<Stock?>(null) }
    var today by remember { mutableStateOf(false) }
    var actual by remember { mutableStateOf(false) }
    var sort by remember { mutableIntStateOf(0) }
    var reported by remember(pool) { mutableStateOf(pool=="contract") }
    val list = rememberLazyListState()
    LaunchedEffect(tab,pool,refresh) {
        loading=true
        error=""
        try {
            if(tab==0) page=withContext(Dispatchers.IO) { market.stocks(pool) }
            else notices=withContext(Dispatchers.IO) { market.notices() }
        } catch(e: CancellationException) { throw e }
        catch(e: Exception) {
            error="未能获取最新数据，请检查网络后重试。"+if((if(tab==0) page!=null else notices!=null)) "下方为上次结果。" else ""
        } finally { loading=false }
    }
    LaunchedEffect(pool,tab,stockSearch,noticeSearch,sort,ranges,today,actual,reported) { list.scrollToItem(0) }
    val rows=page?.rows.orEmpty()
    val initial=remember(page) { defaults(rows,pool) }
    val filters=ranges ?: initial
    val visible=remember(page,stockSearch,sort,filters,reported) {
        val mostRecent = rows.maxByOrNull { r -> r.report.take(4).toIntOrNull()?.let { y ->
            y*4+listOf("一季报","半年报","三季报","年报").indexOf(r.report.drop(4)) } ?: 0 }?.report
        val matches=rows.filter { r -> (!reported || r.report==mostRecent) &&
            r.matches(stockSearch.trim()) && filters.indices.all { filters[it].accepts(r.metrics[it]) } }
        when(sort) {
            1 -> matches.sortedByDescending { it.metrics[0] }
            2 -> matches.sortedByDescending { it.change }
            3 -> matches.sortedBy { it.metrics[2] ?: Double.MAX_VALUE }
            else -> matches
        }
    }
    val news=remember(notices,today,actual,noticeSearch) {
        notices?.rows.orEmpty().filter {
            (!today || it.text("day")==now().toLocalDate().toString()) &&
            (!actual || it.has("shares")) && (it.text("name")+it.text("code")).contains(noticeSearch.trim(),true)
        }
    }
    Scaffold(bottomBar={
        Surface(shadowElevation=5.dp) {
            Row(Modifier.fillMaxWidth().navigationBarsPadding().padding(8.dp),horizontalArrangement=Arrangement.SpaceEvenly) {
                listOf("股票池","回购公告").forEachIndexed { i,t ->
                    TextButton(onClick={tab=i}, modifier=Modifier.weight(1f),colors=ButtonDefaults.textButtonColors(
                        containerColor=if(tab==i) MaterialTheme.colorScheme.primary.copy(.12f) else Color.Transparent
                    )) { Text(t,fontSize=16.sp,fontWeight=FontWeight.Bold) }
                }
                TextButton(onClick={refresh++},enabled=!loading,modifier=Modifier.weight(1f)) { Text(if(loading)"查询中…" else "刷新",fontSize=16.sp) }
            }
        }
    }) { padding ->
        Column(Modifier.fillMaxSize().padding(padding).padding(horizontal=16.dp)) {
            Row(Modifier.fillMaxWidth().heightIn(min=60.dp),verticalAlignment=Alignment.CenterVertically) {
                Text(if(tab==0) pools.getValue(pool)+" ▾" else "近七日回购公告",
                    Modifier.weight(1f).clickable(enabled=tab==0){selectPool=true}.padding(vertical=10.dp),
                    fontSize=21.sp,fontWeight=FontWeight.Bold)
                if(tab==0) FilledTonalButton(onClick={editing=true},enabled=page!=null){ Text("筛选") }
            }
            OutlinedTextField(if(tab==0)stockSearch else noticeSearch,
                { if(tab==0)stockSearch=it else noticeSearch=it },Modifier.fillMaxWidth(),
                singleLine=true,shape=RoundedCornerShape(16.dp),placeholder={Text("股票名称或代码")})
            if(loading) LinearProgressIndicator(Modifier.fillMaxWidth().padding(top=6.dp))
            LazyColumn(Modifier.fillMaxSize(),state=list,verticalArrangement=Arrangement.spacedBy(10.dp),
                contentPadding=PaddingValues(vertical=12.dp)) {
                item {
                    if(error.isNotEmpty()) Text(error,color=MaterialTheme.colorScheme.error)
                    Note(if(tab==0) page?.info ?: "东方财富 · 查询行情和财务数据" else notices?.checked ?: "正在核对股票池近七日公告")
                    Row(Modifier.horizontalScroll(rememberScrollState()),horizontalArrangement=Arrangement.spacedBy(6.dp)) {
                        if(tab==0) listOf("默认","股息率 ↓","涨幅 ↓","PE ↑").forEachIndexed { i,t ->
                            FilterChip(sort==i,{sort=i},{Text(t)})
                        } else {
                            FilterChip(today,{today=!today},{Text("今日公告")})
                            FilterChip(actual,{actual=!actual},{Text("有成交数据")})
                        }
                    }
                    if(tab==0 && page!=null) Note("筛选结果  ${visible.size} / ${rows.size} 只  ·  点击卡片查看财报和 K 线")
                    if(tab==1 && notices!=null) Note("共 ${news.size} 条  ·  数量为方案累计成交股数")
                    if(!loading && error.isEmpty() && (if(tab==0) visible.isEmpty() else news.isEmpty()))
                        Text("当前条件没有结果，请调整筛选条件。",Modifier.padding(vertical=18.dp))
                }
                if(tab==0) items(visible,key={it.id}) { r ->
                    Surface(Modifier.fillMaxWidth().clickable { selected=r },shape=RoundedCornerShape(18.dp)) {
                        Column(Modifier.padding(16.dp)) {
                            Heading(r)
                            HorizontalDivider(Modifier.padding(vertical=12.dp),color=MaterialTheme.colorScheme.outlineVariant.copy(.45f))
                            Row { for(i in 0..3) Column(Modifier.weight(1f)) {
                                Note(listOf("股息率","ROE","动态 PE","市净率")[i])
                                Text(if(i<2) r.metrics[i].pct() else r.metrics[i].fmt(),fontSize=15.sp,fontWeight=FontWeight.SemiBold)
                            } }
                        }
                    }
                } else items(news) { r ->
                    Surface(Modifier.fillMaxWidth(),shape=RoundedCornerShape(18.dp)) {
                        Column(Modifier.padding(16.dp)) {
                            Text(r.text("name")+"  "+r.text("code"),fontSize=18.sp,fontWeight=FontWeight.Bold)
                            Note(r.text("day")+"   "+r.text("status"))
                            if(r.has("shares")) {
                                Text("累计回购  %,d 股".format(r.getLong("shares")),Modifier.padding(top=8.dp))
                                Text("成交价  "+r.num("low").fmt()+" – "+r.num("high").fmt()+" 元")
                            } else Note("暂无可核对的实际成交数据")
                        }
                    }
                }
            }
        }
    }
    if(selectPool) AlertDialog(onDismissRequest={selectPool=false},title={Text("切换股票池")},text={
        LazyColumn { items(pools.keys.toList()) { key ->
            TextButton(onClick={pool=key;selectPool=false},modifier=Modifier.fillMaxWidth()) {
                Text(pools.getValue(key)+(if(key.first().isDigit()) "  $key" else ""))
            }
        } }
    },confirmButton={ TextButton(onClick={selectPool=false}) { Text("关闭") } })
    if(editing) FilterDialog(filters,initial,reported,pool=="contract",{editing=false}) { f,b ->
        ranges=f;reported=b;editing=false
    }
    selected?.let { Detail(it) {selected=null} }
}

@Composable fun Note(text: String) {
    Text(text,fontSize=12.sp,lineHeight=18.sp,color=MaterialTheme.colorScheme.onSurfaceVariant)
}
val red=Color(0xFFE24B50)
val green=Color(0xFF12966E)
@Composable fun Heading(r: Stock) {
    Row(Modifier.fillMaxWidth(),verticalAlignment=Alignment.CenterVertically) {
        Column(Modifier.weight(1f)) {
            Text(r.name,fontSize=19.sp,fontWeight=FontWeight.Bold)
            Note(r.code+"  "+r.report)
        }
        Column(horizontalAlignment=Alignment.End) {
            Text(r.price.fmt(),fontSize=21.sp,fontWeight=FontWeight.Bold)
            val n=r.change ?: 0.0
            Text((if(n>0)"+" else "")+r.change.pct(),color=if(n>0)red else if(n<0)green else Color.Unspecified)
        }
    }
}

@Composable fun FilterDialog(current: List<Range>, initial: List<Range>, reported: Boolean, contract: Boolean,
                             dismiss: ()->Unit, apply: (List<Range>,Boolean)->Unit) {
    var draft by remember { mutableStateOf(current) }
    var report by remember { mutableStateOf(reported) }
    AlertDialog(onDismissRequest=dismiss,title={Text("财务与估值筛选")},text={
        Column(Modifier.verticalScroll(rememberScrollState())) {
            Row(verticalAlignment=Alignment.CenterVertically) {
                Checkbox(report,{report=it}); Text("仅本季已披露")
            }
            fields.forEachIndexed { i,label ->
                Text(label,Modifier.padding(top=8.dp))
                Row(horizontalArrangement=Arrangement.spacedBy(6.dp)) {
                    listOf(draft[i].min,draft[i].max).forEachIndexed { j,value ->
                        OutlinedTextField(value,{ input ->
                            if(input.isBlank() || input=="-" || input.toDoubleOrNull()!=null)
                                draft=draft.toMutableList().apply { set(i,if(j==0)get(i).copy(min=input) else get(i).copy(max=input)) }
                        },Modifier.weight(1f),singleLine=true,placeholder={Text(if(j==0)"下限" else "上限")},
                            keyboardOptions=KeyboardOptions(keyboardType=KeyboardType.Decimal))
                    }
                }
            }
        }
    },dismissButton={
        Row {
            TextButton({draft=fields.map {Range()}; report=false}){Text("清空")}
            TextButton({draft=initial;report=contract}){Text("重置")}
        }
    },confirmButton={
        Button({apply(draft,report)},enabled=draft.all { it.min!="-" && it.max!="-" &&
            (it.min.toDoubleOrNull() ?: -Double.MAX_VALUE)<=(it.max.toDoubleOrNull() ?: Double.MAX_VALUE) }) {Text("应用")}
    })
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable fun Detail(r: Stock,dismiss: ()->Unit) {
    var period by remember { mutableIntStateOf(101) }
    var bars by remember(period) { mutableStateOf<List<Candle>?>(null) }
    LaunchedEffect(period) {
        bars=withContext(Dispatchers.IO) { runCatching { candles(r,period) }.getOrDefault(emptyList()) }
    }
    ModalBottomSheet(onDismissRequest=dismiss,sheetState=rememberModalBottomSheetState(skipPartiallyExpanded=true)) {
        Column(Modifier.verticalScroll(rememberScrollState()).padding(horizontal=20.dp).padding(bottom=32.dp)) {
            Heading(r)
            Note("东财行情  "+r.time)
            Row(horizontalArrangement=Arrangement.spacedBy(8.dp)) {
                listOf("日线","周线","月线").forEachIndexed { i,t -> FilterChip(period==101+i,{period=101+i},{Text(t)}) }
            }
            val values=bars.orEmpty()
            if(values.isEmpty()) Note(if(bars==null)"正在加载前复权 K 线…" else "K 线暂不可用")
            else {
                val high=values.maxOf {it.high}
                val low=values.minOf {it.low}
                Note("前复权   最高 $high   最低 $low")
                Canvas(Modifier.fillMaxWidth().height(185.dp).padding(vertical=10.dp)) {
                    val step=size.width/values.size
                    fun y(p: Float)=(high-p)/(high-low).coerceAtLeast(.01f)*size.height
                    for(i in 0..4) drawLine(Color.Gray.copy(.23f),Offset(0f,i*size.height/4),Offset(size.width,i*size.height/4))
                    values.forEachIndexed { i,b ->
                        val x=step*(i+.5f)
                        val color=if(b.close>=b.open)red else green
                        drawLine(color,Offset(x,y(b.high)),Offset(x,y(b.low)),1.dp.toPx())
                        val top=minOf(y(b.open),y(b.close))
                        drawLine(color,Offset(x,top),Offset(x,maxOf(y(b.open),y(b.close),top+1f)),step*.7f)
                    }
                }
                Note(values.first().date+"  —  "+values.last().date)
            }
            Text("财务与估值",Modifier.padding(vertical=14.dp),fontSize=18.sp,fontWeight=FontWeight.Bold)
            (fields.mapIndexed { i,label -> label to r.metrics[i].fmt() }+r.details).forEach { (label,value) ->
                Row(Modifier.fillMaxWidth().padding(vertical=6.dp),horizontalArrangement=Arrangement.SpaceBetween) {
                    Text(label); Text(value,fontWeight=FontWeight.SemiBold)
                }
            }
        }
    }
}
