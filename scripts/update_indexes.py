"""逐个核对中证、国证的官方成分股文件，失败的指数保留原快照。"""
from datetime import datetime
import re
import subprocess
import sys

from stock_pool import save_pool


SIZES = {
    "931052": 100, "931446": 100, "931526": 50, "932309": 50, "932315": 50,
    "932365": 100, "932366": 50, "932368": 50, "980081": 100, "980092": 100,
}


def download(code):
    if code.startswith("98"):
        url = f"https://www.cnindex.com.cn/sample-detail/download?indexcode={code}"
    else:
        url = f"https://oss-ch.csindex.com.cn/static/html/csindex/public/uploads/file/autofile/cons/{code}cons.xls"
    return subprocess.check_output(["curl", "-fsSL", "--retry", "2", "--max-time", "25", url], timeout=85)


def read_members(code, sheet):
    cni = code.startswith("98")
    if sheet.nrows != SIZES[code] + 1:
        raise ValueError("成分股数量不符")
    if cni:
        if not sheet.name.startswith(code + "_cons_"):
            raise ValueError("国证工作表代码不符")
    elif set(sheet.col_values(1, 1)) != {code}:
        raise ValueError("中证指数代码不符")
    days = set(sheet.col_values(0, 1))
    if len(days) != 1:
        raise ValueError("清单中有多个日期")
    date = datetime.strptime(days.pop(), "%Y-%m-%d" if cni else "%Y%m%d").date().isoformat()
    codes = sheet.col_values(1 if cni else 4, 1)
    if len(set(codes)) != SIZES[code] or not all(re.fullmatch(r"[0-9]{6}", c) for c in codes):
        raise ValueError("股票代码重复或格式错误")
    return date, codes


def update_indexes(codes=SIZES):
    import xlrd

    failed = []
    for code in codes:
        try:
            book = xlrd.open_workbook(file_contents=download(code))
            date, members = read_members(code, book.sheet_by_index(0))
            save_pool(code, date, members)
            print(f"- {code} · {date} · {len(members)} 只")
        except Exception as error:
            failed.append(code)
            print(f"- {code} 保留原名单，{error}")
    return failed


if __name__ == "__main__":
    failed = update_indexes(sys.argv[1:] or SIZES)
    if failed:
        raise SystemExit("未更新指数：" + ", ".join(failed))
