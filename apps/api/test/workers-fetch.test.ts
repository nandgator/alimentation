import { afterEach, describe, expect, it, vi } from "vitest";
import { OidcClient } from "../src/auth/oidc.ts";
import { NeonPlacement } from "../src/placement/neon.ts";

/**
 * The Workers runtime refuses a fetch called as another object's method ("Illegal invocation"); Node does not. A
 * kept `fetch` called as `this.http(...)` passes every test on Node and fails every call once deployed, so this
 * stand-in refuses it the way the runtime does.
 */
function workersFetch(answer: () => Response) {
  const calls: string[] = [];
  const fake = function (this: unknown, input: string | URL | Request) {
    if (this !== undefined && this !== globalThis) throw new TypeError("Illegal invocation");
    calls.push(String(input));
    return Promise.resolve(answer());
  } as typeof fetch;
  vi.stubGlobal("fetch", fake);
  return calls;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("the global fetch, as a Worker calls it", () => {
  it("reaches Neon from a placement given no fetch of its own", async () => {
    const calls = workersFetch(() => new Response("{}", { status: 404 }));
    const neon = new NeonPlacement({
      apiKey: "k",
      regionId: "aws-ap-southeast-1",
      openDb: () => {
        throw new Error("not used");
      },
    });
    expect(await neon.exists({ kind: "neon-project", data: { projectId: "p" } })).toBe(false);
    expect(calls).toEqual(["https://console.neon.tech/api/v2/projects/p"]);
  });

  it("reaches the identity provider from a sign-in client given no fetch of its own", async () => {
    const issuer = "https://id.example";
    const calls = workersFetch(() =>
      Response.json({
        issuer,
        authorization_endpoint: `${issuer}/authorize`,
        token_endpoint: `${issuer}/token`,
        jwks_uri: `${issuer}/jwks`,
      }),
    );
    const client = new OidcClient({ issuer, clientId: "c", clientSecret: "s" });
    const url = await client.authorizeUrl({
      redirectUri: "https://app.example/auth/callback",
      state: "S",
      nonce: "N",
      verifier: "V",
    });
    expect(url.startsWith(`${issuer}/authorize?`)).toBe(true);
    expect(calls).toEqual([`${issuer}/.well-known/openid-configuration`]);
  });
});
