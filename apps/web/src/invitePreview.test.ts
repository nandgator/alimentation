import { describe, expect, it } from "vitest";
import { invitedTo, previewPath } from "./invitePreview.ts";

describe("the invitation preview", () => {
  it("names the kitchen and the role", () => {
    expect(invitedTo({ kitchen: "Maple House", role: "supplier" })).toBe(
      "You have been invited to join Maple House as a cook.",
    );
    expect(invitedTo({ kitchen: "Maple House", role: "consumer" })).toContain("as a consumer");
    expect(invitedTo({ kitchen: "Maple House", role: "admin" })).toContain("as an admin");
  });

  it("sends the token in the query, escaped", () => {
    expect(previewPath("a-b_c")).toBe("/api/invites/preview?token=a-b_c");
    expect(previewPath("a&b=c")).toBe("/api/invites/preview?token=a%26b%3Dc");
  });
});
