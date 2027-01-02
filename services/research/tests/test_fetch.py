import socket
import time

import pytest

from app import fetch
from app.fetch import Fetcher, FetchError, check_url, is_public_address


@pytest.mark.parametrize(
    "address",
    [
        "127.0.0.1", "0.0.0.0", "10.0.0.1", "172.16.0.1", "192.168.1.1", "169.254.169.254", "100.64.0.1",
        "224.0.0.1", "240.0.0.1", "255.255.255.255", "198.18.0.1", "::1", "::", "fe80::1", "fc00::1", "ff02::1",
        "::ffff:127.0.0.1", "::ffff:169.254.169.254", "64:ff9b::7f00:1", "2002:7f00:1::", "fd00:ec2::254", "junk",
    ],
)
def test_private_addresses_are_refused(address):
    assert not is_public_address(address)


@pytest.mark.parametrize("address", ["1.1.1.1", "8.8.8.8", "2606:4700:4700::1111", "::ffff:8.8.8.8"])
def test_public_addresses_are_accepted(address):
    assert is_public_address(address)


@pytest.mark.parametrize(
    "url",
    [
        "file:///etc/passwd", "ftp://example.com", "gopher://example.com", "javascript:alert(1)", "//example.com",
        "http://", "http://user:pass@example.com", "http://@example.com", "http://example.com:22",
        "http://example.com:99999", "http://exa mple.com", "http://example.com\\@127.0.0.1", "http://example.com/\r\nX: y",
        "http://[::1", "http://" + "a" * 2000,
    ],
)
def test_unsafe_urls_are_refused(url):
    with pytest.raises(FetchError):
        check_url(url)


@pytest.mark.parametrize(
    "url",
    [
        "http://127.0.0.1/", "http://localhost/", "http://[::1]/", "http://2130706433/", "http://0x7f000001/",
        "http://0177.0.0.1/", "http://127.1/", "http://169.254.169.254/latest/meta-data/", "http://[::ffff:7f00:1]/",
    ],
)
def test_default_fetcher_blocks_internal_targets(url):
    with Fetcher() as fetcher, pytest.raises(FetchError, match="public internet|could not be found"):
        fetcher.get(url)


def test_redirect_to_internal_address_is_blocked(site, monkeypatch):
    site.redirect("/", "http://127.0.0.2/secret")
    with site.fetcher() as fetcher, pytest.raises(FetchError, match="public internet"):
        fetcher.get(site.url + "/")


def resolve_to(monkeypatch, answers):
    real = socket.getaddrinfo

    def fake(host, port, *args, **kwargs):
        # Connecting to an already-checked literal address is not a lookup.
        if not host.endswith(".test"):
            return real(host, port, *args, **kwargs)
        addresses = answers.pop(0) if len(answers) > 1 else answers[0]
        return [(socket.AF_INET, socket.SOCK_STREAM, 6, "", (address, port)) for address in addresses]

    monkeypatch.setattr(fetch.socket, "getaddrinfo", fake)


def test_dns_answers_are_checked_on_every_connection(site, monkeypatch):
    # First lookup looks safe, the second points inside: classic rebinding.
    resolve_to(monkeypatch, [["127.0.0.1"], ["10.0.0.5"]])
    site.routes["/robots.txt"] = (404, {"Connection": "close"}, b"")
    with site.fetcher() as fetcher, pytest.raises(FetchError, match="public internet"):
        fetcher.get(f"http://rebind.test:{site.port}/")
    assert site.hits == ["/robots.txt"]


def test_mixed_dns_answers_are_refused(monkeypatch):
    resolve_to(monkeypatch, [["93.184.216.34", "127.0.0.1"]])
    with Fetcher() as fetcher, pytest.raises(FetchError, match="public internet"):
        fetcher.get("http://mixed.test/")


def test_oversized_pages_are_refused(site, monkeypatch):
    monkeypatch.setattr(fetch, "MAX_BYTES", 1000)
    site.html("/", "x" * 5000)
    with site.fetcher() as fetcher, pytest.raises(FetchError, match="too large"):
        fetcher.get(site.url + "/")


def test_slow_pages_time_out(site, monkeypatch):
    monkeypatch.setattr(fetch, "TOTAL_TIMEOUT", 0.3)

    def drip(handler):
        handler.send_response(200)
        handler.end_headers()
        for _ in range(20):
            try:
                handler.wfile.write(b"x")
                handler.wfile.flush()
            except OSError:
                return
            time.sleep(0.1)

    site.routes["/"] = drip
    started = time.monotonic()
    with site.fetcher() as fetcher, pytest.raises(FetchError, match="too long"):
        fetcher.get(site.url + "/")
    assert time.monotonic() - started < 2


def test_redirect_loops_end(site):
    site.redirect("/", "/")
    with site.fetcher() as fetcher, pytest.raises(FetchError, match="too many"):
        fetcher.get(site.url + "/")


def test_robots_rules_are_followed(site):
    site.html("/private", "hidden")
    site.html("/open", "fine")
    site.routes["/robots.txt"] = (200, {}, b"User-agent: *\nDisallow: /private")
    with site.fetcher() as fetcher:
        assert fetcher.get(site.url + "/open").text == "fine"
        with pytest.raises(FetchError, match="robots.txt"):
            fetcher.get(site.url + "/private")
    assert "/private" not in site.hits


def test_unavailable_robots_file_means_do_not_read(site):
    site.html("/", "hello")
    site.routes["/robots.txt"] = (503, {}, b"")
    with site.fetcher() as fetcher, pytest.raises(FetchError, match="robots.txt"):
        fetcher.get(site.url + "/")
