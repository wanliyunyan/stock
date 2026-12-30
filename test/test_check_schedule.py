from datetime import datetime
from pathlib import Path
import sys
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
from check_schedule import skip_reason


class ScheduleTest(unittest.TestCase):
    def test_native_first_duplicate_and_too_late(self):
        now = datetime.fromisoformat("2026-12-30T15:30:00+08:00")
        cron = "0 15 * * 1-5"
        current = dict(id=2, run_number=2, created_at="2026-12-30T07:00:02Z")
        earlier = dict(id=1, run_number=1, created_at="2026-12-30T03:32:00Z")
        runs = [earlier, current]
        self.assertFalse(skip_reason(cron, 2, runs, now))
        earlier["created_at"] = "2026-12-30T07:00:00Z"
        self.assertTrue(skip_reason(cron, 2, runs, now))
        current["created_at"] = "2026-12-30T07:10:00Z"
        self.assertTrue(skip_reason(cron, 2, [current], now))
