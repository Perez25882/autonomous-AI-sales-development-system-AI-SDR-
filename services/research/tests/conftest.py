import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

import pytest

from app.fetch import Fetcher


class Site:
    """A real local web server. Tests must opt in to loopback explicitly."""

    def __init__(self):
        self.routes, self.hits = {}, []
        site = self

        class Handler(BaseHTTPRequestHandler):
            def do_GET(self):
                site.hits.append(self.path)
                route = site.routes.get(self.path.split("?")[0])
                if route is None:
                    route = (404, {"Content-Type": "text/html"}, b"missing")
                if callable(route):
                    return route(self)
                status, headers, body = route
                self.send_response(status)
                for name, value in headers.items():
                    self.send_header(name, value)
                self.end_headers()
                self.wfile.write(body)

            def log_message(self, *_):
                pass

        self.server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        self.port = self.server.server_address[1]
        self.url = f"http://127.0.0.1:{self.port}"
        threading.Thread(target=self.server.serve_forever, daemon=True).start()

    def html(self, path, body, status=200, **headers):
        self.routes[path] = (status, {"Content-Type": "text/html; charset=utf-8", **headers}, body.encode())

    def redirect(self, path, target):
        self.routes[path] = (302, {"Location": target}, b"")

    def fetcher(self):
        return Fetcher(is_allowed=lambda address: address == "127.0.0.1", ports={self.port, 80})


@pytest.fixture
def site():
    server = Site()
    yield server
    server.server.shutdown()
