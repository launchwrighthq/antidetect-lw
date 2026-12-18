// Test doubles with the Session and Client signatures, for consumer unit tests (python-client spec
// 2.7, browser-client spec 2.8, client-languages spec D4).
//
// A 0.1.0 member that returns a value needs answer(name, value), or page() for the selector
// helpers. calls records it as [name, args]. Every 0.2.0 member runs the shared Session code over
// the tools of fake_page, fake_locators, fake_network and fake_captchas, which read the state that
// page(), addElement, addFrame, addResponse, addNavigation, addDialog and addCaptcha script. calls
// records each such tool as [tool, args], and answer(tool, result) overrides a tool. Every name is
// the snake_case name of the Python client: the daemon tool name for a tool. An unscripted value
// throws AssertionError with the name; an Error given as an answer is thrown; several answers play
// in order, and the last one repeats. Each tab has its own page, answers included.

export { FakeClient, type PendingImport } from "./fake_client.ts";
export type { FakeCall } from "./fake_answers.ts";
export { FakeElement, type ElementFields } from "./fake_locators.ts";
export { FakeExchange, type BodyInput, type Headers } from "./fake_network.ts";
export type { DialogPolicyArgs } from "./fake_page.ts";
export type { CaptchaScript, DialogScript, FrameScript, PageScript, ResponseScript } from "./fake_scripted_page.ts";
export { FakeSession, type ExtensionMenuItemScript, type ExtensionScript, type FakeSessionOptions } from "./fake_session.ts";
export { FakeTab } from "./fake_tab.ts";
