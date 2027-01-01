const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

function loadWorker(fetch = globalThis.fetch) {
  const source = fs.readFileSync(path.join(__dirname, "..", "worker.js"), "utf8");
  const executable = source
    .replace('import { DurableObject } from "cloudflare:workers";', "class DurableObject { constructor(ctx, env) { this.ctx = ctx; this.env = env; } }")
    .replace("export class VisitorCounter", "class VisitorCounter")
    .replace("export default", "const worker =");
  return new Function("fetch", `${executable}; return { worker, VisitorCounter, exchangeCalendar };`)(fetch);
}

test("Beijing calendar and stock tasks stay scheduled while afternoon AI is paused", async () => {
  const config = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "wrangler.jsonc"), "utf8"));
  const slots = config.triggers.crons.flatMap(cron => {
    const [minutes, hour, , , days] = cron.split(" ");
    return minutes.split(",").map(m => [Number(hour) + 8, Number(m), days]);
  });
  assert.deepEqual(slots, [[8,0,"*"],[8,10,"*"],[9,0,"*"],[9,10,"*"],[11,30,"1-5"],[11,40,"1-5"],
    [15,0,"1-5"],[15,10,"1-5"]]);
  const calls = [];
  const {worker} = loadWorker(async (url, options) => {
    if (url.startsWith("https://www.sse.com.cn/")) return new Response('var systemDate_global="2026-12-30";var whetherTradeDate_global=true;var lastTradeDate_global="2026-12-29";');
    assert.equal(options.headers.Authorization, "Bearer test-only");
    assert.equal(options.redirect, "manual");
    if (!options.method) return Response.json({workflow_runs: []});
    calls.push([url, JSON.parse(options.body)]);
    return Response.json({workflow_run_id: 123});
  });
  // Keep exercising the dormant dispatch handler without registering its cron.
  for (const [hour, minute] of [...slots,[16,0],[16,10]]) {
    await worker.scheduled({scheduledTime: Date.UTC(2026,11,30,hour-8,minute)}, {STOCK_ACTIONS_TOKEN:"test-only"});
    if(hour===8){assert.equal(calls.length,0);continue}
    const name = hour === 16 ? "industry" : hour < 10 ? "update-active-etf" : "market-snapshots";
    const session = hour === 16 ? "industry" : hour < 10 ? "morning" : hour < 13 ? "noon" : "close";
    assert.deepEqual(calls.pop(), [
      "https://api.github.com/repos/wanliyunyan/stock/actions/workflows/" + name + ".yml/dispatches",
      {ref:"main", inputs:{check_slot:"2026-12-30/" + session}}
    ]);
  }
});

test("no public dispatch, no weekend snapshot, no parallel dispatch and no silent auth failures", async () => {
  let checks = 0;
  const {worker} = loadWorker(async (url, options) => {
    if (url.startsWith("https://www.sse.com.cn/")) return new Response('var systemDate_global="2026-12-30";var whetherTradeDate_global=true;var lastTradeDate_global="2026-12-29";');
    assert.equal(options.method, undefined);
    checks++;
    return Response.json({workflow_runs:[{status:"queued"}]});
  });
  const env = {STOCK_ACTIONS_TOKEN:"test-only"};
  const event = {scheduledTime: Date.UTC(2026,11,30,7,10)};
  assert.equal((await worker.fetch(new Request("https://example.org/api/dispatch",{method:"POST"}),env)).status,404);
  await worker.scheduled({scheduledTime:Date.UTC(2026,11,26,7,10)},env);
  await worker.scheduled({scheduledTime:Date.UTC(2026,11,30,7,17)},env);
  await assert.rejects(worker.scheduled(event,{}), /Missing/);
  assert.equal(checks,0);
  await worker.scheduled(event,env);
  assert.equal(checks,1);
  const denied=loadWorker(async()=>new Response("denied",{status:403}));
  await assert.rejects(denied.worker.scheduled(event,env), /HTTP 403/);
  const redirected=loadWorker(async()=>new Response(null,{status:302,headers:{Location:"https://example.org/"}}));
  await assert.rejects(redirected.worker.scheduled(event,env), /HTTP 302/);
});

test("ten minute check ignores lunch records but never retries a failed or cancelled close", async () => {
  for (const conclusion of ["success", "failure", "cancelled"]) {
    let sent = 0;
    let created_at = "2026-12-30T03:31:00Z";
    const {worker} = loadWorker(async (url, options) => {
      if (options.method === "POST") { sent++; return Response.json({workflow_run_id:123}); }
      return Response.json({workflow_runs:[{status:"completed", created_at, conclusion}]});
    });
    const event = {scheduledTime: Date.UTC(2026,11,30,7,10)};
    const env = {STOCK_ACTIONS_TOKEN:"test-only"};
    await worker.scheduled(event,env);
    assert.equal(sent,1);
    created_at = "2026-12-30T07:00:00Z";
    await worker.scheduled(event,env);
    assert.equal(sent,1);
  }
});

test("visit endpoint increments through the Durable Object namespace", async () => {
  const { worker } = loadWorker();
  let requestedName = "";
  const counter = {
    getByName(name) {
      requestedName = name;
      return { increment: async () => 8 };
    }
  };

  const response = await worker.fetch(
    new Request("https://worker.example/api/visits"),
    { VISIT_COUNTER: counter }
  );

  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { ok: true, count: 8 });
  assert.equal(requestedName, "site");
});

test("Durable Object counter persists and increments its value", async () => {
  const { VisitorCounter } = loadWorker();
  let storedValue = 7;
  const counter = new VisitorCounter({
    storage: {
      async get(key) {
        assert.equal(key, "count");
        return storedValue;
      },
      async put(key, value) {
        assert.equal(key, "count");
        storedValue = value;
      }
    }
  }, {});

  assert.equal(await counter.increment(), 8);
  assert.equal(storedValue, 8);
});

test("visit endpoint reports a configuration error when the Durable Object binding is missing", async () => {
  const { worker } = loadWorker();

  const response = await worker.fetch(new Request("https://worker.example/api/visits"), {});

  assert.equal(response.status, 503);
  assert.deepEqual(await response.json(), {
    ok: false,
    error: "Visit counter is not configured"
  });
});

test("industry endpoint authenticates, bounds the model request and exposes only the final text",async()=>{
  const {worker}=loadWorker()
  const env={INDUSTRY_KEY:'test',AI:{async run(model,options){
    assert.equal(model,'@cf/openai/gpt-oss-120b')
    assert.equal(options.reasoning.effort,'high')
    return {output:[{type:'message',content:[{type:'output_text',text:'1|不足|样本不足|订单'}]}],usage:{neurons:100}}
  }}}
  const call=(key,limit)=>worker.fetch(new Request('https://example.org/internal/industry',{
    method:'POST',headers:{Authorization:'Bearer '+key},body:JSON.stringify({rows:['1 电子'],limit})}),env)
  assert.equal((await call('invalid',2000)).status,403)
  assert.equal((await call('test',20000)).status,400)
  assert.deepEqual(await (await call('test',2000)).json(),{text:'1|不足|样本不足|订单',neurons:100})
})
test("industry quota and transient rate limit are distinct",async()=>{
  const {worker}=loadWorker()
  for (const [message,expected] of [['4006: daily free allocation','Daily allocation exhausted'],['429 rate limit','Inference unavailable']]){
    const env={INDUSTRY_KEY:'test',AI:{async run(){throw Error(message)}}}
    const res=await worker.fetch(new Request('https://example.org/internal/industry',{
      method:'POST',headers:{Authorization:'Bearer test'},body:JSON.stringify({rows:['1 电子'],limit:2000})}),env)
    assert.equal(res.status,429)
    assert.equal(await res.text(),expected)
  }
})

test("SSE weekday holiday prevents price dispatch and never receives GitHub credentials", async () => {
  const {worker}=loadWorker(async (url,options)=>{
    assert.ok(url.includes("sse.com.cn/"));
    assert.equal(options.headers,undefined);
    return new Response('var systemDate_global = "2027-01-01";var whetherTradeDate_global = false;var lastTradeDate_global = "2026-12-31";');
  });
  for(const hour of [3,7]) await worker.scheduled({scheduledTime:Date.UTC(2027,0,1,hour,hour===3?30:0)},{STOCK_ACTIONS_TOKEN:"private"});
});

test("stale SSE response uses SZSE and finds the previous trading day across New Year",async()=>{
  const {exchangeCalendar}=loadWorker(async url=>{
    if(url.includes("sse.com.cn/"))return new Response('var systemDate_global="2026-12-31";var whetherTradeDate_global=true;var lastTradeDate_global="2026-12-30";');
    const month=new URL(url).searchParams.get("month");
    return Response.json({data:Array.from({length:31},(_,i)=>({jyrq:month+"-"+String(i+1).padStart(2,"0"),jybz:month==="2027-01"&&i<3?"0":"1"}))});
  });
  assert.deepEqual(await exchangeCalendar("2027-01-04"),{day:"2027-01-04",previous:"2026-12-31",trading:true,source:"SZSE"});
});

test("08:00 preloads once, 08:10 and later readers share the persisted exchange day", async () => {
  let lookups=0;
  const {worker, VisitorCounter}=loadWorker(async () => {
    lookups++;
    return new Response('var systemDate_global="2027-01-01";var whetherTradeDate_global=false;var lastTradeDate_global="2026-12-31";');
  });
  const db=new Map();
  const ctx={storage:{get:key=>db.get(key),put:(key,data)=>db.set(key,data)}};
  let instance=new VisitorCounter(ctx,{});
  const env={VISIT_COUNTER:{getByName(name){assert.equal(name,"exchange-calendar");return instance;}}};
  await Promise.all([0,0].map(min=>worker.scheduled({scheduledTime:Date.UTC(2027,0,1,0,min)},env)));
  assert.equal(db.get("calendar").trading,false);
  instance=new VisitorCounter(ctx,{});
  await worker.scheduled({scheduledTime:Date.UTC(2027,0,1,0,10)},env);
  await worker.scheduled({scheduledTime:Date.UTC(2027,0,1,3,30)},{...env,STOCK_ACTIONS_TOKEN:"test"});
  assert.equal(lookups,1);
});

test("failed calendar lookup stays retryable",async()=>{
  let ready=false;
  const {worker,VisitorCounter}=loadWorker(async()=>ready
    ? new Response('var systemDate_global="2027-01-04";var whetherTradeDate_global=true;var lastTradeDate_global="2026-12-31";')
    : new Response("unavailable",{status:503}));
  const db=new Map();
  const instance=new VisitorCounter({storage:{get:k=>db.get(k),put:(k,v)=>db.set(k,v)}},{});
  const env={VISIT_COUNTER:{getByName:()=>instance}};
  await assert.rejects(worker.scheduled({scheduledTime:Date.UTC(2027,0,4,0)},env));
  assert.equal(db.size,0);
  ready=true;
  await worker.scheduled({scheduledTime:Date.UTC(2027,0,4,0,10)},env);
  assert.equal(db.get("calendar").trading,true);
});
