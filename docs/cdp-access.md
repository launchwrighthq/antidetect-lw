# Playwright and Puppeteer access

A profile with Playwright and Puppeteer access on opens a Chrome DevTools Protocol (CDP) endpoint
at each launch. Your own Playwright or Puppeteer script connects to that endpoint and drives the
profile. The design is in the Automation port spec.

The setting is off for every profile until you turn it on. Turn it on in the profile editor, under
Automation, in the section "Playwright and Puppeteer". A change applies at the next launch. A
running profile keeps the endpoint state it launched with.

## Detection warning

Pages can detect a connected script. Playwright and Puppeteer call `Runtime.enable` on every page,
and their own clicks and typing have no human timing. Keep human input on. Connect with
`noDefaults: true` (Playwright) or `defaultViewport: null` (Puppeteer).

With the setting on and no script connected, a page reads the same values as with the setting off.
The detection signals start when a script connects.

## Find the endpoint

Each launch gets a new endpoint with a new secret in its path. A stop ends the endpoint and its
secret. The endpoint listens on the core's own loopback address, so only a script on the same
machine can connect.

| Where | Field |
|---|---|
| The profile editor, Automation, "Playwright and Puppeteer" | The Endpoint row and its Copy button |
| `POST /api/profiles/:id/launch` reply | `cdp.wsEndpoint`, `cdp.httpEndpoint` |
| `GET /api/profiles`, `GET /api/profiles/:id` | `cdp.wsEndpoint`, `cdp.httpEndpoint`, `cdp.connected` |
| MCP `list_profiles` | `cdp` |

`cdp` is null when the setting is off, when the profile does not run, and on the fake engine. The
fake engine has no CDP endpoint.

`wsEndpoint` has the form `ws://127.0.0.1:4765/cdp/<profileId>/<secret>`. `httpEndpoint` has the
form `http://127.0.0.1:4765/cdp/<profileId>/<secret>`, and a client reads `/json/version` under it.

## Connect with Playwright

```js
const browser = await playwright.chromium.connectOverCDP(wsEndpoint, { noDefaults: true });
const page = browser.contexts()[0].pages()[0];
```

Use the profile's own context, `browser.contexts()[0]`. The core refuses `browser.newContext()`,
because a second context has other cookies and a default 1280 x 720 viewport.

## Connect with Puppeteer

```js
const browser = await puppeteer.connect({ browserWSEndpoint: wsEndpoint, defaultViewport: null });
```

Use `browser.defaultBrowserContext()` for new pages. Without `defaultViewport: null`, Puppeteer
sets an 800 x 600 viewport, and the core refuses that call.

## Methods the core refuses

The core answers these CDP methods with an error and does not send them to the browser. Each
contradicts the device config of the profile or opens a second identity. The error message names
the client option that avoids the call.

| Method | Use instead |
|---|---|
| `Target.createBrowserContext` | `browser.contexts()[0]` (Playwright), `browser.defaultBrowserContext()` (Puppeteer) |
| `Emulation.setDeviceMetricsOverride` | `defaultViewport: null` (Puppeteer), `noDefaults: true` (Playwright) |
| `Emulation.setUserAgentOverride`, `Network.setUserAgentOverride` | No `userAgent` option |
| `Emulation.setTimezoneOverride`, `Emulation.setLocaleOverride`, `Emulation.setGeolocationOverride` | The profile's own settings |
| `Emulation.setHardwareConcurrencyOverride`, `Emulation.setTouchEmulationEnabled`, `Emulation.setEmitTouchEventsForMouse` | The profile's own settings |
| `Emulation.setFocusEmulationEnabled` | `noDefaults: true` (Playwright) |
| `Emulation.setAutomationOverride` | None |

## During a window sync

While a window sync runs, the core refuses script input on the leader and on every follower. A
click, a key, typed text, a file input, a navigation, a reload, a Back or Forward, a new or closed
tab and a dialog answer get a CDP error with `sync_active` in the message. The browser does not
receive the call. Read calls such as `page.evaluate()` and screenshots still work. Stop the sync to
send input again. An MCP agent gets the same refusal.

## Human input

With "Human input for script clicks and typing" on, the core turns the script's mouse, wheel and
key events into planned human gestures. A click gets a curved pointer path and a press dwell.
Typing gets a dwell and a flight time for each key.

Human input is slow for long text. Typing 500 characters with human timing takes longer than the
default Playwright action timeout of 30 seconds. For a long text, raise `timeout` on that call, or
turn human input off for the profile before the launch.

### Extension pages

Raw CDP reaches the targets of extensions: extension pages, popups, side panels and service
workers. Human input reaches extension pages, toolbar popups and side panels only while "Let
agents drive extensions" is on in the Automation group of the profile. Then a Playwright click in
a popup gets a planned human gesture, as on a web page. With that switch off, each `Input.*` call
on an extension page fails with a CDP error whose message starts with
`extension_automation_off`. A service worker has no input, and its target stays raw CDP. The
design is in section 2.9 of the Extension automation spec.

## One script at a time

One script can hold the endpoint at a time. A second connection gets HTTP 409 `cdp_busy`. When the
script disconnects, the core detaches every DevTools session that the script opened.

## The browser closes with the core

The core holds the DevTools pipe of the browser. When the core stops, the pipe closes and the
browser of a profile with this setting on closes too. Such a profile does not outlive its core.

## Refusals

| Code | HTTP status | Cause |
|---|---|---|
| `cdp_not_loopback` | 403 | The connection comes from another machine. |
| `cdp_bad_host` | 403 | The `Host` header is not `127.0.0.1`, `localhost` or `[::1]` with the core port. |
| `cdp_origin_refused` | 403 | The request has an `Origin` header, as every web page sends. |
| `cdp_off` | 404 | The profile does not run with the setting on, or the secret is wrong. |
| `cdp_busy` | 409 | Another script holds the endpoint. |
