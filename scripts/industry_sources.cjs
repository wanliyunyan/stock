const base='https://www.stats.gov.cn/sj/zxfb/'
const port='https://www.mot.gov.cn/zhuanti/wuliubtbc/qingkuangtongbao_wuliu/'
const industries={
  "煤炭": [
    "煤炭开采和洗选业"
  ],
  "石油石化": [
    "石油和天然气开采业"
  ],
  "有色金属": [
    "有色金属矿采选业",
    "有色金属冶炼和压延加工业"
  ],
  "钢铁": [
    "黑色金属冶炼和压延加工业"
  ],
  "基础化工": [
    "化学原料和化学制品制造业",
    "橡胶和塑料制品业"
  ],
  "建筑材料": [
    "非金属矿物制品业"
  ],
  "电子": [
    "计算机、通信和其他电子设备制造业"
  ],
  "电力设备": [
    "电气机械和器材制造业"
  ],
  "机械设备": [
    "通用设备制造业",
    "专用设备制造业"
  ],
  "汽车": [
    "汽车制造业"
  ],
  "国防军工": [
    "铁路、船舶、航空航天和其他运输设备制造业"
  ],
  "食品饮料": [
    "食品制造业",
    "酒、饮料和精制茶制造业"
  ],
  "轻工制造": [
    "家具制造业",
    "造纸和纸制品业"
  ],
  "纺织服饰": [
    "纺织业",
    "纺织服装、服饰业"
  ],
  "医药生物": [
    "医药制造业"
  ],
  "公用事业": [
    "电力、热力生产和供应业",
    "燃气生产和供应业"
  ],
  "环保": [
    "废弃资源综合利用业"
  ]
}
async function read(url){
 const res=await fetch(url,{signal:AbortSignal.timeout(18000)})
 if(!res.ok)throw Error('HTTP '+res.status)
 return res.text()
}
function links(html,root){
 return [...html.matchAll(/href=["'](\.\/\d{6}\/t(\d{8})_\d+\.html)["'][^>]*?title=["']([^'"]+)["']/g)]
 .map(([,path,day,title])=>({url:new URL(path,root).href,day,title}))
}
function extract({title},body){
 const out={}
 function add(k,s){if(s)(out[k]??=[]).push(s)}
 const t=body.replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi,' ').replace(/<[^>]*>|&nbsp;|&#160;/g,' ').replace(/\s+/g,' ')
 const clean=t.replace(/\s/g,'')
 if(/工业企业利润/.test(title)){
   for(const [parent,keys] of Object.entries(industries))for(const key of keys){
     const a=t.split(key+' ')
     if(a.length===1)continue
     const cells=a.at(-1).split(' ').slice(0,6)
     if(cells.length===6&&cells.every(x=>/^-?\d+(\.\d+)?$/.test(x)))
       add(parent,key+'营收同比'+cells[1]+'%，利润同比'+cells[5]+'%')
   }
 }
 if(/社会消费品零售总额/.test(title)){
   add('商贸零售',clean.match(/社会消费品零售总额\d+亿元，同比(?:增长|下降)[\d.]+%/)?.[0])
   for(const [k,key] of Object.entries({美容护理:'化妆品类',家用电器:'家用电器和音像器材类',食品饮料:'粮油、食品类',医药生物:'中西药品类',纺织服饰:'服装、鞋帽、针纺织品类',汽车:'汽车类',轻工制造:'家具类',建筑材料:'建筑及装潢材料类'})){
     const m=t.match(new RegExp(key+' (\\d+) (-?[\\d.]+) (\\d+) (-?[\\d.]+) '))
     if(m)add(k,key+'限额以上零售当期同比'+m[2]+'%，累计同比'+m[4]+'%')
   }
 }
 if(/流通领域/.test(title)){
   for(const [k,re] of Object.entries({煤炭:/山西优混（5500大卡）吨/,钢铁:/螺纹钢（[^）]+）吨/,有色金属:/电解铜（[^）]+）吨/,石油石化:/液化石油气（[^）]+）吨/,建筑材料:/普通硅酸盐水泥（[^）]+）吨/,农林牧渔:/生猪（[^）]+）千克/,基础化工:/硫酸（[^）]+）吨/})){
     const m=t.replace(/(（[^）]+）)/g,x=>x.replaceAll(' ','')).replaceAll('） ','）').match(new RegExp(re.source+' ([\\d.]+) [-\\d.]+ ([-\\d.]+) '))
     if(m)add(k,m[0].split(' ')[0]+'价'+m[1]+'元，较上期'+m[2]+'%')
   }
 }
 if(/工业增加值/.test(title)){
   const m=t.match(/集成电路（亿块） (\d+) ([-\d.]+)/)
   if(m)add('电子','集成电路产量'+m[1]+'亿块，同比'+m[2]+'%')
 }
 if(/房地产市场/.test(title))add('房地产',clean.match(/房地产开发投资\d+亿元，同比(?:增长|下降)[\d.]+%/)?.[0])
 if(/物流保通/.test(title))add('交通运输',clean.match(/集装箱吞吐量[\d.]+万标箱，环比(?:增长|下降)[\d.]+%/)?.[0])
 if(/采购经理/.test(title)){
   add('建筑装饰',clean.match(/建筑业商务活动指数为[\d.]+%/)?.[0])
   add('社会服务',clean.match(/服务业商务活动指数为[\d.]+%/)?.[0])
 }
 if(/文化及相关/.test(title))add('传媒',title.match(/营业收入(?:增长|下降)[\d.]+%/)?.[0])
 if(/固定资产投资/.test(title)){
   const m=t.match(/水利、环境和公共设施管理业 ([-\d.]+)/)
   if(m)add('环保','水利、环境和公共设施投资同比'+m[1]+'%')
 }
 return out
}
async function collect(previous=[],day){
 const urls=new Map(), warnings=[]
 for(const [root,path] of [[base,''],[base,'index_1.html'],[base,'index_2.html'],[port,'']]){
   try{
     const list=links(await read(root+path),root)
     if(!list.length)throw Error('列表为空')
     for(const item of list)if(item.day<=day.replaceAll('-',''))urls.set(item.url,item)
   }catch(e){warnings.push(root+path+' '+e.message)}
 }
 const results=await ministry(warnings).catch(()=>{warnings.push('工信部网页读取失败');return []})
 try{results.push(await financial())}catch{warnings.push('本次未取得全国银行保险监管数据')}
 try{results.push(await securities())}catch{warnings.push('本次未取得两市日均成交额')}
 for(const pattern of [/工业企业利润/,/社会消费品零售总额/,/流通领域重要生产资料/,/规模以上工业增加值/,/房地产市场/,/物流保通/,/采购经理指数运行/,/文化及相关.*营业收入/,/固定资产投资基本/]){
   const found=[...urls.values()].filter(x=>pattern.test(x.title)&&!/解读|司长|专家/.test(x.title)).sort((a,b)=>b.day.localeCompare(a.day))
   for(const item of found.slice(0,pattern.source.includes('物流')?3:1)){
     try{
       const facts=extract(item,await read(item.url))
       if(Object.keys(facts).length){results.push({...item,facts});break}
       warnings.push(item.title+' 未提取到适用指标')
     }catch(e){warnings.push(item.title+' '+e.message)}
   }
 }
 const fresh=new Set(results.map(x=>x.url))
 for(const old of previous)if(!fresh.has(old.url)&&!results.some(x=>Object.keys(old.facts).every(k=>x.facts[k])&&x.day>=old.day&&new URL(x.url).hostname===new URL(old.url).hostname&&x.title.replace(/[\d.]+/g,"").slice(-6)===old.title.replace(/[\d.]+/g,"").slice(-6))&&old.day>=new Date(Date.parse(day)-45*86400000).toISOString().slice(0,10).replaceAll('-',''))results.push({...old,cached:true})
 return {results,warnings}
}

async function ministry(warnings){
 const {chromium}=require('playwright-core')
 const browser=await chromium.launch({channel:process.platform==='win32'?'msedge':'chrome'})
 const docs=[]
 try{
 for(const [path,keyword,sector,field] of [
 ['gxsj/tjfx/txy','通信业经济运行','通信',/电信业务收入累计完成[\d.]+万?亿元，同比(?:增长|下降)[\d.]+%/],
 ['jgsj/yxj/xxfb','软件业运行','计算机',/软件业务收入[\d.]+万?亿元，同比(?:增长|下降)[\d.]+%/],
 ['jgsj/zbys/qcgy','汽车工业经济运行','汽车',/汽车销量同比(?:增长|下降)[\d.]+%/],
 ['gxsj/tjfx/dzxx','锂离子电池行业运行','电力设备',/锂电池总产量(?:超过|达)?[\d.]+GWh，同比(?:增长|下降)[\d.]+%/]
 ]){
   const page=await browser.newPage()
   page.setDefaultTimeout(12000)
   try{
     await page.goto('https://www.miit.gov.cn/'+path+'/',{waitUntil:'domcontentloaded'})
     const a=page.locator('a').filter({hasText:keyword}).first()
     const url=new URL(await a.getAttribute('href'),page.url())
     if(url.protocol!=='https:'||!url.hostname.endsWith('.miit.gov.cn'))throw Error()
     await page.goto(url.href,{waitUntil:'domcontentloaded'})
     const text=(await page.locator('body').innerText()).replace(/\s/g,'')
     const date=text.match(/20\d\d-\d\d-\d\d/)?.[0],fact=text.match(field)?.[0]
     if(!date||!fact)throw Error()
     docs.push({day:date.replaceAll('-',''),title:(await page.title()).slice(0,65),url:url.href,facts:{[sector]:[fact]}})
   }catch{warnings.push(keyword+' 暂无可核实数据')}
   finally{await page.close()}
 }
 }finally{await browser.close()}
 return docs
}
async function financial(){
 const host='https://jrj.sh.gov.cn'
 const page=await read(host+'/SCGK194/')
 for(const match of page.matchAll(/href="(\/SCGK194\/(\d{8})\/[a-f0-9]+\.html)">[\s\S]{0,450}?title="([^"]+)"/g)){
   const [,path,day,title]=match
   if(!/^20\d\d年.*银行业保险业主要监管指标/.test(title)||/辖内|上海/.test(title))continue
   const url=host+path
   const body=(await read(url)).replace(/<[^>]*>|\s|&nbsp;/g,'')
   const facts={}
   const bad=body.match(/不良贷款率[\d.]+%[，,]较上季末(?:上升|下降)[\d.]+个百分点/)?.[0]
   const premium=body.match(/原保险保费收入[\d.]+万?亿元，同比(?:增长|下降)[\d.]+%/)?.[0]
   const payout=body.match(/赔款与给付支出[\d.]+万?亿元，同比(?:增长|下降)[\d.]+%/)?.[0]
   const coverage=body.match(/拨备覆盖率(?:为)?[\d.]+%/)?.[0]
   const spread=body.match(/净息差(?:为)?[\d.]+%/)?.[0]
   const solvency=body.match(/平均综合偿付能力充足率(?:为)?[\d.]+%/)?.[0]
   if(bad)facts.银行=[bad,coverage,spread].filter(Boolean)
   if(premium&&payout)facts.非银金融=['仅保险：'+[premium,payout,solvency].filter(Boolean).join('，')]
   if(Object.keys(facts).length)return {url,day,title,facts}
 }
 throw Error('未找到全国监管数据')
}
async function securities(){
 const host='https://jrj.wuhan.gov.cn/ynzx_57/xwzx/'
 for(let i=0;i<8;i++){
   const html=await read(host+(i?'index_'+i+'.shtml':''))
   for(const m of html.matchAll(/href="(\.\/\d{6}\/t(\d{8})_\d+\.shtml)"[^>]*>[\s\S]{0,300}?<h2[^>]+title="([^"]+)"/g)){
     if(!/债券市场托管|金融市场运行|债券托管|月末债券|央行.*债券/.test(m[3]))continue
     const url=new URL(m[1],host).href
     const body=(await read(url)).replace(/<[^>]*>|\s|&nbsp;/g,'').replaceAll('％','%')
     const turnover=body.match(/20\d\d年\d+月，两市日均成交(?:额)?[\d.]+亿元，环比(?:增长|下降|上升|减少)[\d.]+%/)?.[0]
     if(turnover)return {url,day:m[2],title:m[3],facts:{非银金融:['仅证券市场：'+turnover]}}
   }
 }
 throw Error('缺少两市成交额')
}
module.exports={collect,extract,links,financial,securities}
