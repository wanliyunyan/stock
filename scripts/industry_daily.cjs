const fs=require('node:fs')
const crypto=require('node:crypto')
const {download}=require('./market_panel.cjs')
const {sectors,reportPeriod}=require('./industry_metrics.cjs')
const {collect}=require('./industry_sources.cjs')
const root='industry', model='GPT-OSS 120B · high'
const value=x=>x??'?'
const hit=d=>/低位回升|低位企稳|中位改善/.test(d?.status)
const hash=x=>crypto.createHash('sha256').update(JSON.stringify(x)).digest('hex')
const clean=s=>s.replace(/[<>|\[\]!*_~`\\]/g,'').replace(/https?:\/\/\S+/g,'').slice(0,100)
function row(d){
 return [d.name,d.status,value(d.pos),d.seq.map(value).join(','),value(d.breadth),...d.changes.map(value),...d.evidence].join(' ').slice(0,640)
}
function parse(text,batch,day){
 const valid=new Map()
 for(const line of text.split('\n')){
   const [id,verdict,reason,next]=line.split('|').map(s=>s.trim())
   if(!/^\d+$/.test(id)||!batch[id-1]||!['支持','冲突','不足'].includes(verdict)||!reason||!next)continue
   if(/买入|卖出|荐股|目标价|必涨|必跌/.test(reason+next))continue
   valid.set(batch[id-1],{day,verdict,reason:clean(reason),next:clean(next)})
 }
 return valid
}
async function review(list,day,log,budget){
 let spent=log.used
 async function ask(batch,second=false){
   const lines=batch.map((d,i)=>(i+1)+' '+row(d))
   const reserve=100+Math.ceil(Buffer.byteLength(lines.join('\n'))*0.034)
   const limit=Math.min(12500,Math.floor((budget-spent-reserve)/0.07))
   if(limit<2000)return false
   const max=reserve+Math.ceil(limit*0.07)
   let res
   try{
     res=await fetch('https://stock.88527712pan.workers.dev/internal/industry',{
       method:'POST',redirect:'error',signal:AbortSignal.timeout(360000),
       headers:{Authorization:'Bearer '+process.env.INDUSTRY_KEY,'Content-Type':'application/json'},
       body:JSON.stringify({rows:lines,limit,second})})
     if(res.status===429&&await res.text()==='Daily allocation exhausted'){
       log.exhausted=true
       log.errors.push('Cloudflare 账户当日免费额度已用完，次日优先补缺')
       return false
     }
     if(!res.ok)throw Error('HTTP '+res.status)
     const data=await res.json()
     const n=Number(data.neurons)
     spent+=n>0?Math.ceil(n):max
     const answers=parse(data.text,batch,day)
     for(const [d,a] of answers)d[second?'check':'ai']=a
     console.log('review',answers.size,'/',batch.length,'neurons',spent,data.status)
     log.calls++
   }catch(e){
     spent+=max
     log.errors.push('模型请求未完成 '+e.message)
     if(/429|403|401/.test(e.message))return false
   }finally{log.used=spent}
   return true
 }
 const queue=list.filter(d=>!d.ai).sort((a,b)=>Number(hit(b))-Number(hit(a))||Number(a.name.includes('/'))-Number(b.name.includes('/')))
 for(let i=0;i<queue.length;i+=12)if(!await ask(queue.slice(i,i+12)))return
 const missing=queue.filter(d=>!d.ai)
 for(let i=0;i<missing.length;i+=5)if(!await ask(missing.slice(i,i+5)))return
 const checks=list.filter(d=>d.ai&&!d.check&&(hit(d)||d.status==='顶部预警'))
 for(let i=0;i<checks.length;i+=5)if(!await ask(checks.slice(i,i+5),true))return
}
function prepare(market,sources,prev,baseline=prev){
 const rows=sectors(market)
 for(const d of rows){
   const parent=d.name.split('/')[0]
   d.evidence=sources.flatMap(x=>(x.facts[parent]||[]).map(v=>x.day+' '+v))
   d.key=hash([model,market.period,row(d)])
   const cached=prev?.rows.find(x=>x.name===d.name)
   if(cached?.key===d.key&&cached.ai){d.ai=cached.ai;d.check=cached.check}
   const old=baseline?.rows.find(x=>x.name===d.name)
   d.event=!old?'首次观察':hit(old)&&!hit(d)?'信号失效':!hit(old)&&hit(d)?'新增候选':
     d.status!==old.status?old.status+' → '+d.status:old.key===d.key?'沿用':'数据更新'
   d.streak=hit(d)?(hit(old)?(old.streak||1)+Number(baseline.period!==market.period):1):0
   if(d.streak>=2&&d.status!=='低位企稳'&&d.seq.at(-1)>0)d.event='连续财报确认'
 }
 return rows
}
function focusTable(rows){
 const colors={'低位回升':'🟢','低位企稳':'🟡','中位改善':'🔵','顶部预警':'🔴'}
 const order=Object.keys(colors)
 const rank=d=>order.includes(d.status)?order.indexOf(d.status):order.length
 const focus=rows.filter(d=>colors[d.status]||d.event==='信号失效').sort((a,b)=>rank(a)-rank(b))
 if(!focus.length)return '暂无候选或预警。\n'
 const pct=n=>Number.isFinite(n)?n+'%':'—'
 const hasCheck=focus.some(d=>d.check)
 const lines=['| 周期信号 | 一级行业 | 二级行业 | 行业净利率五年同期区间位置 | 改善占比 | 变化 |'+(hasCheck?' 模型复核 |':''),
   '|---|---|---|---:|---:|---|'+(hasCheck?'---|':'')]
 for(const d of focus){
   const [parent,child]=d.name.split('/')
   const cells=[(colors[d.status]||'⚪')+' **'+d.status+'**','['+parent+'](#'+parent+')',child||'全行业',pct(d.pos),pct(d.breadth),d.event]
   if(hasCheck)cells.push(d.check?d.check.verdict+' · '+d.check.reason:'—')
   lines.push('| '+cells.join(' | ')+' |')
 }
 return lines.join('\n')+'\n'
}
function report(state){
 const {day,period,rows,sources,log}=state
 const primary=rows.filter(d=>!d.name.includes('/'))
 const candidates=rows.filter(hit),done=rows.filter(d=>d.ai).length
 let md='# 行业周期观察 · '+day+'\n\n[全部日报](README.md) · [财报来源](https://xuangu.eastmoney.com/) · [结构化数据]('+day+'.json)\n\n'
 if(state.trial)md+='> 上午联调报告，16:00 将重新采集。\n\n'
 if(fs.existsSync(root+'/'+day+'-brief.md'))md+='[查看前期独立试跑的 35 项 AI 解读]('+day+'-brief.md) · 与下方自动批次分开统计。\n\n'
 md+='财报截止 '+period+'，覆盖 '+primary.reduce((s,d)=>s+d.total,0)+' 家 A 股公司，'+primary.length+' 个一级行业、'+(rows.length-primary.length)+' 个二级行业。\n\n'
 md+='Cloudflare Workers AI · '+model+'。有解读 '+done+'/'+rows.length+' 项，其中沿用 '+rows.filter(d=>d.ai&&d.ai.day!==day).length+' 项。本自动任务当日累计预算记账 '+log.used+' Neurons，未返回用量的请求按上限预留。\n\n'
 md+='## 拐点观察\n\n财报候选 '+candidates.length+' 项，含上下级重叠。连续不同报告期的盈利改善仅确认财报趋势，行业反转需结合订单、价格、库存等进一步验证。\n\n'
 md+='**行业净利率五年同期区间位置** 用行业内可比公司销售净利率的中位数计算。0% 表示近五年同期最低，100% 表示最高。该指标衡量盈利水平，与股价高低无关。\n\n'
 md+=focusTable(rows)
 if(log.errors.length)md+='\n> 数据提示　'+[...new Set(log.errors)].map(clean).join('；')+'。缺项保留财报判断，未完成的模型解读下次优先补齐。\n'
 md+='\n## 全行业明细\n\n区间位置、改善占比和营收变动单位为 %。单季序列从旧到新，单位为百分点。横线表示样本不足。模型支持度针对财报标签，支持承压也表示偏弱。\n'
 const f=x=>x??'—'
 for(const p of primary){
   md+='\n### '+p.name+'\n\n'
   const docs=sources.filter(x=>x.facts[p.name])
   for(const x of docs)md+='- ['+clean(x.title)+']('+x.url+') '+x.day+(x.cached?'（缓存）':'')+' · '+x.facts[p.name].join('，')+'\n'
   if(!docs.length)md+='暂无匹配的外部指标，仅用财报。\n'
   md+='\n行业|初筛及变化|行业净利率五年同期区间位置|四季盈利同比差|改善占比|样本（单季/五年/总数）|营收同比|AI 复核及依据|下一步核实\n---|---|---:|---|---:|---|---:|---|---\n'
   for(const d of rows.filter(x=>x===p||x.name.startsWith(p.name+'/'))){
     const a=d.ai
     md+=[d.name.split('/').at(-1),d.status+' · '+d.event,f(d.pos),d.seq.map(f).join(' → '),f(d.breadth),[d.matched,d.historical,d.total].join('/'),f(d.changes[0]),a?a.verdict+' · '+a.reason+' ('+a.day+')':'待分析',a?.next||'—'].join('|')+'\n'
   }
 }
 return md
}
module.exports={prepare,parse,review,report}
async function main(){
 const day=new Date(Date.now()+8*3600000).toISOString().slice(0,10)
 const period=reportPeriod(day)
 const files=fs.readdirSync(root).filter(x=>/^\d{4}-\d\d-\d\d\.json$/.test(x)).sort()
 const file=files.at(-1)
 const prev=file?JSON.parse(fs.readFileSync(root+'/'+file)):null
 const trial=process.env.TRIAL==='true'
 if(prev?.day===day&&(trial||(!prev.trial&&(prev.log.exhausted||prev.rows.every(d=>d.ai))&&!prev.stale)))return
 const prior=files.filter(f=>f.slice(0,10)<day).at(-1)
 const baseline=prior?JSON.parse(fs.readFileSync(root+'/'+prior)):null
 if(!process.env.INDUSTRY_KEY)throw Error('Missing INDUSTRY_KEY')
 const log={used:prev?.day===day?prev.log.used:0,calls:0,errors:[]}
 const {results:sources,warnings}=await collect(prev?.sources,day)
 log.errors.push(...warnings)
 let rows,stale=false,asOf=period
 try{
   const market=await download(period)
   rows=prepare(market,sources,prev,baseline)
   if(rows.filter(d=>d.status!=='样本不足').length<80)throw Error('有效样本不足')
 }catch(e){
   if(!prev)throw e
   stale=true
   asOf=prev.period
   log.errors.push('全市场采集失败，沿用上次财报和模型解读')
   rows=prev.rows.map(d=>({...d,event:'采集失败，沿用'}))
 }
 const state={day,period:asOf,trial,stale,log,rows,sources:stale?prev.sources:sources}
 if(prev?.day===day&&prev.log.exhausted){
   log.exhausted=true
   log.errors.push('Cloudflare 账户当日免费额度已用完，次日优先补缺')
 }else if(!stale)await review(trial?rows.filter(hit).slice(0,5):rows,day,log,trial?1200:9200)
 const save=(name,s)=>fs.writeFileSync(root+'/'+name,s)
 save(day+'.json',JSON.stringify(state)+'\n')
 save(day+'.md',report(state))
 const days=[...new Set([...files.map(x=>x.slice(0,10)),day])].sort().reverse()
 save('README.md','# 全行业周期日报\n\n[最新一期 · '+day+']('+day+'.md) · [指标与限制](METHOD.md)\n\n'+days.map(x=>'- ['+x+']('+x+'.md)').join('\n')+'\n')
 fs.writeFileSync('README.md',fs.readFileSync('README.md','utf8').replace(/\[最新行业周期日报\]\(industry\/[^)]+\)/,'[最新行业周期日报](industry/'+day+'.md)'))
 if(log.exhausted)console.log('::warning::Workers AI 免费额度耗尽，已保存行业初筛和现有进度')
 if(stale||(!log.exhausted&&rows.some(d=>!d.ai)&&(!trial||!rows.some(d=>d.ai))))process.exitCode=1
}
if(require.main===module)main().catch(e=>{console.error(e.message);process.exitCode=1})
