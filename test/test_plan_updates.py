import json
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import stock_pool
from plan_updates import plan, SIZES


class UpdatePlanTest(unittest.TestCase):
    today = "2026-12-30"

    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.data = Path(temp.name)
        self.write("contract-daily", contractSample=True, screenedAt=self.today + " 08:54:00", rows=[])
        self.write("active-etf", date=self.today)
        for code in SIZES:
            self.write(code, date="2026-12-29", checkedOn=self.today)

    def write(self, pool, **fields):
        (self.data / f"{pool}.json").write_text(json.dumps(fields), encoding="utf-8")

    def test_missed_run_or_manual_refresh(self):
        all_pools = (True, True, list(SIZES))
        self.assertEqual(plan("2026-12-31", data=self.data), all_pools)
        self.assertEqual(plan(self.today, force=True, data=self.data), all_pools)

    def test_complete(self):
        self.assertEqual(plan(self.today, data=self.data), (False, False, []))

    def test_old_etf_only(self):
        self.write("active-etf", date="2026-12-29")
        self.assertEqual(plan(self.today, data=self.data), (False, True, []))

    def test_missing_contract(self):
        (self.data / "contract-daily.json").unlink()
        self.assertEqual(plan(self.today, data=self.data), (True, False, []))

    def test_index_retry_records_check_even_when_members_unchanged(self):
        code = "932309"
        members = [f"{i:06d}" for i in range(SIZES[code])]
        self.write(code, id=code, date="2026-12-29", codes=members)
        self.assertEqual(plan(self.today, data=self.data), (False, False, [code]))
        with patch.object(stock_pool, "DATA", self.data), patch.object(stock_pool, "beijing_today", return_value=self.today):
            with self.assertRaises(ValueError):
                stock_pool.save_pool(code, "2026-12-28", members)
            self.assertEqual(plan(self.today, data=self.data), (False, False, [code]))
            stock_pool.save_pool(code, "2026-12-29", members)
        self.assertEqual(plan(self.today, data=self.data), (False, False, []))
