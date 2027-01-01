(() => {
  const byId = id => document.getElementById(id);
  const phone = matchMedia("(max-width: 720px)");
  const root = document.body;
  const cards = byId("phoneCards");
  const filter = byId("phoneFilter");
  const mode = byId("phoneMode");
  let redraw = () => {};
  function layout() {
    root.classList.toggle("phone", phone.matches);
    byId("phoneTools").hidden = !phone.matches;
    redraw();
  }
  phone.addEventListener("change", layout);
  layout();
  filter.onclick = () => {
    const open = root.classList.toggle("showFilters");
    filter.textContent = open ? "收起筛选" : "筛选";
    filter.setAttribute("aria-expanded", String(open));
  };
  mode.onclick = () => {
    const full = root.classList.toggle("fullTable");
    mode.textContent = full ? "股票卡片" : "完整表格";
    dispatchEvent(new Event("resize"));
  };
  byId("phoneRefresh").onclick = () => byId("refreshButton").click();
  const close = document.createElement("button");
  close.textContent = "关闭 K 线";
  close.className = "phoneClose";
  byId("chartPopover").prepend(close);
  const metrics = [
    ["DIVIDEND_NEWRATIO_HYY","股息率"],["ROE_WEIGHT","ROE"],
    ["PE_DYNAMIC","动态 PE"],["PB","市净率"]
  ];
  window.renderStockCards = (data, columns, format, chart, hide, number, percent) => {
    close.onclick = hide;
    redraw = () => {
      cards.replaceChildren();
      cards.hidden = !phone.matches || !data.length;
      root.classList.toggle("hasCards", !cards.hidden);
      if (cards.hidden) return;
      const fields = metrics.map(([key,label]) => [columns.find(c => c.key.startsWith(key)),label]);
      const price = columns.find(c => c.key === "NEWEST_PRICE");
      const count = document.createElement("div");
      count.textContent = "筛选结果 · " + data.length + " 只";
      cards.append(count);
      const fragment = document.createDocumentFragment();
      for (const row of data) {
        const item = document.createElement("article");
        const value = col => !col ? "—" : format(row[col.key],col,row) +
          (row.stalePriceKeys?.includes(col.key) ? "<small>未更新</small>" : "");
        item.innerHTML = '<div class="phoneHead"><strong></strong><span></span><b>' +
          value(price) + '</b><button>K 线</button></div><div class="metrics">' +
          fields.map(([col,label]) => '<div><small>' + label + '</small>' + value(col) + '</div>').join("") +
          '</div>';
        item.querySelector("strong").textContent = row.SECURITY_SHORT_NAME;
        const change = number(row.PCHG);
        if (Number.isFinite(change) && !row.stalePriceKeys?.includes("PCHG")) {
          const quote = item.querySelector("b");
          const tag = document.createElement("small");
          tag.textContent = percent(change);
          if (change) tag.style.color = quote.style.color = change > 0 ? "var(--red)" : "var(--green)";
          quote.append(tag);
        }
        item.querySelector(".phoneHead > span").textContent = row.SECURITY_CODE;
        item.dataset.stockCode = row.SECURITY_CODE;
        item.dataset.stockName = row.SECURITY_SHORT_NAME;
        item.querySelector("button").onclick = () => chart(item);
        fragment.append(item);
      }
      cards.append(fragment);
    };
    redraw();
  };
})();
