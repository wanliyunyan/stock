const fs = require("node:fs");
const path = require("node:path");
const {build} = require("./dividend_review.cjs");
const {shortlist,picks,archive}=require("./research_archive.cjs");
const model="@cf/zai-org/glm-4.7-flash";

function compact(r) {
  return [r.code,r.industry+'·'+r.name,r.yieldPct,...r.payout,r.salesGrowth,r.profitGrowth,r.salesYoY,r.profitYoY,
    r.cash==null?null:+r.cash.toFixed(3),r.finance?null:r.debt,r.pe,r.pb,r.peRank,r.pbRank,r.industryGrowth,r.rank,r.count,+r.finance,
    r.roe,r.roeMin??null,r.gross,r.net,1+require("./industry_cycle.cjs").allowed.indexOf(r.cycle.stage),r.cycle.level??null];
}

function parse(text,batch) {
  const map=new Map();
  for (const line of text.split("\n")) {
    const m=line.trim().match(/^(?:\d+[.、]\s*)?(\d{6})\s*[|｜:：]\s*([^|｜]{4,65}[?？])$/u);
    if (!m || !batch.some(r=>r.code===m[1]) || /买入|卖出|稳赚|必涨|目标价|[<>]/.test(m[2])) continue;
    map.set(m[1],m[2].trim());
  }
  return map;
}

async function review(data) {
  const url="https://stock.88527712pan.workers.dev/internal/dividend-review";
  const queue=data.items.filter(r=>!r.note);
  let calls=0, neurons=0, rateLimited=false;
  async function loop() {
    while(queue.length && calls<98 && !rateLimited && neurons<8000) {
      const batch=queue.splice(0,20);
      calls++;
      try {
        const res=await fetch(url,{method:"POST",headers:{
          Authorization:"Bearer "+process.env.REVIEW_KEY,"Content-Type":"application/json"
        },body:JSON.stringify(batch.map(compact)),signal:AbortSignal.timeout(85000),redirect:"error"});
        if(!res.ok) {
          if([400,401,403,413,429].includes(res.status)) rateLimited=true;
          throw Error("Workers AI HTTP "+res.status);
        }
        const result=await res.json();
        neurons+=result.neurons ?? 80;
        const notes=parse(result.text,batch);
        for(const r of batch) r.note=notes.get(r.code)||null;
        if(!notes.size) console.warn("该批次需要重试");
        console.log("AI",batch[0].code,notes.size,"/",batch.length,"剩余",queue.length,"Neurons",Math.ceil(neurons));
      } catch(e) {
        console.warn(e.message);
      }
      await new Promise(resolve=>setTimeout(resolve,700));
    }
  }
  await Promise.all([loop(),loop(),loop()]);
  const missing=data.items.filter(r=>!r.note);
  for(let retry=0;retry<3 && !rateLimited && calls<98 && missing.length && neurons<7800;retry++) {
    queue.length=0;
    queue.push(...missing.filter(r=>!r.note));
    if(!queue.length) break;
    await loop();
  }
  data.reviewed=data.items.filter(r=>r.note).length;
  data.neurons=Math.ceil(neurons);
  data.noteModel=model;
  data.generatedAt=new Date().toISOString();
  if (data.reviewed!==data.items.length) throw Error("AI 未全量返回，保留上次结果 "+data.reviewed+"/"+data.items.length);
  return data;
}

async function select(data,day) {
  data.day=day;
  data.model="@cf/openai/gpt-oss-120b";
  const rows=shortlist(data.items);
  data.shortlist=rows.map(r=>r.code);
  data.selected=[];
  data.selectionEfforts=[];
  for(let start=0;start<rows.length;start+=128) {
    const batch=rows.slice(start,start+128);
    const result=await selectBatch(batch);
    data.selected.push(...result.codes);
    data.selectionEfforts.push(result.effort);
    data.neurons+=result.neurons;
  }
  return data;
}

async function selectBatch(rows) {
  for(const effort of ["high","medium","low"]) {
    try {
      const res=await fetch("https://stock.88527712pan.workers.dev/internal/dividend-selection",{
        method:"POST",headers:{Authorization:"Bearer "+process.env.REVIEW_KEY,"Content-Type":"application/json","X-Selection-Effort":effort},
        body:JSON.stringify(rows.map(compact)),signal:AbortSignal.timeout(effort==="high"?300000:120000),redirect:"error"});
      if(!res.ok) throw Error("AI selection HTTP "+res.status);
      const result=await res.json();
      return {codes:picks(result.text,rows),effort:result.effort??"unknown",neurons:Math.ceil(result.neurons??80)};
    } catch(e) {
      if(effort==="low" || /HTTP (400|401|403|429)/.test(e.message)) throw e;
      console.warn("选股未完成，切换推理档位",effort,e.message);
    }
  }
}

async function main() {
  if(!process.env.REVIEW_KEY) throw Error("Missing REVIEW_KEY");
  const day=new Date(Date.now()+8*3600000).toISOString().slice(0,10);
  if(process.env.CHECK_SLOT && process.env.CHECK_SLOT!==day+"/review") throw Error("时段错误");
  if(fs.existsSync(path.resolve(__dirname,"../research",day+".md"))) return console.log("今日分析已完成");
  const data=await select(await review(await build()),day);
  archive(data);
  console.log(data.date,data.reviewed,"只，Neurons",data.neurons);
}
module.exports={compact,parse,review,select};
if(require.main===module) main().catch(e=>{console.error(e.message);process.exitCode=1;});
