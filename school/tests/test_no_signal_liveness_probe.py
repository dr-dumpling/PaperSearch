"""No liveness check sends a signal on Windows.

``os.kill(pid, 0)`` only asks whether a process exists on macOS and Linux. On Windows signal 0 is
``CTRL_C_EVENT``: the call is a Ctrl+C to the console group, which stopped the test run there (the
browser preview's owner check, and the profile-owner check on a SingletonLock link pointing at the
pytest-xdist controller) and would stop a download sharing that console. Liveness goes through
``progress_reporter._pid_alive``, which uses ``os.kill`` only off Windows.
"""
import ast
from pathlib import Path

PACKAGE = Path(__file__).resolve().parents[1] / "paper_search_school"
ALLOWED = {
    # The shared probe: os.kill(pid, 0) under ``os.name != "nt"``, OpenProcess on Windows.
    ("ui/progress_reporter.py", "_pid_alive"),
    # The browser profile's owner: os.kill(pid, 0) after an ``os.name == "nt"`` branch to the shared probe.
    ("browser/profiles.py", "_pid_alive"),
}


def _signal_zero_calls():
    for path in sorted(PACKAGE.rglob("*.py")):
        tree = ast.parse(path.read_text(encoding="utf-8"))
        for function in [n for n in ast.walk(tree) if isinstance(n, (ast.FunctionDef, ast.AsyncFunctionDef))]:
            for call in ast.walk(function):
                if (isinstance(call, ast.Call) and isinstance(call.func, ast.Attribute) and call.func.attr == "kill"
                        and isinstance(call.func.value, ast.Name) and call.func.value.id == "os"
                        and len(call.args) == 2 and isinstance(call.args[1], ast.Constant) and call.args[1].value == 0):
                    yield path.relative_to(PACKAGE).as_posix(), function.name, call.lineno


def test_only_the_guarded_probes_call_os_kill_with_signal_zero():
    found = {(file, function) for file, function, _ in _signal_zero_calls()}
    assert found <= ALLOWED, sorted(found - ALLOWED)
    assert ("ui/progress_reporter.py", "_pid_alive") in found
