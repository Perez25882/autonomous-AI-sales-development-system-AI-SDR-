"""Bounded retrieval of public web pages.

Every address is checked at connection time, after DNS resolution, and the
connection goes to the exact address that was checked. That covers redirects and
DNS rebinding as well as the first request.
"""

import ipaddress
import socket
import time
from dataclasses import dataclass
from urllib.parse import urljoin, urlsplit, urlunsplit
from urllib.robotparser import RobotFileParser

import httpcore

USER_AGENT = "BusinessResearchBot/1.0"
MAX_BYTES = 2_000_000
MAX_REDIRECTS = 4
CONNECT_TIMEOUT = 8.0
READ_TIMEOUT = 10.0
TOTAL_TIMEOUT = 20.0
ALLOWED_PORTS = {80, 443}

# Ranges that is_global does not reject on its own: NAT64 and 6to4 can carry a
# private IPv4 address inside a public-looking IPv6 one.
_EMBEDDED_V4 = [ipaddress.ip_network(net) for net in ("64:ff9b::/96", "64:ff9b:1::/48", "2002::/16", "2001::/32")]


class FetchError(Exception):
    """A retrieval failure whose message is safe to store and show."""


@dataclass(frozen=True)
class Page:
    url: str
    status: int
    headers: dict[str, str]
    body: bytes
    elapsed_ms: int

    @property
    def text(self) -> str:
        charset = "utf-8"
        for part in self.headers.get("content-type", "").split(";")[1:]:
            key, _, value = part.strip().partition("=")
            if key.lower() == "charset" and value:
                charset = value.strip("\"' ")
        try:
            return self.body.decode(charset, errors="replace")
        except LookupError:
            return self.body.decode("utf-8", errors="replace")


def is_public_address(value: str) -> bool:
    try:
        address = ipaddress.ip_address(value)
    except ValueError:
        return False
    if isinstance(address, ipaddress.IPv6Address):
        if address.ipv4_mapped:
            return is_public_address(str(address.ipv4_mapped))
        if any(address in network for network in _EMBEDDED_V4):
            return False
    return address.is_global and not address.is_multicast and not address.is_reserved


class GuardedBackend(httpcore.NetworkBackend):
    """Resolves a host, refuses non-public addresses, and connects to one it checked."""

    def __init__(self, is_allowed=is_public_address):
        self._inner = httpcore.SyncBackend()
        self._is_allowed = is_allowed

    def connect_tcp(self, host, port, timeout=None, local_address=None, socket_options=None):
        try:
            found = socket.getaddrinfo(host, port, type=socket.SOCK_STREAM)
        except (OSError, UnicodeError) as error:
            raise FetchError("The website address could not be found") from error
        addresses = list(dict.fromkeys(entry[4][0] for entry in found))
        # One private answer is enough to refuse: a mixed answer is a known trick.
        if not addresses or not all(self._is_allowed(address) for address in addresses):
            raise FetchError("The address is not on the public internet")
        last_error = None
        for address in addresses[:3]:
            try:
                return self._inner.connect_tcp(address, port, timeout, local_address, socket_options)
            except (httpcore.ConnectError, httpcore.ConnectTimeout) as error:
                last_error = error
        raise last_error

    def connect_unix_socket(self, path, timeout=None, socket_options=None):
        raise FetchError("Unix sockets are not allowed")

    def sleep(self, seconds):
        self._inner.sleep(seconds)


def check_url(url: str, ports=frozenset(ALLOWED_PORTS)) -> str:
    """Returns a normalised URL, or raises if it is not a plain public web address."""
    if len(url) > 2000 or any(ord(char) < 33 for char in url) or "\\" in url:
        raise FetchError("The address is not valid")
    try:
        parts = urlsplit(url)
        port = parts.port
    except ValueError as error:
        raise FetchError("The address is not valid") from error
    if parts.scheme not in ("http", "https"):
        raise FetchError("Only http and https addresses are supported")
    if not parts.hostname or parts.username is not None or parts.password is not None:
        raise FetchError("The address is not valid")
    if port is not None and port not in ports:
        raise FetchError("Only standard web ports are supported")
    try:
        host = parts.hostname.encode("idna").decode("ascii")
    except UnicodeError as error:
        raise FetchError("The address is not valid") from error
    netloc = f"[{host}]" if ":" in host else host
    if port is not None:
        netloc += f":{port}"
    return urlunsplit((parts.scheme, netloc, parts.path or "/", parts.query, ""))


class Fetcher:
    """Fetches pages for one research task. Not shared between requests."""

    def __init__(self, is_allowed=is_public_address, ports=frozenset(ALLOWED_PORTS)):
        self._ports = ports
        self._pool = httpcore.ConnectionPool(network_backend=GuardedBackend(is_allowed), max_connections=2)
        self._robots: dict[str, RobotFileParser] = {}

    def __enter__(self):
        return self

    def __exit__(self, *_):
        self._pool.close()

    def get(self, url: str, accept: str = "text/html,application/xhtml+xml", check_robots: bool = True) -> Page:
        started = time.monotonic()
        for _ in range(MAX_REDIRECTS + 1):
            url = check_url(url, self._ports)
            if check_robots and not self.allowed_by_robots(url):
                raise FetchError("The website's robots.txt does not allow this page to be read")
            status, headers, body = self._request(url, accept, started)
            if status in (301, 302, 303, 307, 308) and headers.get("location"):
                url = urljoin(url, headers["location"])
                continue
            return Page(url, status, headers, body, int((time.monotonic() - started) * 1000))
        raise FetchError("The website redirected too many times")

    def _request(self, url: str, accept: str, started: float):
        request_headers = {"User-Agent": USER_AGENT, "Accept": accept, "Accept-Encoding": "identity"}
        timeouts = {"connect": CONNECT_TIMEOUT, "read": READ_TIMEOUT, "write": READ_TIMEOUT, "pool": 5.0}
        try:
            with self._pool.stream("GET", url, headers=request_headers, extensions={"timeout": timeouts}) as response:
                headers = {k.decode("latin-1").lower(): v.decode("latin-1") for k, v in response.headers}
                body = bytearray()
                for chunk in response.iter_stream():
                    body += chunk
                    if len(body) > MAX_BYTES:
                        raise FetchError("The page is too large to read safely")
                    if time.monotonic() - started > TOTAL_TIMEOUT:
                        raise FetchError("The website took too long to respond")
                return response.status, headers, bytes(body)
        except FetchError:
            raise
        except httpcore.TimeoutException as error:
            raise FetchError("The website took too long to respond") from error
        except (httpcore.NetworkError, httpcore.ProtocolError, OSError) as error:
            reason = str(error).lower()
            if "certificate" in reason or "ssl" in reason or "tls" in reason:
                raise FetchError("The website's security certificate is not valid") from error
            raise FetchError("The website could not be reached") from error

    def allowed_by_robots(self, url: str) -> bool:
        parts = urlsplit(url)
        origin = f"{parts.scheme}://{parts.netloc}"
        if origin not in self._robots:
            parser = RobotFileParser()
            try:
                page = self.get(f"{origin}/robots.txt", accept="text/plain", check_robots=False)
            except FetchError as error:
                # Blocked addresses must fail as blocked, not as "no robots file".
                if "public internet" in str(error) or "could not be found" in str(error):
                    raise
                page = None
            if page is None or page.status >= 500:
                # Convention: an unavailable robots.txt means do not crawl.
                parser.parse(["User-agent: *", "Disallow: /"])
            elif page.status >= 400:
                parser.parse([])
            else:
                parser.parse(page.text[:500_000].splitlines())
            self._robots[origin] = parser
        return self._robots[origin].can_fetch(USER_AGENT, url)
