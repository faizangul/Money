// Tests for the shorter Home: what shows first, what moves to Insights, and older saved layouts. Run with `npm test`.
import { test } from "node:test";
import assert from "node:assert/strict";
import { loadApp } from "./app-harness.mjs";

const get = loadApp();
const S = get("S"), today = get("today")(), ym = get("ym"), addDays = get("addDays");
let n = 0;
const tx = (type, category, amount, o = {}) => ({ id: "t" + ++n, date: today, type, account: "Main", category, amount, desc: category, to: "", person: "", created: n, ...o });
function setup(txs, cfg = {}) {
  S.cfg = { currency: "AUD", region: "au", features: { goals: true, trading: true }, recurring: [], loans: [], goals: [{ id: "g1", name: "Trip", target: 500 }],
    accounts: [{ name: "Main", kind: "everyday", opening: 1000 }],
    categories: [{ name: "Salary", kind: "Income" }, { name: "Food", kind: "Expense", budget: 100 }, { name: "Fun", kind: "Expense", budget: 100 }], ...cfg };
  S.tx = txs; S.props = []; S.month = ym(today); S.homeEdit = null; S.view = "home"; S.demo = false;
}
const order = () => [...get("vHome")().matchAll(/class="hsec" data-hs="(\w+)"/g)].map((m) => m[1]);
const spend = () => [tx("Income", "Salary", 900), tx("Expense", "Food", 150), tx("Expense", "Fun", 95)];

test("Home leads with Safe to spend and keeps only the daily things", () => {
  setup(spend());
  const o = order();
  assert.equal(o[0], "safe"); assert.equal(o.at(-1), "month");
  assert.ok(o.every((k) => ["safe", "cards", "upcoming", "month"].includes(k)), o.join());
  assert.match(get("vHome")(), /More in Insights/);
});

test("what left Home is in Insights", () => {
  setup(spend());
  assert.match(get("vAccounts")(), /Net worth, see breakdown/);
  assert.match(get("vGoals")(), /Trip/);
  assert.match(get("vOverview")(), /Where it went/);
  setup([...spend(), tx("Expense", "Fees", 40)], { propLimit: 50, categories: [{ name: "Fees", kind: "Expense", role: "propfees" }], recurring: [{ id: "p", desc: "Pay", type: "Income", category: "Salary", account: "Main", amount: 900, cadence: "fortnight", anchor: addDays(today, 5), pay: true }] });
  assert.match(get("vOverview")(), /Prop fees this pay/);
  assert.match(get("vOverview")(), /Prop trading, all time/);
  S.cfg = { ...S.cfg, propLimit: 1 }; assert.doesNotMatch(get("vOverview")(), /Prop fees this pay/);
});

test("a section switched back on stays, in the saved order", () => {
  setup(spend(), { home: { v: 2, order: ["month", "goals", "safe"], hidden: ["cards", "nw", "work", "prop", "spend", "accounts", "ef", "invest", "fire", "trading"] } });
  assert.deepEqual(order().filter((k) => k !== "upcoming"), ["month", "goals", "safe"]);
});

test("an older layout keeps what was switched off and takes the new order", () => {
  setup(spend(), { home: { order: ["month", "safe", "goals"], hidden: ["cards"] } });
  assert.deepEqual(order().filter((k) => k !== "upcoming"), ["safe", "month"]);
});

test("net worth stays on Home when there's nothing to work out Safe to spend from", () => {
  setup([], { accounts: [{ name: "Broker", kind: "investment", opening: 10 }] });
  assert.ok(order().includes("nw")); assert.ok(!order().includes("safe"));
});

test("budget warnings are one line under Safe to spend", () => {
  setup(spend());
  const h = get("vHome")();
  assert.equal(h.match(/data-act="ndis"/g).length, 1);
  assert.match(h, /\$50 over<\/b> your Food budget, <b>95%<\/b> of Fun used/);
  assert.ok(h.indexOf('data-hs="safe"') < h.indexOf("your Food budget"));
});

test("investments, emergency fund and financial independence are in Insights too", () => {
  setup([tx("Income", "Salary", 900), tx("Expense", "Rent", 300, { date: addDays(today, -40) }), tx("Expense", "Rent", 300)], {
    accounts: [{ name: "Main", kind: "everyday", opening: 1000 }, { name: "Buffer", kind: "savings", opening: 50, emergency: true }, { name: "Broker", kind: "investment", opening: 10 }],
    categories: [{ name: "Salary", kind: "Income" }, { name: "Rent", kind: "Expense", essential: true, budget: 300 }], emergencyMonths: 3 });
  assert.match(get("vAccounts")(), /data-a="Broker"/);
  assert.match(get("vGoals")(), /Emergency fund/);
  assert.match(get("vGoals")(), /Financial independence/);
});

test("an overdrawn account is pointed out on Home, a credit card isn't", () => {
  const accounts = [{ name: "Main", kind: "everyday", opening: 100 }, { name: "Spare", kind: "everyday", opening: -20 }, { name: "Visa", kind: "credit", opening: -80 }];
  setup([], { accounts });
  const h = get("vHome")();
  assert.match(h, /Spare is <b class="amt short">\$20\.00 overdrawn/);
  assert.match(h, /data-act="acctfix" data-a="Spare" data-from="Main" data-v="20"/);
  assert.doesNotMatch(h, /Visa is/);
});
