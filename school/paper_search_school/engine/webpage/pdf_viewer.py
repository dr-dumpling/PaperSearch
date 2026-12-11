"""Reading a PDF from the browser's own PDF viewer (``d.webpage.pdf_viewer``): whether the tab shows the viewer,
whether its PDF may be this article's, and reading the loaded document out of it, in pieces when it is large.

Part of the web page (plan §5.4, layer 1): it reads the page and asks the article whether a PDF is this one
(``article.pdf``); it never waits for the user."""

from __future__ import annotations

import base64
import time
from pathlib import Path
from typing import Any

from ..batch_common import MIN_PDF_BYTES, POLL_MS, DownloadResult


class PdfViewer:
    """Reading a PDF from the browser's PDF viewer (see the module)."""

    def __init__(self, article: Any, webpage: Any) -> None:
        self.article = article
        self.webpage = webpage

    @property
    def adapter(self) -> Any:
        """The current article's adapter (the one Places asks the downloader for)."""
        return self.article.places.adapter

    @staticmethod
    def is_chromium(page: Any) -> bool:
        browser = getattr(getattr(page, "context", None), "browser", None)
        return browser is not None and getattr(browser.browser_type, "name", "") == "chromium"

    def viewer_pdf_for_record(self, tab: Any, doi: str, *,
                               article_pdf_urls: frozenset[str] | None = None) -> bytes | None:
        """The PDF a Firefox tab shows in PDF.js, when it may belong to this article
        (at the capture's bound citation PDF, ``article_pdf_urls``, when it has one)."""
        url = str(getattr(tab, "url", "") or "")
        article_options = {"article_pdf_urls": article_pdf_urls} if article_pdf_urls is not None else {}
        if self.article.pdf.uses_article_pdf_validation() and not self.article.pdf.article_pdf_url_matches(url, doi, **article_options):
            return None
        if not self.pdf_viewer_present(tab):
            return None
        body = self.capture_loaded_pdf_viewer(tab, url)
        return body if body and self.article.pdf.accept_pdf_body(body, url) else None

    @staticmethod
    def pdf_viewer_present(page: Any) -> bool:
        """The page is Firefox's own PDF.js viewer showing a PDF document.

        A publisher's HTML reader built on PDF.js (Wiley's ePDF) has a
        ``PDFViewerApplication`` too, but no PDF document to read here.
        """
        try:
            return bool(page.evaluate("""() => { try { const w = window.wrappedJSObject || window;
                const doc = w.document;
                const uri = String((doc && doc.documentURI) || "");
                return !!w.PDFViewerApplication && (uri.startsWith("resource://pdf.js/")
                    || String((doc && doc.contentType) || "") === "application/pdf");
                } catch (_) { return false; } }"""))
        except Exception:
            return False

    def native_viewer_pdf_allowed(
        self, pdf_url: str, *, doi: str = "", rejected_urls: set[str] | None = None,
        article_pdf_urls: frozenset[str] | None = None,
    ) -> bool:
        """Whether a PDF shown at ``pdf_url`` may be read from the viewer: with
        article validation, only at a URL that names this article."""
        article_options = {"article_pdf_urls": article_pdf_urls} if article_pdf_urls is not None else {}
        return not self.article.pdf.uses_article_pdf_validation() or bool(
            doi and self.article.pdf.article_pdf_url_matches(pdf_url, doi, **article_options)
            and pdf_url not in (rejected_urls or ()))

    def capture_native_viewer_pdf(
        self, page: Any, pdf_url: str, result: DownloadResult, *,
        doi: str = "", rejected_urls: set[str] | None = None,
        article_pdf_urls: frozenset[str] | None = None,
    ) -> tuple[bytes | None, str]:
        """Read the PDF from Firefox's built-in viewer after navigating to ``pdf_url``.

        Firefox can evict the navigation response body once PDF.js renders it,
        so ``response.body()`` fails although the document is on screen. The
        viewer is polled until its document is fully loaded (bounded by the PDF
        timeout). A document read and judged by its text (kept as the fallback,
        or another article's) ends the wait: read again it says the same.
        Chromium pages have no ``PDFViewerApplication`` and return after one probe.
        """
        if not self.native_viewer_pdf_allowed(
                pdf_url, doi=doi, rejected_urls=rejected_urls, article_pdf_urls=article_pdf_urls):
            return None, pdf_url
        started = time.time()
        deadline = started + min(60.0, max(10.0, self.article.settings.pdf_timeout_ms / 1000))
        while time.time() < deadline:
            is_viewer = self.pdf_viewer_present(page)
            if not is_viewer and time.time() - started > 5:
                return None, pdf_url
            if is_viewer:
                body = self.capture_loaded_pdf_viewer(page, pdf_url)
                self.article.paper.capture.last_identity = None
                if body and self.article.pdf.accept_pdf_body(body, pdf_url):
                    self.article.events.event(result, "pdf_native_viewer_captured", f"{len(body)} bytes")
                    self.article.events.note_wait(result, "the PDF viewer", started, "pdf read")
                    return body, pdf_url
                if body and self.article.paper.capture.last_identity:
                    # A correction notice printing its own DOI and the corrected
                    # article's was read again for 60 s (NEJM Evidence, 2026-11-03).
                    self.article.events.note_wait(result, "the PDF viewer", started, "pdf read, not settled by its text")
                    return None, pdf_url
            page.wait_for_timeout(2 * POLL_MS)
        self.article.events.note_wait(result, "the PDF viewer", started, "no readable PDF in its time")
        return None, pdf_url

    def capture_loaded_pdf_viewer(self, page: Any, source_url: str, *,
                                   output: Path | None = None, max_bytes: int | None = None) -> bytes | Path | None:
        """Read a PDF already loaded by Firefox's native PDF.js viewer.

        The viewer runs in a privileged native realm.  Accessing its
        ``PDFViewerApplication`` through the automation realm can produce
        Xray wrappers, so the script uses ``wrappedJSObject`` and native
        ``Blob``/``FileReader`` constructors.  An initialized but idle viewer
        is started once per source URL; a marker on the native window prevents
        repeated ``app.open`` calls while the document loads.
        """
        script = r"""
        async ({sourceUrl, maxBytes}) => {
            try {
                const nativeWindow = window.wrappedJSObject || window;
                const nativeLocation = String(nativeWindow.location?.href || "");
                const nativeDocument = nativeWindow.document;
                const documentUri = String(nativeDocument?.documentURI || "");
                const app = nativeWindow.PDFViewerApplication;
                // Older builds expose the resource:// viewer shell; Firefox 156
                // keeps the https PDF URL on a document whose
                // contentType is application/pdf.
                const isNativePdfViewer = nativeLocation.startsWith("resource://pdf.js/")
                    || documentUri.startsWith("resource://pdf.js/")
                    || (!!app && String(nativeDocument?.contentType || "") === "application/pdf");
                if (!isNativePdfViewer || !app) return null;
                // In some Firefox builds location.href is the signed source
                // URL; in others it is the resource:// viewer shell.  Prefer
                // the former and otherwise use the URL supplied by Python.
                const target = /^https?:/i.test(nativeLocation)
                    ? nativeLocation : String(sourceUrl || "");
                const attempts = nativeWindow.__schoolPdfViewerOpenAttempts
                    || (nativeWindow.__schoolPdfViewerOpenAttempts = Object.create(null));

                if (!app.pdfDocument && !app.pdfLoadingTask && app.initialized === true
                    && /^https?:/i.test(target) && !attempts[target]) {
                    attempts[target] = true;
                    try {
                        const args = nativeWindow.JSON.parse(
                            nativeWindow.JSON.stringify({url: target})
                        );
                        app.open(args);
                    } catch (_) {
                        // Keep the marker: a failed initialization must not be
                        // retried on every polling tick.
                    }
                    return null;
                }

                if (!app.pdfDocument || typeof app.pdfDocument.getData !== "function") {
                    return null;
                }
                if (maxBytes) {
                    const info = await app.pdfDocument.getDownloadInfo();
                    if (info.length > maxBytes) return {oversized: info.length};
                }
                const data = await app.pdfDocument.getData();
                if (maxBytes && data.byteLength > maxBytes) return {oversized: data.byteLength};
                // Crossing the Xray/automation boundary with one large Blob
                // causes a large transient allocation. Keep the native bytes
                // here and transfer at most 1 MiB per bridge call instead.
                if (data.byteLength > 1024 * 1024) {
                    const token = String(Date.now()) + ":" + String(Math.random());
                    nativeWindow.__schoolPdfTransfer = {token, data};
                    return {transfer: token, size: data.byteLength};
                }
                // The viewer's own Blob cannot iterate an array handed over the
                // Xray boundary (Firefox 156: "Permission denied to access
                // property Symbol.iterator"); this realm's constructors can.
                let blob;
                try {
                    blob = new Blob([data], {type: "application/pdf"});
                } catch (_) {
                    blob = new nativeWindow.Blob([data], {type: "application/pdf"});
                }
                return await new Promise((resolve) => {
                    const reader = new FileReader();
                    reader.onload = () => resolve(reader.result);
                    reader.onerror = () => resolve(null);
                    reader.readAsDataURL(blob);
                });
            } catch (_) {
                return null;
            }
        }
        """
        try:
            encoded = page.evaluate(script, {"sourceUrl": source_url, "maxBytes": max_bytes})
        except Exception:
            return None
        if isinstance(encoded, dict) and "oversized" in encoded:
            from ..supplement_transfer import SupplementTooLarge
            raise SupplementTooLarge(encoded["oversized"])
        if isinstance(encoded, dict) and isinstance(encoded.get("transfer"), str):
            return self._read_viewer_chunks(page, encoded["transfer"], encoded.get("size"), output=output)
        if not isinstance(encoded, str) or not encoded.startswith("data:"):
            return None
        try:
            _, payload = encoded.split(",", 1)
            body = base64.b64decode(payload, validate=True)
        except (ValueError, TypeError):
            return None
        if len(body) > MIN_PDF_BYTES and body.startswith(b"%PDF-"):
            if output is not None:
                output.write_bytes(body)
                return output
            return body
        return None

    @staticmethod
    def _read_viewer_chunks(page: Any, token: str, size: Any, *, output: Path | None = None) -> bytes | Path | None:
        """Bound bridge/Blob allocations while preserving exact bytes and cleanup."""
        read_chunk = r"""async ({token, offset, length}) => {
            try {
                const w = window.wrappedJSObject || window;
                const transfer = w.__schoolPdfTransfer;
                if (!transfer || transfer.token !== token) return null;
                const part = transfer.data.subarray(offset, offset + length);
                let blob;
                try { blob = new Blob([part], {type: "application/pdf"}); }
                catch (_) { blob = new w.Blob([part], {type: "application/pdf"}); }
                return await new Promise(resolve => {
                    const reader = new FileReader();
                    reader.onload = () => resolve(reader.result);
                    reader.onerror = () => resolve(null);
                    reader.readAsDataURL(blob);
                });
            } catch (_) { return null; }
        }"""
        body = bytearray()
        sink = None
        complete = False
        try:
            if type(size) is not int or size <= MIN_PDF_BYTES:
                return None
            if output is not None:
                sink = output.open("wb")
            for offset in range(0, size, 1024 * 1024):
                length = min(1024 * 1024, size - offset)
                encoded = page.evaluate(read_chunk, {"token": token, "offset": offset, "length": length})
                if not isinstance(encoded, str) or not encoded.startswith("data:"):
                    return None
                part = base64.b64decode(encoded.split(",", 1)[1], validate=True)
                if len(part) != length or (offset == 0 and not part.startswith(b"%PDF-")):
                    return None
                if sink is not None:
                    sink.write(part)
                else:
                    body.extend(part)
            complete = True
            if output is not None:
                return output
            return bytes(body) if body.startswith(b"%PDF-") else None
        except Exception:
            if output is not None:
                raise
            return None
        finally:
            if sink is not None:
                sink.close()
            if output is not None and not complete:
                output.unlink(missing_ok=True)
            try:
                page.evaluate("""token => { const w = window.wrappedJSObject || window;
                    if (w.__schoolPdfTransfer?.token === token) delete w.__schoolPdfTransfer; }""", token)
            except Exception:
                pass  # Navigation/closing already discarded the old viewer realm.
