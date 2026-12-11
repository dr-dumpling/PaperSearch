"""At most ``publisher_hourly_limit`` articles per publisher in each hour (rate_limit.py)."""
import json
import time
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

from paper_search_school.ui import progress_reporter
from paper_search_school.engine import rate_limit
from paper_search_school.engine import bridge


class HourlyLimitTests(unittest.TestCase):
    def setUp(self):
        rate_limit.ledger_path().unlink(missing_ok=True)
        self.addCleanup(rate_limit.ledger_path().unlink, missing_ok=True)

    def test_an_hour_starts_with_its_first_article_and_its_count_starts_again_after_it(self):
        """Counted over any 60 minutes, a full hour let one article on as each aged out,
        which read as stopping again and again (the user, 2026-11-13)."""
        for at in (1000, 1100, 1200):
            rate_limit.record("Elsevier", now=at)
        rate_limit.record("Wiley", now=1200)
        self.assertEqual(rate_limit.wait_seconds("Elsevier", 3, now=1300), 1000 + 3600 - 1300 + 1)
        self.assertEqual(rate_limit.wait_seconds("Elsevier", 4, now=1300), 0)
        self.assertEqual(rate_limit.wait_seconds("Wiley", 3, now=1300), 0)  # each publisher on its own
        self.assertEqual(rate_limit.wait_seconds("Elsevier", 0, now=1300), 0)  # 0 = no limit
        # The hour is over at 4600: the count starts again, with nothing of the last hour in it.
        self.assertEqual(rate_limit.wait_seconds("Elsevier", 3, now=4601), 0)
        for at in (4601, 4650):
            rate_limit.record("Elsevier", now=at)
        self.assertEqual(rate_limit.wait_seconds("Elsevier", 3, now=4700), 0)  # 2 of 3 in the new hour
        rate_limit.record("Elsevier", now=4700)
        self.assertEqual(rate_limit.wait_seconds("Elsevier", 3, now=4800), 4601 + 3600 - 4800 + 1)
        self.assertEqual(rate_limit._read_json(rate_limit.ledger_path()),
                         {"Elsevier": {"start": 4601, "count": 3}, "Wiley": {"start": 1200, "count": 1}})
        rate_limit.record("Elsevier", now=8300)  # hours over are dropped (Wiley's ended at 4800)
        self.assertEqual(rate_limit._read_json(rate_limit.ledger_path()), {"Elsevier": {"start": 8300, "count": 1}})

    def test_windows_opening_articles_at_once_stay_within_the_limit_together(self):
        """并行下载 (user, 2026-11-29): a publisher's windows together, never more than its limit, no count lost."""
        import threading

        opened, barrier = [], threading.Barrier(12)

        def window():
            barrier.wait()
            if rate_limit.take("Elsevier", 5, now=1000) == 0:
                opened.append(1)

        threads = [threading.Thread(target=window) for _ in range(12)]
        for thread in threads:
            thread.start()
        for thread in threads:
            thread.join()
        self.assertEqual(len(opened), 5)
        self.assertEqual(rate_limit._read_json(rate_limit.ledger_path()), {"Elsevier": {"start": 1000, "count": 5}})
        self.assertEqual(rate_limit.take("Elsevier", 5, now=1100), 1000 + 3600 - 1100 + 1)  # waits, nothing counted
        self.assertEqual(rate_limit.take("Elsevier", 0, now=1100), 0)  # 0 = no limit

    def test_a_ledger_of_the_times_opened_goes_on_as_an_hour_from_the_oldest(self):
        """Before 0.6.3 the ledger kept each article's time; an update in the middle of an
        hour goes on counting it."""
        rate_limit._write_json(rate_limit.ledger_path(), {"Elsevier": [100, 1000, 1100, 1200]})
        self.assertEqual(rate_limit.wait_seconds("Elsevier", 3, now=3900), 1000 + 3600 - 3900 + 1)
        rate_limit.record("Wiley", now=3900)
        self.assertEqual(rate_limit._read_json(rate_limit.ledger_path()),
                         {"Elsevier": {"start": 1000, "count": 3}, "Wiley": {"start": 3900, "count": 1}})

    def test_the_backend_answers_rate_limited_before_any_browser(self):
        profile = SimpleNamespace(name="Elsevier")
        config = {"publisher_institution_federation": "carsi", "publisher_hourly_limit": 2}

        def run():
            with patch.object(bridge, "_resolve_doi", return_value="https://www.sciencedirect.com/x"), \
                    patch.object(bridge, "_try_browser_batch_download", return_value=None) as browser:
                return bridge._try_builtin_institutional("10.1016/x", Path("/tmp/x.pdf"), config, profile), browser

        for _ in range(2):
            _, browser = run()
            browser.assert_called_once()
        result, browser = run()
        browser.assert_not_called()
        self.assertEqual((result["error_type"], result["publisher"], result["limit"]), ("rate_limited", "Elsevier", 2))
        self.assertTrue(3500 < result["retry_after_sec"] <= 3601)


class PausedArticleTests(unittest.TestCase):
    def test_a_paused_article_is_not_counted_and_the_window_stays_open(self):
        batch = progress_reporter.BatchContext.from_args("b-1", 3, 3, 2, 1, 1)
        with progress_reporter.tracked_download("10.1016/x", None, batch) as outcome:
            outcome["result"] = {"success": False, "error_type": "rate_limited"}
            outcome["paused"] = "Elsevier 一小时内已打开 100 篇（每小时上限），23:10 继续这一篇"
        state = progress_reporter.read_state()
        self.assertEqual((state["done"], state["failed"]), (2, 1))
        self.assertTrue(state["awaiting_next"])
        self.assertIn("23:10 继续", state["phase"])
        self.assertNotEqual(state.get("stage"), "failed")


class LimitChangedWhileWaitingTests(unittest.TestCase):
    """A limit raised in the settings window while a batch waits lets it go on at once (2026-11-19)."""

    def setUp(self):
        rate_limit.ledger_path().unlink(missing_ok=True)
        self.addCleanup(rate_limit.ledger_path().unlink, missing_ok=True)
        for _ in range(3):
            rate_limit.record("Elsevier")

    def wait(self, limit, publisher="Elsevier", now=True):
        from paper_search_school.entrypoints import server

        with patch.object(server, "load_config", return_value={"publisher_hourly_limit": limit,
                                                                "publisher_hourly_limit_now": now}):
            return json.loads(server.school_hourly_wait(publisher))

    def test_off_the_wait_goes_on_until_the_hour_is_over(self):
        # 马上生效 off (the default): a limit raised, or none, holds the article until its hour is over.
        for limit in (3, 500, 0):
            held = self.wait(limit, now=False)
            self.assertEqual(held["limit"], limit)
            self.assertTrue(3500 < held["wait_sec"] <= 3601)
        self.assertEqual(self.wait(500, "Wiley", now=False), {"wait_sec": 0, "limit": 500})

    def test_the_wait_follows_the_setting_as_it_is_now(self):
        held = self.wait(3)
        self.assertEqual(held["limit"], 3)
        self.assertTrue(3500 < held["wait_sec"] <= 3601)
        self.assertEqual(self.wait(500), {"wait_sec": 0, "limit": 500})
        self.assertEqual(self.wait(0), {"wait_sec": 0, "limit": 0})
        # A publisher with no hour running waits for nothing.
        self.assertEqual(self.wait(3, "Wiley"), {"wait_sec": 0, "limit": 3})

    def test_the_window_shows_a_changed_limit_still_reached(self):
        batch = progress_reporter.BatchContext.from_args("b-2", 3, 3, 2, 1, 1)
        until = time.time() + 1200
        phase = progress_reporter.hourly_phase("Elsevier", 4, until)
        with progress_reporter.tracked_download("10.1016/x", None, batch) as outcome:
            outcome["result"] = {"success": False, "error_type": "rate_limited"}
            outcome["paused"] = phase
            outcome["hourly_wait"] = {"publisher": "Elsevier", "limit": 4, "until": until, "phase": phase}
        # Lowered to 3: still reached, the window says 3.
        self.assertGreater(self.wait(3)["wait_sec"], 0)
        state = progress_reporter.read_state()
        self.assertEqual(state["hourly_wait"]["limit"], 3)
        self.assertIn("已打开 3 篇", state["phase"])
        self.assertEqual(state["phase"], state["hourly_wait"]["phase"])
        revision = state["revision"]
        # The same limit again: nothing rewritten.
        self.wait(3)
        self.assertEqual(progress_reporter.read_state()["revision"], revision)
        # Another publisher's hold is not this one's.
        self.assertFalse(progress_reporter.hourly_limit_now("Wiley", 2, until))


if __name__ == "__main__":
    unittest.main()
