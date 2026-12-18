"""The /form and /frames fixtures of the fake engine (engine/fake-engine/src/formFixture.ts and
frameFixture.ts), and the same pages scripted on a FakeSession.

The fake copy holds the state each flow test reads after its actions.
"""

from __future__ import annotations

from antidetect_client_python.testing import FakeSession

FORM_URL = "https://example.com/form"
DONE_URL = "https://example.com/done"
FRAMES_URL = "https://example.com/frames"
CHALLENGE_FRAME_URL = "https://challenge.example.net/frame?sitekey=fake-sitekey-123"
EMAIL = "label=Email"
EMAIL_PLACEHOLDER = "you@example.com"
TERMS = "label=I agree to the terms"
NEWS = "label=Send me news"
COUNTRY = "label=Country"
SLIDER = 'role=slider[name="Slide to verify"]'
REGISTER = 'role=button[name="Register"]'
SHOW_ALERT = 'role=button[name="Show alert"]'
NEXT_PAGE = 'role=link[name="Next page"]'
FAR_BUTTON = 'role=button[name="Far button"]'
HUMAN = "label=I am human"
VERIFY = 'role=button[name="Verify"]'
CHALLENGE_FRAME = "f2"
INNER_FRAME = "f3"


def script_form_page(fake: FakeSession) -> None:
    fake.page(url=FORM_URL, title="example.com/form")
    fake.add_element(EMAIL, value="", attributes={"placeholder": EMAIL_PLACEHOLDER})
    fake.add_element(f"placeholder={EMAIL_PLACEHOLDER}", value="")
    fake.add_element('label="Email"')
    fake.add_element('role=button[name="Register" s]')
    fake.add_element('text="Next page"')
    fake.add_element(TERMS, checked=False)
    fake.add_element(NEWS, checked=False)
    fake.add_element(COUNTRY, value="ca",
                     options=[("ca", "Canada"), ("it", "Italy"), ("de", "Germany")])
    fake.add_element(SLIDER, attributes={"aria-valuenow": "95"})
    fake.add_element(REGISTER, text="Register")
    fake.add_element(SHOW_ALERT, text="Show alert")
    fake.add_element(NEXT_PAGE, text="Next page")
    fake.add_element(FAR_BUTTON, box={"x": 16, "y": 1600, "width": 140, "height": 40})
    fake.add_response(
        "https://example.com/api/register", method="POST",
        request_headers={"content-type": "application/json",
                         "x-requested-with": "XMLHttpRequest",
                         "x-csrf-token": "fake-csrf-token"},
        request_body={"email": "new.user@example.com", "country": "it", "agree": True},
        body={"ok": True, "user": {"email": "new.user@example.com", "country": "it"}},
    )
    fake.add_response("https://example.com/api/config", body={"feature": "register",
                                                              "version": 3})
    fake.add_navigation(DONE_URL)


def script_frames_page(fake: FakeSession) -> None:
    fake.page(url=FRAMES_URL, title="example.com/frames")
    fake.add_frame(CHALLENGE_FRAME_URL, name="challenge-frame", frame_id=CHALLENGE_FRAME,
                   box={"x": 16, "y": 216, "width": 304, "height": 82},
                   html="<html><body><h1>Select all images</h1></body></html>")
    fake.add_frame("https://example.com/frames/inner", name="inner", frame_id=INNER_FRAME,
                   visible=False, is_oopif=False)
    fake.add_element(HUMAN, frame=CHALLENGE_FRAME, checked=False)
    fake.add_element(VERIFY, frame=CHALLENGE_FRAME, text="Verify")
    fake.add_response("https://challenge.example.net/api/verify", method="POST",
                      body={"pass": True}, frame=CHALLENGE_FRAME)
    fake.answer("evaluate", CHALLENGE_FRAME_URL)
    fake.answer("screenshot", b"\x89PNG\r\n\x1a\nframe")
