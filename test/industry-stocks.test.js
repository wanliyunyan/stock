const test=require('node:test')
const assert=require('node:assert/strict')
const {build,conversion,stockSection}=require('../scripts/industry_stocks.cjs')
const period='2026-09-30'
const rows=Array.from({length:7},(_,i)=>({sw:'煤炭-煤炭开采-动力煤',code:String(600000+i),
 ['ROE_WEIGHT{'+period+'}']:7.5,['XSJLL{'+period+'}']:8,['XSMLL{'+period+'}']:16}))
const quotes=rows.map((x,i)=>({SECURITY_CODE:x.code,SECURITY_SHORT_NAME:'样本'+i,PE_DYNAMIC:5+i,PB:1+i/10,
 'PE_TTM_PERCENTILE{2026-12-30}':i===1?31:30,'INDEX_PERCENTILE_PB{2026-12-31}':20,
 'PETTM{2026-12-31}':i===2?-3:6,'DIVIDEND_NEWRATIO_HYY{2026-12-30}':2}))
const cf=rows.map(x=>({SECURITY_CODE:x.code,...Object.fromEntries(['2024-12-31','2025-12-31',period].flatMap(date=>[
 ['NETOPERATECASHFLOW{'+date+'}','1亿'],['NETPROFIT{'+date+'}','2亿']]))}))
const pools=['contract','active-etf'].map(id=>({name:id,id,codes:[rows[0].code]}))
const industries=[{name:'煤炭',status:'低位回升'},{name:'煤炭/煤炭开采',status:'低位回升'}]
test('double discount uses all peers, both ranks and positive earnings, with no duplicate pool memberships',()=>{
 const data=build({period,rows},industries,quotes,cf,pools)
 assert.equal(data.stocks.length,7)
 assert.deepEqual(data.stocks.filter(x=>x.discount).map(x=>x.code),['600000'])
 assert.equal(data.stocks[0].peerPE,8)
 assert.equal(data.stocks[0].quality,true)
 assert.deepEqual(data.stocks[0].pools,['contract','active-etf'])
 assert.match(stockSection({day:'2026-12-31',improvement:data}),/pool=active-etf&stock=600000/)
})
test('one missing historical rank or cash period cannot silently qualify',()=>{
 const data=build({period,rows},industries,quotes.slice(1),cf,[])
 assert.equal(data.stocks.find(x=>x.code==='600000').missing,true)
 assert.equal(conversion({...cf[0],'NETPROFIT{2025-12-31}':'-'},period),null)
})
test('parent-only improvement and stabilization stay distinct',()=>{
 const list=status=>build({period,rows},[industries[0],{...industries[1],status}],quotes,cf,[]).stocks
 assert.equal(list('盈利承压')[0].stage,'仅一级改善')
 assert.equal(list('低位企稳')[0].stage,'企稳观察')
 assert.equal(build({period,rows},[],quotes,cf,[]).stocks.length,0)
})
