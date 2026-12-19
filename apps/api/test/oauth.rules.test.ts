import { createHash } from "node:crypto";
import { grantableActions, ROLE_ACTIONS } from "@alimentation/core";
import { describe, expect, it } from "vitest";
import {
  addressIsPublic,
  ClientDocumentError,
  challengeOf,
  clientFromDocument,
  documentAddressProblem,
  fetchClientDocument,
  parseAuthorization,
  permissionsFor,
  redirectAllowed,
  redirectProblem,
  verifierMatches,
} from "../src/oauth.ts";
import {
  accessKey,
  needChoices,
  needMet,
  OAUTH_ACCESS,
  OAUTH_PERSON_ONLY,
  OPERATIONS,
} from "../src/openapi.ts";

/**
 * The rules of the OAuth flow that do not need a kitchen: which addresses an app may be sent back to, how PKCE is
 * checked, which client documents are fetched and believed, what a person may give, and that every route of a
 * kitchen says what it needs.
 */

const MCP = "https://alimentation.example.org/mcp";
const VERIFIER = "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk";
const CHALLENGE = createHash("sha256").update(VERIFIER).digest("base64url");

describe("where an app may be sent back to", () => {
  it("accepts https, and http only on the machine itself, and nothing with a fragment or a sign-in", () => {
    expect(redirectProblem("https://claude.ai/api/mcp/auth_callback")).toBeNull();
    for (const ok of [
      "http://127.0.0.1/callback",
      "http://localhost:33418/callback",
      "http://[::1]:5000/cb",
    ])
      expect(redirectProblem(ok), ok).toBeNull();
    for (const bad of [
      "http://app.example.org/cb",
      "https://app.example.org/cb#x",
      "https://user:pw@app.example.org/cb",
      "javascript:alert(1)",
      "myapp://cb",
      "/relative",
      "",
    ])
      expect(redirectProblem(bad), bad).not.toBeNull();
  });

  it("matches exactly, except that on the machine itself any port is the same", () => {
    const registered = ["https://claude.ai/api/mcp/auth_callback", "http://localhost/callback"];
    expect(redirectAllowed(registered, "https://claude.ai/api/mcp/auth_callback")).toBe(true);
    expect(redirectAllowed(registered, "https://claude.ai/api/mcp/auth_callback?x=1")).toBe(false);
    expect(redirectAllowed(registered, "https://claude.ai/other")).toBe(false);
    expect(redirectAllowed(registered, "http://localhost:52341/callback")).toBe(true);
    expect(redirectAllowed(registered, "http://localhost:52341/elsewhere")).toBe(false);
    // Another machine's name does not borrow the rule, and neither does http for a name that is not the machine's.
    expect(redirectAllowed(registered, "http://127.0.0.1:52341/callback")).toBe(false);
    expect(redirectAllowed(registered, "http://evil.example.org/callback")).toBe(false);
    expect(redirectAllowed(["https://a.example.org/cb"], "https://a.example.org:8443/cb")).toBe(
      false,
    );
  });
});

describe("PKCE", () => {
  it("accepts the verifier of the challenge and nothing else, and no plain method", async () => {
    expect(await challengeOf(VERIFIER)).toBe(CHALLENGE);
    expect(await verifierMatches(VERIFIER, CHALLENGE)).toBe(true);
    expect(await verifierMatches(`${VERIFIER}x`, CHALLENGE)).toBe(false);
    // A verifier that is the challenge itself (what "plain" would send) is not the right one.
    expect(await verifierMatches(CHALLENGE, CHALLENGE)).toBe(false);
    // Too short a verifier is refused whatever it hashes to.
    const short = "abc";
    expect(await verifierMatches(short, await challengeOf(short))).toBe(false);
  });

  it("requires S256, a challenge, the MCP address as resource, and an address the client registered", async () => {
    const good: Record<string, string> = {
      client_id: "c",
      redirect_uri: "https://claude.ai/cb",
      response_type: "code",
      code_challenge: CHALLENGE,
      code_challenge_method: "S256",
      state: "s1",
      resource: MCP,
    };
    const parse = (over: Record<string, string | undefined>, uris = ["https://claude.ai/cb"]) =>
      parseAuthorization((n) => ({ ...good, ...over })[n], uris, MCP);
    expect((await parse({})).ok).toBe(true);
    for (const [over, error] of [
      [{ code_challenge_method: "plain" }, "invalid_request"],
      [{ code_challenge_method: undefined }, "invalid_request"],
      [{ code_challenge: undefined }, "invalid_request"],
      [{ code_challenge: "short" }, "invalid_request"],
      [{ resource: undefined }, "invalid_target"],
      [{ resource: "https://other.example.org/mcp" }, "invalid_target"],
      [{ response_type: "token" }, "unsupported_response_type"],
    ] as const) {
      const r = await parse(over);
      expect(r.ok, JSON.stringify(over)).toBe(false);
      if (!r.ok) {
        expect(r.error).toBe(error);
        // It is told to the app, which the person is sent back to, with the state they gave.
        expect(r.redirect).toEqual({ uri: "https://claude.ai/cb", state: "s1" });
      }
    }
    // An address the client did not register is never followed.
    const stray = await parse({ redirect_uri: "https://evil.example.org/cb" });
    expect(stray.ok).toBe(false);
    if (!stray.ok) expect(stray.redirect).toBeUndefined();
    expect((await parseAuthorization((n) => good[n], undefined, MCP)).ok).toBe(false);
  });
});

describe("an app named by the address of its document", () => {
  it("is fetched only from a name on the public internet", () => {
    expect(documentAddressProblem("https://app.example.org/oauth/client.json")).toBeNull();
    for (const bad of [
      "http://app.example.org/client.json",
      "https://app.example.org/",
      "https://app.example.org",
      "https://app.example.org/a/../client.json",
      "https://app.example.org:8443/client.json",
      "https://user@app.example.org/client.json",
      "https://app.example.org/client.json#x",
      "https://localhost/client.json",
      "https://printer.local/client.json",
      "https://metadata.internal/client.json",
      "https://intranet/client.json",
      "https://127.0.0.1/client.json",
      "https://2130706433/client.json",
      "https://10.0.0.5/client.json",
      "https://192.168.1.1/client.json",
      "https://169.254.169.254/latest/meta-data",
      "https://[::1]/client.json",
      "https://[fd00::1]/client.json",
      "https://[fe80::1]/client.json",
      "https://[::ffff:127.0.0.1]/client.json",
    ])
      expect(documentAddressProblem(bad), bad).not.toBeNull();
  });

  it("knows a public address from the others", () => {
    for (const ip of ["8.8.8.8", "93.184.216.34", "2606:4700:4700::1111"])
      expect(addressIsPublic(ip), ip).toBe(true);
    for (const ip of [
      "0.0.0.0",
      "10.1.2.3",
      "100.64.0.1",
      "127.0.0.1",
      "169.254.169.254",
      "172.16.0.1",
      "172.31.255.255",
      "192.168.0.1",
      "198.18.0.1",
      "224.0.0.1",
      "::",
      "::1",
      "fc00::1",
      "fe80::1",
      "::ffff:10.0.0.1",
      "::ffff:7f00:1",
      "2001:db8::1",
    ])
      expect(addressIsPublic(ip), ip).toBe(false);
  });

  const url = "https://app.example.org/oauth/client.json";
  const doc = (over: object = {}) => ({
    client_id: url,
    client_name: "Example Assistant",
    redirect_uris: ["https://app.example.org/callback"],
    ...over,
  });

  it("is believed only when it names itself by that address, and is a public client with good redirect addresses", () => {
    expect(clientFromDocument(url, doc())).toEqual({
      name: "Example Assistant",
      redirectUris: ["https://app.example.org/callback"],
    });
    for (const bad of [
      doc({ client_id: "https://evil.example.org/client.json" }),
      doc({ client_secret: "x" }),
      doc({ token_endpoint_auth_method: "client_secret_basic" }),
      doc({ redirect_uris: [] }),
      doc({ redirect_uris: ["http://app.example.org/callback"] }),
      doc({ redirect_uris: ["https://app.example.org/callback#f"] }),
      doc({ redirect_uris: undefined }),
      [],
      "text",
      null,
    ])
      expect(() => clientFromDocument(url, bad)).toThrow(ClientDocumentError);
    // What it calls itself is cleaned: no control characters, at most 80.
    expect(
      clientFromDocument(url, doc({ client_name: `Bad\u0007  name${"x".repeat(100)}` })).name,
    ).toMatch(/^Bad name/);
    expect(clientFromDocument(url, doc({ client_name: undefined })).name).toBe("An app");
  });

  const answer = (body: BodyInit, init: ResponseInit = {}) =>
    new Response(body, {
      status: 200,
      headers: { "content-type": "application/json" },
      ...init,
    });

  it("is fetched without following a redirect, within a size, as JSON, and from public addresses only", async () => {
    const seen: string[] = [];
    const fetchWith = (make: () => Response) =>
      (async (input: RequestInfo | URL, init?: RequestInit) => {
        seen.push(String(input));
        expect(init?.redirect).toBe("manual");
        expect(init?.signal).toBeDefined();
        return make();
      }) as typeof fetch;
    const ok = await fetchClientDocument(url, {
      fetch: fetchWith(() => answer(JSON.stringify(doc()))),
      resolve: async () => ["93.184.216.34"],
    });
    expect(ok.name).toBe("Example Assistant");

    const refused = async (how: Parameters<typeof fetchClientDocument>[1], address = url) =>
      fetchClientDocument(address, how).then(
        () => "fetched",
        (e) => (e instanceof ClientDocumentError ? "refused" : String(e)),
      );
    // A redirect, a wrong type, a body past the size, and one that is not JSON.
    expect(
      await refused({
        fetch: fetchWith(
          () =>
            new Response(null, { status: 302, headers: { location: "http://169.254.169.254/" } }),
        ),
      }),
    ).toBe("refused");
    expect(
      await refused({
        fetch: fetchWith(() => answer("{}", { headers: { "content-type": "text/html" } })),
      }),
    ).toBe("refused");
    expect(
      await refused({
        fetch: fetchWith(() => answer(JSON.stringify(doc({ pad: "x".repeat(20_000) })))),
      }),
    ).toBe("refused");
    expect(await refused({ fetch: fetchWith(() => answer("not json")) })).toBe("refused");
    // A name that points inside is refused before anything is sent.
    const before = seen.length;
    expect(
      await refused({
        fetch: fetchWith(() => answer(JSON.stringify(doc()))),
        resolve: async () => ["93.184.216.34", "10.0.0.7"],
      }),
    ).toBe("refused");
    expect(
      await refused({
        fetch: fetchWith(() => answer("{}")),
        resolve: async () => {
          throw new Error("no such name");
        },
      }),
    ).toBe("refused");
    expect(
      await refused({ fetch: fetchWith(() => answer("{}")) }, "https://127.0.0.1/client.json"),
    ).toBe("refused");
    expect(seen.length).toBe(before);
    // A fetch that fails (a timeout, say) is a refusal, not a crash.
    expect(
      await refused({
        fetch: (async () => {
          throw new DOMException("timed out", "TimeoutError");
        }) as typeof fetch,
      }),
    ).toBe("refused");
  });
});

describe("what a person may give an app", () => {
  it("is read always, and each action the role has at all, and not what the role does not have", () => {
    expect(permissionsFor("consumer", ["meals.skip"])).toEqual(["read", "meals.skip"]);
    expect(permissionsFor("consumer", [])).toEqual(["read"]);
    expect(permissionsFor("consumer", ["meals.skip", "meals.skip"])).toEqual([
      "read",
      "meals.skip",
    ]);
    // A consumer has no right to manage people, so cannot hand it over; nor invent an action.
    expect(permissionsFor("consumer", ["people.manage"])).toBeNull();
    expect(permissionsFor("admin", ["no.such.action"])).toBeNull();
    // Reading is not a thing to tick, and reopening a closed month is never asked about.
    expect(permissionsFor("admin", ["read"])).toBeNull();
    expect(grantableActions("admin").map((a) => a.id)).not.toContain("month.write-closed");
    for (const role of ["admin", "supplier", "consumer"] as const)
      for (const a of grantableActions(role)) expect(a.scope[role]).not.toBe("none");
  });
});

describe("what each route of a kitchen needs", () => {
  const kitchen = OPERATIONS.filter((o) => o.kitchen);

  it("is said for every route of a kitchen: a permission, or that it stays with a person, and not both", () => {
    for (const op of kitchen) {
      const key = accessKey(op);
      expect(key in OAUTH_ACCESS || OAUTH_PERSON_ONLY.has(key), key).toBe(true);
      expect(key in OAUTH_ACCESS && OAUTH_PERSON_ONLY.has(key), key).toBe(false);
    }
    const all = new Set(OPERATIONS.map(accessKey));
    for (const key of [...Object.keys(OAUTH_ACCESS), ...OAUTH_PERSON_ONLY])
      expect(all.has(key), key).toBe(true);
  });

  it("names only permissions that exist, and keeps what needs a typed confirmation, keys and apps with a person", () => {
    const ids = new Set(ROLE_ACTIONS.map((a) => a.id));
    for (const need of Object.values(OAUTH_ACCESS))
      for (const n of needChoices(need)) expect(n === "read" || ids.has(n), n).toBe(true);
    for (const key of [
      "POST /api/w/:slug/wipe",
      "POST /api/w/:slug/move",
      "POST /api/w/:slug/retention/apply",
      "POST /api/w/:slug/agents",
      "DELETE /api/w/:slug/agents/:id",
      "GET /api/w/:slug/connected-apps",
      "DELETE /api/w/:slug/connected-apps/:id",
    ])
      expect(OAUTH_PERSON_ONLY.has(key), key).toBe(true);
  });

  it("asks a log entry for the permission of the action it carries, entry by entry", () => {
    const need = OAUTH_ACCESS["POST /api/w/:slug/log"]!;
    const given = new Set(["read", "meals.skip"]);
    expect(needMet(need, given, { action: "Leave" })).toEqual({ ok: true });
    expect(needMet(need, given, { action: "Plate" })).toEqual({
      ok: false,
      missing: "meals.plate",
    });
    expect(needMet(need, given, { action: "Nonsense" }).ok).toBe(false);
    expect(needMet(need, given, undefined).ok).toBe(false);
    const batch = OAUTH_ACCESS["POST /api/w/:slug/log/batch"]!;
    expect(needMet(batch, given, { entries: [{ action: "Leave" }, { action: "Leave" }] }).ok).toBe(
      true,
    );
    // One entry the person did not allow refuses the lot.
    expect(needMet(batch, given, { entries: [{ action: "Leave" }, { action: "Plate" }] }).ok).toBe(
      false,
    );
    expect(needMet(batch, given, { entries: [] }).ok).toBe(false);
    const item = OAUTH_ACCESS["POST /api/w/:slug/catalogue"]!;
    expect(needMet(item, new Set(["item.add.dish"]), { kind: "dish" }).ok).toBe(true);
    expect(needMet(item, new Set(["item.add.dish"]), { kind: "meal" }).ok).toBe(false);
  });
});
