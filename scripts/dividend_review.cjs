const fs = require("node:fs");
const path = require("node:path");
const {pathToFileURL} = require("node:url");
const root = path.resolve(__dirname, "..");
const read = name => JSON.parse(fs.readFileSync(path.join(root, name), "utf8"));
const field = (row, prefix) => row[Object.keys(row).find(k => k.startsWith(prefix))];
const round = n => Number.isFinite(n) ? Math.round(n * 100) / 100 : null;

function number(value) {
  const s = String(value ?? "").split("|")[0].replaceAll(",", "").trim();
  const m = /^([+-]?[\d.]+)(万亿|亿|万)?%?$/.exec(s);
  return m ? round(Number(m[1]) * ({"万亿":1e12,"亿":1e8,"万":1e4}[m[2]] || 1)) : null;
}

function universe() {
  const stocks = new Map(), dates = new Set();
  for (const file of fs.readdirSync(path.join(root, "data")).filter(f => f.endsWith(".json"))) {
    const id = file === "contract-daily.json" ? "contract" : file.slice(0,-5);
    const data = read("snapshots/close/" + id + ".json");
    if (data.session !== "close" || !data.rows.length || data.rows.length !== data.quoteStatus.total)
      throw Error("收盘快照不完整 " + id);
    dates.add(data.snapshotAt.slice(0,10));
    for (const row of data.rows) {
      if (!/^\d{6}$/.test(row.SECURITY_CODE)) throw Error("股票代码异常");
      const prev = stocks.get(row.SECURITY_CODE);
      if (!prev || row.realtimeUpdatedAt > prev.realtimeUpdatedAt) stocks.set(row.SECURITY_CODE,row);
    }
  }
  if (dates.size !== 1 || !stocks.size) throw Error("收盘文件日期不统一，保留上次分析");
  return {date:[...dates][0], stocks};
}

async function fundamentals(codes, year) {
  const { chromium } = require("playwright-core");
  const browser = await chromium.launch({channel:process.platform === "win32" ? "msedge" : "chrome"});
  const all = new Map();
  try {
    const page = await browser.newPage();
    await page.addInitScript(() => {window.generateDividendReview = true;});
    await page.goto(pathToFileURL(path.join(root, "index.html")).href);
    for (let i=0; i<codes.length; i+=100) {
      const batch = codes.slice(i,i+100);
      const rows = await page.evaluate(([list,y])=>window.reviewMetrics(list,y),[batch,year]);
      if (rows.some(r=>!batch.includes(r.SECURITY_CODE))) throw Error("财务数据代码不符");
      for (const r of rows) all.set(r.SECURITY_CODE,r);
      console.log("财务数据", all.size, "/", codes.length);
    }
  } finally { await browser.close(); }
  return all;
}

function margins(row) {
  return {gross:number(field(row,"XSMLL{")),net:number(field(row,"XSJLL{"))};
}

function facts(row, extra, year) {
  const history = prefix => [year-2,year-1,year].map(y=>number(extra[prefix+"{"+y+"-12-31}"]));
  const revenue = history("OPERATEREVE"), profit = history("PARENT_NETPROFIT");
  const growth = a => a.every(n=>n>0) ? round((Math.sqrt(a[2]/a[0])-1)*100) : null;
  const current = Object.keys(extra).find(k=>k.startsWith("最新营业收入[") && k.includes("同比增长率"));
  const period = current?.match(/\d{4}-\d{2}-\d{2}/)?.[0] || null;
  const industry = extra.SW_INDUSTRY?.split("-")[0] || extra.INDUSTRY || "未知";
  const group = extra.INDUSTRY || industry;
  const finance = /银行|非银金融|券商|保险|证券/.test(industry);
  const payout = history("DIVIDEND_PAY_RATIO_HYA");
  const roe = field(row,"ROE_WEIGHT{");
  return {...margins(row),code:row.SECURITY_CODE, name:row.SECURITY_SHORT_NAME, industry:group, finance,
    period, roePeriod:String(roe||"").split("|")[1] || null,
    yieldPct:number(field(row,"DIVIDEND_NEWRATIO_HYY{")), payout,
    salesGrowth:growth(revenue), profitGrowth:growth(profit), revenue:revenue[2],
    salesYoY:number(extra[current]), profitYoY:period ? number(field(extra,"最新归属母公司股东的净利润["+period+"]同比")) : null,
    debt:number(field(extra,"DEBT_ASSET_RATIO{")), roe:number(roe), cash:Number.isFinite(row.CASH_CONVERSION_3Y)?row.CASH_CONVERSION_3Y:number(row.CASH_CONVERSION_3Y),
    pe:number(row.PE_DYNAMIC), pb:number(row.PB), peRank:number(field(row,"PE_TTM_PERCENTILE{")),
    pbRank:number(field(row,"INDEX_PERCENTILE_PB{"))};
}

function roeMinimum(label) {
  const period=String(label||"").trim();
  if(/一季报|第一季度|Q1|[-.]03[-.]31/.test(period)) return 2.5;
  if(/半年报|中报|中期|Q2|[-.]06[-.]30/.test(period)) return 5;
  if(/三季报|第三季度|Q3|[-.]09[-.]30/.test(period)) return 7.5;
  if(/年报|年度|Q4|[-.]12[-.]31/.test(period)) return 10;
  return null;
}

function compare(items,market,year) {
  const {allowed,median}=require("./industry_cycle.cjs");
  const sectors=new Map(market?.sectors.map(s=>[s.industry,s]));
  for (const r of items) {
    delete r.margins;
    delete r.score;
    r.industry=market?.byCode.get(r.code)||"未知";
    const group=market?.groups.get(r.industry)||[];
    const key="OPERATEREVE{"+year+"-12-31}";
    const peers=group.filter(x=>x[key]>0);
    r.count=peers.length;
    const revenue=peers.find(x=>x.code===r.code)?.[key];
    r.rank=r.count>=5 && revenue>0?1+peers.filter(x=>x[key]>revenue).length:null;
    r.cycle=sectors.get(r.industry)||{stage:"样本不足"};
    r.industryGrowth=r.cycle.sales?.at(-1)??null;
    r.peerPE=median(group.map(x=>x.pe).filter(x=>x>0));
    r.peerPB=median(group.map(x=>x.pb).filter(x=>x>0));
    r.paid=r.payout.every(x=>x>0);
    r.value=r.pb>0 && r.pbRank!=null && r.pbRank<=30 && r.pb<r.peerPB &&
      r.pe>0 && r.peRank!=null && r.peRank<=30 && r.pe<r.peerPE;
    r.roeMin=roeMinimum(r.roePeriod || r.period);
    r.qualified=r.roeMin!=null && r.roe>=r.roeMin && (r.gross>=16 || (r.finance && r.gross==null)) &&
      r.net>=8 && r.pe>0 && r.pe<=35 && r.pb>0 && r.pb<=4.5 && r.yieldPct>=2 && r.cash>=0.5;
    r.candidate=r.qualified && allowed.includes(r.cycle.stage);
  }
}

function marketPeriod(date) {
  const year=Number(date.slice(0,4)),month=Number(date.slice(5,7));
  if(month<=4)return (year-1)+"-09-30";
  return year+(month<=8?"-03-31":month<=10?"-06-30":"-09-30");
}

function applyMarket(data,panel,market){
  compare(data.items,market,data.year);
  data.market={model:"@cf/openai/gpt-oss-120b",period:panel.period,total:panel.rows.length,counts:panel.counts,sectors:market.sectors,neurons:market.neurons};
  return data;
}

async function build() {
  const {date,stocks}=universe();
  const year=Number(date.slice(0,4))-(Number(date.slice(5,7))<5 ? 2 : 1);
  const metrics=await fundamentals([...stocks.keys()],year);
  const items=[...stocks].map(([code,row])=>facts(row,metrics.get(code)||{},year));
  const {download,analyze}=require("./industry_cycle.cjs");
  const panel=await download(marketPeriod(date));
  const data=applyMarket({date,year,items},panel,await analyze(panel));
  const enriched=items.filter(x=>x.period && x.industry!=="未知").length;
  console.log({date,year,enriched,total:items.length,candidates:items.filter(x=>x.candidate).length});
  if(enriched<items.length*0.9) throw Error("行业和财报覆盖率不足 90%，保留上次分析");
  return data;
}
module.exports={marketPeriod,applyMarket,roeMinimum,margins,facts,compare,build,universe,number};
if(require.main===module) build().then(data=>fs.writeFileSync(process.argv[2],JSON.stringify(data)));
