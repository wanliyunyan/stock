const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const path = require("node:path");
const { snapshotSession } = require("../scripts/update_snapshots.cjs");

const html = fs.readFileSync(path.join(__dirname, "..", "index.html"), "utf8");
const functions = html.match(/^      (?:async )?function \w+\([^\n]*\) \{[\s\S]*?^      \}/gm).join("\n");
const context = vm.createContext({ AbortSignal, console });
vm.runInContext(functions, context);
const at = time => Date.parse(time + ":00+08:00");

test("both workflows use Beijing time and late lunch runs never overwrite closing data", () => {
  function schedule(name) {
    const yaml = fs.readFileSync(path.join(__dirname, "..", ".github", "workflows", name + ".yml"), "utf8");
    const entries = [...yaml.matchAll(/- cron: '([^']+)'\s+timezone: 'Asia\/Shanghai'/g)];
    assert.equal(entries.length, (yaml.match(/- cron:/g) || []).length);
    return entries.map(entry => entry[1]);
  }
  assert.deepEqual(schedule("update-active-etf"), ["0 9 * * *"]);
  const slots = schedule("market-snapshots");
  assert.deepEqual(slots, ["30 11 * * 1-5", "0 15 * * 1-5"]);
  for (const cron of slots) {
    const [minute, hour] = cron.split(" ");
    const time = at(`2026-12-30T${hour}:${minute.padStart(2, "0")}`);
    assert.equal(snapshotSession(time, cron), context.marketWindow(time).split("/")[0]);
    if (hour !== "15") assert.throws(() => snapshotSession(at("2026-12-30T15:01"), cron));
  }
  assert.throws(() => snapshotSession(at("2026-12-30T13:00"), slots[0]));
  assert.throws(() => snapshotSession(at("2026-12-26T15:12"), slots[1]));
  assert.equal(snapshotSession(at("2026-12-30T15:01"), ""), "close");
});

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

test("only a complete snapshot for the scheduled session and current pool is skipped", () => {
  const done = (data, selected = index) => context.completedSnapshot(data, slot, snapshot.query, selected, selected);
  assert.equal(done(snapshot), true);
  assert.equal(done(null), false);
  assert.equal(done({ ...snapshot, rows: [null] }), false);
  assert.equal(done({ ...snapshot, snapshotAt: "2026-12-29 11:45:00" }), false);
  assert.equal(done(snapshot, { ...index, codes: ["000401"] }), false);
  assert.equal(done({ ...snapshot, session: "close" }), false);
});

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

test("weekend first load and manual refresh use the last saved close even after a Friday holiday", async () => {
  for (const time of ["2027-01-02T00:00", "2027-01-03T23:59"]) {
    const requests = [];
    const app = vm.createContext({
      Date: class extends Date { static now() { return at(time); } },
      AbortSignal, console, location: {protocol:"https:"}, apiBaseUrl:"custom", defaultApiBaseUrl:"default",
      liveInFlight:false, livePending:false, liveRequestId:0, activeSource:{}, snapshotRetryAt:0
    });
    vm.runInContext(functions,app);
    const saved = {...snapshot, session:"close", snapshotAt:"2026-12-31 15:05:00",
      rows:[{...snapshot.rows[0],realtimeUpdatedAt:at("2026-12-31T15:00")/1000}]};
    Object.assign(app,{
      fetch:async url=>{requests.push(url);return {ok:true,json:async()=>saved};},
      selectedIndex:()=>({...index,codes:["000401"]}), buildLiveQuery:()=>"000401;",
      buildSupplementalMetricQueries:()=>[],markPreviousPriceData:v=>v,
      applyData:v=>{app.activeSource=v;},showRefreshFailure:e=>{throw e;},
      fetchLiveSource:()=>assert.fail("unexpected real-time query")
    });
    for (const prefer of [true,false]) {
      app.preferDailyContract=prefer;
      await app.refreshLiveData();
      assert.equal(app.activeSource,saved);
    }
    assert.deepEqual(requests,Array(2).fill("snapshots/close/932309.json?date=2027-01-01"));
    for (const response of [{ok:false},{ok:true,json:async()=>({...saved,indexCode:"wrong"})},
      {ok:true,json:async()=>({...saved,snapshotAt:"2027-01-04 15:03:00"})}]) {
      app.fetch=async()=>response;
      await assert.rejects(app.refreshLiveData(),/休市日未找到/);
    }
  }
});

test("holiday, long break and trading windows use the exchange calendar",()=>{
  const app=vm.createContext({});
  vm.runInContext(functions,app);
  app.marketWindow.calendar={day:"2027-02-08",trading:false,previous:"2027-02-04"};
  assert.equal(app.marketWindow(at("2027-02-08T10:30")),"close/2027-02-04");
  app.marketWindow.calendar={day:"2027-02-15",trading:true,previous:"2027-02-04"};
  for(const [time,expected] of [["09:14","close/2027-02-04"],["09:15",""],["11:30","noon/2027-02-15"],["13:00",""],["15:00","close/2027-02-15"]]){
    assert.equal(app.marketWindow(at("2027-02-15T"+time)),expected);
  }
});

test("snapshot job skips holidays and rejects a stale calendar",async t=>{
  const {isTradingDay}=require("../scripts/update_snapshots.cjs");
  t.mock.method(globalThis,"fetch",async()=>Response.json({day:"2027-01-01",trading:false}));
  assert.equal(await isTradingDay(at("2027-01-01T11:30")),false);
  await assert.rejects(isTradingDay(at("2027-01-04T11:30")),/交易日历/);
});

test("daily browser calendar survives a refresh, rolls at Beijing midnight",async()=>{
  let now=at("2027-01-01T08:20"),requests=0;
  const storage=new Map();
  function page(){
    const app=vm.createContext({Date:class extends Date{static now(){return now}},
      localStorage:{getItem:k=>storage.get(k),setItem:(k,v)=>storage.set(k,v)},AbortSignal,defaultApiBaseUrl:"test",
      fetch:async()=>{requests++;return Response.json({day:new Date(now+28800000).toISOString().slice(0,10),previous:"2026-12-31",trading:false})}});
    vm.runInContext(functions,app);
    return app;
  }
  await page().syncCalendar();
  now=at("2027-01-01T23:59");
  const app=page();
  await app.syncCalendar();
  assert.equal(requests,1);
  now=at("2027-01-02T00:00");
  await app.syncCalendar();
  assert.equal(requests,2);
});
