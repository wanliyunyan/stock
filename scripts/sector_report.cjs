const {accept,allowed}=require("./industry_cycle.cjs");
const pct=v=>Number.isFinite(v)?v+"%":"—";
const pair=a=>a.slice(-2).map(v=>v??"—").join(" → ");
const names=["通过核验","数字达标但未入选","低位未满足回升或企稳条件","中位未满足持续改善条件","超出允许的位置范围","数据不足，未交给模型"];

function audit(s){
  if(!s.aiLabel){
    const issues=[];
    if(s.count<5)issues.push("十年可比公司不足 5 家");
    else if(s.level==null)issues.push("十年区间无法计算");
    if(s.recent<s.total/2)issues.push("最新净利率覆盖不足一半");
    if([...s.changes,...s.sales,...s.profits].some(v=>v==null))issues.push("八期序列缺项");
    return {group:5,reason:issues.join("，")||"缺少分类记录"};
  }
  const labels=["A","B","C"].filter(k=>accept({...s,stage:"待判断"},k));
  const latest=s.changes.at(-1),before=s.changes.at(-2),profit=s.profits.at(-1);
  if(allowed.includes(s.stage)){
    const reason={A:"净利率同比上升，利润同比增长",B:"净利率变化和利润同比在企稳容差内",C:"连续两期净利率和利润均同比上升"};
    return {group:0,reason:reason[s.aiLabel]};
  }
  if(labels.length){
    const eligible=labels.map(k=>["回升","企稳","持续改善"]["ABC".indexOf(k)]).join("、");
    const detail=["营收 "+pct(s.sales.at(-1)),"经营现金流 "+pct(s.cashFlow),"库存 "+pct(s.inventory)];
    return {group:1,reason:(s.aiLabel!=="X"?"原判未通过该类别核验。":"")+"满足"+eligible+"数值条件。同比数据为"+detail.join("，")};
  }
  if(s.level>60)return {group:4,reason:"位置超过 60%，超出范围，不能据此确认见顶。"+(latest>0?"净利率同比上升":latest<0?"净利率同比下降":"净利率同比持平")};
  if(s.level>40){
    const gaps=[];
    if(before<=0)gaps.push("上期净利率");
    if(latest<=0)gaps.push("本期净利率");
    if(s.profits.at(-2)<=0)gaps.push("上期利润");
    if(profit<=0)gaps.push("本期利润");
    return {group:3,reason:gaps.join("、")+"未同比上升"};
  }
  const gaps=[];
  if(latest< -0.5)gaps.push("净利率同比下降超过 0.5 个百分点");
  if(latest<before-0.2)gaps.push("净利率同比变动比上期低逾 0.2 个百分点");
  if(profit< -5)gaps.push("利润同比降幅超过 5%");
  return {group:2,reason:"回升缺少"+[latest<=0?"净利率":"",profit<=0?"利润":""].filter(Boolean).join("和")+"同比增长的支持。企稳未通过，"+gaps.join("，")};
}

function evidence(s){
  const values={
    L:"十年位置 "+pct(s.level),
    M:"净利率变动 "+pair(s.changes)+" 个百分点",
    R:"营收同比 "+pct(s.sales.at(-1)),
    P:"利润同比 "+pct(s.profits.at(-1)),
    G:"毛利率同比变动 "+(s.gross==null?"—":s.gross+" 个百分点"),
    I:"库存同比 "+pct(s.inventory),
    K:"资本开支同比 "+pct(s.capex),
    F:"经营现金流同比 "+pct(s.cashFlow)
  };
  return [...new Set(s.evidence??"")].map(k=>values[k]).join("，")||"—";
}
function sectorReport(d){
  const sectors=d.market.sectors;
  const groups=names.map(()=>[]);
  for(const s of sectors){
    const {group,reason}=audit(s);
    groups[group].push({s,reason});
  }
  const counts=groups.map(g=>g.length);
  const analyzed=sectors.length-counts[5];
  const lines=[
    "# "+d.day+" 全行业周期判断与核验","",
    "[当日选股日报]("+d.day+".md) · [完整指标]("+d.day+".json) · [规则](../AI_RULES.md)","",
    "行业报告期 "+d.market.period+"，按当前申万二级行业划分。共 **"+sectors.length+"** 个行业，Cloudflare Workers AI 判断 **"+analyzed+"** 个，最终通过 **"+counts[0]+"** 个。","",
    ...(d.previousReport?["[查看本日 GLM 原判与争议行业复核]("+d.previousReport+")",""]:[]),
    "**如何阅读**　"+(d.market.model?d.market.model+" 返回行业类别并指出两项关键指标，指标数字由程序从财报汇总数据填入。":"本版原判只返回一个字母。")+"原判 A 为低位开始回升，B 为低位逐渐企稳，C 为中位持续改善，X 表示三类均未选。若分类与数字冲突，只对冲突项复核一次，原判列用箭头展示第一次分类和复核分类。核验列独立对照程序规则，X 不代表行业一定走弱。数字达标仅说明程序允许该类别。","",
    "样本为十年同期可比家数 / 行业总家数。位置按十年同期净利率中位数的极差计算，低位 ≤ 40%，中位 > 40% 且 ≤ 60%。箭头左、右分别为上期和本期的同比变化，净利率列单位为百分点，利润为归母净利润同比。各指标均为同行中位数。","",
    "| 核验结果 | 行业数 |","|---|---:|",
    ...names.map((name,i)=>"| "+name+" | "+counts[i]+" |"),""
  ];
  if(d.market.recheck){
    const reviews=Object.values(d.market.recheck);
    lines.push("**补充复核**　针对数字达标但模型未选的行业，再请 Cloudflare 单独审阅近期数据。"+reviews.filter(v=>v==="质疑排除").length+" 个行业的复核意见质疑原判。部分回复混淆了同比下降和金额为负，复核列概括模型倾向并附财报核对说明，非原话。复核未修改原判或选股名单。","");
  }
  groups.forEach((group,i)=>{
    if(!group.length)return;
    const review=i===1&&d.market.recheck;
    lines.push("## "+names[i]+"（"+group.length+"）","",
      "| 行业 | 原判 | 样本 | 位置 | 净利率变化 | 利润同比 | 模型关注指标 | 核验依据 |"+(review?" 复核倾向与数据核对 |":""),
      "|---|---|---:|---:|---|---|---|---|"+(review?"---|":""));
    group.sort((a,b)=>(a.s.level??101)-(b.s.level??101));
    for(const {s,reason} of group){
      const fields=[s.industry,s.initialLabel?s.initialLabel+" → "+s.aiLabel:s.aiLabel??"未判断",s.count+"/"+s.total,pct(s.level),pair(s.changes),s.profits.slice(-2).map(pct).join(" → "),evidence(s),reason];
      if(review)fields.push((d.market.recheck[s.industry]??"—")+"。"+(d.market.recheckEvidence?.[s.industry]??""));
      lines.push("| "+fields.join(" | ")+" |");
    }
    lines.push("");
  });
  return lines.join("\n");
}
module.exports={audit,sectorReport};
