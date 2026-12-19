import { describe, expect, it } from "vitest";
import {
  appsFor,
  claudeCodeCommand,
  claudeLink,
  countryOfLocale,
  mcpAddress,
  reachableFromInternet,
  vscodeLink,
} from "./connectApps.ts";

const names = (l: { name: string }[]) => l.map((a) => a.name);

describe("the apps to connect", () => {
  it("lists ChatGPT and Gemini first nearly everywhere, Le Chat higher in Europe, and the code tools after", () => {
    expect(names(appsFor("US").shown)).toEqual(["ChatGPT", "Gemini", "Claude"]);
    expect(names(appsFor("FR").shown)).toEqual(["ChatGPT", "Gemini", "Mistral Le Chat", "Claude"]);
    expect(names(appsFor("IN").shown)[0]).toBe("Gemini");
    expect(names(appsFor(null).shown)).toEqual(names(appsFor("US").shown));
    for (const c of ["US", "FR", "IN", null]) {
      const { shown, more } = appsFor(c);
      expect(names(more).slice(-2)).toEqual(["VS Code", "Claude Code"]);
      // Every app appears once.
      expect(new Set([...names(shown), ...names(more)]).size).toBe(6);
    }
  });

  it("reads the country from the language, or else from the time zone", () => {
    const zone = (z: string) => (z === "Europe/Paris" ? "FR" : null);
    expect(countryOfLocale("en-IN", zone, "Asia/Kolkata")).toBe("IN");
    expect(countryOfLocale("en", zone, "Europe/Paris")).toBe("FR");
    expect(countryOfLocale("en", zone, "Mars/Base")).toBeNull();
  });

  it("builds each app's link from the address, encoded", () => {
    const origin = "https://kitchen.example.org";
    expect(mcpAddress(origin)).toBe("https://kitchen.example.org/mcp");
    const claude = new URL(claudeLink(origin));
    expect(`${claude.origin}${claude.pathname}`).toBe("https://claude.ai/customize/connectors");
    expect(claude.searchParams.get("modal")).toBe("add-custom-connector");
    expect(claude.searchParams.get("connectorUrl")).toBe("https://kitchen.example.org/mcp");
    const vs = vscodeLink(origin);
    expect(vs.startsWith("vscode:mcp/install?")).toBe(true);
    expect(JSON.parse(decodeURIComponent(vs.split("?")[1] ?? ""))).toEqual({
      name: "Alimentation",
      type: "http",
      url: "https://kitchen.example.org/mcp",
    });
    expect(claudeCodeCommand(origin)).toBe(
      "claude mcp add --transport http alimentation https://kitchen.example.org/mcp",
    );
  });

  it("says an address the internet cannot reach is not reachable", () => {
    expect(reachableFromInternet("https://kitchen.example.org")).toBe(true);
    for (const o of [
      "http://kitchen.example.org",
      "http://localhost:5173",
      "https://localhost",
      "https://127.0.0.1",
      "http://192.168.1.4:8787",
      "https://kitchen.local",
      "https://kitchen.test",
      "https://kitchen",
      "not a url",
    ])
      expect(reachableFromInternet(o), o).toBe(false);
  });
});
