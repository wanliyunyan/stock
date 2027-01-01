const fs = require('node:fs')
const path = require('node:path')
const root = path.resolve(__dirname, '..')
const target = path.join(root, 'buybacks', 'latest.json')
const fields = 'DIM_SCODE,SECURITYSHORTNAME,UPD,NOTICEDATE,REPURCODE,REPURNUM,REPURPRICELOWER1,REPURPRICECAP1,REPURAMOUNT,REPURPROGRESS,SHARETYPE'
const dateOf = value => value?.slice(0,10) || null
const weekStart = end=>new Date(Date.parse(end)-6*86400000).toISOString().slice(0,10)
const positive = n => Number.isFinite(n) && n>0 ? n : null
function memberships(){
  const pools = []
  for(const file of fs.readdirSync(path.join(root,'data')).sort()){
    if(!/^(contract-daily|active-etf|\d{6})\.json$/.test(file))continue
    const p=JSON.parse(fs.readFileSync(path.join(root,'data',file)))
    if(p.contractSample)pools.push({id:'contract',name:'合同负债',codes:p.rows.map(x=>x.SECURITY_CODE)})
    else pools.push({id:p.id,name:p.id==='active-etf'?'主动 ETF':p.name,codes:p.codes})
  }
  if(pools.length!==12 || pools.some(p=>!p.codes.length))throw Error('股票池名单缺失')
  return pools
}
async function load(start,end){
  const results=[]
  let count
  for(let page=1;page<=30;page++){
    const query=new URLSearchParams({
      reportName:'RPTA_WEB_GETHGLIST_NEW',columns:fields,source:'WEB',client:'WEB',
      sortColumns:'UPD,REPURCODE',sortTypes:'-1,-1',pageNumber:page,pageSize:500,
      filter:"(UPD>='"+start+"')(UPD<='"+end+"')"
    })
    const r=await fetch('https://datacenter-web.eastmoney.com/api/data/v1/get?'+query,{
      headers:{Referer:'https://data.eastmoney.com/gphg/'},signal:AbortSignal.timeout(25000)
    })
    if(!r.ok)throw Error('回购查询 HTTP '+r.status)
    const {result}=await r.json()
    if(!Array.isArray(result?.data)||!result.data.length||!Number.isInteger(result.count))throw Error('回购接口无有效数据')
    count??=result.count
    if(result.count!==count)throw Error('翻页中公告数量变化')
    results.push(...result.data)
    if(results.length>=count)break
  }
  if(results.length!==count||new Set(results.map(x=>x.REPURCODE)).size!==count)throw Error('回购数据分页不完整')
  return results
}
async function announcements(start,end){
  const all=[]
  let count
  for(let page=1;page<=200;page++){
    const res=await fetch('https://www.cninfo.com.cn/new/hisAnnouncement/query',{
      method:'POST',headers:{Referer:'https://www.cninfo.com.cn/new/commonUrl/pageOfSearch?url=disclosure/list/search','User-Agent':'Mozilla/5.0'},
      body:new URLSearchParams({pageNum:page,pageSize:30,column:'szse',tabName:'fulltext',plate:'',stock:'',searchkey:'回购',
        secid:'',category:'',trade:'',seDate:start+'~'+end,sortName:'',sortType:'',isHLtitle:'true'}),
      signal:AbortSignal.timeout(20000)
    })
    if(!res.ok)throw Error('巨潮公告 HTTP '+res.status)
    const data=await res.json()
    if(!Number.isInteger(data.totalAnnouncement)||data.totalAnnouncement<0)throw Error('巨潮公告返回异常')
    count??=data.totalAnnouncement
    if(data.totalAnnouncement!==count)throw Error('公告翻页时总数变化')
    if(count===0)return []
    if(!data.announcements?.length)throw Error('公告分页为空')
    all.push(...data.announcements)
    if(all.length>=count)break
    await new Promise(resolve=>setTimeout(resolve,350))
  }
  if(all.length!==count)throw Error('公告分页不完整')
  return all
}
function classify(title){
  if(/可转债|债券|质押式|逆回购|员工持股计划.*过户|回购专用.*账户|股东持股情况|回购.*贷款|律师|法律意见|核查意见|公告自查|独立董事|股东会通知/.test(title))return null
  if(/限制性股票|股权激励.*回购注销/.test(title))return '激励回购注销'
  if(/终止|停止实施/.test(title))return '终止'
  if(/首次回购|首次实施.*回购/.test(title))return '首次回购'
  if(/实施结果|完成回购|回购.*(?:完成|届满|实施完毕|结果)/.test(title))return '回购结果'
  if(/进展|回购.*(?:比例|达到|累计)/.test(title))return '回购进展'
  if(/回购.*注销|注销.*回购|回购.*用途/.test(title))return '用途或注销'
  if(/回购.*(?:方案|报告书|提议|预案|价格|计划)|提议.*回购/.test(title))return '方案或调整'
  return null
}
function assemble(notices,records,pools,prior,stamp){
  const end=stamp.slice(0,10),start=weekStart(end)
  const members=new Map()
  for(const p of pools)for(const code of new Set(p.codes)){
    if(!members.has(code))members.set(code,[])
    members.get(code).push(p.id)
  }
  const old=new Map((prior?.rows||[]).map(x=>[x.id,x]))
  const seen=new Set(prior?.seen||[]),ids=new Set(),items=new Map()
  for(const n of notices){
    const code=n.secCode,id=String(n.announcementId)
    if(!/^\d+$/.test(id)||!Number.isFinite(n.announcementTime))throw Error('公告编号或日期无效')
    const day=new Date(n.announcementTime+8*3600000).toISOString().slice(0,10)
    if(day<start||day>end)continue
    ids.add(id)
    if(!members.has(code)||items.has(id))continue
    const title=n.announcementTitle.replace(/<[^>]*>/g,'').trim()
    const status=classify(title)
    if(!status)continue
    const before=old.get(id)
    const isNew=prior?!seen.has(id):day===end
    const row={id,code,name:n.secName,day,status,pools:members.get(code),
      firstSeen:before?.firstSeen??(isNew?end:null),shares:null,low:null,high:null,avg:null}
    items.set(id,row)
  }
  const actual=[...items.values()].filter(x=>['首次回购','回购进展','回购结果'].includes(x.status))
  for(const row of actual){
    const matches=records.filter(x=>x.SHARETYPE==='流通A股'&&x.DIM_SCODE===row.code&&dateOf(x.NOTICEDATE)===row.day&&positive(x.REPURNUM))
    if(matches.length>1||actual.some(x=>x!==row&&x.code===row.code&&x.day===row.day))continue
    // 数据源只保留方案最新进展，历史公告沿用当时已核对的成交数据。
    if(!matches.length){
      const prev=old.get(row.id)
      if(prev?.code===row.code&&prev.day===row.day&&prev.status===row.status&&positive(prev.shares)){
        const {shares,low,high,avg}=prev
        Object.assign(row,{shares,low,high,avg})
      }
      continue
    }
    const x=matches[0]
    row.shares=x.REPURNUM
    row.low=positive(x.REPURPRICELOWER1)
    row.high=positive(x.REPURPRICECAP1)
    const avg=positive(x.REPURAMOUNT)?x.REPURAMOUNT/row.shares:null
    if(avg&&(!row.low||avg>=row.low-0.01)&&(!row.high||avg<=row.high+0.01))row.avg=+avg.toFixed(3)
  }
  const rows=[...items.values()].sort((a,b)=>Number(b.firstSeen===end)-Number(a.firstSeen===end)||b.day.localeCompare(a.day)||a.code.localeCompare(b.code))
  return {start,end,checkedAt:stamp,stockCount:members.size,pools:pools.map(({id,name})=>({id,name})),seen:[...ids].sort(),rows}
}
async function retry(fn){
  for(let i=1;i<=3;i++){
    try{return await fn()}
    catch(e){if(i===3)throw e;console.warn(e.message);await new Promise(resolve=>setTimeout(resolve,i*2000))}
  }
}
async function main(){
  const stamp=new Date(Date.now()+8*3600000).toISOString().slice(0,19).replace('T',' ')
  const end=stamp.slice(0,10),start=weekStart(end)
  const prior=fs.existsSync(target)?JSON.parse(fs.readFileSync(target)):null
  const notices=await retry(()=>announcements(start,end))
  const records=notices.length?await retry(()=>load(start,end)):[]
  const result=assemble(notices,records,memberships(),prior?.seen?prior:null,stamp)
  fs.mkdirSync(path.dirname(target),{recursive:true})
  fs.writeFileSync(target+'.tmp',JSON.stringify(result)+'\n')
  fs.renameSync(target+'.tmp',target)
  console.log('回购公告 · 核对 '+result.stockCount+' 只股票，近 7 天 '+result.rows.length+' 条，新发现 '+result.rows.filter(x=>x.firstSeen===end).length+' 条。')
}
module.exports={assemble,classify,weekStart}
if(require.main===module)main().catch(e=>{console.error(e);process.exitCode=1})
