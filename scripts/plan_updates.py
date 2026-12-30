"""从 main 的已提交快照判断哪些股票池仍需更新。"""
import json
import os

from stock_pool import DATA, beijing_today
from update_indexes import SIZES


def plan(today, force=False, data=DATA):
    def snapshot(pool):
        try:
            value = json.loads((data / f"{pool}.json").read_bytes())
            return value if isinstance(value, dict) else {}
        except (FileNotFoundError, ValueError):
            return {}

    daily = snapshot("contract-daily")
    contract = force or not (
        daily.get("contractSample") is True
        and str(daily.get("screenedAt", "")).startswith(today + " ")
        and isinstance(daily.get("rows"), list)
    )
    # 早盘可能只能拿到旧申赎清单，后续时段继续检查。
    etf = force or snapshot("active-etf").get("date") != today
    indexes = [code for code in SIZES if force or snapshot(code).get("checkedOn") != today]
    return contract, etf, indexes


if __name__ == "__main__":
    today = beijing_today()
    slot = os.getenv("CHECK_SLOT")
    if slot and slot != today + "/morning":
        raise SystemExit("拒绝过期或不匹配的早间检查")
    contract, etf, indexes = plan(today, force=not slot and os.environ["GITHUB_EVENT_NAME"] == "workflow_dispatch")
    pending = contract or etf or bool(indexes)
    with open(os.environ["GITHUB_OUTPUT"], "a", encoding="utf-8") as output:
        print(f"contract={str(contract).lower()}", file=output)
        print(f"etf={str(etf).lower()}", file=output)
        print(f"indexes={' '.join(indexes)}", file=output)
        print(f"pending={str(pending).lower()}", file=output)
    pools = (["合同负债"] if contract else []) + (["主动 ETF"] if etf else []) + indexes
    with open(os.environ["GITHUB_STEP_SUMMARY"], "a", encoding="utf-8") as summary:
        print(f"北京时间 {today} 待更新股票池：{'、'.join(pools) or '无，全部已完成'}", file=summary)
