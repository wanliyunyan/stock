const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const page = fs.readFileSync(path.join(__dirname, "..", "index.html"), "utf8");

test("opening the HTML file defaults to Eastmoney while hosted pages use the Worker", () => {
  const defaultApiBaseUrl = "https://worker.example";
  const resolveApiBaseUrl = page.match(/function resolveApiBaseUrl\(\) \{[\s\S]*?\n      \}/)[0];
  const context = {
    defaultApiBaseUrl,
    URLSearchParams,
    location: { protocol: "file:", search: "" },
    normalizeApiBaseUrl: value => value,
    readStoredApiBaseUrl: () => ""
  };
  vm.runInNewContext(resolveApiBaseUrl, context);

  assert.equal(context.resolveApiBaseUrl(), "");
  context.location.search = "?api=https://custom.example";
  assert.equal(context.resolveApiBaseUrl(), "https://custom.example");
  context.location = { protocol: "https:", search: "" };
  assert.equal(context.resolveApiBaseUrl(), defaultApiBaseUrl);
});

test("the default Worker connection error accounts for an already enabled proxy", async () => {
  const apiBaseUrl = "https://worker.example";
  const networkError = new TypeError("Failed to fetch");
  const context = {
    apiBaseUrl,
    defaultApiBaseUrl: apiBaseUrl,
    fetch: async () => { throw networkError; }
  };
  const fetchStockApi = page.match(/async function fetchStockApi\(url, options\) \{[\s\S]*?\n      \}/)[0];
  vm.runInNewContext(fetchStockApi, context);

  await assert.rejects(context.fetchStockApi(`${apiBaseUrl}/api/stocks`, {}), error => {
    assert.match(error.message, /无法连接 Cloudflare 股票数据接口/);
    assert.match(error.message, /代理已开启/);
    assert.equal(error.cause, networkError);
    return true;
  });
});

test("page shows the contract liability hard requirement after the growth controls", () => {
  const qoqControlIndex = page.indexOf('id="qoqMaxInput"');
  const requirementIndex = page.indexOf('class="contract-hard-rule"');

  assert.ok(qoqControlIndex >= 0);
  assert.ok(requirementIndex > qoqControlIndex);
  assert.match(page.slice(requirementIndex), /当期合同负债须为近5期最大或第二大，且高于近5期平均值/);
});

test("page includes a visible visit count and loads it from the Worker", async () => {
  assert.match(page, /id="visitCount"/);
  const recordPageVisit = page.match(/async function recordPageVisit\(\) \{[\s\S]*?\n      \}/);
  assert.ok(recordPageVisit, "recordPageVisit should remain a named function");

  const visitCount = { textContent: "-" };
  const requests = [];
  const context = {
    apiBaseUrl: "https://worker.example",
    visitCount,
    stockApiUrl: pathName => `https://worker.example${pathName}`,
    fetchStockApi: async url => {
      requests.push(url);
      return { response: { ok: true }, responseText: JSON.stringify({ ok: true, count: 1234 }) };
    },
    parseJsonResponse: JSON.parse,
    cleanError: error => String(error),
    console
  };
  vm.createContext(context);
  vm.runInContext(`${recordPageVisit[0]}\nthis.runRecordPageVisit = recordPageVisit;`, context);

  await context.runRecordPageVisit();

  assert.deepEqual(requests, ["https://worker.example/api/visits"]);
  assert.equal(visitCount.textContent, "1,234");
});
