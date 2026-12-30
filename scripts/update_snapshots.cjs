const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const { chromium } = require("playwright-core");

const root = path.resolve(__dirname, "..");

async function main() {
  const now = new Date(Date.now() + 8 * 3600000);
  const minute = now.getUTCHours() * 60 + now.getUTCMinutes();
  const session = minute >= 900 ? "close" : minute >= 690 && minute < 780 ? "noon" : null;
  if (!session || now.getUTCDay() % 6 === 0) throw new Error("仅可在工作日午休或收盘后生成当日快照");
  const expected = process.env.EXPECTED_SESSION;
  if (expected && expected !== session) throw new Error("调度延迟，已错过对应的休市时段");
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
        const data = await page.evaluate(args => window.buildMarketSnapshot(args), { id, pool, session });
        const target = path.join(dir, id + ".json");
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

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
