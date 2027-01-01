const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const root = path.resolve(__dirname, "..");

function snapshotSession(timestamp, cron) {
  const now = new Date(timestamp + 8 * 3600000);
  const minute = now.getUTCHours() * 60 + now.getUTCMinutes();
  const session = minute >= 900 ? "close" : minute >= 690 && minute < 780 ? "noon" : null;
  if (!session || now.getUTCDay() % 6 === 0) throw new Error("仅可在工作日午休或收盘后生成当日快照");
  if (cron) {
    const hour = cron.split(/\s+/)[1];
    const expected = { 11: "noon", 12: "noon", 15: "close" }[hour];
    if (expected !== session) throw new Error("调度延迟，已错过对应的休市时段");
  }
  return session;
}

function readExisting(file) {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch (error) {
    if (error.code === "ENOENT" || error instanceof SyntaxError) return null;
    throw error;
  }
}

async function isTradingDay(now) {
  const day = new Date(now + 8 * 3600000).toISOString().slice(0, 10);
  const response = await fetch("https://stock.88527712pan.workers.dev/api/trading-calendar", {
    redirect: "error", signal: AbortSignal.timeout(12000)
  });
  if (!response.ok) throw Error("交易日历暂不可用，保留原快照 HTTP " + response.status);
  const result = await response.json();
  if (result.day !== day || typeof result.trading !== "boolean") throw Error("交易日历日期或标记无效，保留原快照");
  return result.trading;
}

async function main() {
  const cron = process.env.SNAPSHOT_CRON;
  const now = Date.now();
  if (!await isTradingDay(now)) {
    console.log("- 交易所休市，跳过行情采集，保留上次快照");
    return;
  }
  const session = snapshotSession(now, cron);
  const slot = process.env.CHECK_SLOT;
  if (slot && slot !== new Date(now + 8 * 3600000).toISOString().slice(0, 10) + "/" + session) {
    throw new Error("拒绝过期或不匹配的休市检查");
  }
  const { chromium } = require("playwright-core");
  console.log(`- ${slot ? "Cloudflare 检查 " + slot : cron ? "定时检查 " + cron : "手动全量采集"} · 北京时间 · ${session === "noon" ? "午盘" : "收盘"}`);
  const dir = path.join(root, "snapshots", session);
  fs.mkdirSync(dir, { recursive: true });
  const browser = await chromium.launch({ channel: process.platform === "win32" ? "msedge" : "chrome" });
  const failures = [];
  try {
    const page = await browser.newPage();
    await page.addInitScript(() => { window.generateMarketSnapshots = true; });
    await page.goto(pathToFileURL(path.join(root, "index.html")).href);
    const ids = await page.evaluate(() => window.snapshotPools);
    for (const id of ids) {
      try {
        const file = id === "contract" ? "contract-daily" : id;
        const pool = JSON.parse(fs.readFileSync(path.join(root, "data", file + ".json"), "utf8"));
        const target = path.join(dir, id + ".json");
        const existing = cron || slot ? readExisting(target) : null;
        const data = await page.evaluate(args => window.buildMarketSnapshot(args), { id, pool, session, existing });
        if (data === null) {
          console.log(`- ${id} · 已完成，跳过 · ${existing.snapshotAt}`);
          continue;
        }
        fs.writeFileSync(target + ".tmp", JSON.stringify(data) + "\n");
        fs.renameSync(target + ".tmp", target);
        console.log(`- ${id} · ${data.rows.length} 只 · 行情 ${data.quoteTime} · 快照 ${data.snapshotAt}`);
      } catch (error) {
        failures.push(id);
        console.log(`- ${id} 保留原快照，${error.message.split("\n")[0]}`);
        if (error.message.includes("频率受限")) break;
      }
    }
  } finally {
    await browser.close();
  }
  if (failures.length) throw new Error("快照未全部完成：" + failures.join("、"));
}

module.exports = { snapshotSession, isTradingDay };

if (require.main === module) main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
