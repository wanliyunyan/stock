const fs = require("node:fs");
const path = require("node:path");

function score(r) {
  const unit = x => Math.min(1,Math.max(0,x || 0));
  const dividend=15*unit(r.yieldPct/5)+10*r.payout.filter(n=>n>0).length/3;
  const cycle={"低位开始回升":30,"低位逐渐企稳":24,"中位持续改善":18}[r.cycle.stage]??0;
  const quality=10*unit(r.roe/(2*r.roeMin))+10*unit(r.net/20);
  const value=10*unit(1-(r.pbRank??100)/100)+5*unit(1-(r.peRank??100)/100);
  const position=r.rank?10*unit(1-(r.rank-1)/r.count):0;
  return Math.round(dividend+cycle+quality+value+position);
}

function shortlist(items) {
  const rows=items.filter(r=>r.candidate);
  for(const r of rows) r.score=score(r);
  return rows.sort((a,b)=>b.score-a.score || a.code.localeCompare(b.code));
}

function picks(text, rows) {
  const lookup=new Map(rows.map(r=>[r.code,r]));
  if(text.trim()==="NONE") return [];
  const codes=text.trim().split(/[\s,，、]+/);
  if(codes.some(code=>!lookup.has(code))) throw Error("AI 返回了无效代码或格式");
  return [...new Set(codes)];
}

function risk(r) {
  if(r.finance) return "核对资本充足性、资产质量及分红约束，金融公司的现金流和负债结构需单独解读。";
  if(r.payout[2]>65) return "最近年度支付率超过 65%，若利润回落，经营现金扣除资本开支后还能维持分红吗？";
  if(r.cash<1.2) return "三期净现比低于 1.2，需核查应收回款和资本支出对分红的影响。";
  if(r.debt>=50) return "负债率达到 50% 以上，需核查短期偿债与分红的资金安排。";
  if(r.profitYoY<r.profitGrowth) return "最新利润同比低于两年复合增速，需区分基数、周期和盈利能力变化。";
  if(r.pbRank>70) return "PB 位于历史较高区间，需核查当前盈利水平能否持续。";
  if(r.profitGrowth>r.salesGrowth) return "利润复合增速高于营收，需核查利润率提升来自主营业务还是一次性收益。";
  return "需结合资本开支和营运资金变化，核查自由现金流对现金分红的覆盖程度。";
}

function report(d) {
  const rows=d.selected.map(code=>d.items.find(r=>r.code===code));
  const pct=n=>n==null?"—":n+"%";
  const sectors=d.market?.sectors??[];
  const eligible=sectors.filter(s=>require("./industry_cycle.cjs").allowed.includes(s.stage));
  const diagnosis=eligible.map(s=>{
    const pool=d.items.filter(r=>r.industry===s.industry);
    const yields=pool.map(r=>r.yieldPct).filter(Number.isFinite);
    const count=pool.filter(r=>r.candidate).length;
    return "- "+s.industry+"（"+s.stage+"）在股票池中有 "+pool.length+" 只，"+
      (yields.length?"可用股息率最高 "+pct(Math.max(...yields))+"，":"")+
      "通过全部财务门槛 "+count+" 只。";
  });
  const lines=[
    "# "+d.day+" 分红成长观察名单",
    "", ...(d.market?["**[查看全部 "+d.market.sectors.length+" 个行业的周期判断与核验]("+d.day+"-industries.md)**",""]:[]), "[历次日报](README.md) · [全池数据与 AI 核查草稿]("+d.day+".json) · [返回首页](../README.md)", "",
    "收盘快照 **"+d.date+"** · 全池去重 **"+d.items.length+"** 只 · AI 逐股分析 **"+d.reviewed+"** 只 · 通过初筛 **"+d.items.filter(r=>r.candidate).length+"** 只 · 入选 **"+rows.length+"** 只", "",
    "财务达标 "+d.items.filter(r=>r.qualified).length+" 只，其中金融股 "+d.items.filter(r=>r.qualified&&r.finance).length+" 只。周期不符合排除 "+d.items.filter(r=>r.qualified&&r.cycle.stage==="不符合").length+" 只，样本不足排除 "+d.items.filter(r=>r.qualified&&r.cycle.stage==="样本不足").length+" 只。通过周期筛选的金融股 "+d.items.filter(r=>r.finance&&r.candidate).length+" 只。","",
    ...(d.market?["**行业范围**　东方财富全 A 股 "+d.market.total+" 家，其中 "+sectors.reduce((n,r)=>n+r.total,0)+" 家可按当前申万二级行业分组。行业报告期 "+d.market.period+"。共 "+sectors.length+" 个行业，"+sectors.filter(r=>r.aiLabel).length+" 个由 Cloudflare Workers AI 判断，"+eligible.length+" 个符合三类信号。",""]:[]),
    ...(d.market?.effort?["行业周期推理档位　"+d.market.effort,""]:[]),
    ...(d.selectionEfforts?.length?["最终选股实际推理档位（按批次）　"+d.selectionEfforts.join("、"),""]:[]),
    ...(d.notesSource?[d.notesSource+"。",""]:[]),
    ...(d.date===d.day?[]:["> 本期沿用最近可用收盘快照，请核对行情日期。",""]),
    ...(!rows.length?["**本期暂无入选公司。** "+(d.items.some(r=>r.candidate)?"Cloudflare 未从合格候选中选出公司。":"行业与财务条件没有交集，未调用最终选股步骤。"),"",...diagnosis,""]:[
      "**本期结论**　入选公司中有 "+rows.filter(r=>r.value).length+" 家满足估值双低。分红成长条件本身不能证明股价低估。","",
      "按 AI 各批次返回顺序展示，行业和入选数量不限。分红和增长都可能变化，请对照公司公告核实。", "",
      "| 序 | 股票 | 行业 | 股息率 | 行业周期信号 | 净利率 | 动态 PE | PB | 估值双低 |",
      "|---:|---|---|---:|---:|---:|---:|---:|---|",
      ...rows.map((r,i)=>"| "+[i+1,r.name+" "+r.code,r.industry,pct(r.yieldPct),r.cycle.stage,pct(r.net),r.pe,r.pb??"—",r.value?"符合":"未确认"].join(" | ")+" |")
    ]),
    "", "## Cloudflare Workers AI 行业判断","",
    "样本列为十年同期数据完整的公司数与行业总数。百分比表示当前净利率在十年最高和最低值之间的位置。其他行业及汇总指标见完整 JSON。行业价格、政策、订单等外部信息尚未接入。","",
    "| 申万二级行业 | 周期信号 | 样本 | 位置 | 近两期净利率同比变化（百分点） / 最新利润同比 |",
    "|---|---|---:|---:|---|",
    ...eligible.map(s=>"| "+[s.industry,s.stage,s.count+"/"+s.total,pct(s.level),s.changes.slice(-2).join(" → ")+" / "+pct(s.profits.at(-1))].join(" | ")+" |"),
    "", ...(rows.length?["## 入选依据与待核实风险",""]:[])
  ];
  for(const [i,stock] of rows.entries()) {
    const r={...stock,cycle:sectors.find(s=>s.industry===stock.industry)??stock.cycle};
    lines.push(
    "### "+(i+1)+". "+r.name+" · "+r.code,"",
    "- **行业周期**　"+r.cycle.stage+"。全市场 "+r.cycle.count+" 家同行近十年同期净利率中位数依次为 "+r.cycle.series.map(pct).join("、")+"，最新处于十年区间的 "+pct(r.cycle.level)+"。最近八期净利率同比变动中位数为 "+r.cycle.changes.join("、")+" 个百分点。",
    "- **利润率**　毛利率 "+(r.finance&&r.gross==null?"金融股未提供，豁免":pct(r.gross))+"，净利率 "+pct(r.net)+"。",
    "- **分红与财务**　"+(d.year-2)+"–"+d.year+" 年股利支付率依次为 "+r.payout.map(pct).join("、")+"，三期净现比 "+r.cash?.toFixed(2)+"，资产负债率 "+pct(r.debt)+"，ROE "+pct(r.roe)+"（"+(r.roePeriod||r.period)+"，门槛 "+pct(r.roeMin)+"）。",
    "- **成长与地位**　截至 "+r.period+"，营收同比 "+pct(r.salesYoY)+"，归母净利润同比 "+pct(r.profitYoY)+"。全市场同行在行业报告期的营收同比中位数 "+pct(r.industryGrowth)+"，"+d.year+" 年营收排名 "+(r.rank?r.rank+"/"+r.count:"样本不足")+"。",
    "- **估值**　PE（TTM）与 PB 历史分位分别为 "+pct(r.peRank)+"、"+pct(r.pbRank)+"。同行动态 PE、PB 中位数分别为 "+(r.peerPE??"—")+"、"+(r.peerPB??"—")+"。",
    "- **风险核查**　"+risk(r),"");
  }
  lines.push("## 筛选口径","",
    "东方财富数据。ROE 下限按各股财报确定（一季报 2.5%、半年报 5%、三季报 7.5%、年报 10%），毛利率 ≥ 16%（金融股无此数据时豁免），净利率 ≥ 8%，动态 PE 在 (0, 35]，PB 在 (0, 4.5]，股息率 ≥ 2%，三期累计净现比 ≥ 0.5。支付率、负债率和增长率均不设门槛。","",
    "只允许低位开始回升、低位逐渐企稳、中位持续改善。财报信号滞后，不能保证识别顶部或拐点。按分红 25、行业周期 30、财务 20、估值 15、行业地位 10 分排序，所有合格公司均交给 AI。Workers AI（"+d.model+"）自主决定入选数量，行业不限，可以空选。JSON 中的 AI 问题是待核实草稿。详见[选股规则](../AI_RULES.md)。","",
    "同行至少 5 个有效样本才展示比较。行业增速和营收排名按全市场有效数据计算，无法证明行业前景或市场份额。估值双低要求动态 PE、PB 都低于同行中位数，且 PE（TTM）、PB 历史分位均不超过 30%。这不能证明低估。支付率不能代替分红到账记录。仅供研究。","");
  return lines.join("\n");
}

function archive(d,root=path.resolve(__dirname,"..")) {
  if(!/^\d{4}-\d\d-\d\d$/.test(d.day) || !d.items.length || d.items.some(r=>!r.note)) throw Error("日报不完整");
  const dir=path.join(root,"research");
  fs.mkdirSync(dir,{recursive:true});
  const md=d.day+".md";
  if(fs.existsSync(path.join(dir,md))){
    if(d.market?.effort!=="high" || JSON.parse(fs.readFileSync(path.join(dir,d.day+".json"))).market?.effort==="high")
      throw Error("当日日报已存在");
  }
  const home=path.join(root,"README.md");
  const original=fs.readFileSync(home,"utf8");
  const link="**[查看最新分红成长名单 · "+d.day+"](research/"+md+")**"+(d.market?" · [全行业周期判断](research/"+d.day+"-industries.md)":"")+" · [历史日报](research/README.md) · [分析运行记录](https://github.com/wanliyunyan/stock/actions/workflows/daily-ai.yml)";
  const anchor="<!-- daily-research -->";
  const updated=original.includes(anchor)?original.replace(/^[^\n]*<!-- daily-research -->[^\n]*/m,link+" "+anchor):original.replace("\n","\n\n"+link+" "+anchor+"\n");
  if(d.market)fs.writeFileSync(path.join(dir,d.day+"-industries.md"),require("./sector_report.cjs").sectorReport(d));
  fs.writeFileSync(path.join(dir,md),report(d));
  fs.writeFileSync(path.join(dir,d.day+".json"),serialize(d));
  const days=fs.readdirSync(dir).filter(f=>/^\d{4}-\d\d-\d\d\.md$/.test(f)).sort().reverse();
  fs.writeFileSync(path.join(dir,"README.md"),"# 分红成长研究日报\n\n每天北京时间 16:00 开始分析。休市日使用最近可用收盘快照。\n\n"+
    days.map(f=>"- ["+f.slice(0,10)+" 观察名单]("+f+") · [完整 JSON]("+f.replace(".md",".json")+")").join("\n")+"\n");
  fs.writeFileSync(home,updated);
}
function serialize(d){
  const items=d.items.map(r=>({...r,cycle:{stage:r.cycle.stage,level:r.cycle.level}}));
  return JSON.stringify({...d,items}).replaceAll("},{","},\n{")+"\n";
}
module.exports={serialize,shortlist,picks,archive,report};
