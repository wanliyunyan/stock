"""GitHub 原生定时任务只在主时间的十分钟窗口内接受首次触发。"""
from datetime import datetime, timedelta, timezone
import json
import os
import subprocess


def skip_reason(cron, run_id, runs, now):
    minute, hour = map(int, cron.split()[:2])
    start = now.replace(hour=hour, minute=minute, second=0, microsecond=0)
    current = next((run for run in runs if run["id"] == run_id), None)
    if not current:
        raise RuntimeError("未能核对当前运行记录")
    created = datetime.fromisoformat(current["created_at"].replace("Z", "+00:00"))
    if not start <= created < start + timedelta(minutes=10):
        return "定时触发迟到，已过本次检查窗口"
    if any(run["run_number"] < current["run_number"] and
           datetime.fromisoformat(run["created_at"].replace("Z", "+00:00")) >= start
           for run in runs):
        return "本时段已有运行记录，不重复执行"
    return ""


if __name__ == "__main__":
    cron = os.environ["STOCK_CRON"]
    workflow = "update-active-etf" if cron.split()[1] == "9" else "market-snapshots"
    url = f"repos/{os.environ['GITHUB_REPOSITORY']}/actions/workflows/{workflow}.yml/runs?branch=main&per_page=30"
    runs = json.loads(subprocess.check_output(["gh", "api", url]))["workflow_runs"]
    reason = skip_reason(cron, int(os.environ["GITHUB_RUN_ID"]), runs,
                         datetime.now(timezone(timedelta(hours=8))))
    if reason:
        with open(os.environ["GITHUB_OUTPUT"], "a", encoding="utf-8") as out:
            print("skip=true", file=out)
        with open(os.environ["GITHUB_STEP_SUMMARY"], "a", encoding="utf-8") as out:
            print(reason, file=out)
