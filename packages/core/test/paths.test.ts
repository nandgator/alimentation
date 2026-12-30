import { expect, it } from "vitest";
import { pathHere } from "../src/index.ts";

it("keeps a path on this site and refuses whatever a browser would take elsewhere", () => {
  for (const ok of ["/app", "/w/kitchen/bills?month=2026-10#top", "/join?next=%2F%2Fx"])
    expect(pathHere(ok)).toBe(ok);
  for (const bad of [
    "https://evil.example",
    "//evil.example",
    "/\\evil.example",
    "/\t/evil.example",
    "/\n/evil.example",
    "/.//evil.example",
    "app",
    "",
    null,
  ])
    expect(pathHere(bad), JSON.stringify(bad)).toBeNull();
});
