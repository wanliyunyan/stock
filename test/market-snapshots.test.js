const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const path = require("node:path");

const html = fs.readFileSync(path.join(__dirname, "..", "index.html"), "utf8");
const functions = html.match(/^      (?:async )?function \w+\([^\n]*\) \{[\s\S]*?^      \}/gm).join("\n");
const context = vm.createContext({ AbortSignal, console });
vm.runInContext(functions, context);
const at = time => Date.parse(time + ":00+08:00");

test("Beijing trading windows include the auction, exclude lunch and end at 15:00", () => {
  for (const [time, expected] of [
    ["09:14", "close/2026-12-29"], ["09:15", ""], ["11:29", ""],
    ["11:30", "noon/2026-12-30"], ["12:59", "noon/2026-12-30"],
    ["13:00", ""], ["14:59", ""], ["15:00", "close/2026-12-30"],
    ["23:59", "close/2026-12-30"]
  ]) assert.equal(context.marketWindow(at("2026-12-30T" + time)), expected, time);
  for (const time of ["2026-12-26T11:40", "2026-12-27T15:30", "2026-12-28T09:14"]) {
    assert.equal(context.marketWindow(at(time)), "close/2026-12-25");
  }
});

const index = { id: "932309", codes: ["000400"] };
const slot = "noon/2026-12-30";
const snapshot = {
  version: 1, session: "noon", snapshotAt: "2026-12-30 11:41:30", query: "000400;",
  indexCode: index.id, columns: [{ key: "NEWEST_PRICE" }],
  rows: [{ SECURITY_CODE: "000400", NEWEST_PRICE: "10", realtimeUpdatedAt: at("2026-12-30T11:30") / 1000 }],
  quoteStatus: { type: "live", updatedCount: 1, total: 1 }
};

test("snapshots reject stale quotes, partial lists, other queries and other sessions", () => {
  const valid = data => context.validMarketSnapshot(data, slot, snapshot.query, index);
  assert.equal(valid(snapshot), true);
  for (const patch of [
    { query: "changed" }, { indexCode: "other" }, { session: "close" },
    { snapshotAt: "2026-12-29 11:40:00" }, { rows: [] }, { refreshError: {} },
    { rows: [{ ...snapshot.rows[0], SECURITY_CODE: "000401" }] },
    { rows: [{ ...snapshot.rows[0], realtimeUpdatedAt: at("2026-12-30T11:29") / 1000 }] }
  ]) assert.equal(valid({ ...snapshot, ...patch }), false);
});

test("explicit missing prices retain the stock and cannot be counted as updated", () => {
  const pool = { ...index, codes: ["000400", "000401"] };
  const unpriced = { ...snapshot.rows[0], SECURITY_CODE: "000401", NEWEST_PRICE: "-", stalePriceKeys: ["NEWEST_PRICE"] };
  const data = { ...snapshot, query: "000400,000401;", rows: [...snapshot.rows, unpriced],
    quoteStatus: { type: "partial", total: 2, updatedCount: 1 } };
  assert.equal(context.validMarketSnapshot(data, slot, data.query, pool), true);
  data.quoteStatus.updatedCount = 2;
  assert.equal(context.validMarketSnapshot(data, slot, data.query, pool), false);
});

test("a matching static file bypasses stock, quote and benchmark requests", async () => {
  const requests = [];
  const app = vm.createContext({
    Date: class extends Date { static now() { return at("2026-12-30T12:00"); } },
    apiBaseUrl: "default", defaultApiBaseUrl: "default", location: { protocol: "https:" },
    fetch: async url => { requests.push(url); return { ok: true, json: async () => snapshot }; },
    AbortSignal, console, liveInFlight: false, livePending: false, liveRequestId: 0,
    activeSource: {}, preferDailyContract: true, snapshotRetryAt: 0
  });
  vm.runInContext(functions, app);
  Object.assign(app, {
    buildLiveQuery: () => snapshot.query, buildSupplementalMetricQueries: () => [],
    selectedIndex: () => index, markPreviousPriceData: value => value,
    applyData: value => { app.activeSource = value; },
    showRefreshFailure: error => { throw error; }
  });
  await app.refreshLiveData();
  assert.equal(app.activeSource, snapshot);
  assert.deepEqual(requests, ["snapshots/noon/932309.json?date=2026-12-30"]);
  app.apiBaseUrl = "custom";
  assert.equal(await app.readMarketSnapshot(snapshot.query), null);
  assert.equal(requests.length, 1);
});
