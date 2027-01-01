"""The real service for browser tests, allowed to reach one website on this machine.

The production entry point has no such option: it always refuses local addresses.
"""

import os

from app.fetch import Fetcher
from app.main import create_app

PORT = int(os.environ["TEST_SITE_PORT"])

app = create_app(make_fetcher=lambda: Fetcher(is_allowed=lambda address: address == "127.0.0.1", ports={PORT}))
