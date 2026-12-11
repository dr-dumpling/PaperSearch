"""Per-publisher adapters for the publisher browser driver.

The shared engine (``PublisherBatchDownloader``) owns navigation, waits for
human verification, the PDF capture channels and the run records. An adapter
answers only its publisher's questions: is this reader signed in, where is
the institution entry, which URL is the article PDF, which links are its
supplementary files. Every hook returns ``None`` for "no opinion", and the
engine then applies its generic behaviour, so publishers without an adapter
keep working unchanged.

Each publisher, and each platform shared by several publishers (``atypon``,
``silverchair``), has its own folder here: its rules in ``<name>/__init__.py``,
and one more module per site type when it has several (``elsevier/``,
``lww/``). ``base.py`` holds the shared base class and its defaults.

Adding a publisher: subclass :class:`PublisherAdapter` in ``<name>/__init__.py`` and
decorate it with :func:`register`. Every folder the package has is imported below, so an
edition without some publishers' folders loads the others as they are.
"""

from importlib import import_module
from pkgutil import iter_modules

from .base import PublisherAdapter, SupplementLink, adapter_class, adapter_for, register

# Each folder registers its adapters as it is imported (in the order of their names, as listed before 2026-12-10).
for _folder in iter_modules(__path__):
    if _folder.ispkg:
        import_module(f"{__name__}.{_folder.name}")
# A platform whose publishers have no profile: its rules are registered for the site's run-time profile.
from .platforms import jstage  # noqa: E402,F401

__all__ = ["PublisherAdapter", "SupplementLink", "adapter_class", "adapter_for", "register"]
