const fs = require("node:fs");
const path = require("node:path");

function score(r) {
  const unit = x => Math.min(1,Math.max(0,x || 0));
  const stability = Math.max(...r.payout) - Math.min(...r.payout);
  return Math.round(15*unit(r.yieldPct/5) + 10*unit(1-stability/50)
    + 15*unit(Math.min(r.salesGrowth,r.profitGrowth)/15)
    + 10*unit(Math.min(r.salesYoY,r.profitYoY)/15)
    + 10*unit(r.cash/1.5) + 10*unit(1-r.debt/100) + 5*unit(r.roe/15)
    + 10*unit(1-(r.peRank??100)/100) + 5*Number(r.value)
    + 5*unit(r.industryGrowth/10) + (r.rank ? 5*unit(1-(r.rank-1)/r.count) : 0));
}

function diversify(rows, cap, size) {
  const counts = new Map();
  return rows.filter(r=>{
    const n=counts.get(r.industry)||0;
    counts.set(r.industry,n+1);
    return n<cap;
  }).slice(0,size);
}

function shortlist(items) {
  const rows=items.filter(r=>r.candidate);
  for(const r of rows) r.score=score(r);
  return diversify(rows.sort((a,b)=>b.score-a.score || a.code.localeCompare(b.code)),4,32);
}

function picks(text, rows) {
  const lookup=new Map(rows.map(r=>[r.code,r]));
  const codes=new Set(text.match(/(?<!\d)\d{6}(?!\d)/g));
  const ordered=[...codes].map(c=>lookup.get(c)).filter(Boolean);
  const selected=diversify(ordered,2,10);
  if(selected.length!==diversify(rows,2,10).length) throw Error("AI 排名不完整");
  return selected.map(r=>r.code);
}

function risk(r) {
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
  const lines=[
    "# "+d.day+" 分红成长观察名单",
    "", "[历次日报](README.md) · [全池数据与 AI 核查草稿]("+d.day+".json) · [返回首页](../README.md)", "",
    "收盘快照 **"+d.date+"** · 全池去重 **"+d.items.length+"** 只 · AI 逐股分析 **"+d.reviewed+"** 只 · 通过初筛 **"+d.items.filter(r=>r.candidate).length+"** 只 · 入选 **"+rows.length+"** 只", "",
    ...(d.date===d.day?[]:["> 本期沿用最近可用收盘快照，请核对行情日期。",""]),
    "**本期结论**　入选公司中有 "+rows.filter(r=>r.value).length+" 家满足估值双低。分红成长条件本身不能证明股价低估。","",
    "按 AI 研究优先级排列，每行业最多两只。分红和增长都可能变化，请对照公司公告核实。", "",
    "| 序 | 股票 | 行业 | 股息率 | 营收复合增长 | 归母复合增长 | 动态 PE | PB | 估值双低 |",
    "|---:|---|---|---:|---:|---:|---:|---:|---|",
    ...rows.map((r,i)=>"| "+[i+1,r.name+" "+r.code,r.industry,pct(r.yieldPct),pct(r.salesGrowth),pct(r.profitGrowth),r.pe,r.pb??"—",r.value?"符合":"未确认"].join(" | ")+" |"),
    "", "## 入选依据与待核实风险",""
  ];
  for(const [i,r] of rows.entries()) lines.push(
    "### "+(i+1)+". "+r.name+" · "+r.code,"",
    "- **分红与财务**　"+(d.year-2)+"–"+d.year+" 年股利支付率依次为 "+r.payout.map(pct).join("、")+"，三期净现比 "+r.cash+"，资产负债率 "+pct(r.debt)+"，ROE "+pct(r.roe)+"（"+(r.roePeriod||"报告期未知")+"）。",
    "- **成长与地位**　截至 "+r.period+"，营收同比 "+pct(r.salesYoY)+"，归母净利润同比 "+pct(r.profitYoY)+"。池内同行营收同比中位数 "+pct(r.industryGrowth)+"，"+d.year+" 年营收排名 "+(r.rank?r.rank+"/"+r.count:"样本不足")+"。",
    "- **估值**　PE（TTM）与 PB 历史分位分别为 "+pct(r.peRank)+"、"+pct(r.pbRank)+"。同行动态 PE、PB 中位数分别为 "+(r.peerPE??"—")+"、"+(r.peerPB??"—")+"。",
    "- **风险核查**　"+risk(r),"");
  lines.push("## 筛选口径","",
    "数据来自东方财富。JSON 中的 AI 问题为机器生成草稿，可能误判公司业务，正文风险项按财务指标生成。采用最近三个完整披露年度计算两年复合增速。要求三年支付率均为正、末年不超过 80%、股息率至少 2%，营收和归母利润的复合增速及最新同比均为正，ROE 和动态 PE 为正，三期净现比至少 1，负债率低于 70%。金融股仅参加逐股分析，缺少可比指标的公司不入选。","",
    "初筛后按分红 25、成长 25、财务 25、估值 15、同业表现 10 分排序，每行业最多 4 只，取前 32 只由 Workers AI（"+d.model+"）排序，合格标的不足时保留空缺。","",
    "同行至少 5 个有效样本才展示比较。行业增速和营收排名只反映池内近期表现，无法证明行业前景或市场份额。估值双低要求动态 PE、PB 都低于同行中位数，且 PE（TTM）、PB 历史分位均不超过 30%。这不能证明低估。支付率不能代替分红到账记录。仅供研究。","");
  return lines.join("\n");
}

function archive(d,root=path.resolve(__dirname,"..")) {
  if(!/^\d{4}-\d\d-\d\d$/.test(d.day) || !d.items.length || d.items.some(r=>!r.note)) throw Error("日报不完整");
  const dir=path.join(root,"research");
  fs.mkdirSync(dir,{recursive:true});
  const md=d.day+".md";
  if(fs.existsSync(path.join(dir,md))) throw Error("当日日报已存在");
  const home=path.join(root,"README.md");
  const original=fs.readFileSync(home,"utf8");
  const link="**[查看最新分红成长名单 · "+d.day+"](research/"+md+")** · [历史日报](research/README.md) · [分析运行记录](https://github.com/wanliyunyan/stock/actions/workflows/daily-ai.yml)";
  const anchor="<!-- daily-research -->";
  const updated=original.includes(anchor)?original.replace(/^[^\n]*<!-- daily-research -->[^\n]*/m,link+" "+anchor):original.replace("\n","\n\n"+link+" "+anchor+"\n");
  fs.writeFileSync(path.join(dir,md),report(d));
  fs.writeFileSync(path.join(dir,d.day+".json"),JSON.stringify(d).replaceAll("},{","},\n{")+"\n");
  const days=fs.readdirSync(dir).filter(f=>/^\d{4}-\d\d-\d\d\.md$/.test(f)).sort().reverse();
  fs.writeFileSync(path.join(dir,"README.md"),"# 分红成长研究日报\n\n每天北京时间 16:00 开始分析。休市日使用最近可用收盘快照。\n\n"+
    days.map(f=>"- ["+f.slice(0,10)+" 观察名单]("+f+") · [完整 JSON]("+f.replace(".md",".json")+")").join("\n")+"\n");
  fs.writeFileSync(home,updated);
}
module.exports={shortlist,picks,archive,report};
