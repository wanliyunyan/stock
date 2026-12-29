// 在浏览器中复用页面的默认值、报告期和财务筛选规则。
const { chromium } = require("playwright-core");
const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

async function main() {
  const root = path.resolve(__dirname, "..");
  const browser = await chromium.launch({ channel: process.platform === "win32" ? "msedge" : "chrome" });
  try {
    const page = await browser.newPage();
    await page.addInitScript(() => { window.generateDailyContract = true; });
    await page.goto(pathToFileURL(path.join(root, "index.html")).href);
    const result = await page.evaluate(() => window.dailyContractResult);
    if (!result?.screenedAt) throw new Error("未生成合同负债预筛结果");
    const output = path.join(root, "data", "contract-daily.json");
    fs.writeFileSync(output + ".tmp", JSON.stringify(result) + "\n");
    fs.renameSync(output + ".tmp", output);
    console.log(`北京时间 ${result.screenedAt}，东财返回 ${result.total} 只，按合同负债选出 ${result.rows.length} 只样本。`);
  } finally {
    await browser.close();
  }
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
