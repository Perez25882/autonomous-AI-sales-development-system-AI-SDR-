"""Turns fetched pages into observations. No model is involved.

Each observation quotes what was seen. Absence claims are limited to the pages
read, and carry lower confidence, because a page built by JavaScript can contain
things this reader cannot see.
"""

import re
from datetime import UTC, datetime
from urllib.parse import urljoin, urlsplit

from bs4 import BeautifulSoup

from .fetch import FetchError, Page

MAX_PAGES = 5
SLOW_MS = 4000
HEAVY_BYTES = 1_000_000
INTERESTING = {
    "contact": ("contact", "find-us", "get-in-touch"),
    "about": ("about", "who-we-are", "our-story"),
    "services": ("service", "product", "menu", "what-we-do", "pricing", "treatments", "rooms"),
    "booking": ("book", "appointment", "reserv", "schedule"),
}
BOOKING_HOSTS = ("calendly.com", "booksy.com", "fresha.com", "opentable.com", "setmore.com", "acuityscheduling.com")
ANALYTICS = ("googletagmanager.com", "google-analytics.com", "plausible.io", "matomo", "connect.facebook.net")
SOCIAL = ("facebook.com", "instagram.com", "x.com", "twitter.com", "tiktok.com", "youtube.com")
EMAIL = re.compile(r"^[^@\s,;:<>()\[\]\"']{1,64}@[a-z0-9.-]{1,253}\.[a-z]{2,24}$")


def squash(value: str, limit: int = 300) -> str:
    """Collapses whitespace and removes control and bidirectional characters."""
    clean = "".join(c for c in value if c.isprintable() or c.isspace())
    clean = re.sub(r"[\u202a-\u202e\u2066-\u2069\u200b-\u200f]", "", clean)
    clean = " ".join(clean.split())
    return clean if len(clean) <= limit else clean[: limit - 1].rstrip() + "…"


class Report:
    def __init__(self):
        self.evidence: list[dict] = []

    def add(self, kind, category, claim, excerpt, page, severity=0, confidence=0.9):
        self.evidence.append(
            {
                "kind": kind,
                "category": category,
                "claim": squash(claim, 500),
                "excerpt": squash(excerpt, 500) or "(empty)",
                "source_url": page.url,
                "severity": severity,
                "confidence": confidence,
                "retrieved_at": page.retrieved_at,
            }
        )


class Parsed:
    def __init__(self, page: Page):
        self.url, self.status, self.headers = page.url, page.status, page.headers
        self.size, self.elapsed_ms = len(page.body), page.elapsed_ms
        self.retrieved_at = datetime.now(UTC).isoformat()
        self.soup = BeautifulSoup(page.text, "html.parser")
        self.links = []
        for anchor in self.soup.find_all("a", href=True)[:500]:
            try:
                self.links.append((urljoin(self.url, anchor["href"].strip()), anchor.get_text(" ", strip=True)))
            except ValueError:
                continue
        self.scripts = [tag.get("src", "") for tag in self.soup.find_all("script")]
        for tag in self.soup(["script", "style", "noscript", "template", "svg"]):
            tag.decompose()
        self.text = self.soup.get_text(" ", strip=True)

    def meta(self, **attrs) -> str:
        tag = self.soup.find("meta", attrs=attrs)
        return (tag.get("content") or "").strip() if tag else ""


def choose_links(home: Parsed) -> list[str]:
    host = urlsplit(home.url).hostname
    chosen: dict[str, str] = {}
    for link, label in home.links:
        parts = urlsplit(link)
        if parts.scheme not in ("http", "https") or parts.hostname != host:
            continue
        haystack = f"{parts.path} {label}".lower()
        for topic, words in INTERESTING.items():
            if topic not in chosen and any(word in haystack for word in words):
                url = link.split("#")[0]
                if url.rstrip("/") != home.url.rstrip("/") and url not in chosen.values():
                    chosen[topic] = url
                break
    return list(chosen.values())[: MAX_PAGES - 1]


def research(url: str, fetcher) -> dict:
    """Reads a homepage and a few linked pages. Raises FetchError if the homepage fails."""
    first = fetcher.get(url)
    if first.status >= 400:
        raise FetchError(f"The website returned an error (HTTP {first.status})")
    if "html" not in first.headers.get("content-type", "text/html").lower():
        raise FetchError("The address did not return a web page")
    home = Parsed(first)
    pages, log = [home], [{"url": home.url, "status": home.status}]
    broken = []
    for link in choose_links(home):
        try:
            page = fetcher.get(link)
        except FetchError as error:
            log.append({"url": link, "failure": str(error)})
            continue
        log.append({"url": page.url, "status": page.status})
        if page.status in (404, 410):
            broken.append((link, page.status))
        elif page.status < 400 and "html" in page.headers.get("content-type", "").lower():
            pages.append(Parsed(page))

    report = Report()
    describe(report, home, pages)
    find_problems(report, home, pages, broken)
    return {
        "status": "partial" if any("failure" in entry for entry in log) else "complete",
        "final_url": home.url,
        "http_status": home.status,
        "pages": log,
        "retrieved_at": home.retrieved_at,
        "evidence": report.evidence,
        "contacts": find_contacts(pages),
    }


def describe(report: Report, home: Parsed, pages: list[Parsed]):
    title = home.soup.title.get_text(strip=True) if home.soup.title else ""
    if title:
        report.add("fact", "identity", f"The homepage title is “{squash(title, 200)}”", title, home, confidence=1)
    description = home.meta(name="description") or home.meta(property="og:description")
    if description:
        report.add("fact", "positioning", "The website describes the business in its own words", description, home)
    headings = [squash(tag.get_text(" ", strip=True), 120) for tag in home.soup.find_all(["h1", "h2"])[:12]]
    headings = [heading for heading in headings if heading]
    if headings:
        report.add(
            "fact", "services", "The homepage highlights these topics", " | ".join(headings), home, confidence=0.8
        )
    social = sorted(
        {
            urlsplit(link).hostname.removeprefix("www.")
            for page in pages
            for link, _ in page.links
            if (urlsplit(link).hostname or "").removeprefix("www.") in SOCIAL
        }
    )
    if social:
        report.add("fact", "online_presence", "The website links to social profiles", ", ".join(social), home)


def find_problems(report: Report, home: Parsed, pages: list[Parsed], broken: list):
    def problem(category, claim, excerpt, severity, confidence=0.9, page=home):
        report.add("problem", category, claim, excerpt, page, severity, confidence)

    if urlsplit(home.url).scheme == "http":
        problem("security", "The website opens without a secure (HTTPS) connection", f"Final address: {home.url}", 3, 1)
    elif "strict-transport-security" not in home.headers:
        problem(
            "security",
            "The website does not tell browsers to always use HTTPS",
            "No Strict-Transport-Security response header",
            1,
            1,
        )

    viewport = home.meta(name="viewport")
    if "width=device-width" not in viewport.replace(" ", ""):
        problem(
            "mobile",
            "The homepage is not set up to fit phone screens",
            f"Viewport setting: {viewport or 'none found'}",
            3,
            0.95,
        )

    title = home.soup.title.get_text(strip=True) if home.soup.title else ""
    if not title:
        problem("search_visibility", "The homepage has no title for search results", "No <title> text found", 2)
    if not home.meta(name="description"):
        problem(
            "search_visibility",
            "The homepage has no description for search results",
            "No meta description found",
            2,
            0.95,
        )
    if "noindex" in (home.meta(name="robots") + home.headers.get("x-robots-tag", "")).lower():
        problem("search_visibility", "The homepage asks search engines not to list it", "noindex directive", 3, 1)
    if not home.soup.find("h1"):
        problem("content", "The homepage has no main heading", "No <h1> element found", 1, 0.8)

    images = home.soup.find_all("img")
    missing = [image for image in images if image.get("alt") is None]
    if len(images) >= 3 and len(missing) / len(images) > 0.3:
        problem(
            "accessibility",
            f"{len(missing)} of {len(images)} homepage images have no text alternative",
            f"Example: {missing[0].get('src', 'image without src')}",
            2,
            0.95,
        )
    if not (home.soup.html and home.soup.html.get("lang")):
        problem("accessibility", "The homepage does not declare its language", "No lang attribute on <html>", 1, 1)

    if home.elapsed_ms > SLOW_MS:
        problem(
            "performance",
            f"The homepage took {home.elapsed_ms / 1000:.1f} seconds to download in one measurement",
            f"{home.elapsed_ms} ms, including redirects",
            2,
            0.5,
        )
    if home.size > HEAVY_BYTES:
        problem("performance", "The homepage document is unusually large", f"{home.size / 1e6:.1f} MB of HTML", 2)

    for link, status in broken:
        problem("maintenance", "A link on the homepage leads to a missing page", f"{link} returned HTTP {status}", 2, 1)
    years = [
        int(year) for year in re.findall(r"(?:©|\(c\)|copyright)\s*(?:20\d\d\s*[-–]\s*)?(20\d\d)", home.text, re.I)
    ]
    if years and max(years) <= datetime.now(UTC).year - 2:
        problem("maintenance", f"The copyright notice still says {max(years)}", f"© {max(years)}", 1, 0.9)

    # Absence checks cover only the pages read, so confidence is lower, and they
    # are skipped when the page has almost no text: it is probably rendered by
    # JavaScript, which this reader does not run.
    if len(home.text) < 200:
        return
    paths = ", ".join(urlsplit(page.url).path for page in pages)
    seen = f"Checked {len(pages)} page{'' if len(pages) == 1 else 's'}: {paths}"
    links = [link.lower() for page in pages for link, _ in page.links]
    embeds = [frame.get("src", "").lower() for page in pages for frame in page.soup.find_all("iframe")]
    sources = [script.lower() for page in pages for script in page.scripts]
    forms = [
        form
        for page in pages
        for form in page.soup.find_all("form")
        if form.find("textarea") or form.find("input", attrs={"type": "email"})
    ]
    words = " ".join(page.text.lower() for page in pages)
    has_contact = forms or any(link.startswith(("mailto:", "tel:")) or "wa.me/" in link for link in links)
    if not has_contact:
        problem("lead_capture", "No contact form, email link, or call link was found", seen, 3, 0.7)
    elif not forms:
        problem("lead_capture", "No enquiry form was found", seen, 1, 0.6)
    bookable = re.search(r"\b(appointments?|reservations?|bookings?|book (?:now|a|your|online))\b", words)
    booking = any(host in target for host in BOOKING_HOSTS for target in links + embeds + sources) or any(
        word in urlsplit(link).path for link in links for word in INTERESTING["booking"]
    )
    if bookable and not booking:
        problem(
            "booking",
            "The website mentions bookings, but no online booking was found",
            f"Mentions “{bookable.group(0)}”. {seen}",
            2,
            0.6,
        )
    if not any(name in source for name in ANALYTICS for source in sources):
        problem("analytics", "No common visitor analytics were found", seen, 1, 0.5)


def find_contacts(pages: list[Parsed]) -> list[dict]:
    """Business contact details the company links to on its own website."""
    found: dict[tuple, dict] = {}
    for page in pages:
        for link, _ in page.links:
            scheme, _, rest = link.partition(":")
            value = rest.split("?")[0].strip()
            if scheme == "mailto" and EMAIL.match(value.lower()):
                item = ("email", value.lower())
            elif scheme == "tel" and re.fullmatch(r"[+\d][\d\s().-]{5,20}", value):
                item = ("phone", value)
            else:
                continue
            found.setdefault(item, {"channel": item[0], "address": item[1], "source_url": page.url})
    return list(found.values())[:10]
