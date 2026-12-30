"""保存单个指数或主动 ETF 股票池。"""
import json
from datetime import datetime, timedelta, timezone
from pathlib import Path


DATA = Path(__file__).resolve().parents[1] / "data"


def beijing_today():
    return datetime.now(timezone(timedelta(hours=8))).date().isoformat()


def save_pool(pool_id, date, codes, *, holding_counts=None):
    path = DATA / f"{pool_id}.json"
    pool = json.loads(path.read_bytes())
    if pool["id"] != pool_id or not codes or len(set(codes)) != len(codes):
        raise ValueError(f"{pool_id} 名单校验失败")
    if date < pool["date"]:
        raise ValueError(f"拒绝用 {date} 覆盖 {pool['date']}")
    updated = {**pool, "date": date}
    if pool_id == "active-etf":
        if not holding_counts or set(holding_counts) != set(codes) or not all(
            type(n) is int and 1 <= n <= 18 for n in holding_counts.values()
        ):
            raise ValueError("主动 ETF 持有基金数校验失败")
        updated["holdingCounts"] = {code: holding_counts[code] for code in sorted(codes)}
    else:
        # 指数清单可能仍是上一交易日，单独记录本次成功核验的日期。
        updated["checkedOn"] = beijing_today()
    # 权重变化可能影响官方名单的排序，不因此改动股票代码顺序。
    if sorted(pool["codes"]) != sorted(codes):
        updated["codes"] = codes
    if updated == pool:
        return
    tmp = path.with_suffix(".json.tmp")
    tmp.write_bytes((json.dumps(updated, ensure_ascii=False, indent=2) + "\n").encode())
    tmp.replace(path)
