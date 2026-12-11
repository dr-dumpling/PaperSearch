"""Moved to ``entrypoints/cli.py``. This path stays for what starts it by name: ``python -m paper_search_school.cli``
(launchers and test tools written for earlier versions)."""
import sys

if __name__ == "__main__":
    import runpy

    runpy.run_module("paper_search_school.entrypoints.cli", run_name="__main__", alter_sys=True)
else:
    from .entrypoints import cli as _module

    sys.modules[__name__] = _module
