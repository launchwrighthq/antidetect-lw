// R101: the setup token creates the owner once; then POST /v1/setup answers 410.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { api, login, newMachine, TEST_PASSWORD } from "../support/accountClient.ts";
import { buildTestServer, freshTeamConfig, type TestServer } from "../support/testStack.ts";

let server: TestServer;
let setupToken: string;

beforeAll(async () => {
  const config = await freshTeamConfig();
  setupToken = config.setupToken;
  server = await buildTestServer(config);
});
afterAll(() => server.close());

describe("team bootstrap (R101)", () => {
  it("answers health with this replica's id", async () => {
    const answer = await api(server.url, "GET", "/v1/health");
    expect(answer).toMatchObject({ status: 200, body: { status: "ok", replicaId: server.replicaId } });
  });

  it("refuses a wrong setup token and creates nothing", async () => {
    const answer = await api(server.url, "POST", "/v1/setup", {
      body: { setupToken: `${setupToken}x`, email: "owner@team.example", password: TEST_PASSWORD },
    });
    expect(answer).toMatchObject({ status: 401, body: { code: "unauthorized" } });
    expect(await server.ctx.db.query("SELECT 1 FROM users")).toHaveLength(0);
  });

  it("creates the owner once, then answers 410 setup_done", async () => {
    const first = await api(server.url, "POST", "/v1/setup", {
      body: { setupToken, email: "Owner@Team.example", password: TEST_PASSWORD },
    });
    expect(first.status).toBe(201);
    const again = await api(server.url, "POST", "/v1/setup", {
      body: { setupToken, email: "second@team.example", password: TEST_PASSWORD },
    });
    expect(again).toMatchObject({ status: 410, body: { code: "setup_done" } });
    const users = await server.ctx.db.query<{ email: string; role: string }>("SELECT email, role FROM users");
    expect(users).toEqual([{ email: "owner@team.example", role: "owner" }]);
  });

  it("approves the owner's first machine and leaves the second pending", async () => {
    const first = await login(server.url, "owner@team.example", TEST_PASSWORD, newMachine("laptop"));
    expect(first.approved).toBe(true);
    const second = await login(server.url, "owner@team.example", TEST_PASSWORD, newMachine("desktop"));
    expect(second.approved).toBe(false);
  });

  it("answers 410 to parallel setup calls once a user exists", async () => {
    const answers = await Promise.all(
      Array.from({ length: 5 }, (_, i) =>
        api(server.url, "POST", "/v1/setup", { body: { setupToken, email: `p${i}@team.example`, password: TEST_PASSWORD } }),
      ),
    );
    expect(answers.map((answer) => answer.status)).toEqual([410, 410, 410, 410, 410]);
  });
});
