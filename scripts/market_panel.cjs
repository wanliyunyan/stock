const {pathToFileURL}=require("node:url");
const path=require("node:path");
const fs=require("node:fs");
const round=n=>Number.isFinite(n)?Math.round(n*100)/100:null;
function number(value) {
  const s = String(value ?? "").split("|")[0].replaceAll(",", "").trim();
  const m = /^([+-]?[\d.]+)(万亿|亿|万)?%?$/.exec(s);
  return m ? round(Number(m[1]) * ({"万亿":1e12,"亿":1e8,"万":1e4}[m[2]] || 1)) : null;
}

function periods(period) {
  const q=Number(period.slice(0,4))*4+Number(period.slice(5,7))/3-1;
  return Array.from({length:37},(_,offset)=>{
    const n=q-offset, year=Math.floor(n/4), i=n%4;
    return {name:year+"年"+["一季报","半年报","三季报","报"][i],
      date:year+["-03-31","-06-30","-09-30","-12-31"][i]};
  });
}
async function download(period,cache) {
  const {chromium}=require("playwright-core");
  const browser=await chromium.launch({channel:process.platform==="win32"?"msedge":"chrome"});
  const dates=periods(period);
  const history=dates.filter((_,i)=>i<12 || i%4===0);
  const parts=[
    history.map(d=>d.name+"净利率"),
    dates.slice(0,12).map(d=>d.name+"营业收入"),
    dates.slice(0,12).map(d=>d.name+"归母净利润"),
    [0,4].flatMap(i=>["经营活动产生的现金流量净额","购建固定资产、无形资产和其他长期资产支付的现金"].map(k=>dates[i].name+k)),
    [0,4].flatMap(i=>["毛利率","存货"].map(k=>dates[i].name+k)),
    [0,4].map(i=>dates[i].name+"净资产收益率")
  ];
  const market=new Map(),counts=[];
  try {
    const page=await browser.newPage();
    await page.addInitScript(()=>{window.generateIndustryPanel=true;});
    await page.goto(pathToFileURL(path.resolve(__dirname,"../index.html")).href);
    for(const [j,fields] of parts.entries()){
      const file=cache && cache+"-"+j+".json";
      const group=new Map();
      let total=0;
      if(file && fs.existsSync(file)){
        const saved=JSON.parse(fs.readFileSync(file));
        if(saved.period!==period) throw Error("缓存报告期不符");
        total=saved.total;
        for(const r of saved.rows) group.set(r.code,r);
      } else {
        for(let no=1;no<=10;no++){
          let result;
          for(let attempt=0;attempt<3;attempt++){
            try{
              result=await page.evaluate(async ([fields,no])=>{
                const {total,rows}=await window.marketPanel(["所属申万行业",...fields],no,3000);
                return {total,rows:rows.map(r=>({code:r.SECURITY_CODE,industry:r.INDUSTRY,sw:r.SW_INDUSTRY,
                  pe:r.PE_DYNAMIC,pb:r.PB,...Object.fromEntries(Object.entries(r).filter(([k])=>k.includes("{")))}))};
              },[fields,no]);
              break;
            }catch(e){
              if(attempt===2&&j===5)break;
              if(attempt===2)throw e;
              console.warn(e.message.slice(0,140));
            }
          }
          if(!result)break;
          total=Number(result.total);
          for(const r of result.rows) group.set(r.code,r);
          console.log(j,no,group.size,total,Object.keys(result.rows[0]||{}).slice(5,8));
          if(group.size===total || !result.rows.length || no*3000>=total) break;
        }
        if(j===5&&(!total||group.size!==total)){console.warn("金融 ROE 缺失");continue;}
        if(!total || group.size!==total) throw Error("全市场分页不完整 "+group.size+"/"+total);
        if(file)fs.writeFileSync(file,JSON.stringify({period,total,rows:[...group.values()]}));
      }
      counts.push(total);
      for(const [code,r] of group){
        if(!/^\d{6}$/.test(code))throw Error("无效市场代码");
        if(j===0)market.set(code,{code,industry:r.industry,sw:r.sw,pe:number(r.pe),pb:number(r.pb)});
        const stock=market.get(code);
        if(!stock)continue;
        for(const [k,v] of Object.entries(r))if(k.includes("{"))stock[k]=number(v);
      }
    }
    if(market.size<4000)throw Error("全市场样本不完整");
    return {period,counts,rows:[...market.values()]};
  }finally{await browser.close();}
}
module.exports={download,periods,number};
if(require.main===module) download(process.argv[2],process.argv[3]).then(m=>fs.writeFileSync(process.argv[3]+".json",JSON.stringify(m)));
