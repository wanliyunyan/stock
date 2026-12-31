const fs=require('node:fs')
const path=require('node:path')
const {periods,number}=require('./market_panel.cjs')
const site='https://wanliyunyan.github.io/stock/'
function poolLists(dir=path.resolve(__dirname,'../data')){
 return fs.readdirSync(dir).filter(x=>/^(?:contract-daily|active-etf|\d{6})\.json$/.test(x)).map(file=>{
   const p=JSON.parse(fs.readFileSync(path.join(dir,file)))
   return p.contractSample?{id:'contract',name:'合同负债',date:p.screenedAt.slice(0,10),codes:p.rows.map(r=>r.SECURITY_CODE)}:
    {id:p.id,name:p.id==='active-etf'?'主动 ETF':p.name,date:p.date,codes:p.codes}
 })
}
function conversion(r,period){
 const year=Number(period.slice(0,4))
 const dates=[(year-2)+'-12-31',(year-1)+'-12-31',period]
 const sum=k=>{
   const values=dates.map(x=>number(r?.[k+'{'+x+'}']))
   return values.every(Number.isFinite)?values.reduce((a,b)=>a+b,0):null
 }
 const cash=sum('NETOPERATECASHFLOW'),profit=sum('NETPROFIT')
 return profit>0&&cash!=null?cash/profit:null
}
function median(a){
 const s=a.filter(x=>x>0).sort((x,y)=>x-y),n=s.length
 return n<5?null:(s[n>>1]+s[(n-1)>>1])/2
}
function field(r,k){
 const key=Object.keys(r||{}).filter(x=>x.startsWith(k+'{')).sort().at(-1)
 return {date:key?.slice(-11,-1),value:number(r?.[key])}
}
function build(market,industries,quotes,cashflows,pools=poolLists()){
 const {period}=market
 const lookup=new Map(industries.map(d=>[d.name,d]))
 const q=new Map(quotes.map(r=>[r.SECURITY_CODE,r]))
 const cf=new Map(cashflows.map(r=>[r.SECURITY_CODE,r]))
 const members=new Map()
 for(const pool of pools)for(const code of pool.codes){
   if(!members.has(code))members.set(code,[])
   members.get(code).push(pool.id)
 }
 const candidates=[]
 for(const r of market.rows){
   const [parent,child]=r.sw?.split('-')||[]
   if(!child)continue
   const name=parent+'/'+child,d=lookup.get(name),main=lookup.get(parent)
   const improves=x=>['低位回升','中位改善','金融盈利改善'].includes(x?.status)
   const selected=improves(d)||d?.status==='低位企稳'?d:improves(main)?main:null
   if(!selected)continue
   const t=q.get(r.code),pe=number(t?.PE_DYNAMIC),pb=number(t?.PB)
   const ttm=field(t,'PETTM'),div=field(t,'DIVIDEND_NEWRATIO_HYY')
   const peRank=field(t,'PE_TTM_PERCENTILE'),pbRank=field(t,'INDEX_PERCENTILE_PB')
   const cash=conversion(cf.get(r.code),period)
   const roe=r['ROE_WEIGHT{'+period+'}'],gross=r['XSMLL{'+period+'}'],net=r['XSJLL{'+period+'}']
   const finance=['银行','非银金融'].includes(parent)
   const quality=roe>=Number(period.slice(5,7))/3*2.5&&(gross>=16||(finance&&gross==null))&&net>=8&&pe>0&&pe<=35&&pb>0&&pb<=4.5&&div.value>=2&&cash>=0.5
   const stage=selected===main?'仅一级改善':selected.status==='低位企稳'?'企稳观察':'改善'
   candidates.push({code:r.code,name:t?.SECURITY_SHORT_NAME||cf.get(r.code)?.SECURITY_SHORT_NAME||r.code,
     industry:name,signal:selected.status,stage,childStatus:d?.status,stability:selected.stability,
     validation:selected.validation,pools:members.get(r.code)||[],pe,pb,ttm:ttm.value,div:div.value,peRank:peRank.value,pbRank:pbRank.value,
     dates:[ttm.date,div.date,peRank.date,pbRank.date],quality,roe,gross,net,cash:cash==null?null:+cash.toFixed(3)})
 }
 for(const x of candidates){
   const peers=candidates.filter(y=>y.industry===x.industry)
   x.peerPE=median(peers.map(y=>y.pe))
   x.peerPB=median(peers.map(y=>y.pb))
   const rankOk=v=>Number.isFinite(v)&&v>=0&&v<=30
   x.relative=x.pe>0&&x.pe<x.peerPE&&x.pb>0&&x.pb<x.peerPB&&x.ttm>0
   x.discount=x.relative&&rankOk(x.peRank)&&rankOk(x.pbRank)
   x.missing=[x.pe,x.pb,x.ttm,x.peRank,x.pbRank,x.peerPE,x.peerPB].some(v=>v==null)
 }
 candidates.sort((a,b)=>Number(b.stage==='改善')-Number(a.stage==='改善')||Number(b.discount)-Number(a.discount)||Number(b.quality)-Number(a.quality)||Number(b.relative)-Number(a.relative)||a.industry.localeCompare(b.industry,'zh')||a.code.localeCompare(b.code))
 return {period,pools:pools.map(({codes,...p})=>p),stocks:candidates}
}
async function fetchData(browser,period){
 const page=await browser.newPage()
 try{
   await page.addInitScript(()=>{window.generateIndustryPanel=true})
   await page.goto(require('node:url').pathToFileURL(path.resolve(__dirname,'../index.html')).href)
   const dates=periods(period),years=[dates[0],...dates.filter(x=>x.date.endsWith('12-31')).slice(0,2)]
   const sets=[['所属申万行业','市盈率历史分位','市净率历史分位','最新股息率','市盈率TTM'],
     years.flatMap(x=>[x.name+'经营活动产生的现金流量净额',x.name+'净利润'])]
   const output=[]
   for(const fields of sets){
     let result
     for(let attempt=0;attempt<3;attempt++){
       try{
         const all=new Map()
         let expected=0
         for(let no=1;no<=10;no++){
           const data=await page.evaluate(([f,n])=>window.marketPanel(f,n,3000),[fields,no])
           expected=Number(data.total)
           for(const r of data.rows)all.set(r.SECURITY_CODE,r)
           if(no*3000>=expected||!data.rows.length)break
         }
         if(expected<4000||all.size<expected*0.995)throw Error('行情分页不完整')
         result=[...all.values()]
         if(all.size===expected)break
       }catch(e){if(attempt===2&&!result)throw e}
     }
     output.push(result)
   }
   return output
 }finally{await page.close()}
}

async function collectStocks(market,rows){
 const browser=await require('playwright-core').chromium.launch({channel:process.platform==='win32'?'msedge':'chrome'})
 try{return build(market,rows,...await fetchData(browser,market.period))}
 finally{await browser.close()}
}
function stockSection(state){
 const data=state.improvement
 if(!data)return '\n## 改善行业与股票池\n\n本期未取得完整个股数据，请查看数据提示。\n'
 const {stocks,pools}=data
 const byId=new Map(pools.map(p=>[p.id,p.name]))
 const discounted=stocks.filter(x=>x.discount)
 const poolLink=(x,id)=>site+'?pool='+id+'&stock='+x.code
 const view=site+'?day='+state.day
 const names=[...new Set(stocks.map(x=>x.industry))]
 let text='\n## 改善行业与股票池\n\n[池内改善且低估]('+view+'&stage=improved&value=low#improving) · [打开我的股票池]('+view+'#improving) · [查看全市场相关股票]('+view+'&scope=all#improving)\n\n'
 text+='点击行业查看池内全部相关股票，点击池名定位个股。低估候选要求动态 PE、PB 均为正且低于申万二级同行中位数，滚动 PE 为正，滚动 PE 和 PB 的历史分位均不超过 30%。不设入选数量上限。\n\n'
 text+='行业 | 观察范围 | 全市场 | 池内 | 池内低估候选 | 全市场低估候选\n---|---|---:|---:|---:|---:\n'
 for(const name of names.sort((a,b)=>a.localeCompare(b,'zh'))){
   const group=stocks.filter(x=>x.industry===name),first=group[0]
   const held=group.filter(x=>x.pools.length)
   text+=['['+name+']('+view+'&sector='+encodeURIComponent(name)+'#improving)',first.stage==='仅一级改善'?'仅一级改善 · '+first.childStatus:first.signal,group.length,held.length,held.filter(x=>x.discount).length,group.filter(x=>x.discount).length].join('|')+'\n'
 }
 text+='\n共有 '+discounted.length+' 只估值候选，其中 '+discounted.filter(x=>x.pools.length).length+' 只在池内。缺少估值或同业样本的 '+stocks.filter(x=>x.missing).length+' 只不作低估判断。财务达标按[首页条件](../README.md)单独标识，不以此删减名单。\n'
 for(const [stage,title] of [['改善','二级行业改善'],['仅一级改善','仅一级改善 · 留意子行业分歧'],['企稳观察','低位企稳 · 尚待改善']]){
   const items=discounted.filter(x=>x.stage===stage)
   if(!items.length)continue
   text+='\n### '+title+'\n\n股票 | 二级行业 | 所属股票池 | 动态 PE / PB | 历史分位 PE / PB | 股息率 | 财务达标\n---|---|---|---:|---:|---:|---\n'
   for(const x of items){
     const quote='https://quote.eastmoney.com/'+(/^[69]/.test(x.code)&&!x.code.startsWith('92')?'sh':/^[48]|^92/.test(x.code)?'bj':'sz')+x.code+'.html'
     const links=x.pools.map(id=>'['+byId.get(id)+']('+poolLink(x,id)+')').join('、')
     text+=['['+x.name+' '+x.code+']('+(x.pools.length?poolLink(x,x.pools[0]):quote)+')',x.industry.split('/')[1],links||'池外',x.pe+' / '+x.pb,x.peRank+'% / '+x.pbRank+'%',x.div==null?'—':x.div+'%',x.quality?'✅':'—'].join('|')+'\n'
   }
 }
 const dates=[...new Set(stocks.flatMap(x=>x.dates).filter(Boolean))].sort()
 text+='\n估值分位与股息率等字段日期为 '+(dates.join('、')||'缺失')+'。估值仅作相对比较，利润周期高点可能使 PE 偏低。股票池按当日名单记载，打开选股页时使用最新名单。\n'
 return text
}
module.exports={build,fetchData,conversion,site,collectStocks,stockSection}
