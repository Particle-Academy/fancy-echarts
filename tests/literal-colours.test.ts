/**
 * A colour written into this package's own interface must read a `--fancy-*`
 * token, or a theme pack cannot reach it. A literal is fine as a var() fallback.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { expect, it } from "vitest";

/** Files whose literals are values by design, and why. */
const ALLOWED: Record<string, string> = {
  "utils/themes.ts": "the named theme presets are fixed palettes: choosing one is choosing its colours",
  "utils/kit-theme.ts": "ECharts' own palette (the fallback) and the canvas probe's black and white",
  "utils/capture.ts": "the background a capture falls back to, pinned so an export is the same everywhere",
};

const SRC = join(import.meta.dirname, "../src");
const LITERAL = /#[0-9a-f]{3,8}\b|\b(?:rgba?|hsla?|oklch)\(\s*\d/gi;

/** Literals left once comments and `var(--fancy-…, fallback)` are gone. */
function literals(source: string): string[] {
  const code = source
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/^\s*\/\/.*$/gm, "")
    .replace(/var\(--fancy-[\w-]+,\s*(?:#[0-9a-f]+|[a-z]+\([^()]*\))\s*\)/gi, "");
  return code.match(LITERAL) ?? [];
}

const files = readdirSync(SRC, { recursive: true, encoding: "utf8" })
  .filter((f) => /\.tsx?$/.test(f))
  .map((f) => relative(SRC, join(SRC, f)).replaceAll("\\", "/"));

it("finds a literal, and accepts one inside a token", () => {
  expect(literals('color: "#9ca3af"')).toEqual(["#9ca3af"]);
  expect(literals('color: "var(--fancy-text,#9ca3af)"')).toEqual([]);
});

it("no unlisted colour literal in src", () => {
  const found = files
    .filter((f) => !(f in ALLOWED))
    .flatMap((f) => literals(readFileSync(join(SRC, f), "utf8")).map((c) => `${f}: ${c}`));
  expect(found).toEqual([]);
});

it("every allowance is still needed", () => {
  const unused = Object.keys(ALLOWED).filter((f) => !literals(readFileSync(join(SRC, f), "utf8")).length);
  expect(unused).toEqual([]);
});
