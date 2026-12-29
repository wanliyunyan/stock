"""保存单个指数或主动 ETF 股票池。"""
import json
from pathlib import Path


DATA = Path(__file__).resolve().parents[1] / "data"


def save_pool(pool_id, date, codes):
    path = DATA / f"{pool_id}.json"
    pool = json.loads(path.read_bytes())
    if pool["id"] != pool_id or not codes or len(set(codes)) != len(codes):
        raise ValueError(f"{pool_id} 名单校验失败")
    if date < pool["date"]:
        raise ValueError(f"拒绝用 {date} 覆盖 {pool['date']}")
    # 权重变化可能影响官方名单的排序，不因此改动股票代码顺序。
    if sorted(pool["codes"]) != sorted(codes):
        pool["codes"] = codes
    elif date == pool["date"]:
        return
    pool["date"] = date
    tmp = path.with_suffix(".json.tmp")
    tmp.write_bytes((json.dumps(pool, ensure_ascii=False, indent=2) + "\n").encode())
    tmp.replace(path)
