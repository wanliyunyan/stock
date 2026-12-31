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

test("ROE minimum uses each report period even during mixed disclosures",()=>{
  const rows=pool();
  for(const [i,label] of ["2026一季报","2026半年报","2026三季报","2025年报"].entries()){
    Object.assign(rows[i],{roePeriod:label,period:"2026-09-30",roe:5,net:12,gross:20});
  }
  compare(rows);
  assert.deepEqual(rows.slice(0,4).map(r=>r.roeMin),[2.5,5,7.5,10]);
  assert.deepEqual(rows.slice(0,4).map(r=>r.qualified),[true,true,false,false]);
  assert.equal(rows[4].roeMin,null);
});

test("screenshot boundaries, declining financials and missing financial gross margin",()=>{
  const rows=pool();
  for(const r of rows) Object.assign(r,{industry:"银行",finance:true,gross:null,net:8,roe:7.5,pe:35,pb:4.5,
    yieldPct:2,cash:0.5,debt:93,period:"2026-09-30",payout:[null,0,95],salesGrowth:-1,profitGrowth:-2,
    salesYoY:-3,profitYoY:-4,margins:[20,18,12,8,9,14,13,11,12]});
  Object.assign(rows[1],{finance:false,gross:16});
  const invalid=[{finance:false},{gross:15.99},{net:7.99},{roe:7.49},{cash:0.49},{pb:4.51},{pe:35.01},{yieldPct:1.99}];
  invalid.forEach((v,i)=>Object.assign(rows[i+2],v));
  compare(rows,{byCode:new Map(rows.map(r=>[r.code,"银行"])),groups:new Map(),
    sectors:[{industry:"银行",stage:"低位逐渐企稳"}]});
  assert.ok(rows[0].candidate && rows[1].candidate);
  assert.equal(shortlist(rows).length,10);
  assert.ok(rows.slice(2,10).every(r=>!r.candidate));
  assert.deepEqual([...parse("100000|分红是否可持续？\n999999|分红是否可持续？",rows).keys()],["100000"]);
});

test("only three coherent Cloudflare labels can qualify and rejected sectors never get promoted",()=>{
  const {parseCycle,accept}=require("../scripts/industry_cycle.cjs");
  const low={stage:"待判断",level:20,changes:[-1,0.3],profits:[-4,3]};
  assert.equal(parseCycle("1|A|MP",[low])[0].stage,"低位开始回升");
  assert.equal(parseCycle("1|B|MP",[low])[0].stage,"低位逐渐企稳");
  assert.equal(parseCycle("1|X|MP",[low])[0].stage,"不符合");
  assert.equal(accept({...low,level:52,changes:[1,2],profits:[2,3]},"C"),true);
  assert.equal(accept({...low,level:90},"A"),false);
  assert.equal(accept({...low,changes:[-1,-2]},"B"),false);
  assert.equal(accept({...low,stage:"样本不足"},"B"),false);
  assert.throws(()=>parseCycle("1|A|MP",[low,low]));
  assert.throws(()=>parseCycle("1|A|MP\n1|B|RF",[low,low]));
  assert.equal(parseCycle("2|X|RP\n1|B|MG",[low,low])[0].evidence,"MG");
  assert.throws(()=>parseCycle("观察",[low]));
});

test("market panel uses non-pool companies and the second SW segment",()=>{
  const {prepare}=require("../scripts/industry_cycle.cjs");
  const {periods}=require("../scripts/market_panel.cjs");
  const dates=periods("2026-09-30");
  const rows=Array.from({length:7},(_,i)=>{
    const stock={code:String(100000+i),sw:"银行-城商行Ⅱ-城商行Ⅲ",industry:"银行Ⅱ"};
    dates.forEach(({date},j)=>{
      for(const key of ["OPERATEREVE","PARENT_NETPROFIT","XSJLL"])stock[key+"{"+date+"}"]=100+i+j;
    });
    return stock;
  });
  const market=prepare({period:"2026-09-30",rows});
  const items=pool().slice(0,1);
  compare(items,market,2025);
  assert.equal(items[0].industry,"城商行Ⅱ");
  assert.equal(items[0].cycle.count,7);
  assert.equal(items[0].cycle.series.length,10);
  assert.equal(items[0].cycle.changes.length,8);
  assert.equal(items[0].candidate,false);
  assert.equal(dates[3].name,"2025年报");
});

test("AI chooses variable count, explicit empty answer, no invented codes or alternatives",()=>{
  const rows=pool();
  assert.deepEqual(picks("NONE",rows),[]);
  assert.deepEqual(picks("100000",rows),["100000"]);
  assert.deepEqual(picks("100000\n100001\n100002",rows),["100000","100001","100002"]);
  assert.equal(picks(rows.map(r=>r.code).join("\n"),rows).length,18);
  assert.throws(()=>picks("999999",rows));
  assert.throws(()=>picks("",rows));
});

test("all qualified stocks reach AI, including later batches and same-industry selections",async t=>{
  const base=pool()[0];
  const items=Array.from({length:259},(_,i)=>({...base,code:String(100000+i),candidate:true}));
  const sizes=[];
  t.mock.method(globalThis,"fetch",async (_,options)=>{
    const batch=JSON.parse(options.body);
    sizes.push(batch.length);
    return Response.json({effort:"high",text:batch.map(r=>r[0]).join("\n"),neurons:1});
  });
  const data=await require("../scripts/run_reviews.cjs").select({items,neurons:0},"2026-12-30");
  assert.deepEqual(sizes,[128,128,3]);
  assert.deepEqual(data.selected,items.map(r=>r.code));
});

test("a valid empty selection explains the financial intersection",()=>{
  const {report}=require("../scripts/research_archive.cjs");
  const items=pool().map(r=>({...r,industry:"半导体",yieldPct:1.56,candidate:false}));
  const sectors=[{industry:"半导体",stage:"中位持续改善",changes:[1,2],profits:[2,3]}];
  const md=report({items,selected:[],market:{sectors}});
  assert.match(md,/最高 1.56%/);
  assert.match(md,/未调用最终选股步骤/);
  assert.doesNotMatch(md,/## 入选依据/);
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

test("sector report accounts for all sectors without reclassifying model exclusions",()=>{
  const {sectorReport,audit}=require("../scripts/sector_report.cjs");
  const low={industry:"甲",level:20,aiLabel:"X",stage:"不符合",total:10,count:7,
    changes:[0,1],profits:[5,6],sales:[4,5]};
  const sectors=[low,{...low,industry:"乙",level:73},{...low,industry:"丙",aiLabel:null,count:2,level:null}];
  assert.deepEqual(sectors.map(s=>audit(s).group),[1,4,5]);
  const md=sectorReport({market:{sectors}});
  assert.equal(md.match(/^\| [甲乙丙] /gm).length,3);
  assert.equal(low.aiLabel,"X");
});

test("only invalid positive labels get a second AI pass, never an X",async()=>{
  const base={level:20,changes:[1,2],profits:[1,2],stage:"不符合"};
  const rows=[{...base,aiLabel:"C"},{...base,aiLabel:"X"}];
  await require("../scripts/industry_cycle.cjs").retryConflicts(rows,async batch=>{
    assert.equal(batch.length,1);
    return {text:"1|A|MP",neurons:5};
  });
  assert.equal(rows[0].initialLabel,"C");
  assert.equal(rows[0].stage,"低位开始回升");
  assert.equal(rows[1].aiLabel,"X");
});

test("highest mode never downgrades and resumes at the unfinished selection batch",async t=>{
  const efforts=[],sizes=[];
  t.mock.method(globalThis,"fetch",async (_,options)=>{
    const batch=JSON.parse(options.body);
    sizes.push(batch.length);
    efforts.push(options.headers["X-Selection-Effort"]);
    return sizes.length===2?new Response("quota",{status:429}):Response.json({text:"NONE",effort:"high",neurons:10});
  });
  const d={items:Array.from({length:130},(_,i)=>({...pool()[0],code:String(100000+i),candidate:true}))};
  const {select}=require("../scripts/run_reviews.cjs");
  await assert.rejects(select(d,"2026-12-30"),/429/);
  const resumed=await select(JSON.parse(JSON.stringify(d)),"2026-12-30");
  assert.deepEqual(sizes,[128,2,2]);
  assert.deepEqual(efforts,["high","high","high"]);
  assert.deepEqual(resumed.selected,[]);
});

test("industry replies retain complete rows and retry only omissions",async()=>{
  const sectors=["甲","乙","丙"].map((industry,i)=>({industry,stage:"待判断",level:10+i}));
  const batches=[];
  await require("../scripts/industry_cycle.cjs").classify(sectors,async rows=>{
    batches.push(rows.map(s=>s.industry));
    return {text:batches.length===1?"3|X|PI\n1|X|MP":"1|X|RF"};
  });
  assert.deepEqual(batches,[["甲","乙","丙"],["乙"]]);
  assert.deepEqual(sectors.map(s=>s.evidence),["MP","RF","PI"]);
});

test("industry resume skips completed high judgments",async()=>{
  const sectors=[{industry:"一",stage:"不符合",aiLabel:"X"},{industry:"二",stage:"待判断",level:10}];
  await require("../scripts/industry_cycle.cjs").classify(sectors,async batch=>{
    assert.deepEqual(batch.map(s=>s.industry),["二"]);
    return {text:"1|X|MP"};
  });
  assert.equal(sectors[1].stage,"不符合");
});
