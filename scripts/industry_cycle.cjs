const {pathToFileURL}=require("node:url");
const path=require("node:path");

function periods(period) {
  const q=Number(period.slice(0,4))*4+Number(period.slice(5,7))/3-1;
  return [16,12,8,4,0,6,5,2,1].map(offset=>{
    const n=q-offset, year=Math.floor(n/4), i=n%4;
    return {name:year+"年"+["一季报","半年报","三季报","报"][i],
      key:"XSJLL{"+year+["-03-31","-06-30","-09-30","-12-31"][i]+"}"};
  });
}

async function history(items) {
  const {chromium}=require("playwright-core");
  const browser=await chromium.launch({channel:process.platform==="win32"?"msedge":"chrome"});
  try {
    const page=await browser.newPage();
    await page.addInitScript(()=>{window.generateDividendReview=true;});
    await page.goto(pathToFileURL(path.resolve(__dirname,"../index.html")).href);
    for(const period of new Set(items.map(r=>r.period).filter(Boolean))){
      const fields=periods(period);
      const list=items.filter(r=>r.period===period);
      for(let i=0;i<list.length;i+=100){
        const batch=list.slice(i,i+100);
        const rows=await page.evaluate(([codes,labels])=>window.reviewCycle(codes,labels),
          [batch.map(r=>r.code),fields.map(f=>f.name)]);
        const byCode=new Map(rows.map(r=>[r.SECURITY_CODE,r]));
        for(const r of batch){
          const row=byCode.get(r.code);
          r.margins=fields.map(f=>{
            const s=String(row?.[f.key]??"").split("|")[0].replace("%","");
            return s.trim() && Number.isFinite(+s)?Number(s):null;
          });
        }
        console.log("行业历史",period,i+batch.length,list.length);
      }
    }
  } finally {await browser.close();}
  if(items.filter(r=>r.margins?.every(Number.isFinite)).length<items.length*0.55)
    throw Error("行业历史覆盖不足，停止发布");
}
// Fixed cohort across all nine observations avoids a change in constituents mimicking a turn.
function cycle(group) {
  const peers=group.filter(r=>r.margins?.length===9 && r.margins.every(Number.isFinite));
  const count=peers.length;
  if(count<5) return {stage:"样本不足",count};
  function median(arr) {
    arr.sort((a,b)=>a-b);
    return Number(((arr[Math.floor((count-1)/2)]+arr[Math.floor(count/2)])/2).toFixed(2));
  }
  const series=[0,1,2,3,4].map(i=>median(peers.map(r=>r.margins[i])));
  const changes=[[7,5],[8,6],[4,3]].map(([a,b])=>median(peers.map(r=>r.margins[a]-r.margins[b])));
  const low=Math.min(...series), span=Math.max(...series)-low;
  const position=i=>span===0?50:Math.round(100*(series[i]-low)/span);
  const level=position(4);
  const [a,b,c]=changes;
  const high=level>=80 || (position(3)>=80 && level>=60 && c<0);
  const turn=level<=60 && b<=0 && c>b && (b>a || c>0);
  const stage=high?"高位风险":turn?"低位回升":c<b?"走弱":"观察";
  return {stage,count,level,series,changes};
}
module.exports={history,periods,cycle};
