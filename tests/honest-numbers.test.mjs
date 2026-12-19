// Tests for averages without a partial first month, net worth change without super, Tax time gifts and minus signs.
import { test } from "node:test";
import assert from "node:assert/strict";
import { loadApp } from "./app-harness.mjs";

const get = loadApp();
const S = get("S"), today = get("today")(), addDays = get("addDays"), ym = get("ym"), shiftMonth = get("shiftMonth");
const near = (a, b) => assert.ok(Math.abs(a - b) < 0.01, `${a} is not ${b}`);
let n = 0;
const tx = (date, type, category, amount, o = {}) => ({ id: "t" + ++n, date, type, account: "Main", category, amount, desc: "", to: "", created: n, ...o });
const cur = ym(today), back = (k) => shiftMonth(cur, -k);
function setup(txs, over = {}) {
  S.cfg = { currency: "AUD", features: { goals: false }, nudges: {}, emergencyMonths: 3, recurring: [], goals: [], loans: [], bnpl: [],
    accounts: [{ name: "Main", kind: "everyday", opening: 0, emergency: true }],
    categories: [{ name: "Salary", kind: "Income", budget: 0 }, { name: "Family", kind: "Income", budget: 0 }, { name: "Rent", kind: "Expense", essential: true, budget: 0 }], ...over };
  S.tx = txs; S.props = []; S.draft = null; S.demo = false; S.month = cur; S.taxY = null;
}

test("a partial first month is left out of averages once there's a whole one", () => {
  setup([tx(back(2) + "-20", "Expense", "Rent", 10), tx(back(1) + "-05", "Expense", "Rent", 900), tx(back(1) + "-06", "Income", "Salary", 1500)]);
  assert.equal(get("partMonth")(), back(2));
  const a = get("avgMonth")();
  near(a.out, 900); near(a.inc, 1500); assert.equal(a.t.src, "months"); assert.equal(a.t.n, 1);
  near(get("efNumbers")().A, 900); near(get("saveRoom")(null).ess, 900);
  setup([tx(back(2) + "-01", "Expense", "Rent", 100), tx(back(1) + "-05", "Expense", "Rent", 900)]); // began on the 1st: both count
  assert.equal(get("partMonth")(), ""); near(get("avgMonth")().out, 500);
});

test("with no whole month yet, everything so far is scaled to a month", () => {
  const T = get("typical"), start = back(1) + "-04", days = get("dBetween")(start, today) + 1; // last month, but not from its first days
  setup([tx(start, "Expense", "Rent", 410), tx(today, "Expense", "Rent", 410)]);
  assert.equal(get("recentMonths")(3).length, 0);
  const t = T(3), want = days < 28 ? 410 : (820 * 30.44) / days; // under 4 weeks (early March) it's this month so far
  assert.equal(t.src, days < 28 ? "soFar" : "since"); assert.equal(t.days, days);
  near(t.of((x) => x.out), want); near(get("efNumbers")().A, want); near(get("fireNumbers")().annual, want * 12);
  setup([tx(today, "Expense", "Rent", 100)]);
  assert.equal(T(3).src, "soFar"); assert.equal(get("saveRoom")(null).src, "budget");
});

test("net worth change leaves super out, and net worth itself keeps it", () => {
  const free = get("nwFree");
  setup([tx(back(1) + "-10", "Income", "Salary", 100), tx(today, "Income", "Salary", 50)], { accounts: [{ name: "Main", kind: "everyday", opening: 0 }, { name: "Fund", kind: "super", opening: 500, sgMode: "off", vals: [{ d: today, t: 1, v: 900, c: 0, h: null }] }] });
  const now = get("netWorthAt")(today), then = get("netWorthAt")(addDays(cur + "-01", -1));
  assert.equal(now.net, 1050); assert.equal(free(now) - free(then), 50);
});

test("gifts stay out of Tax time until they're switched on", () => {
  const t = [tx(today, "Income", "Salary", 1000), tx(today, "Income", "Family", 700)];
  setup(t); assert.match(get("vTax")(), /Income<\/h2><span class="small muted num">\$1,000\.00/);
  assert.match(get("vTax")(), /data-c="Family" aria-pressed="true"/);
  setup(t, { taxSkip: [] }); assert.match(get("vTax")(), /Income<\/h2><span class="small muted num">\$1,700\.00/);
  setup(t, { taxSkip: ["Salary"] }); assert.match(get("vTax")(), /Income<\/h2><span class="small muted num">\$700\.00/);
});

test("budget warnings only show on this month's Home", () => {
  const cats = [{ name: "Rent", kind: "Expense", budget: 100 }];
  setup([tx(today, "Expense", "Rent", 150)], { categories: cats });
  assert.match(get("nudges0")(true), /over<\/b> your Rent budget/);
  S.month = back(1); assert.equal(get("nudges0")(true), "");
});

test("negative amounts use a proper minus, and typing one back in still works", () => {
  assert.equal(get("money")(-90), "−$90.00"); assert.equal(get("money0")(-90), "−$90"); assert.equal(get("money0")(-0.2), "$0");
  assert.equal(get("pctTxt")(-1.4), "−1%"); assert.equal(get("pctTxt")(-0.2), "0%");
  assert.equal(get("money")(1234.5), "$1,234.50");
  assert.equal(get("parseAmt")("−90"), get("parseAmt")("-90"));
});
