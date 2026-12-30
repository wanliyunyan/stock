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
    code:String(100000+i),name:"样本",industry:"行业"+Math.floor(i/3),
    yieldPct:3,payout:[35,40,45],salesGrowth:6,profitGrowth:9,
    salesYoY:4,profitYoY:6,roe:10,cash:1.4,debt:40,pe:10,pb:2,note:"分红是否可持续？"
  }));
}

test("missing data and financials stay in coverage, outside the comparable shortlist",()=>{
  const rows=pool();
  rows[0].payout[0]=null;
  rows[1].finance=true;
  rows[2].salesYoY=-1;
  rows[3].debt=null;
  compare(rows);
  assert.equal(shortlist(rows).length,14);
  assert.equal(rows[4].peerPE,null);
  assert.equal(rows[4].value,false);
  assert.deepEqual([...parse("100000|分红是否可持续？\n999999|分红是否可持续？",rows).keys()],["100000"]);
});

test("AI order respects universe, industry limit and distinct codes",()=>{
  const rows=pool();
  const order=picks("999999\n100000\n"+rows.map(r=>r.code).join("\n"),rows);
  assert.equal(order.length,10);
  assert.deepEqual(order.slice(0,3),["100000","100001","100003"]);
  assert.throws(()=>picks("100000",rows));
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
