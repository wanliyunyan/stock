"""用沪深交易所同一交易日的 PCF 更新主动 ETF 股票名单和持有基金数。"""
from collections import Counter
from datetime import datetime
from stock_pool import save_pool
import re
import subprocess
import xml.etree.ElementTree as ET

SH = "581000 581010 581020 581030 581050 581060 581070 581080 581090".split()
SZ = "158900 158901 158902 158903 158905 158906 158907 158908 158909".split()


def download(url):
    referrer = "https://www.sse.com.cn/disclosure/fund/etflist/" if "query.sse.com.cn" in url else "https://www.szse.cn/"
    return subprocess.check_output(["curl", "-fsSL", "--retry", "2", "--max-time", "25", "-e", referrer, url])


def stocks(rows, expected):
    if len(rows) != expected or not rows:
        raise ValueError("清单行数不一致")
    result = set()
    for code, qty, cash in rows:
        if code == "159900":  # 深市申赎现金
            continue
        if not re.fullmatch(r"(?:00|30|60|68|92)\d{4}", code):
            raise ValueError(f"请核对非标准证券代码 {code}")
        if qty > 0 or cash > 0:
            result.add(code)
    if not result:
        raise ValueError("未找到股票")
    return result


def shanghai(fund):
    root = ET.fromstring(download("https://query.sse.com.cn/etfDownload/downloadETF2Bulletin.do?fundCode=" + fund))
    if root.findtext("FundInstrumentID") != fund:
        raise ValueError(f"{fund} 基金代码不一致")
    rows = [(r.findtext("InstrumentID"), int(r.findtext("Quantity")),
             float(r.findtext("SubstitutionCashAmount", "0"))) for r in root.iter("Component")]
    return root.findtext("TradingDay"), stocks(rows, int(root.findtext("RecordNumber")))


def shenzhen(fund, day, date):
    text = download(f"https://reportdocs.static.szse.cn/files/text/etf/ETF{fund}{day}.txt").decode("gbk")
    if not re.search(r"基金代码：\s*" + fund, text) or not re.search(r"\(\s*" + date + r"\s*\)", text):
        raise ValueError(f"{fund} 基金代码或日期不一致")
    expected = int(re.search(r"全部申购赎回组合证券只数：\s*(\d+)", text)[1])
    rows = []
    for line in text.splitlines():
        match = re.match(r"\s*(\d{6})\s+.+?\s+([\d,]+)\s+", line)
        if match:
            code, quantity = match.groups()
            cash = 0 if code == "159900" else max(float(v.replace(",", "")) for v in line.split()[-3:-1])
            rows.append((code, int(quantity.replace(",", "")), cash))
    return stocks(rows, expected)


def main():
    # stocks() 对单份清单去重，因此同一只基金对同一只股票只计一次。
    counts = Counter()
    day = None
    for fund in SH:
        current, members = shanghai(fund)
        if day and current != day:
            raise ValueError("沪市清单日期不一致")
        day = current
        counts.update(members)
    date = datetime.strptime(day, "%Y%m%d").date().isoformat()
    for fund in SZ:
        counts.update(shenzhen(fund, day, date))
    save_pool("active-etf", date, sorted(counts), holding_counts=counts)
    print(date, len(SH + SZ), "只主动 ETF，去重后", len(counts), "只股票")


if __name__ == "__main__":
    main()
