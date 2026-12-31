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
 assert.ok(md.includes('[煤炭](#煤炭) | 煤炭开采 | 0% | 65% | 新增候选 | 支持 · 盈利改善'))
 assert.ok(md.includes('全行业 | — | — | 信号失效 | — |'))
})
