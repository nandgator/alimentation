/// <reference types="node" />
import { describe, expect, it } from "vitest";
import { check, checkTsxText } from "../../../scripts/check-design.mjs";

const rules = (problems: { rule: string }[]) => [...new Set(problems.map((p) => p.rule))].sort();
const tsx = (code: string, file = "src/pages/A.tsx") => rules(checkTsxText(code, file));

describe("the application keeps to its design system", () => {
  it("has no departure from it anywhere", () => {
    expect(check().map((p) => `${p.file}:${p.line} [${p.rule}] ${p.why}`)).toEqual([]);
  });
});

// The detectors themselves are not tested one by one: the gate above is what guards the rules. This one stays because
// a reload on a page that is open past an update is the way the app once lost people's work.
describe("the checker", () => {
  it("notices a page reload, and not a function that is called reload", () => {
    expect(tsx(`onClick={() => window.location.reload()}`)).toEqual(["reload"]);
    expect(tsx(`location.reload();`)).toEqual(["reload"]);
    expect(tsx(`const reload = () => load();`)).toEqual([]);
  });
});
