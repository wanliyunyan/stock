const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const page = fs.readFileSync(path.join(__dirname, "..", "index.html"), "utf8");
const functions = page.match(/^      (?:async )?function \w+\([^\n]*\) \{[\s\S]*?^      \}/gm).join("\n");
const constants = [
  "eastmoneyKlineApi", "klineFields1", "klineFields2", "chartPeriods", "realtimeQuoteKeys",
  "cashConversionKey", "reportMetricPrefixes", "valuationPercentilePrefixes", "dividendMetricPrefixes"
].map(name => page.match(new RegExp(`      const ${name} = [\\s\\S]*?;`))[0]).join("\n");

const fiveDays = { key: "INTERVAL_CHG{2026-12-03|2026-12-09|5|天}", unit: "%" };
const fourDays = { key: "INTERVAL_CHG{2026-12-03|2026-12-08|4|天}", unit: "%" };
const indexKlines = [
  ["2026-12-02", 4000], ["2026-12-03", 4040], ["2026-12-04", 3990],
  ["2026-12-07", 3980], ["2026-12-08", 3960], ["2026-12-09", 4040]
].map(([date, close]) => `${date},4000,${close},4050,3950`);

function createContext(options = {}) {
  const context = vm.createContext({
    activeSource: {}, sortState: {}, URLSearchParams, AbortController, AbortSignal,
    window: { setTimeout, clearTimeout }, console: { warn() {} }, ...options
  });
  vm.runInContext(`${constants}\n${functions}`, context);
  return context;
}

test("the nested intervals share one index request and include the first session's return", async () => {
  const requests = [];
  const context = createContext({ fetch: async url => {
    requests.push(new URL(url).searchParams);
    return { ok: true, text: async () => JSON.stringify({ rc: 0, data: { klines: indexKlines } }) };
  } });
  const returns = await context.loadShanghaiIndexReturns({ columns: [{ ...fiveDays, children: [fiveDays, fourDays] }] });

  assert.equal(requests.length, 1);
  assert.equal(requests[0].get("secid"), "1.000001");
  assert.equal(requests[0].get("klt"), "101");
  assert.equal(requests[0].get("fqt"), "0");
  assert.equal(requests[0].get("end"), "20261209");
  assert.equal(returns[fiveDays.key].toFixed(2), "1.00");
  assert.equal(returns[fourDays.key].toFixed(2), "-1.00");
});

test("the index comparison uses Tencent daily data when the Eastmoney connection drops", async () => {
  const requests = [];
  const context = createContext({ fetch: async url => {
    const request = new URL(url);
    requests.push(request);
    if (request.hostname === "push2his.eastmoney.com") throw new TypeError("Failed to fetch");
    const day = indexKlines.map(row => row.split(","));
    return { ok: true, json: async () => ({ code: 0, data: { sh000001: { day } } }) };
  } });
  const returns = await context.loadShanghaiIndexReturns({ columns: [fiveDays, fourDays] });

  assert.equal(requests.length, 2);
  assert.equal(requests[1].hostname, "web.ifzq.gtimg.cn");
  assert.equal(requests[1].searchParams.get("param"), "sh000001,day,,2026-12-09,6,qfq");
  assert.equal(returns[fiveDays.key].toFixed(2), "1.00");
  assert.equal(returns[fourDays.key].toFixed(2), "-1.00");
});

test("the header shows the index return and the cell shows the stock and their percentage-point difference", () => {
  const context = createContext({ activeSource: { shanghaiIndexReturns: { [fiveDays.key]: 1, [fourDays.key]: -1 } } });

  assert.match(context.renderHeaderCell(fiveDays, false, "title"), /近5日[\s\S]*上证 \+1\.00%/);
  assert.match(context.renderCell({ [fiveDays.key]: "0.50" }, fiveDays), /0\.50%<\/span>[\s\S]*interval-comparison value-down[^>]*>↓ 0\.50<\/span>/);
  assert.match(context.renderCell({ [fourDays.key]: "-0.50" }, fourDays), /-0\.50%<\/span>[\s\S]*interval-comparison value-up[^>]*>↑ 0\.50<\/span>/);
  assert.match(context.renderCell({ [fiveDays.key]: "1.00" }, fiveDays), /interval-comparison"[^>]*>0\.00<\/span>/);
});

test("each interval header averages valid returns from the displayed portfolio", () => {
  const context = createContext({
    activeSource: { shanghaiIndexReturns: { [fiveDays.key]: 1, [fourDays.key]: -1 } },
    displayGroups: [{ title: "近N日涨跌幅", children: [fiveDays, fourDays], childLabelMode: "title" }]
  });
  const displayedRows = [
    { [fiveDays.key]: "3.00%", [fourDays.key]: "-4.00%" },
    { [fiveDays.key]: 0 },
    { [fiveDays.key]: "-" }
  ];

  const header = context.renderHeader(displayedRows);
  assert.match(header, /近5日[^<]*<\/span>\s*<span[^>]*>上证 \+1\.00%<\/span>\s*<span[^>]*>组合 ↑ 0\.50<\/span>/);
  assert.match(header, /近4日[^<]*<\/span>\s*<span[^>]*>上证 -1\.00%<\/span>\s*<span[^>]*>组合 ↓ 3\.00<\/span>/);
  assert.doesNotMatch(header, />组合均值/);
  assert.match(context.renderHeader(displayedRows.slice(1)), />组合 ↓ 1\.00<\/span>/);
  assert.match(context.renderHeader([{ [fiveDays.key]: 1 }]), />组合 0\.00<\/span>/);
  assert.match(context.renderHeader([]), /上证 \+1\.00%<\/span>\s*<span[^>]*>组合 —<\/span>/);
  context.activeSource.shanghaiIndexReturns = {};
  assert.match(context.renderHeader(displayedRows), /上证 —<\/span>\s*<span[^>]*>组合 —<\/span>/);
});

test("missing index quotes or stock returns leave the comparison unavailable", async () => {
  const context = createContext({ fetch: async () => { throw new Error("offline"); } });
  context.activeSource.shanghaiIndexReturns = await context.loadShanghaiIndexReturns({ columns: [fiveDays] });

  assert.match(context.renderHeaderCell(fiveDays, false, "title"), /上证 —/);
  assert.match(context.renderCell({ [fiveDays.key]: "2.00" }, fiveDays), /2\.00%<\/span>[\s\S]*interval-comparison"[^>]*>—<\/span>/);
  context.activeSource.shanghaiIndexReturns[fiveDays.key] = 1;
  assert.match(context.renderCell({ [fiveDays.key]: "-" }, fiveDays), /interval-comparison"[^>]*>—<\/span>/);
});
