(() => {
  const button = document.getElementById('improvingOpen')
  if (button.hidden) return
  const params = new URLSearchParams(location.search)
  const day = params.get('day')
  const file = /^\d{4}-\d\d-\d\d$/.test(day) ? day : 'improving'
  const dialog = document.createElement('dialog')
  dialog.id = 'improving'
  dialog.setAttribute('aria-labelledby','improvingTitle')
  dialog.innerHTML = `
    <header><div><h2 id="improvingTitle">改善行业</h2><small></small></div>
      <button class="source-link" type="button">关闭</button></header>
    <div class="im-controls">
      <select class="control" aria-label="股票范围"><option value="mine">我的股票池</option><option value="all">全市场</option></select>
      <select class="control" aria-label="所属行业"><option value="">全部相关行业</option></select>
      <select class="control" aria-label="改善范围"><option value="">全部信号</option><option value="改善">二级行业改善</option><option value="仅一级改善">仅一级改善</option><option value="企稳观察">企稳观察</option></select>
      <select class="control" aria-label="估值筛选"><option value="">全部估值</option><option value="discount">低估候选</option><option value="quality">低估且财务达标</option></select>
      <input class="control" aria-label="查找股票" placeholder="股票名称或代码">
    </div>
    <div class="im-status" role="status">正在读取日报…</div>
    <div class="im-list"></div>
    <footer>点击池名在新标签页定位个股，点击股票名查看行情。动态 PE、PB 低于行业中位数，滚动 PE 与 PB 历史分位均 ≤30% 才列为低估候选。<a target="_blank" rel="noopener">查看日报与口径 ↗</a></footer>`
  document.body.append(dialog)
  const [scope,sector,stage,filter]=dialog.querySelectorAll('select')
  const search=dialog.querySelector('input')
  const status=dialog.querySelector('.im-status')
  const list=dialog.querySelector('.im-list')
  const fmt=x=>x??'—'
  const pct=x=>x==null?'—':x+'%'
  function link(label,url){
    const a=document.createElement('a')
    a.textContent=label
    a.href=url
    a.target='_blank'
    a.rel='noopener'
    return a
  }
  function display({day,improvement}){
    if(!improvement)throw Error('当期暂无估值数据')
    const {stocks,pools,period}=improvement
    const names=new Map(pools.map(p=>[p.id,p.name]))
    dialog.querySelector('small').textContent=day+' 日报 · 财报截至 '+period+' · 名单按日报当日记录'
    dialog.querySelector('footer a').href='https://github.com/wanliyunyan/stock/blob/main/industry/'+day+'.md#改善行业与股票池'
    for(const p of pools)scope.add(new Option(p.name,p.id))
    for(const name of [...new Set(stocks.map(x=>x.industry))].sort((a,b)=>a.localeCompare(b,'zh')))sector.add(new Option(name,name))
    if(params.get('scope')==='all')scope.value='all'
    if(params.get('stage')==='improved')stage.value='改善'
    if(params.get('value')==='low')filter.value='discount'
    if(stocks.some(x=>x.industry===params.get('sector')))sector.value=params.get('sector')
    function draw(){
      const keyword=search.value.trim().toLowerCase()
      const items=stocks.filter(x=>(scope.value==='all'||(scope.value==='mine'?x.pools.length:x.pools.includes(scope.value)))&&
        (!sector.value||x.industry===sector.value)&&(!stage.value||x.stage===stage.value)&&
        (!filter.value||(x.discount&&(filter.value!=='quality'||x.quality)))&&
        (x.name+x.code).toLowerCase().includes(keyword))
      status.textContent=items.length+' 只股票　·　低估候选 '+items.filter(x=>x.discount).length+' 只　·　低估且财务达标 '+items.filter(x=>x.discount&&x.quality).length+' 只'
      list.replaceChildren()
      list.scrollTop=0
      if(!items.length){
        list.textContent='当前条件下没有股票。可切换到全市场或放宽筛选条件。'
        return
      }
      const table=document.createElement('table')
      const head=table.createTHead().insertRow()
      for(const label of ['股票','行业与信号','估值筛选','动态 PE / PB','历史分位 PE / PB','股息率','所属股票池']){
        const th=document.createElement('th')
        th.textContent=label
        head.append(th)
      }
      const body=table.createTBody()
      for(const x of items){
        const tr=body.insertRow()
        const code=x.code
        const exchange=/^[48]|^92/.test(code)?'bj':/^6/.test(code)?'sh':'sz'
        const first=tr.insertCell()
        first.append(link(x.name,'https://quote.eastmoney.com/'+exchange+code+'.html'),document.createElement('br'),code)
        const signal=x.stage==='仅一级改善'?'仅一级改善 · '+x.childStatus:x.signal
        const industry=tr.insertCell()
        industry.append(x.industry,document.createElement('br'),signal)
        industry.title=x.validation||''
        const result=tr.insertCell()
        result.textContent=x.discount?'低估候选':x.missing?'数据不足':'未达双低'
        if(x.discount)result.className='im-pass'
        if(x.quality)result.append(document.createElement('br'),'财务达标')
        tr.insertCell().textContent=fmt(x.pe)+' / '+fmt(x.pb)
        tr.insertCell().textContent=pct(x.peRank)+' / '+pct(x.pbRank)
        tr.insertCell().textContent=pct(x.div)
        const actions=tr.insertCell()
        for(const id of x.pools)actions.append(link(names.get(id),'?'+new URLSearchParams({pool:id,stock:code})))
        if(!x.pools.length)actions.textContent='池外'
      }
      list.append(table)
    }
    for(const control of [scope,sector,stage,filter,search])control.addEventListener('input',draw)
    draw()
  }
  let loaded=false
  async function open(){
    if(!dialog.open)dialog.showModal()
    if(loaded)return
    loaded=true
    try{
      const r=await fetch('industry/'+file+'.json',{cache:'no-store',signal:AbortSignal.timeout(15000)})
      if(!r.ok)throw Error('HTTP '+r.status)
      display(await r.json())
    }catch{
      loaded=false
      status.textContent='当期名单暂不可用，请稍后重试。'
      dialog.querySelector('footer a').href='https://github.com/wanliyunyan/stock/tree/main/industry'
    }
  }
  dialog.querySelector('button').onclick=()=>dialog.close()
  button.onclick=open
  if(location.hash==='#improving')open()
})()
