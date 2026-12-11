"""Moved to ``settings/config.py``. This path stays for what imports it by name: PaperSearch's installer runs
``from paper_search_school.config import load_config`` (src/management/school/installer.ts), in earlier versions too."""
import sys

from .settings import config as _module

sys.modules[__name__] = _module
