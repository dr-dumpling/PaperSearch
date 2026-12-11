"""No test stands in for ``time.sleep`` on every thread (2026-12-10, 12-11).

``time.sleep`` is every thread's: a stand-in patched for one test is the backend's own threads' too (the server's batch
thread, the watchdog), which then spin, count their sleeps as the test's, or die on a stand-in that raises. A stand-in
is made for the test's own thread (tests/thread_clock.py: ``SleepOnThisThread``, ``this_thread_only``). Read from the
tests' source: a ``patch``/``patch.object``/``monkeypatch.setattr`` of ``time.sleep`` given no stand-in of its own (a
MagicMock for every thread) or a lambda, and ``time.sleep = …``."""
import ast
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
FOLDERS = (ROOT / "school" / "tests", ROOT / "pro" / "school" / "tests")


def _sleep_of_time(target: ast.AST, name: ast.AST | None = None) -> bool:
    """``time`` or ``<module>.time`` with "sleep" (``name``), or the string "time.sleep"."""
    if isinstance(target, ast.Constant) and isinstance(target.value, str):
        return target.value == "time.sleep" or target.value.endswith(".time.sleep")
    is_time = (isinstance(target, ast.Name) and target.id == "time") or (
        isinstance(target, ast.Attribute) and target.attr == "time")
    return is_time and isinstance(name, ast.Constant) and name.value == "sleep"


def every_threads_stand_ins(source: str) -> list[int]:
    """Lines where ``time.sleep`` is stood in for on every thread."""
    found = []
    for node in ast.walk(ast.parse(source)):
        if isinstance(node, ast.Assign):
            if any(isinstance(t, ast.Attribute) and t.attr == "sleep" and isinstance(t.value, ast.Name)
                   and t.value.id == "time" for t in node.targets):
                found.append(node.lineno)
            continue
        if not isinstance(node, ast.Call):
            continue
        func = node.func
        name = func.attr if isinstance(func, ast.Attribute) else func.id if isinstance(func, ast.Name) else ""
        keywords = {k.arg for k in node.keywords}
        args = node.args
        if name == "patch" and args and _sleep_of_time(args[0]):
            stand_in = args[1] if len(args) > 1 else next((k.value for k in node.keywords if k.arg == "new"), None)
        elif name == "object" and len(args) >= 2 and _sleep_of_time(args[0], args[1]):
            stand_in = args[2] if len(args) > 2 else next((k.value for k in node.keywords if k.arg == "new"), None)
        elif name == "setattr" and len(args) >= 2 and (_sleep_of_time(args[0], args[1]) or _sleep_of_time(args[0])):
            stand_in = args[-1]
        else:
            continue
        # A MagicMock for every thread (no stand-in of its own, no side_effect made for the test's thread), or a lambda.
        if (stand_in is None and "side_effect" not in keywords) or isinstance(stand_in, ast.Lambda):
            found.append(node.lineno)
    return sorted(found)


class SleepStandIns(unittest.TestCase):
    def test_no_test_stands_in_for_every_threads_sleep(self):
        seen = {}
        for folder in FOLDERS:
            for path in sorted(folder.glob("test_*.py")):
                lines = every_threads_stand_ins(path.read_text(encoding="utf-8"))
                if lines:
                    seen[str(path.relative_to(ROOT))] = lines
        self.assertEqual(seen, {})

    def test_what_is_found(self):
        self.assertEqual(every_threads_stand_ins("\n".join([
            'patch("time.sleep")',  # 1: a MagicMock for every thread
            'patch.object(time, "sleep", new=SleepOnThisThread())',
            'monkeypatch.setattr(batch_session.time, "sleep", lambda _: None)',  # 3
            'monkeypatch.setattr(batch_session.time, "sleep", SleepOnThisThread())',
            'time.sleep = lambda _seconds: None',  # 5
            'patch.object(time, "sleep", fake_sleep)',
            "patch('time.sleep', side_effect=sleep)",
            'patch.object(publisher_batch.time, "sleep")',  # 8
        ])), [1, 3, 5, 8])


if __name__ == "__main__":
    unittest.main()
