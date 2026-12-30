const test=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs");
const os=require("node:os");
const path=require("node:path");
const {compare}=require("../scripts/dividend_review.cjs");
const {shortlist,picks,archive}=require("../scripts/research_archive.cjs");
const {parse}=require("../scripts/run_reviews.cjs");

function pool() {
  return Array.from({length:18},(_,i)=>({
    code:String(100000+i),name:"样本",cycle:{series:[],changes:[]},industry:"行业"+Math.floor(i/3),
    yieldPct:3,payout:[35,40,45],salesGrowth:6,profitGrowth:9,
    salesYoY:4,profitYoY:6,roe:10,cash:1.4,debt:40,pe:10,pb:2,note:"分红是否可持续？"
  }));
}

test("screenshot boundaries, declining financials and missing financial gross margin",()=>{
  const rows=pool();
  for(const r of rows) Object.assign(r,{industry:"银行",finance:true,gross:null,net:8,roe:7.5,pe:35,pb:4.5,
    yieldPct:2,cash:0.5,debt:93,period:"2026-09-30",payout:[null,0,95],salesGrowth:-1,profitGrowth:-2,
    salesYoY:-3,profitYoY:-4,margins:[20,18,12,8,9,14,13,11,12]});
  Object.assign(rows[1],{finance:false,gross:16});
  const invalid=[{finance:false},{gross:15.99},{net:7.99},{roe:7.49},{cash:0.49},{pb:4.51},{pe:35.01},{yieldPct:1.99}];
  invalid.forEach((v,i)=>Object.assign(rows[i+2],v));
  compare(rows);
  assert.ok(rows[0].candidate && rows[1].candidate);
  assert.equal(shortlist(rows).length,4);
  assert.ok(rows.slice(2,10).every(r=>!r.candidate));
  assert.deepEqual([...parse("100000|分红是否可持续？\n999999|分红是否可持续？",rows).keys()],["100000"]);
});

test("comparable industry panel vetoes highs and detects improving low margins",()=>{
  const {cycle,periods}=require("../scripts/industry_cycle.cjs");
  const rows=pool().map(r=>({...r,margins:[20,18,12,8,9,14,13,11,12]}));
  assert.equal(cycle(rows).stage,"低位回升");
  assert.equal(cycle(rows.slice(0,4)).stage,"样本不足");
  rows.forEach(r=>r.margins[4]=22);
  assert.equal(cycle(rows).stage,"高位风险");
  assert.equal(periods("2026-03-31")[8].name,"2025年报");
});

test("AI chooses variable count, explicit empty answer, no invented codes or alternatives",()=>{
  const rows=pool();
  assert.deepEqual(picks("NONE",rows),[]);
  assert.deepEqual(picks("100000",rows),["100000"]);
  assert.deepEqual(picks("100000\n100001\n100002",rows),["100000","100001"]);
  assert.equal(picks(rows.map(r=>r.code).join("\n"),rows).length,12);
  assert.throws(()=>picks("999999",rows));
  assert.throws(()=>picks("",rows));
});

test("daily archive keeps both dates, homepage points to latest, duplicates cannot overwrite",t=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),"stock-report-"));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const home=path.join(root,"README.md");
  fs.writeFileSync(home,"# title\n\nintro");
  const d={day:"2026-12-30",date:"2026-12-30",items:pool(),selected:["100000"],year:2025};
  archive(d,root);
  assert.throws(()=>archive(d,root));
  archive({...d,day:"2026-12-31"},root);
  const text=fs.readFileSync(home,"utf8");
  assert.match(text,/research\/2026-12-31.md/);
  assert.doesNotMatch(text,/2026-12-30/);
  assert.match(text,/intro/);
  const index=fs.readFileSync(path.join(root,"research","README.md"),"utf8");
  for(const day of ["2026-12-30","2026-12-31"]){
    assert.ok(index.includes(day+".md"));
    assert.equal(JSON.parse(fs.readFileSync(path.join(root,"research",day+".json"))).day,day);
  }
});
