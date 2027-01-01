const test = require('node:test')
const assert = require('node:assert/strict')
const { assemble, classify, weekStart } = require('../scripts/update_buybacks.cjs')
const pools = [{id:'a',codes:['601717']},{id:'b',codes:['601717']}]
const n = {announcementId:'123',announcementTime:Date.parse('2027-01-01T00:00:00+08:00'),
  secCode:'601717',secName:'中创智领',announcementTitle:'关于公司<em>回购</em>股份进展公告'}
const record = {SHARETYPE:'流通A股',DIM_SCODE:n.secCode,NOTICEDATE:'2027-01-01 00:00:00',
  REPURNUM:2000,REPURAMOUNT:15000,REPURPRICELOWER1:7,REPURPRICECAP1:8}
const run = (notices,records,prior,date='2027-01-01') => assemble(notices,records,pools,prior,date+' 09:01:00')

test('七个自然日按北京时间跨年，剔除池外股票并合并跨池公告',()=>{
  assert.equal(weekStart('2027-01-01'),'2026-12-26')
  const d=run([n,n,{...n,announcementId:'4',secCode:'000001'},
    {...n,announcementId:'5',announcementTime:n.announcementTime-7*86400000}],[record])
  assert.equal(d.stockCount,1)
  assert.equal(d.rows.length,1)
  const [r]=d.rows
  assert.deepEqual(r.pools,['a','b'])
  assert.deepEqual([r.day,r.firstSeen,r.shares,r.low,r.high,r.avg],['2027-01-01','2027-01-01',2000,7,8,7.5])
})
test('隔天只标新发现的公告，保留旧公告已核对的成交数值',()=>{
  const first=run([n],[record])
  const d=run([n,{...n,announcementId:'456',announcementTitle:'回购方案公告'}],[],first,'2027-01-02')
  assert.deepEqual(d.rows.map(x=>[x.firstSeen,x.shares]),[['2027-01-02',null],['2027-01-01',2000]])
})
test('不使用更新日替代公告日，不填入方案数字或有歧义的成交记录',()=>{
  assert.equal(classify('关于可转债回购的公告'),null)
  assert.equal(run([n],[{...record,UPD:'2027-01-01',NOTICEDATE:'2025-02-02'}]).rows[0].shares,null)
  assert.equal(run([{...n,announcementTitle:'回购股份方案公告'}],[record]).rows[0].shares,null)
  assert.equal(run([n],[record,record]).rows[0].shares,null)
  assert.ok(run([n,{...n,announcementId:'456'}],[record]).rows.every(x=>x.shares===null))
  assert.equal(run([n],[{...record,REPURAMOUNT:100}]).rows[0].avg,null)
})
