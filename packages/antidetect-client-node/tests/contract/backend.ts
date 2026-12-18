// The session factories of the contract suite (client-languages spec 2.6, D8). The fake backend
// hands out FakeSession objects, and a test scripts the answers that the fake engine gives. The
// daemon backend opens real Sessions on a daemon with the fake engine. A suite types both as
// Session: FakeSession has the Session members at run time, and its #private fields keep tsc
// from accepting it in place of a Session.

import { Client } from "../../src/client.ts";
import type { FakeScriptedPage } from "../../src/fake_scripted_page.ts";
import type { NavigationResult } from "../../src/results.ts";
import type { Session } from "../../src/session.ts";
import type { Tab } from "../../src/tab.ts";
import { FakeClient } from "../../src/testing.ts";
import { scriptBasePage, URL } from "./base_page.ts";
import { CHALLENGE_URL, QUOTED_SELECTOR, TOKEN_INPUT } from "./challenge_page.ts";
import type { DaemonTarget } from "./daemon_process.ts";

export type Page = Session | Tab;

export interface Backend {
  name: "fake" | "daemon";
  /** True when the session answers only what a test scripts. */
  scripted: boolean;
  deviceId: string;
  /** The daemon, or null on the fake. */
  url: string | null;
  /** The Client, or a FakeClient typed as one, that open uses. */
  client: Client;
  open(): Promise<Session>;
}

/** A source of the backend, which the runner sets in its beforeAll. */
export type BackendSource = () => Backend;

export function fakeBackend(): Backend {
  const client = new FakeClient();
  return {
    name: "fake",
    scripted: true,
    deviceId: "dev",
    url: null,
    client: client as unknown as Client,
    open: async () => (await client.openEphemeral({ deviceId: "dev" })) as unknown as Session,
  };
}

export function daemonBackend(target: DaemonTarget): Backend {
  const client = new Client({ baseUrl: target.url });
  let opened = 0;
  return {
    name: "daemon",
    scripted: false,
    deviceId: target.deviceId,
    url: target.url,
    client,
    open: () => {
      opened += 1;
      return client.openEphemeral({ deviceId: target.deviceId, name: `contract-node-${opened}` });
    },
  };
}

/** Open a session, run body, and close the session after it. */
export async function withSession(backend: Backend, body: (session: Session) => Promise<void>): Promise<void> {
  const session = await backend.open();
  try {
    await body(session);
  } finally {
    await session.close();
  }
}

/** The fake page behind a Session or a Tab of the fake backend. */
function fake(page: Page): FakeScriptedPage {
  return page as unknown as FakeScriptedPage;
}

/** Script a member or tool answer on the fake; the daemon answers by itself. */
export function script(backend: Backend, page: Page, name: string, value: unknown): void {
  if (backend.scripted) fake(page).answer(name, value);
}

/** Script fake state that the fake engine builds by itself. */
export function fakeOnly(backend: Backend, page: Page, call: (fake: FakeScriptedPage) => unknown): void {
  if (backend.scripted) call(fake(page));
}

/**
 * Save a domain rule of a stopped profile, which the core does not check. A Session needs a running
 * profile, so this posts the tool. The fake has no stopped profile.
 */
export async function saveDomainRule(backend: Backend, profileId: string, domains: readonly string[], proxy: string): Promise<void> {
  if (backend.url === null) return;
  const response = await fetch(`${backend.url}/api/profiles/${profileId}/tools/set_domain_proxy`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ domains, proxy }),
  });
  if (!response.ok) throw new Error(`set_domain_proxy answered ${response.status}: ${await response.text()}`);
}

/** Navigate to url; on the fake, script the page the fake engine builds first. */
export function basePage(backend: Backend, page: Page, url: string = URL): Promise<NavigationResult> {
  fakeOnly(backend, page, (scripted) => scriptBasePage(scripted, url));
  return page.navigate(url);
}

/** Show the challenge page: the scripted copy on the fake, a navigation on the daemon. */
export async function challengePage(backend: Backend, session: Session): Promise<void> {
  if (backend.scripted) fake(session).page({ text: "Welcome", inputs: { [TOKEN_INPUT]: "", [QUOTED_SELECTOR]: null } });
  else await session.navigate(CHALLENGE_URL);
}

/** The error that promise rejects with. A promise that resolves fails the test. */
export async function rejection(promise: Promise<unknown>): Promise<Error & { code?: string; status?: number | null; message: string }> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof Error) return error;
    throw new Error(`the promise rejected with a non-Error ${String(error)}`, { cause: error });
  }
  throw new Error("the promise resolved; the test expected a rejection");
}
