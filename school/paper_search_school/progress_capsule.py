"""Moved to ``ui/progress_capsule.py``. This path stays for what starts it by name: an earlier version's backend
still running when this one was installed starts the window as ``python -m paper_search_school.progress_capsule``."""
import sys

if __name__ == "__main__":
    import runpy

    runpy.run_module("paper_search_school.ui.progress_capsule", run_name="__main__", alter_sys=True)
else:
    from .ui import progress_capsule as _module

    sys.modules[__name__] = _module
