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
  return new Function("fetch", `${executable}; return { worker, VisitorCounter };`)(fetch);
}

test("Cloudflare runs research once and checks three market slots ten minutes later", async () => {
  const config = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "wrangler.jsonc"), "utf8"));
  const slots = config.triggers.crons.flatMap(cron => {
    const [minutes, hour, , , days] = cron.split(" ");
    return minutes.split(",").map(m => [Number(hour) + 8, Number(m), days]);
  });
  assert.deepEqual(slots, [[8,10,"*"],[16,0,"*"],[9,0,"*"],[9,10,"*"],[11,30,"1-5"],[11,40,"1-5"],
    [15,0,"1-5"],[15,10,"1-5"]]);
  const calls = [];
  const {worker} = loadWorker(async (url, options) => {
    assert.equal(options.headers.Authorization, "Bearer test-only");
    assert.equal(options.redirect, "manual");
    if (!options.method) return Response.json({workflow_runs: []});
    calls.push([url, JSON.parse(options.body)]);
    return Response.json({workflow_run_id: 123});
  });
  for (const [hour, minute] of slots) {
    await worker.scheduled({scheduledTime: Date.UTC(2026,11,30,hour-8,minute)}, {STOCK_ACTIONS_TOKEN:"test-only"});
    const name = [8,16].includes(hour) ? "daily-ai" : hour < 10 ? "update-active-etf" : "market-snapshots";
    const session = hour === 8 ? "resume" : hour === 16 ? "review" : hour < 10 ? "morning" : hour < 13 ? "noon" : "close";
    assert.deepEqual(calls.pop(), [
      "https://api.github.com/repos/wanliyunyan/stock/actions/workflows/" + name + ".yml/dispatches",
      {ref:"main", inputs:{check_slot:"2026-12-30/" + session}}
    ]);
  }
});

test("no public dispatch, no weekend snapshot, no parallel dispatch and no silent auth failures", async () => {
  let checks = 0;
  const {worker} = loadWorker(async (url, options) => {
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

test("GPT-OSS classifies sectors and selects stocks, without leaking non-message output",async ()=>{
  const {worker}=loadWorker();
  const env={REVIEW_KEY:"local",VISIT_COUNTER:{getByName:()=>({reserveReview:async()=>true})},
    AI:{run:async(model,options)=>{
      assert.equal(model,"@cf/openai/gpt-oss-120b");
      assert.ok(options.input);
      assert.equal(options.reasoning.effort,"high");
      return {output:[{type:"other"},{type:"message",content:[{type:"output_text",text:"test-result"}]}]};
    }}};
  for(const [route,row] of [["industry-cycle",["电力",...Array(39).fill(1)]],
    ["dividend-selection",["600000","银行",...Array(24).fill(1)]]]){
    const url="https://local/internal/"+route;
    assert.equal((await worker.fetch(new Request(url),env)).status,403);
    const res=await worker.fetch(new Request(url,{method:"POST",headers:{Authorization:"Bearer local"},body:JSON.stringify([row])}),env);
    assert.equal((await res.json()).text,"test-result");
  }
});
