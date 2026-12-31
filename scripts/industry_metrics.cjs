const {periods}=require('./market_panel.cjs')
const med=a=>{
 a=a.filter(Number.isFinite).sort((x,y)=>x-y)
 let n=a.length
 return n<5?null:+((a[n>>1]+a[(n-1)>>1])/2).toFixed(2)
}
function reportPeriod(day){
 const y=+day.slice(0,4),m=+day.slice(5,7)
 // Switch after the reporting deadline, avoiding partial reports.
 return m<5?(y-1)+'-09-30':y+(m<9?'-03-31':m<11?'-06-30':'-09-30')
}
function metrics(rows,period){
 const dates=periods(period).map(d=>d.date)
 const get=(r,key,i)=>r[key+'{'+dates[i]+'}']
 const changes=['OPERATEREVE','PARENT_NETPROFIT','XSJLL','XSMLL','INVENTORY','BUYFILASSETPAY','NETOPERATECASHFLOW'].map((k,j)=>med(rows.map(r=>{
   const x=get(r,k,0),y=get(r,k,4)
   if(!Number.isFinite(x)||!Number.isFinite(y))return null
   return j===2||j===3?x-y:y?100*(x-y)/Math.abs(y):null
 })))
 function single(r,k,i){
   const x=get(r,k,i),prev=dates[i].endsWith('03-31')?0:get(r,k,i+1)
   return Number.isFinite(x)&&Number.isFinite(prev)?x-prev:NaN
 }
 function margin(r,i){
   const sales=single(r,'OPERATEREVE',i)
   return sales>0?100*single(r,'PARENT_NETPROFIT',i)/sales:NaN
 }
 const pairs=rows.map(r=>[3,2,1,0].map(i=>margin(r,i)-margin(r,i+4))).filter(x=>x.every(Number.isFinite))
 const panel=rows.map(r=>[16,12,8,4,0].map(i=>get(r,'XSJLL',i))).filter(x=>x.every(Number.isFinite))
 const seq=[0,1,2,3].map(i=>med(pairs.map(x=>x[i])))
 const hist=[0,1,2,3,4].map(i=>med(panel.map(x=>x[i])))
 const min=Math.min(...hist),max=Math.max(...hist)
 const pos=max>min?Math.round(100*(hist[4]-min)/(max-min)):null
 const [,x,y,z]=seq,breadth=pairs.length>=5?Math.round(100*pairs.filter(t=>t[3]>0).length/pairs.length):null
 const floor=Math.max(5,rows.length/2)
 let status='待验证'
 if(pairs.length<floor||panel.length<floor||pos==null)status='样本不足'
 else if(pos>70)status=z<y&&z<0?'顶部预警':'高位观察'
 else if(x<y&&y<z&&z>0&&breadth>50)status=pos<=30?'低位回升':'中位改善'
 else if(pos<=30&&x<y&&Math.abs(z)<=0.2&&Math.abs(z-y)<=0.2)status='低位企稳'
 else if(z<0)status='盈利承压'
 return {status,pos,seq,hist,breadth,changes,total:rows.length,matched:pairs.length,historical:panel.length}
}
function sectors(market){
 const groups=new Map()
 for(const row of market.rows){
   const [parent,child]=String(row.sw||'').split('-')
   if(!parent||!child)continue
   for(const name of [parent,parent+'/'+child]){
     if(!groups.has(name))groups.set(name,[])
     groups.get(name).push(row)
   }
 }
 if([...groups.keys()].filter(k=>!k.includes('/')).length<31||groups.size<150)throw Error('行业覆盖不足')
 return [...groups].sort(([a],[b])=>a.localeCompare(b,'zh')).map(([name,a])=>({name,...metrics(a,market.period)}))
}
module.exports={sectors,metrics,reportPeriod}
