"""The tests' Chromes start without macOS's code-sign clone (tests/chrome_launch.py)."""
import os
import sys
import unittest

from paper_search_school.browser.chrome_switches import driver_disabled_features


@unittest.skipUnless(sys.platform == "darwin" and os.environ.get("SCHOOL_LOCAL_BROWSER_TEST") == "1",
                     "Chrome's code-sign clone is macOS's; local Chrome opt-in")
class AChromeTheTestsStart(unittest.TestCase):
    def test_has_the_clone_off_and_the_drivers_own_features_still_off(self):
        # Chrome's own account of the features its command line turned off (chrome://version's variations).
        from patchright.sync_api import sync_playwright

        with sync_playwright() as driver:
            browser = driver.chromium.launch(channel="chrome", headless=True, args=["--disable-features=Mine"])
            try:
                page = browser.new_page()
                page.goto("chrome://version/?show-variations-cmd")
                said = page.inner_text("body")
            finally:
                browser.close()
        # Its "Command-line variations" line, not the command line itself (which names the profile's folder).
        lines = [line for line in said.splitlines() if "--disable-features=" in line and "--user-data-dir" not in line]
        self.assertEqual(len(lines), 1, said[:2000])
        # The page quotes the list ("AimEnabled,…,msForceBrowserSignIn").
        turned_off = set(lines[0].rsplit("--disable-features=", 1)[1].split()[0].replace('"', "").split(","))
        self.assertIn("MacAppCodeSignClone", turned_off)
        self.assertIn("Mine", turned_off)
        self.assertLessEqual(set(driver_disabled_features()), turned_off)


if __name__ == "__main__":
    unittest.main()
