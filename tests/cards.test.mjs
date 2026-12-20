// Tests for the bank cards: each card's income and spending, all cards together, and the last 4 digits.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { loadApp } from "./app-harness.mjs";

const html = readFileSync(new URL("../index.html", import.meta.url), "utf8");
const get = loadApp();
const S = get("S"), m = get("ym")(get("today")()), d = m + "-01";
const plain = (x) => JSON.parse(JSON.stringify(x));
const flow = (names) => plain(get("cardFlow")(names, m));

function setup(tx, extra = []) {
  S.cfg = { currency: "AUD", features: {}, recurring: [], goals: [], categories: [{ name: "Food", kind: "Expense" }, { name: "Pay", kind: "Income" }],
    accounts: [{ name: "Everyday", kind: "everyday", opening: 1000, last4: "0123" }, { name: "Savings", kind: "savings", opening: 500 }, { name: "Visa", kind: "credit", opening: -100, last4: "8901" }, ...extra] };
  S.tx = tx.map((t, i) => ({ id: "t" + i, date: d, account: "Everyday", category: "Food", desc: "x" + i, ...t }));
  S.props = []; S.month = m; S.cardf = "all";
}
const TX = [
  { type: "Income", category: "Pay", amount: 2000 },
  { type: "Expense", amount: 50.1 },
  { type: "Expense", amount: 80.2, account: "Visa" },
  { type: "Expense", amount: -10.1, account: "Visa" }, // refund
  { type: "Transfer", amount: 300, to: "Savings" },
  { type: "Transfer", amount: 70, to: "Visa" }, // paying off the card
  { type: "IOU out", amount: 20, person: "Sam" },
];
const ALL = ["Everyday", "Savings", "Visa"];

test("each card shows only its own income and spending", () => {
  setup(TX);
  assert.deepEqual([flow(["Everyday"]).inc, flow(["Everyday"]).out], [2000, 50.1]);
  assert.deepEqual([flow(["Visa"]).inc, flow(["Visa"]).out], [0, 70.1]);
  assert.deepEqual([flow(["Savings"]).inc, flow(["Savings"]).out], [0, 0]);
  assert.equal(flow(["Savings"]).txs.length, 1, "a transfer in is still listed");
});

test("all cards together match the month's totals, with transfers and card payments left out", () => {
  setup(TX);
  const f = flow(ALL), ms = get("monthStats")(m);
  assert.equal(f.inc, 2000);
  assert.equal(f.out, 120.2);
  assert.equal(f.inc, ms.inc);
  assert.ok(Math.abs(f.out - ms.out) < 0.005);
  assert.equal(f.txs.length, TX.length, "a transfer between two cards is listed once");
});

test("other months don't count", () => {
  setup([{ type: "Expense", amount: 5, date: get("shiftMonth")(m, -1) + "-10" }]);
  assert.equal(flow(ALL).out, 0);
});

test("the combined balance takes off what's owed, and leaves out cash, investments and super", () => {
  setup(TX, [{ name: "Wallet", kind: "cash", opening: 40 }, { name: "ETFs", kind: "investment", opening: 900 }, { name: "Super", kind: "super", opening: 9000 }]);
  assert.deepEqual(plain(get("bankCards")().map((a) => a.name)), ALL);
  // Everyday 1000+2000-50.10-300-70-20 = 2559.90, Savings 800, Visa owes 100+80.20-10.10-70 = 100.10
  assert.deepEqual(plain(get("cardTotals")()), { have: 3359.9, owed: 100.1, net: 3259.8 });
});

test("a credit card that's been overpaid counts as money you have", () => {
  setup([{ type: "Transfer", amount: 150, to: "Visa" }]);
  assert.deepEqual(plain(get("cardTotals")()), { have: 1400, owed: 0, net: 1400 });
});

test("only the last 4 digits are kept, and a leading zero stays", () => {
  const c = get("cleanLast4");
  assert.equal(c("1111 2222 3333 0123"), "0123");
  assert.equal(c("0123"), "0123");
  assert.equal(c("12a"), "12");
  assert.equal(c(undefined), "");
});

test("a pasted card number is cut down before the settings draft is stored", () => {
  const lines = html.split("\n").filter((l) => l.includes("last4$/.test("));
  assert.equal(lines.length, 2, "once while typing, once on leaving the box");
  for (const l of lines) assert.ok(l.indexOf("cleanLast4(") > 0 && l.indexOf("cleanLast4(") < l.indexOf("setPath(S.draft"));
});

test("the screens draw: digits on the card, filters, escaped names, and an account with no digits", () => {
  setup(TX, [{ name: "A<b>", kind: "everyday", opening: 0 }]);
  const home = get("cardsHome")();
  assert.equal((home.match(/class="bcard[ "]/g) || []).length, 5);
  assert.match(home, /•• 0123/);
  assert.equal((home.match(/bcpeek/g) || []).length, 4, "every card but the last shows its top strip");
  assert.ok(home.lastIndexOf("allcards") > home.lastIndexOf("bcpeek"), "All cards is at the front, shown in full");
  assert.ok(!home.includes("A<b>"));
  S.cardf = "in";
  const all = get("vCards")();
  assert.ok(all.includes('data-id="t0"') && !all.includes('data-id="t1"'));
  S.cardf = "out"; S.acct = "Visa";
  const one = get("vAcct")();
  assert.ok(one.includes('data-id="t2"') && !one.includes('data-id="t5"'));
  S.acct = "Savings";
  assert.match(get("vAcct")(), /Add last 4 digits/);
});

test("no accounts yet, and a single account, both draw", () => {
  setup([]); S.cfg.accounts = [];
  assert.equal(get("cardsHome")(), "");
  assert.match(get("vCards")(), /No cards yet/);
  setup([]); S.cfg.accounts = S.cfg.accounts.slice(0, 1);
  const one = get("cardsHome")();
  assert.ok(!one.includes("All cards") && !one.includes("bcpeek"));
});

test("white text is readable on every bank colour and theme colour", () => {
  const pct = +/var\(--tint\) (\d+)%,#0B0F18\) 0%/.exec(html)[1] / 100, rgb = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
  const base = rgb("#0B0F18");
  const tints = [...get("BANKS").map((b) => b.bg), ...Object.values(get("CARDTINT")), ...get("SLEEVES").flatMap((x) => [x[2], x[3]]), ...[...html.matchAll(/--accent:(#[0-9A-Fa-f]{6})/g)].map((x) => x[1])];
  assert.ok(tints.length > 40);
  for (const t of tints) {
    // 0.12 is the brightest part of the shine over the gradient
    const L = rgb(t).map((c, i) => c * pct + base[i] * (1 - pct)).map((c) => (c * 0.88 + 255 * 0.12) / 255)
      .map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
    const r = 1.05 / (0.2126 * L[0] + 0.7152 * L[1] + 0.0722 * L[2] + 0.05);
    assert.ok(r >= 4.5, `${t} is ${r.toFixed(2)}:1`);
  }
});

test("the cards' styles don't reach other screens", () => {
  const css = html.slice(html.indexOf("/* glass bank cards:"), html.indexOf(".efdone{position:relative"));
  const mine = new Set([...css.matchAll(/\.(bc[a-z]+)/g)].map((x) => x[1]));
  for (const x of css.matchAll(/\.([a-z][\w-]*)/g)) assert.ok(mine.has(x[1]), `.${x[1]} isn't one of the card classes`);
  setup(TX);
  S.cfg.goals = [{ id: "g1", name: "Trip", target: 100, saved: 10 }];
  const goals = get("vGoalsList")();
  for (const c of mine) assert.ok(!new RegExp(`class="[^"]*\\b${c}\\b`).test(goals), c);
});

test("cards follow the saved order, a new one goes last, and nothing else is reordered", () => {
  setup(TX);
  get("cardOrderIn")(S.cfg, ["Visa", "Everyday", "Savings"]);
  S.cfg.accounts.push({ name: "New", kind: "savings", opening: 0 });
  assert.deepEqual(plain(get("bankCards")().map((a) => a.name)), ["Visa", "Everyday", "Savings", "New"]);
  assert.deepEqual(plain(get("accounts")().map((a) => a.name)), [...ALL, "New"]);
  const h = get("cardsHome")();
  assert.ok(h.indexOf('data-a="Visa"') < h.indexOf('data-a="Everyday"') && h.lastIndexOf("data-a=") < h.indexOf('data-act="allcards"'));
});

test("the order survives renaming an account", () => {
  setup([]);
  get("cardOrderIn")(S.cfg, ["Visa", "Savings", "Everyday"]);
  get("renameAcctIn")(S.cfg, "Savings", "Rainy day");
  assert.deepEqual(plain(get("bankCards")().map((a) => a.name)), ["Visa", "Rainy day", "Everyday"]);
});

test("no two buttons share a name, so each one does its own job", () => {
  const i = html.indexOf("  switch(act){"), names = [...html.slice(i, html.indexOf("\n});", i)).matchAll(/^ {4}(?:case "\w+":)+/gm)].flatMap((m) => [...m[0].matchAll(/"(\w+)"/g)].map((x) => x[1]));
  assert.ok(names.length > 100, String(names.length));
  assert.deepEqual(names.filter((n, k) => names.indexOf(n) !== k), []);
});

test("a card wears its sleeve, Default keeps the bank's colour, and All cards never changes", () => {
  setup([]);
  const before = get("glassAll")(true), visa = () => S.cfg.accounts.find((a) => a.name === "Visa");
  const def = get("cardTints")(visa());
  visa().sleeve = "sunset";
  assert.deepEqual(plain(get("cardTints")(visa())), ["#FF8A3D", "#E0336E"]);
  assert.ok(get("glassCard")(visa()).includes("--tint:#FF8A3D;--tint2:#E0336E"));
  assert.equal(get("glassAll")(true), before);
  visa().sleeve = "no such sleeve";
  assert.deepEqual(plain(get("cardTints")(visa())), plain(def));
  delete visa().sleeve;
  assert.ok(!get("glassCard")(visa()).includes("--tint2"));
  visa().sleeve = "gold";
  get("renameAcctIn")(S.cfg, "Visa", "Travel card");
  assert.equal(S.cfg.accounts.find((a) => a.name === "Travel card").sleeve, "gold");
});

test("the sleeve picker offers Default first, then every sleeve, with the current one marked", () => {
  setup([]);
  const a = S.cfg.accounts.find((x) => x.name === "Everyday");
  a.sleeve = "gold";
  const h = get("sleevePick")(a), keys = [...h.matchAll(/data-v="(\w*)"/g)].map((m) => m[1]);
  assert.equal(keys[0], "");
  assert.equal(keys.length, get("SLEEVES").length + 1);
  assert.match(h, /data-v="gold" aria-pressed="true"/);
  assert.match(h, /data-v="" aria-pressed="false"/);
});
