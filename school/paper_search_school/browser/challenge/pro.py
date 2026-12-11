"""Versioned optional Pro strategies, loaded through the existing Pro access boundary."""
import logging
from ...schools import school_login

log = logging.getLogger(__name__)
API = 1


def verification():
    """None preserves the public behavior when Pro is absent or incompatible."""
    try:
        module = school_login.module()
        extension = getattr(module, "verification_api", None)
        if extension is None:
            return None
        if (getattr(extension, "API", None) != API
                or not callable(getattr(extension, "read_code", None))
                or not isinstance(getattr(extension, "HANDLERS", None), dict)):
            log.warning("PaperSearch Pro verification interface is incompatible; using public handlers")
            return None
        return extension
    except Exception as exc:
        log.warning("PaperSearch Pro verification did not load (%s); using public handlers", type(exc).__name__)
        return None
