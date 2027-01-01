const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const page = fs.readFileSync(path.join(__dirname, "..", "index.html"), "utf8");
const refreshLiveData = page.match(/async function refreshLiveData\(\) \{[\s\S]*?\n      \}\n\n      function showRefreshFailure/);

test("local filter note tells users to refresh realtime quotes manually", () => {
  assert.match(page, /修改条件后，请手动点击刷新以获取筛选结果的最新行情/);
});

test("loading locks filter controls across pool switches and unlocks on success or failure", () => {
  const filterControls = [{ value: "5" }, { value: "reported" }, {}, {}];
  const refreshButton = filterControls[2];
  const context = vm.createContext({ filterControls, refreshButton });
  const lock = page.match(/function setFilterLoading\(loading\) \{[\s\S]*?\n      \}/)[0];
  vm.runInContext(lock, context);
  assert.match(page, /setFilterLoading\(dataStatus.type === "loading"\)/);
  for (const status of ["loading", "loading", "live", "loading", "error"]) {
    const loading = status === "loading";
    context.setFilterLoading(loading);
    assert.ok(filterControls.every(control => control.disabled === loading));
    assert.equal(refreshButton.textContent, loading ? "刷新中" : "刷新");
    assert.equal(filterControls[0].value, "5");
  }
});

test("the complete pool receives quotes before financial filters run", () => {
  assert.ok(refreshLiveData, "refreshLiveData should remain a named function");
  const source = refreshLiveData[0];

  assert.doesNotMatch(source, /getFilteredRowsForSource\(liveSource\)/);
  assert.match(source, /const quoteRows = liveSource.rows/);
  assert.match(source, /loadQuotes\(quoteRows\)/);
  assert.doesNotMatch(source, /const previousQuotes = loadQuotes\(activeSource\)/);
  assert.doesNotMatch(source, /fetchLiveSource\(query, supplementalQueries, isCurrent, loadQuotes\)/);
});

test("refresh includes stocks outside the previous price thresholds", async () => {
  assert.ok(refreshLiveData, "refreshLiveData should remain a named function");
  const allRows = [
    { SECURITY_CODE: "000001", MARKET_NUM: "0", selected: false },
    { SECURITY_CODE: "000002", MARKET_NUM: "0", selected: true },
    { SECURITY_CODE: "600001", MARKET_NUM: "1", selected: false }
  ];
  const quoteRequests = [];
  const context = {
    liveInFlight: false,
    preferDailyContract: false,
    isExchangeClosedDay: () => false,
    livePending: false,
    liveRequestId: 0,
    activeSource: { query: "old", rows: [] },
    dataStatus: { type: "loading", error: "" },
    refreshButton: { disabled: false, textContent: "刷新" },
    buildLiveQuery: () => "query",
    buildSupplementalMetricQueries: () => [],
    markPreviousPriceData: source => source,
    fetchLiveSource: async () => ({ query: "query", rows: allRows }),
    getFilteredRowsForSource: source => source.rows.filter(row => row.selected),
    uniqueSecurities: sourceRows => sourceRows.map(row => ({
      code: row.SECURITY_CODE,
      market: row.MARKET_NUM
    })),
    fetchRealtimeQuotes: async sourceRows => {
      quoteRequests.push(sourceRows.map(row => row.SECURITY_CODE));
      return { rows: [], errors: [] };
    },
    loadShanghaiIndexReturns: async () => ({ example: 1 }),
    mergeRealtimeQuoteData: source => source,
    applyData: source => { context.activeSource = source; },
    showRefreshFailure: error => { throw error; },
    cleanError: error => String(error),
    console
  };
  vm.createContext(context);
  vm.runInContext(`${refreshLiveData[0].replace(/\n\n      function showRefreshFailure$/, "")}\nthis.runRefresh = refreshLiveData;`, context);

  await context.runRefresh();

  assert.deepEqual(quoteRequests, [["000001", "000002", "600001"]]);
  assert.equal(context.activeSource.shanghaiIndexReturns.example, 1);
});
