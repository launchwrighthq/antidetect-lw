"""The four elements the fake engine builds on every page (contracts/src/engine-ipc.md).

script_base_page gives a FakeSession the same page, so one test reads both backends.
"""

from __future__ import annotations

from antidetect_client_python.testing import FakeSession

URL = "https://example.com/login"
TITLE = "example.com/login"
OTHER_URL = "https://example.com/inbox"
UPLOAD_URL = "https://example.com/upload"
HEADING = "h1"
SUBMIT = 'role=button[name="Submit"]'
SEARCH = 'role=textbox[name="Search"]'
DOCS = "text=Docs"
SUBMIT_BOX = {"x": 16, "y": 120, "width": 120, "height": 40}


def script_base_page(fake: FakeSession, url: str = URL, title: str = TITLE) -> None:
    fake.page(text="Welcome Submit Docs", url=url, title=title,
              html="<html><head></head><body><h1>Welcome</h1></body></html>")
    fake.add_element(HEADING, text="Welcome", box={"x": 16, "y": 16, "width": 320, "height": 32},
                     evaluate="H1")
    fake.add_element(SUBMIT, text="Submit", box=SUBMIT_BOX)
    fake.add_element(SEARCH, value="", box={"x": 16, "y": 64, "width": 320, "height": 40})
    fake.add_element(DOCS, text="Docs", attributes={"href": "#"},
                     box={"x": 16, "y": 176, "width": 80, "height": 24})
