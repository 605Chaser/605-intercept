import os
import re

APP = os.path.join(os.path.dirname(__file__), "..", "..", "app")
read = lambda n: open(os.path.join(APP, n)).read()


def test_page_and_worker_use_the_same_version():
    """Bump all of these together, or phones can mix old and new files."""
    found = re.findall(r"\?v=(\d+)", read("index.html") + read("sw.js")) + re.findall(r"605-intercept-v(\d+)", read("sw.js"))
    assert len(found) == 13 and len(set(found)) == 1, found
