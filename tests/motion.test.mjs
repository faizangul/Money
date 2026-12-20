import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const html = readFileSync(new URL("../index.html", import.meta.url), "utf8");
const css = [...html.matchAll(/<style>([\s\S]*?)<\/style>/g)].map((m) => m[1]).join("\n");

test("nothing starts slow: no ease-in curves, in the styles or the script", () => {
  assert.deepEqual(html.match(/ease-in(?!-out)|cubic-bezier\(\s*\.4\s*,\s*0\s*,\s*1\s*,\s*1\s*\)/g) || [], []);
});

test("no animation resizes things, which makes the phone redo the layout every frame", () => {
  const bad = [...css.matchAll(/@keyframes\s+([\w-]+)\s*\{((?:[^{}]*\{[^{}]*\})*)[^{}]*\}/g)]
    .filter((m) => /(^|[{;\s])(width|height|top|left|margin[\w-]*|padding[\w-]*)\s*:/.test(m[2])).map((m) => m[1]);
  assert.deepEqual(bad, []);
  assert.ok(!/transition:[^;}]*\ball\b/.test(css), "transition: all");
});

test("chart animations finish before the page takes their classes away", () => {
  const off = +/S\._at=setTimeout\(\(\)=>app\.classList\.remove\([^)]*\),(\d+)\)/.exec(html)[1];
  const rules = [...css.matchAll(/:is\(#app\.anim,\.sheet\.enter\)[^{]*\{([^}]*)\}/g)].map((m) => m[1]);
  assert.ok(rules.length >= 5, String(rules.length));
  for (const r of rules) {
    const times = [...r.matchAll(/(\d*\.?\d+)(m?s)\b/g)].map((t) => +t[1] * (t[2] === "s" ? 1000 : 1));
    const total = times.reduce((a, b) => a + b, 0);
    assert.ok(total < off - 100, `${r} takes ${total}ms, the classes come off at ${off}ms`);
  }
});

test("presses don't bounce", () => {
  const press = /\.btn,\.chip,button\.card[^{]*\{transition:([^}]*)\}/.exec(css)[1];
  assert.ok(!/cubic-bezier\([^)]*1\.[0-9]/.test(press), press);
});
