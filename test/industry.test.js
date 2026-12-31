const test=require('node:test')
const assert=require('node:assert/strict')
const {reportPeriod,metrics}=require('../scripts/industry_metrics.cjs')
const {parse,review,report}=require('../scripts/industry_daily.cjs')
const {links,extract}=require('../scripts/industry_sources.cjs')
test('industry reports wait for complete periods',()=>{
 assert.deepEqual(['04','05','09','11'].map(m=>reportPeriod('2027-'+m+'-01')),
 ['2026-09-30','2027-03-31','2027-06-30','2027-09-30'])
})
test('quarterly changes use single quarters, zero or missing revenue cannot signal a recovery',()=>{
 const row={}
 for(let y=2022;y<=2026;y++){
   row['XSJLL{'+y+'-09-30}']=[10,8,5,1,2][y-2022]
   for(const [i,md] of ['03-31','06-30','09-30','12-31'].entries()){
     const suffix='{'+y+'-'+md+'}'
     row['OPERATEREVE'+suffix]=(i+1)*100
     row['PARENT_NETPROFIT'+suffix]=y===2026?[0,2,5,9][i]:i+1
   }
 }
 const run=()=>metrics(Array(7).fill(row),'2026-09-30')
 assert.deepEqual(run().seq,[0,-1,1,2])
 assert.equal(run().status,'低位回升')
 row['OPERATEREVE{2026-09-30}']=200
 assert.equal(run().status,'样本不足')
})
test('published government facts require actual matching rows',()=>{
 const title='规模以上工业企业利润'
 assert.deepEqual(extract({title},'煤炭开采和洗选业 1 2 3 4 5 -12.0 '),{煤炭:['煤炭开采和洗选业营收同比2%，利润同比-12.0%']})
 assert.deepEqual(extract({title:'物流保通'},'本周未发布港口数据'),{})
 assert.equal(links('<a href="https://invalid.example/" title="test">','https://www.stats.gov.cn/').length,0)
})
test('review preserves missing rows and ignores invalid answers',async()=>{
 const batch=[{name:'甲'},{name:'乙'}]
 const answers=parse('1|支持|营收好转|库存\n2|冲突|半句\n3|支持|错位|订单',batch,'2026-12-31')
 assert.equal(answers.size,1)
 assert.equal(answers.get(batch[0]).next,'库存')
 const log={used:9200,calls:0,errors:[]}
 await review([{...batch[0],seq:[],changes:[],evidence:[]}],'2027-01-01',log,9200)
 assert.equal(log.calls,0)
 assert.ok(report({rows:[],log,day:'2026-12-31',period:'2026-09-30',sources:[]}).includes('9200'))
})
test('daily allocation exhaustion stops further batches without billing rejected requests',async t=>{
 t.mock.method(globalThis,'fetch',async()=>new Response('Daily allocation exhausted',{status:429}))
 const log={used:40,errors:[],calls:0}
 await review(Array.from({length:15},(_,i)=>({name:'行业'+i,seq:[],changes:[],evidence:[]})),'2027-01-01',log,9200)
 assert.equal(log.exhausted,true)
 assert.equal(log.used,40)
 assert.equal(globalThis.fetch.mock.callCount(),1)
})

test('focus table sorts signals, preserves zeroes, missing values and follow-up reviews',()=>{
 const rows=[{name:'银行',status:'顶部预警',event:'首次观察',pos:99,breadth:0},
   {name:'煤炭/煤炭开采',status:'低位回升',event:'新增候选',pos:0,breadth:65,check:{verdict:'支持',reason:'盈利改善'}},
   {name:'电子',status:'样本不足',event:'信号失效'}]
 const md=report({rows:rows.map(d=>({...d,total:10,seq:[],changes:[]})),log:{used:0,errors:[]},day:'2027-01-01',period:'2026-09-30',sources:[]})
 assert.ok(md.indexOf('🟢')<md.indexOf('🔴'))
 assert.ok(md.includes('[煤炭](#煤炭) | 煤炭开采 | 0% | 65% | 新增候选 | — | — | 支持 · 盈利改善'))
 assert.ok(md.includes('全行业 | — | — | 信号失效 | — | — | — |'))
})

function samplePanel(){
 const r={}
 for(let y=2017;y<=2026;y++){
   r['XSJLL{'+y+'-09-30}']=y-2017
   for(const [i,md] of ['03-31','06-30','09-30','12-31'].entries()){
     r['OPERATEREVE{'+y+'-'+md+'}']=100*(i+1)
     r['PARENT_NETPROFIT{'+y+'-'+md+'}']=y===2026?[5,9,12,15][i]:5*(i+1)
   }
   r['ROE_WEIGHT{'+y+'-09-30}']=y-2010
 }
 return Array.from({length:8},()=>({...r}))
}
test('a peak requires two weakening quarters and independent evidence',()=>{
 const rows=samplePanel(),run=()=>metrics(rows,'2026-09-30','钢铁')
 assert.equal(run().status,'高位观察')
 for(const r of rows)Object.assign(r,{'INVENTORY{2025-09-30}':100,'INVENTORY{2026-09-30}':110})
 assert.equal(run().status,'顶部预警')
 assert.equal(run().stability,100)
 assert.equal(metrics(rows,'2026-09-30','银行').status,'金融盈利分化')
 for(const r of rows)r['PARENT_NETPROFIT{2026-06-30}']=10
 assert.equal(run().status,'高位观察')
})
test('decade rank handles ties and incomplete companies separately from the five-year panel',()=>{
 const rows=samplePanel()
 for(const r of rows)r['XSJLL{2026-09-30}']=4
 const m=metrics(rows,'2026-09-30')
 assert.equal(m.pos10,50)
 assert.equal(m.percentile,50)
 assert.equal(m.pos,0)
 for(const r of rows.slice(0,4))delete r['XSJLL{2017-09-30}']
 const partial=metrics(rows,'2026-09-30')
 assert.equal(partial.pos10,null)
 assert.equal(partial.percentile,null)
 assert.equal(partial.pos,0)
})
test('finance evidence stays scoped and warnings can contradict the earnings screen',()=>{
 const {evidenceFor,verify}=require('../scripts/industry_daily.cjs')
 const sources=[{day:'20261224',title:'月报',facts:{非银金融:['仅保险：保费','仅证券市场：两市日均成交']}}]
 assert.deepEqual(evidenceFor('非银金融/证券Ⅱ',sources),['20261224 月报 仅证券市场：两市日均成交'])
 assert.deepEqual(evidenceFor('非银金融/多元金融',sources),[])
 assert.match(verify({status:'低位回升',changes:[1,1,1,1,0,0,-1],evidence:[]}),/经营现金流下降/)
})
test('new signals, conflicting indicators and possible peaks get reviewed before routine rows',async t=>{
 const requests=[]
 t.mock.method(globalThis,'fetch',async(_,opts)=>{
   const {rows,second}=JSON.parse(opts.body)
   requests.push([rows.map(x=>x.split(' ')[1]),second])
   return Response.json({neurons:20,text:rows.map((x,i)=>(i+1)+'|不足|需要核实|订单').join('\n')})
 })
 const list=[{name:'常规',status:'待验证'},{name:'顶部',status:'顶部预警'},
   {name:'分歧',validation:'存在分歧'},{name:'新增',event:'新增候选'}].map(x=>({...x,seq:[],changes:[],evidence:[]}))
 await review(list,'2027-01-01',{used:0,errors:[],calls:0},9200)
 assert.deepEqual(requests,[[['新增','分歧','顶部'],false],[['新增','分歧','顶部'],true],[['常规'],false]])
})
