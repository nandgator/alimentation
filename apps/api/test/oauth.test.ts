import { createHash, randomBytes } from "node:crypto";
import { grantableActions } from "@alimentation/core";
import pg from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { type Kitchen, seedKitchen } from "./support/kitchen.ts";
import { type Client, makePlatform, type TestPlatform } from "./support/platform.ts";

/**
 * An AI app connects through OAuth: it is sent to a person, who chooses a kitchen, a role they hold and what to
 * allow; it then acts as that person in that role for what was allowed. These tests follow the flow from the
 * app's side and then try each way it must fail.
 */

const ORIGIN = "http://localhost";
const MCP = `${ORIGIN}/mcp`;
const CALLBACK = "https://claude.ai/api/mcp/auth_callback";
const DOCUMENT = "https://app.example.org/oauth/client.json";

const pkce = () => {
  const verifier = randomBytes(32).toString("base64url");
  return { verifier, challenge: createHash("sha256").update(verifier).digest("base64url") };
};
const form = (o: Record<string, string>) => new URLSearchParams(o).toString();
const FORM = { "content-type": "application/x-www-form-urlencoded" };

describe("connecting an app through OAuth", () => {
  let p: TestPlatform;
  let k: Kitchen;
  const slug = "oauth-kitchen";
  const W = `/api/w/${slug}`;
  const documents = new Map<string, unknown>();
  const fetched: string[] = [];

  beforeAll(async () => {
    p = await makePlatform(
      {},
      {
        fetch: (async (input: RequestInfo | URL) => {
          const url = String(input);
          fetched.push(url);
          return documents.has(url)
            ? new Response(JSON.stringify(documents.get(url)), {
                headers: { "content-type": "application/json" },
              })
            : new Response("nothing", { status: 404 });
        }) as typeof fetch,
      },
    );
    k = await seedKitchen(p, slug, "oauth-owner@example.org");
  });
  afterAll(async () => p.destroy());
  beforeEach(() => {
    // The kitchen's rate limit refills with the clock, which a test holds still.
    p.clock.now = new Date(p.clock.now.getTime() + 60_000);
  });

  const register = async (redirect = CALLBACK, name = "Example Assistant") => {
    const r = await p.anonymous().post("/oauth/register", {
      client_name: name,
      redirect_uris: [redirect],
      token_endpoint_auth_method: "none",
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
    });
    expect(r.status, JSON.stringify(r.json)).toBe(201);
    return r.json.client_id as string;
  };
  const request = (
    clientId: string,
    over: Record<string, string> = {},
    challenge = pkce().challenge,
  ) => ({
    response_type: "code",
    client_id: clientId,
    redirect_uri: CALLBACK,
    code_challenge: challenge,
    code_challenge_method: "S256",
    state: "state-1",
    resource: MCP,
    ...over,
  });
  const drop = (o: Record<string, string>, name: string) =>
    Object.fromEntries(Object.entries(o).filter(([n]) => n !== name));

  /** The person says yes; the app receives a code. */
  const allow = async (
    who: Client,
    req: Record<string, string>,
    choice: { slug?: string; role?: string; permissions?: string[] } = {},
  ) =>
    who.post("/api/oauth/consent", {
      decision: "allow",
      request: req,
      slug,
      role: "consumer",
      permissions: [],
      ...choice,
    });
  const codeOf = (r: { json: { redirectTo: string } }) =>
    new URL(r.json.redirectTo).searchParams.get("code") ?? "";

  const token = (body: Record<string, string>) =>
    p.anonymous().raw("POST", "/oauth/token", form(body), FORM);
  const exchange = (clientId: string, code: string, verifier: string, over = {}) =>
    token({
      grant_type: "authorization_code",
      client_id: clientId,
      code,
      code_verifier: verifier,
      redirect_uri: CALLBACK,
      resource: MCP,
      ...over,
    });

  /** The whole way, as the app sees it. */
  const connect = async (
    who: Client,
    choice: { slug?: string; role?: string; permissions?: string[] } = {},
    name = "Example Assistant",
  ) => {
    const clientId = await register(CALLBACK, name);
    const { verifier, challenge } = pkce();
    const given = await allow(who, request(clientId, {}, challenge), choice);
    expect(given.status, JSON.stringify(given.json)).toBe(200);
    const got = await exchange(clientId, codeOf(given as never), verifier);
    expect(got.status, JSON.stringify(got.json)).toBe(200);
    return {
      clientId,
      access: got.json.access_token as string,
      refresh: got.json.refresh_token as string,
    };
  };
  const as = (access: string) => ({ authorization: `Bearer ${access}` });
  const get = (access: string, path: string) => p.anonymous().get(path, as(access));
  const rpc = (access: string | null, method: string, params?: unknown) =>
    p
      .anonymous()
      .req("POST", "/mcp", { jsonrpc: "2.0", id: 1, method, params }, access ? as(access) : {});
  const control = async <T>(sql: string, args: unknown[] = []) => {
    const db = new pg.Pool({ connectionString: p.controlOwnerUrl, max: 1 });
    try {
      return (await db.query(sql, args)).rows as T[];
    } finally {
      await db.end();
    }
  };

  it("says where to learn how to connect: a 401 with the protected resource's address, and the metadata", async () => {
    const none = await rpc(null, "tools/list");
    expect(none.status).toBe(401);
    expect(none.headers.get("www-authenticate")).toBe(
      `Bearer resource_metadata="${ORIGIN}/.well-known/oauth-protected-resource"`,
    );
    const bad = await rpc(`alo_${"A".repeat(43)}`, "tools/list");
    expect(bad.status).toBe(401);
    expect(bad.headers.get("www-authenticate")).toContain('error="invalid_token"');
    expect(bad.headers.get("www-authenticate")).toContain("resource_metadata=");

    for (const path of [
      "/.well-known/oauth-protected-resource",
      "/.well-known/oauth-protected-resource/mcp",
    ]) {
      const doc = (await p.anonymous().get(path)).json;
      expect(doc).toMatchObject({
        resource: MCP,
        authorization_servers: [ORIGIN],
        bearer_methods_supported: ["header"],
      });
    }
    const as = (await p.anonymous().get("/.well-known/oauth-authorization-server")).json;
    expect(as).toMatchObject({
      issuer: ORIGIN,
      authorization_endpoint: `${ORIGIN}/oauth/authorize`,
      token_endpoint: `${ORIGIN}/oauth/token`,
      registration_endpoint: `${ORIGIN}/oauth/register`,
      revocation_endpoint: `${ORIGIN}/oauth/revoke`,
      response_types_supported: ["code"],
      grant_types_supported: ["authorization_code", "refresh_token"],
      code_challenge_methods_supported: ["S256"],
      token_endpoint_auth_methods_supported: ["none"],
      client_id_metadata_document_supported: true,
    });
    // Answered to any site, for a browser-based app.
    const cors = await p.anonymous().req("OPTIONS", "/oauth/token");
    expect(cors.status).toBe(204);
    expect(cors.headers.get("access-control-allow-origin")).toBe("*");
  });

  it("registers a public app, with addresses it may be sent back to, and refuses the rest", async () => {
    const id = await register("http://127.0.0.1:7777/callback");
    expect(id).toMatch(/^[0-9a-f-]{36}$/);
    const refused = async (body: object) =>
      (await p.anonymous().post("/oauth/register", body)).json.error;
    expect(await refused({ client_name: "x", redirect_uris: ["http://app.example.org/cb"] })).toBe(
      "invalid_redirect_uri",
    );
    expect(await refused({ client_name: "x", redirect_uris: [] })).toBe("invalid_redirect_uri");
    expect(
      await refused({
        client_name: "x",
        redirect_uris: [CALLBACK],
        token_endpoint_auth_method: "client_secret_basic",
      }),
    ).toBe("invalid_client_metadata");
    expect(
      await refused({ client_name: "x", redirect_uris: [CALLBACK], response_types: ["token"] }),
    ).toBe("invalid_client_metadata");
  });

  it("sends a person who is not signed in to sign in and back, and shows a stray address instead of following it", async () => {
    const id = await register();
    const q = new URLSearchParams(request(id)).toString();
    const out = await p.anonymous().get(`/oauth/authorize?${q}`);
    expect(out.status).toBe(302);
    const to = out.headers.get("location") ?? "";
    expect(to.startsWith("/signin?next=")).toBe(true);
    expect(decodeURIComponent(to.split("next=")[1] ?? "")).toBe(`/app/oauth/consent?${q}`);
    const signedIn = await k.janvi.get(`/oauth/authorize?${q}`);
    expect(signedIn.headers.get("location")).toBe(`/app/oauth/consent?${q}`);

    // An address the app did not register, or an app nobody knows, is never gone to.
    const stray = await k.janvi.get(
      `/oauth/authorize?${new URLSearchParams(request(id, { redirect_uri: "https://evil.example.org/cb" }))}`,
    );
    expect(stray.status).toBe(422);
    const unknown = await k.janvi.get(
      `/oauth/authorize?${new URLSearchParams(request("00000000-0000-4000-8000-000000000000"))}`,
    );
    expect(unknown.status).toBe(422);
  });

  it("refuses a request without PKCE, with plain, or for another resource, by sending the app back with the error and its state", async () => {
    const id = await register();
    const bad = async (o: Record<string, string>) => {
      const r = await k.janvi.get(`/oauth/authorize?${new URLSearchParams(o)}`);
      expect(r.status, JSON.stringify(o)).toBe(302);
      const to = new URL(r.headers.get("location") ?? "");
      expect(`${to.origin}${to.pathname}`).toBe(CALLBACK);
      expect(to.searchParams.get("state")).toBe("state-1");
      return to.searchParams.get("error");
    };
    expect(await bad(drop(request(id), "code_challenge"))).toBe("invalid_request");
    expect(await bad(request(id, { code_challenge_method: "plain" }))).toBe("invalid_request");
    expect(await bad(drop(request(id), "resource"))).toBe("invalid_target");
    expect(await bad(request(id, { resource: "https://other.example.org/mcp" }))).toBe(
      "invalid_target",
    );
    // The consent page itself refuses them too.
    const page = await k.janvi.get(
      `/api/oauth/consent?${new URLSearchParams(request(id, { code_challenge_method: "plain" }))}`,
    );
    expect(page.status).toBe(422);
  });

  it("shows the person the app's name and where it goes back to, and only their own kitchens and roles", async () => {
    const id = await register(CALLBACK, "Example Assistant");
    const shown = await k.janvi.get(`/api/oauth/consent?${new URLSearchParams(request(id))}`);
    expect(shown.status).toBe(200);
    expect(shown.json.client).toEqual({ name: "Example Assistant", redirectHost: "claude.ai" });
    expect(shown.json.kitchens).toEqual([{ slug, name: `Kitchen ${slug}`, roles: ["consumer"] }]);
    const admin = await k.owner.get(`/api/oauth/consent?${new URLSearchParams(request(id))}`);
    expect(admin.json.kitchens[0].roles.sort()).toEqual(["admin", "supplier"]);
    // Nobody signed in sees nothing.
    expect(
      (await p.anonymous().get(`/api/oauth/consent?${new URLSearchParams(request(id))}`)).status,
    ).toBe(401);

    // Not a kitchen the person is in, not a role they hold, not a permission the role has.
    const stranger = await p.signIn("stranger@example.org", "Stranger");
    const r = request(id);
    expect((await allow(stranger, r)).status).toBe(403);
    expect((await allow(k.janvi, r, { role: "admin" })).status).toBe(403);
    expect((await allow(k.janvi, r, { slug: "no-such-kitchen" })).status).toBe(403);
    expect((await allow(k.janvi, r, { permissions: ["people.manage"] })).status).toBe(422);
    expect((await allow(k.janvi, r, { permissions: ["no.such.thing"] })).status).toBe(422);
    // Nothing was made by any of that.
    expect(await control("SELECT 1 FROM oauth_code")).toEqual([]);

    const denied = await k.janvi.post("/api/oauth/consent", { decision: "deny", request: r });
    const back = new URL(denied.json.redirectTo);
    expect(back.searchParams.get("error")).toBe("access_denied");
    expect(back.searchParams.get("state")).toBe("state-1");
    expect(back.searchParams.get("code")).toBeNull();
  });

  it("gives the app what the person allowed, acting as them in that role, and records it as the app's", async () => {
    const app = await connect(k.janvi, { permissions: ["meals.skip"] }, "Example Assistant");
    const boot = await get(app.access, `${W}/bootstrap`);
    expect(boot.status, JSON.stringify(boot.json)).toBe(200);
    expect(boot.json.me.personId).toBe(k.ids.janvi);

    const leave = { date: "2026-10-28", personId: k.ids.janvi, action: "Leave" };
    const done = await p.anonymous().req("POST", `${W}/log`, leave, as(app.access));
    expect(done.status, JSON.stringify(done.json)).toBe(201);
    // What was not allowed is refused, in the person's words for it.
    const plate = await p
      .anonymous()
      .req("POST", `${W}/log`, { ...leave, date: "2026-10-29", action: "Plate" }, as(app.access));
    expect(plate.status).toBe(403);
    expect(plate.json.error.message).toMatch(/Example Assistant was not allowed/);
    expect(plate.json.error.message).toContain("Record a plate change");
    const claim = await p
      .anonymous()
      .req("POST", `${W}/claims`, { consumerId: k.ids.janvi }, as(app.access));
    expect(claim.status).toBe(403);
    // The role's own limits still hold: Janvi cannot log for Sana, nor can her app.
    const forSana = await p
      .anonymous()
      .req("POST", `${W}/log`, { ...leave, personId: k.ids.sana }, as(app.access));
    expect(forSana.status).toBeGreaterThanOrEqual(400);
    expect(forSana.status).not.toBe(201);

    const words = (await k.janvi.get(`${W}/history`)).json.events.map(
      (e: { text: string }) => e.text,
    );
    expect(words.find((t: string) => t.includes("28-Oct"))).toMatch(
      /^You, through the agent “Example Assistant”, logged Leave/,
    );
    const marked = (await k.owner.get(`${W}/audit`)).json.filter(
      (r: { via: unknown }) => r.via !== null,
    );
    expect(
      marked.some(
        (r: { via: { agent: { name: string } } }) => r.via.agent.name === "Example Assistant",
      ),
    ).toBe(true);
  });

  it("keeps to a person what is a person's, whatever was allowed, and says so", async () => {
    const everything = grantableActions("admin").map((a) => a.id);
    const app = await connect(k.owner, { role: "admin", permissions: everything });
    expect((await get(app.access, `${W}/bootstrap`)).status).toBe(200);
    for (const [method, path, body] of [
      ["POST", `${W}/agents`, { name: "x" }],
      ["GET", `${W}/agents`, undefined],
      ["GET", `${W}/connected-apps`, undefined],
      ["POST", `${W}/wipe`, { confirm: slug }],
      ["POST", `${W}/move`, { confirm: slug, target: {} }],
      ["POST", `${W}/retention/apply`, {}],
      ["GET", `${W}/export`, undefined],
      ["POST", "/api/workspaces", { slug: "another-one", name: "Another" }],
    ] as const) {
      const r = await p.anonymous().req(method, path, body, as(app.access));
      expect([401, 403], `${method} ${path}`).toContain(r.status);
    }
    // The account and sign-in are never reached with a token: it is not a session.
    expect((await p.anonymous().get("/api/me", as(app.access))).json.account).toBeNull();
    const refused = await p.anonymous().req("POST", `${W}/agents`, { name: "x" }, as(app.access));
    expect(refused.json.error.message).toMatch(/stays with a person/);
    expect(await control("SELECT 1 FROM agent_key WHERE name = 'x'")).toEqual([]);
  });

  it("offers as tools the routes the permissions open, and refuses a call to any other", async () => {
    const app = await connect(k.janvi, { permissions: ["meals.skip"] });
    const names = (await rpc(app.access, "tools/list")).json.result.tools as {
      name: string;
      title: string;
    }[];
    const have = names.map((t) => t.name);
    expect(have).toContain("get_bootstrap");
    expect(have).toContain("post_log");
    expect(have).not.toContain("post_plates");
    expect(have).not.toContain("post_agents");
    expect(have.filter((n) => /agents|connected|wipe|move|retention|export/.test(n))).toEqual([]);
    for (const t of names) expect(t.title).toMatch(/^[A-Z]/);
    const more = await connect(k.owner, {
      role: "admin",
      permissions: ["people.manage", "setup.write"],
    });
    const admin = (
      (await rpc(more.access, "tools/list")).json.result.tools as { name: string }[]
    ).map((t) => t.name);
    expect(admin).toContain("post_people");
    expect(admin).toContain("post_services");
    expect(admin).not.toContain("post_closes");
    const called = await rpc(app.access, "tools/call", { name: "post_plates", arguments: {} });
    expect(called.json.error.code).toBe(-32602);
    const init = await rpc(app.access, "initialize", { protocolVersion: "2025-06-18" });
    expect(init.json.result.instructions).toContain("Example Assistant");
  });

  it("gives a code once, for a minute, to the app that asked, with the verifier it asked with", async () => {
    const clientId = await register();
    const make = async () => {
      const { verifier, challenge } = pkce();
      const r = await allow(k.janvi, request(clientId, {}, challenge));
      return { code: codeOf(r as never), verifier };
    };
    const ending = async (code: string, verifier: string, over = {}) =>
      (await exchange(clientId, code, verifier, over)).json.error;

    // The wrong verifier, address or client, and the code is spent for it.
    const a = await make();
    expect(await ending(a.code, pkce().verifier)).toBe("invalid_grant");
    expect(await ending(a.code, a.verifier)).toBe("invalid_grant");
    const b = await make();
    expect(await ending(b.code, b.verifier, { redirect_uri: "https://claude.ai/other" })).toBe(
      "invalid_grant",
    );
    const c = await make();
    expect(await ending(c.code, c.verifier, { client_id: await register() })).toBe("invalid_grant");
    // Past its minute.
    const d = await make();
    p.clock.now = new Date(p.clock.now.getTime() + 61_000);
    expect(await ending(d.code, d.verifier)).toBe("invalid_grant");
    // A resource that is not the MCP address.
    const e = await make();
    expect(await ending(e.code, e.verifier, { resource: "https://other.example.org/mcp" })).toBe(
      "invalid_target",
    );
    // Something that is no code at all.
    expect(await ending("alc_nothing", "x")).toBe("invalid_grant");
    const missing = await token({ grant_type: "authorization_code", client_id: clientId });
    expect(missing.json.error).toBe("invalid_grant");
    expect((await token({ grant_type: "password", client_id: clientId })).json.error).toBe(
      "unsupported_grant_type",
    );
    expect((await token({ grant_type: "refresh_token", client_id: "nobody" })).status).toBe(401);
  });

  it("ends what a code made when the code is used again", async () => {
    const clientId = await register();
    const { verifier, challenge } = pkce();
    const code = codeOf((await allow(k.janvi, request(clientId, {}, challenge))) as never);
    const first = await exchange(clientId, code, verifier);
    expect(first.status).toBe(200);
    expect((await get(first.json.access_token, `${W}/bootstrap`)).status).toBe(200);
    const again = await exchange(clientId, code, verifier);
    expect(again.json.error).toBe("invalid_grant");
    expect((await get(first.json.access_token, `${W}/bootstrap`)).status).toBe(401);
    const refresh = await token({
      grant_type: "refresh_token",
      client_id: clientId,
      refresh_token: first.json.refresh_token,
    });
    expect(refresh.json.error).toBe("invalid_grant");
  });

  it("gives a new pair at every refresh, and ends the whole grant when an old refresh token comes back", async () => {
    const app = await connect(k.janvi);
    const refresh = (t: string, clientId = app.clientId) =>
      token({ grant_type: "refresh_token", client_id: clientId, refresh_token: t });
    const second = await refresh(app.refresh);
    expect(second.status, JSON.stringify(second.json)).toBe(200);
    expect(second.json.refresh_token).not.toBe(app.refresh);
    expect(second.json.access_token).not.toBe(app.access);
    expect(second.json.expires_in).toBe(3600);
    expect((await get(second.json.access_token, `${W}/bootstrap`)).status).toBe(200);
    // Another app cannot use it.
    expect((await refresh(second.json.refresh_token, await register())).json.error).toBe(
      "invalid_grant",
    );
    // The first one again: someone else has it. Everything that came from it ends.
    expect((await refresh(app.refresh)).json.error).toBe("invalid_grant");
    expect((await get(second.json.access_token, `${W}/bootstrap`)).status).toBe(401);
    expect((await refresh(second.json.refresh_token)).json.error).toBe("invalid_grant");
    const listed = (await k.janvi.get(`${W}/connected-apps`)).json.apps;
    expect(listed.some((a: { revokedAt: string | null }) => a.revokedAt !== null)).toBe(true);
  });

  it("lasts an hour, and a refresh token a month, and no longer", async () => {
    const app = await connect(k.janvi);
    const [t] = await control<{ span: number }>(
      `SELECT extract(epoch FROM (a.expires_at - a.created_at))::int AS span,
              extract(epoch FROM (r.expires_at - r.created_at))::int AS refresh
         FROM oauth_token a, oauth_token r
        WHERE a.kind = 'access' AND r.kind = 'refresh' AND a.grant_id = r.grant_id
          AND a.grant_id = (SELECT id FROM oauth_grant WHERE client_id = $1)`,
      [app.clientId],
    );
    expect(t).toMatchObject({ span: 3600, refresh: 30 * 86_400 });
    // Past its time (the database says so; the clock the sessions use is left alone).
    await control("UPDATE oauth_token SET expires_at = '2000-01-01' WHERE kind = 'access'");
    expect((await get(app.access, `${W}/bootstrap`)).status).toBe(401);
    const next = await token({
      grant_type: "refresh_token",
      client_id: app.clientId,
      refresh_token: app.refresh,
    });
    expect(next.status).toBe(200);
    await control("UPDATE oauth_token SET expires_at = '2000-01-01' WHERE kind = 'refresh'");
    const late = await token({
      grant_type: "refresh_token",
      client_id: app.clientId,
      refresh_token: next.json.refresh_token,
    });
    expect(late.json.error).toBe("invalid_grant");
  });

  it("is for the MCP address only", async () => {
    const app = await connect(k.janvi);
    expect((await get(app.access, `${W}/bootstrap`)).status).toBe(200);
    await control(
      "UPDATE oauth_grant SET resource = 'https://other.example.org/mcp' WHERE client_id = $1",
      [app.clientId],
    );
    expect((await get(app.access, `${W}/bootstrap`)).status).toBe(401);
    expect((await rpc(app.access, "tools/list")).status).toBe(401);
  });

  it("stops when the person revokes it, or hands the token back, and not for someone else's try", async () => {
    const app = await connect(k.janvi);
    const grant = (await k.janvi.get(`${W}/connected-apps`)).json.apps.find(
      (a: { name: string; revokedAt: string | null }) =>
        a.revokedAt === null && a.name === "Example Assistant",
    );
    expect(grant).toMatchObject({ role: "consumer", permissions: ["read"], mine: true });
    expect((await k.sana.get(`${W}/connected-apps`)).json.apps).toEqual([]);
    expect((await k.sana.req("DELETE", `${W}/connected-apps/${grant.id}`)).status).toBe(404);
    expect((await get(app.access, `${W}/bootstrap`)).status).toBe(200);
    expect((await k.janvi.req("DELETE", `${W}/connected-apps/${grant.id}`)).status).toBe(204);
    expect((await get(app.access, `${W}/bootstrap`)).status).toBe(401);
    expect((await k.janvi.req("DELETE", `${W}/connected-apps/${grant.id}`)).status).toBe(404);

    const other = await connect(k.janvi);
    const out = await p
      .anonymous()
      .raw(
        "POST",
        "/oauth/revoke",
        form({ token: other.refresh, client_id: other.clientId }),
        FORM,
      );
    expect(out.status).toBe(200);
    expect((await get(other.access, `${W}/bootstrap`)).status).toBe(401);
    // A token that means nothing is answered the same.
    expect(
      (await p.anonymous().raw("POST", "/oauth/revoke", form({ token: "whatever" }), FORM)).status,
    ).toBe(200);
    // The admin sees whose each is, and can end any.
    const third = await connect(k.janvi);
    const seen = (await k.owner.get(`${W}/connected-apps`)).json.apps.find(
      (a: { revokedAt: string | null; mine: boolean }) => a.revokedAt === null && !a.mine,
    );
    expect(seen.ownerEmail).toBe(`janvi-${slug}@example.org`);
    expect((await k.owner.req("DELETE", `${W}/connected-apps/${seen.id}`)).status).toBe(204);
    expect((await get(third.access, `${W}/bootstrap`)).status).toBe(401);
  });

  it("stops at once when the person is disabled, even where a signed-in page would go on a minute", async () => {
    const owner = await p.signIn("oauth-owner@example.org");
    const who = await p.signIn("fading@example.org", "Fading");
    const added = await owner.post(`${W}/people`, {
      name: "Fading",
      roles: ["consumer"],
      activeFrom: "2026-10-01",
    });
    const sent = await owner.post(`${W}/people/${added.json.id}/invite`, {
      email: "fading@example.org",
    });
    await who.post("/api/invites/accept", { token: sent.json.link.split("#")[1] });
    const app = await connect(who, { permissions: ["meals.skip"] });
    expect((await get(app.access, `${W}/bootstrap`)).status).toBe(200);
    expect(
      (await owner.req("PATCH", `${W}/people/${added.json.id}`, { status: "DISABLED" })).status,
    ).toBeLessThan(300);
    expect([401, 403]).toContain((await get(app.access, `${W}/bootstrap`)).status);
  });

  it("keeps only hashes of codes and tokens", async () => {
    const clientId = await register();
    const { verifier, challenge } = pkce();
    const code = codeOf((await allow(k.janvi, request(clientId, {}, challenge))) as never);
    const got = await exchange(clientId, code, verifier);
    const everything = JSON.stringify([
      await control("SELECT * FROM oauth_code"),
      await control("SELECT * FROM oauth_token"),
      await control("SELECT * FROM oauth_grant"),
    ]);
    for (const secret of [code, got.json.access_token, got.json.refresh_token, verifier])
      expect(everything).not.toContain(secret);
    const hashes = (
      await control<{ token_hash: Buffer }>("SELECT token_hash FROM oauth_token")
    ).map((r) => Buffer.from(r.token_hash).toString("hex"));
    expect(hashes).toContain(createHash("sha256").update(got.json.access_token).digest("hex"));
    expect(got.json.access_token).toMatch(/^alo_[A-Za-z0-9_-]{43}$/);
    expect(got.json.refresh_token).toMatch(/^alr_[A-Za-z0-9_-]{43}$/);
    expect(got.json.token_type).toBe("Bearer");
  });

  it("forgets a registration that nobody let in after a day, and keeps one that somebody did", async () => {
    const lost = await register();
    const kept = await register();
    await allow(k.janvi, request(kept));
    await control("UPDATE oauth_client SET expires_at = '2000-01-01' WHERE id = $1", [lost]);
    const unknown = await k.janvi.get(`/oauth/authorize?${new URLSearchParams(request(lost))}`);
    expect(unknown.status).toBe(422);
    const known = await k.janvi.get(`/oauth/authorize?${new URLSearchParams(request(kept))}`);
    expect(known.status).toBe(302);
  });

  it("limits how many apps a person has at once in a kitchen", async () => {
    const who = await p.signIn("crowded@example.org", "Crowded");
    const added = await k.owner.post(`${W}/people`, {
      name: "Crowded",
      roles: ["consumer"],
      activeFrom: "2026-10-01",
    });
    const sent = await k.owner.post(`${W}/people/${added.json.id}/invite`, {
      email: "crowded@example.org",
    });
    await who.post("/api/invites/accept", { token: sent.json.link.split("#")[1] });
    for (let i = 0; i < 20; i++) await connect(who);
    const clientId = await register();
    expect((await allow(who, request(clientId))).status).toBe(422);
  });

  describe("an app named by the address of its document", () => {
    const doc = (over: object = {}) => ({
      client_id: DOCUMENT,
      client_name: "Document Assistant",
      redirect_uris: [CALLBACK],
      ...over,
    });

    it("is fetched, shown by the name it gives, and kept when a person lets it in", async () => {
      documents.set(DOCUMENT, doc());
      const { verifier, challenge } = pkce();
      const req = request(DOCUMENT, {}, challenge);
      const shown = await k.janvi.get(`/api/oauth/consent?${new URLSearchParams(req)}`);
      expect(shown.status, JSON.stringify(shown.json)).toBe(200);
      expect(shown.json.client).toEqual({ name: "Document Assistant", redirectHost: "claude.ai" });
      expect(
        await control("SELECT 1 FROM oauth_client WHERE metadata_url = $1", [DOCUMENT]),
      ).toEqual([]);

      const given = await allow(k.janvi, req, { permissions: ["meals.skip"] });
      expect(given.status, JSON.stringify(given.json)).toBe(200);
      const got = await exchange(DOCUMENT, codeOf(given as never), verifier);
      expect(got.status, JSON.stringify(got.json)).toBe(200);
      expect((await get(got.json.access_token, `${W}/bootstrap`)).status).toBe(200);
      const apps = (await k.janvi.get(`${W}/connected-apps`)).json.apps;
      expect(apps.map((a: { name: string }) => a.name)).toContain("Document Assistant");
      // Handing the token back names the client by the same address.
      const out = await p
        .anonymous()
        .raw(
          "POST",
          "/oauth/revoke",
          form({ token: got.json.access_token, client_id: DOCUMENT }),
          FORM,
        );
      expect(out.status).toBe(200);
      expect((await get(got.json.access_token, `${W}/bootstrap`)).status).toBe(401);
    });

    it("is refused when it does not name itself, has a stray address, or is not a public address, and nothing is fetched for the last", async () => {
      documents.set(DOCUMENT, doc({ client_id: "https://evil.example.org/client.json" }));
      p.clock.now = new Date(p.clock.now.getTime() + 600_000);
      const page = (id: string) =>
        k.janvi.get(`/api/oauth/consent?${new URLSearchParams(request(id))}`);
      expect((await page(DOCUMENT)).status).toBe(422);
      documents.set(DOCUMENT, doc({ redirect_uris: ["http://app.example.org/cb"] }));
      p.clock.now = new Date(p.clock.now.getTime() + 600_000);
      expect((await page(DOCUMENT)).status).toBe(422);
      // The address it asks to be sent to must be in the document.
      documents.set(DOCUMENT, doc());
      p.clock.now = new Date(p.clock.now.getTime() + 600_000);
      const stray = await k.janvi.get(
        `/oauth/authorize?${new URLSearchParams(request(DOCUMENT, { redirect_uri: "https://evil.example.org/cb" }))}`,
      );
      expect(stray.status).toBe(422);

      const before = fetched.length;
      for (const inside of [
        "https://127.0.0.1/client.json",
        "https://localhost/client.json",
        "https://169.254.169.254/latest/meta-data",
        "https://intranet.local/client.json",
        "http://app.example.org/client.json",
      ])
        expect((await page(inside)).status, inside).toBe(422);
      expect(fetched.length).toBe(before);
    });

    it("is not asked again within a couple of minutes, and not kept from one person to another", async () => {
      documents.set(DOCUMENT, doc());
      p.clock.now = new Date(p.clock.now.getTime() + 600_000);
      const before = fetched.length;
      const q = `/api/oauth/consent?${new URLSearchParams(request(DOCUMENT))}`;
      await k.janvi.get(q);
      await k.sana.get(q);
      expect(fetched.length - before).toBe(1);
    });
  });
});

describe("the kitchen it is for", () => {
  it("is not reached from another kitchen", async () => {
    const p = await makePlatform();
    try {
      const a = await seedKitchen(p, "oauth-first", "oauth-first-owner@example.org");
      await seedKitchen(p, "oauth-second", "oauth-second-owner@example.org");
      const clientId = (
        await p
          .anonymous()
          .post("/oauth/register", { client_name: "Other", redirect_uris: [CALLBACK] })
      ).json.client_id as string;
      const { verifier, challenge } = pkce();
      const req = {
        response_type: "code",
        client_id: clientId,
        redirect_uri: CALLBACK,
        code_challenge: challenge,
        code_challenge_method: "S256",
        resource: MCP,
      };
      const given = await a.janvi.post("/api/oauth/consent", {
        decision: "allow",
        request: req,
        slug: "oauth-first",
        role: "consumer",
        permissions: [],
      });
      const code = new URL(given.json.redirectTo).searchParams.get("code") ?? "";
      const got = await p.anonymous().raw(
        "POST",
        "/oauth/token",
        form({
          grant_type: "authorization_code",
          client_id: clientId,
          code,
          code_verifier: verifier,
          redirect_uri: CALLBACK,
        }),
        FORM,
      );
      const access = got.json.access_token as string;
      const header = { authorization: `Bearer ${access}` };
      expect((await p.anonymous().get("/api/w/oauth-first/bootstrap", header)).status).toBe(200);
      expect((await p.anonymous().get("/api/w/oauth-second/bootstrap", header)).status).toBe(401);
    } finally {
      await p.destroy();
    }
  });
});
