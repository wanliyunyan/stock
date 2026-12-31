const {download,periods}=require("./market_panel.cjs");
const allowed=["低位开始回升","低位逐渐企稳","中位持续改善"];
const round=n=>Math.round(n*100)/100;
function median(values){
  const a=values.filter(Number.isFinite).sort((a,b)=>a-b);
  return a.length<5?null:round((a[Math.floor((a.length-1)/2)]+a[Math.floor(a.length/2)])/2);
}
function summarize(industry,rows,dates){
  const get=(r,k,i)=>r[k+"{"+dates[i].date+"}"];
  const years=Array.from({length:10},(_,i)=>36-i*4);
  const quarters=[7,6,5,4,3,2,1,0];
  const margins=rows.filter(r=>years.every(i=>Number.isFinite(get(r,"XSJLL",i))));
  const series=years.map(i=>median(margins.map(r=>get(r,"XSJLL",i))));
  const low=Math.min(...series),span=Math.max(...series)-low;
  const level=series.every(Number.isFinite)&&span>0?round(100*(series.at(-1)-low)/span):null;
  function change(k,i,points=false){
    return median(rows.map(r=>{
      const a=get(r,k,i),b=get(r,k,i+4);
      if(!Number.isFinite(a)||!Number.isFinite(b)||(!points&&!b))return null;
      return points?a-b:100*(a-b)/Math.abs(b);
    }));
  }
  const changes=quarters.map(i=>change("XSJLL",i,true));
  const sales=quarters.map(i=>change("OPERATEREVE",i));
  const profits=quarters.map(i=>change("PARENT_NETPROFIT",i));
  const recent=rows.filter(r=>Number.isFinite(get(r,"XSJLL",0))).length;
  const ready=level!=null && recent>=rows.length/2 && [...changes,...sales,...profits].every(Number.isFinite);
  return {industry,total:rows.length,count:margins.length,recent,series,level,changes,sales,profits,
    gross:change("XSMLL",0,true),inventory:change("INVENTORY",0),
    capex:change("BUYFILASSETPAY",0),cashFlow:change("NETOPERATECASHFLOW",0),
    stage:ready?"待判断":"样本不足"};
}
function prepare(panel){
  const groups=new Map(),dates=periods(panel.period);
  const byCode=new Map();
  for(const row of panel.rows){
    const industry=row.sw?.split("-")[1];
    if(!industry||industry==="--")continue;
    if(!groups.has(industry))groups.set(industry,[]);
    groups.get(industry).push(row);
    byCode.set(row.code,industry);
  }
  const sectors=[...groups].map(([name,rows])=>summarize(name,rows,dates));
  if(!sectors.some(r=>r.stage==="待判断"))throw Error("全行业历史数据不可用");
  return {sectors,byCode,groups};
}
function accept(s,label){
  if(s.stage!=="待判断" || s.level==null)return false;
  const band=s.level<=40?["A","B"]:s.level<=60?["C"]:[];
  if (!band.includes(label))return false;
  const latest=s.changes.at(-1), previous=s.changes.at(-2);
  const profit=s.profits.at(-1);
  // Reject a positive label contradicted by the reported trend. Never promote a rejected sector.
  if(label==="B")return latest>=-0.5 && latest>=previous-0.2 && profit>=-5;
  return latest>0 && profit>0 && (label!=="C" || (previous>0 && s.profits.at(-2)>0));
}
function parseCycle(text,batch,partial=false){
  const answers=new Map();
  for(const line of text.trim().split("\n")){
    const m=line.replace(/\s/g,"").match(/^(\d+)\|([ABCX])\|([LMRPGIKF]{2})$/);
    if(!m||!batch[+m[1]-1]||answers.has(+m[1]))throw Error("行业分类回复无效");
    answers.set(+m[1],m);
  }
  if(!partial && answers.size!==batch.length)throw Error("行业分类不完整");
  return batch.map((s,i)=>{
    if(!answers.has(i+1))return null;
    const [,,label,evidence]=answers.get(i+1);
    return {...s,aiLabel:label,evidence,stage:accept(s,label)?allowed["ABC".indexOf(label)]:"不符合"};
  });
}
// Retain unambiguous numbered rows. Re-number only the missing industries on the next request.
async function classifyBatch(rows,call,recheck=false){
  let pending=rows,neurons=0;
  for(let pass=0;pending.length && pass<3;pass++){
    const inputs=pending.map(s=>({...s,stage:"待判断"}));
    const result=await call(inputs);
    neurons+=result.neurons??80;
    let parsed;
    try{
      parsed=parseCycle(result.text,inputs,true);
    }catch(error){
      if(pass===2)throw error;
      continue;
    }
    const missing=[];
    parsed.forEach((r,i)=>{
      const target=pending[i];
      if(!r)missing.push(target);
      else Object.assign(target,r,recheck?{initialLabel:target.aiLabel}:{});
    });
    pending=missing;
  }
  if(pending.length)throw Error("行业分类不完整，待补 "+pending.length);
  return neurons;
}
async function retryConflicts(sectors,call=infer){
  let neurons=0;
  for(const keys of ["AB","C",""]){
    const queue=sectors.filter(s=>s.stage==="不符合" && !s.initialLabel && s.aiLabel && s.aiLabel!=="X" &&
      (s.level<=40?"AB":s.level<=60?"C":"")===keys);
    while(queue.length){
      const rows=queue.splice(0,8);
      neurons+=await classifyBatch(rows,call,true);
    }
  }
  return Math.ceil(neurons);
}
async function infer(batch){
  const data=batch.map(s=>[s.industry,s.level,...s.series,...s.changes,...s.sales,...s.profits,s.gross,s.inventory,s.capex,s.cashFlow]);
  const response=await fetch("https://stock.88527712pan.workers.dev/internal/industry-cycle",{
    method:"POST",headers:{Authorization:"Bearer "+process.env.REVIEW_KEY,"Content-Type":"application/json"},
    body:JSON.stringify(data),signal:AbortSignal.timeout(360000),redirect:"error"});
  if(!response.ok)throw Error("Cloudflare 行业分类 HTTP "+response.status);
  const result=await response.json();
  if(result.effort!=="high")throw Error("未确认高推理档");
  return result;
}
async function classify(sectors,call=infer) {
  const queue=sectors.filter(s=>s.stage==="待判断").sort((a,b)=>a.level-b.level);
  let stopped;
  async function loop(){
    while(queue.length&&!stopped){
      const batch=queue.splice(0,8);
      try{
        await classifyBatch(batch,call);
        console.log("行业判断待处理",queue.length);
      }catch(e){stopped=e;}
    }
  }
  await Promise.all([loop(),loop()]);
  if(stopped)throw stopped;
  await retryConflicts(sectors,call);
}
module.exports={retryConflicts,allowed,prepare,accept,parseCycle,classify,infer,median,download};
