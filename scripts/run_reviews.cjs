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
  const codes=rows.map(r=>r.code);
  if(data.shortlist && JSON.stringify(codes)!==JSON.stringify(data.shortlist))throw Error("候选快照已变化");
  data.shortlist=codes;
  data.selected??=[];
  data.selectionEfforts??=[];
  for(let start=data.selectionEfforts.length*128;start<rows.length;start+=128) {
    const batch=rows.slice(start,start+128);
    const res=await fetch("https://stock.88527712pan.workers.dev/internal/dividend-selection",{
      method:"POST",headers:{Authorization:"Bearer "+process.env.REVIEW_KEY,"Content-Type":"application/json","X-Selection-Effort":"high"},
      body:JSON.stringify(batch.map(compact)),signal:AbortSignal.timeout(360000),redirect:"error"});
    if(!res.ok)throw Error("AI selection HTTP "+res.status);
    const result=await res.json();
    if(result.effort!=="high")throw Error("未确认高推理档");
    data.selected.push(...picks(result.text,batch));
    data.selectionEfforts.push(result.effort);
    data.selectionNeurons=(data.selectionNeurons||0)+Math.ceil(result.neurons??80);
  }
  return data;
}

const root=path.resolve(__dirname,"../research");
const jobs=path.join(root,"pending");
const cycle=require("./industry_cycle.cjs");
function resetForHigh(data){
  for(const s of data.market.sectors){
    if(s.stage!=="样本不足")s.stage="待判断";
    for(const key of ["aiLabel","initialLabel","evidence"])delete s[key];
  }
  for(const key of ["selected","shortlist","selectedAt","selectionEfforts","selectionNeurons"])delete data[key];
  for(const r of data.items){delete r.score;r.candidate=false;r.cycle={stage:"待判断"};}
  data.market.neurons=0;
  data.market.effort="high";
  return data;
}

async function finish(d){
  const deadline=Date.now()+60*60*1000;
  await cycle.classify(d.market.sectors,async batch=>{
    if(Date.now()>deadline)throw Error("运行时间接近上限");
    const result=await cycle.infer(batch);
    d.market.neurons+=Math.ceil(result.neurons??0);
    return result;
  });
  const groups=new Map(d.market.sectors.map(s=>[s.industry,s]));
  for(const r of d.items){
    r.cycle=groups.get(r.industry)||{stage:"样本不足"};
    r.candidate=r.qualified&&cycle.allowed.includes(r.cycle.stage);
  }
  await select(d,d.day);
  d.selectedAt??=new Date().toISOString();
  if(d.items.some(r=>!r.note))await review(d);
}

async function main(){
  if(!process.env.REVIEW_KEY)throw Error("Missing REVIEW_KEY");
  const day=new Date(Date.now()+8*3600000).toISOString().slice(0,10);
  const slot=process.env.CHECK_SLOT;
  if(slot && ![day+"/review",day+"/resume"].includes(slot))throw Error("时段错误");
  const resume=slot===day+"/resume"||process.env.CRON_SPEC==="10 8 * * *";
  fs.mkdirSync(jobs,{recursive:true});
  const file=path.join(jobs,day+".json");
  const existing=path.join(root,day+".json");
  if(!resume && !fs.existsSync(file)){
    if(!fs.existsSync(existing)){
      const fresh=resetForHigh({...await build(),day});
      fs.writeFileSync(file,JSON.stringify(fresh));
    }else if(process.env.REPROCESS==="true"){
      const prior=JSON.parse(fs.readFileSync(existing));
      if(prior.market.effort!=="high")fs.writeFileSync(file,JSON.stringify(resetForHigh(prior)));
    }
  }
  const name=fs.readdirSync(jobs).filter(f=>/^\d{4}-\d\d-\d\d\.json$/.test(f)).sort()[0];
  if(!name)return console.log("没有待续分析");
  const job=path.join(jobs,name);
  const d=JSON.parse(fs.readFileSync(job));
  if(d.day+".json"!==name||d.market.effort!=="high")throw Error("无效进度文件");
  const todayUTC=new Date().toISOString().slice(0,10);
  if(d.resumeAfter===todayUTC)return console.log("等待免费额度重置");
  delete d.resumeAfter;
  try{
    await finish(d);
  }catch(error){
    if(/429/.test(error.message))d.resumeAfter=todayUTC;
    fs.writeFileSync(job,require("./research_archive.cjs").serialize(d));
    console.warn("::warning::已保留进度，下次继续",d.day,error.message.slice(0,100));
    throw error;
  }
  archive(d);
  fs.unlinkSync(job);
  console.log("已归档",d.day,d.selected.length);
}
module.exports={compact,parse,review,select,resetForHigh,finish};
if(require.main===module)main().catch(e=>{console.error(e.message);process.exitCode=1;});
