// Tests for "Load changes from Claude": only the listed edits are made, anything that no longer fits is left out, and money doesn't move.
import { test } from "node:test";
import assert from "node:assert/strict";
import { loadApp } from "./app-harness.mjs";

const get = loadApp();
const S = get("S"), today = get("today")(), addDays = get("addDays");
const plain = (x) => JSON.parse(JSON.stringify(x));
const plan = (...changes) => plain(get("changesPlan")({ changes }));
const read = (x) => plain(get("changesRead")(typeof x === "string" ? x : JSON.stringify(x)));
const cat = (p, n) => p.cfg.categories.find((c) => c.name === n);

function setup() {
  S.cfg = { currency: "AUD", features: { trading: false }, propLimit: 0, accounts: [{ name: "Everyday", kind: "everyday", opening: 500 }], goals: [],
    categories: [{ name: "Food", kind: "Expense", budget: 100 }, { name: "Toys", kind: "Expense", budget: 0 }, { name: "Pay", kind: "Income" }, { name: "Spare", kind: "Expense" }, { name: "Fees", kind: "Expense", role: "propfees" }],
    recurring: [{ id: "r1", desc: "Rent", type: "Expense", category: "Toys", account: "Everyday", amount: 50, cadence: "4weeks", anchor: addDays(today, -1), skipped: [] }],
    bnpl: [{ id: "b1", name: "Done", amount: 5, count: 1, next: "2026-03-05", cad: "week" }, { id: "b2", name: "Open", amount: 5, count: 2, next: "2026-03-05", cad: "week" }] };
  S.tx = [["a", "Food", 10], ["b", "Food", 20], ["c", "Toys", 30], ["d", "Pay", 900, "Income"], ["e", "Food", 5, "Expense", "bnpl:b1@2026-03-05"]]
    .map(([id, category, amount, type = "Expense", rec]) => ({ id, date: "2026-03-01", account: "Everyday", type, category, desc: id, amount, ...(rec ? { rec } : {}) }));
  S.props = [];
}

test("categories are added, renamed and filled, and only those transactions change", () => {
  setup();
  const before = plain(S.tx), bal = get("balances")().Everyday;
  const p = plan({ do: "addCategory", name: "Home", kind: "Expense", essential: true }, { do: "renameCategory", from: "Toys", to: "Games" }, { do: "moveTransactions", from: "Food", to: "Home", ids: ["a"] }, { do: "moveTransactions", from: "Food", to: "Games", ids: ["b"] }, { do: "setBudget", category: "Home", amount: 35 });
  assert.equal(p.lines.length, 5);
  assert.deepEqual(p.skipped, []);
  assert.deepEqual(cat(p, "Home"), { name: "Home", kind: "Expense", essential: true, budget: 35, role: "" });
  assert.equal(p.cfg.recurring[0].category, "Games", "bills follow the rename");
  assert.deepEqual(Object.fromEntries(p.txs.map(([k, v]) => [k, v.category])), { "tx/a": "Home", "tx/b": "Games", "tx/c": "Games" });
  for (const [k, v] of p.txs) assert.deepEqual({ ...v, id: k.slice(3), category: "" }, { ...before.find((t) => "tx/" + t.id === k), category: "" });
  assert.deepEqual(plain(S.tx), before, "planning changes nothing");
  S.tx = S.tx.map((t) => { const x = p.txs.find(([k]) => k === "tx/" + t.id); return x ? { id: t.id, ...x[1] } : t; }); S.cfg = p.cfg;
  assert.equal(get("balances")().Everyday, bal);
});

test("loading the same file again does nothing", () => {
  setup();
  const ops = [{ do: "addCategory", name: "Home", kind: "Expense" }, { do: "renameCategory", from: "Toys", to: "Games" }, { do: "moveTransactions", from: "Food", to: "Home", ids: ["a"] }, { do: "setBudget", category: "Food", amount: 5 },
    { do: "removeCategory", name: "Spare" }, { do: "removePaidAfterpay", ids: ["b1"] }, { do: "propTracking", limit: 1 }, { do: "moveBill", id: "r1", date: addDays(today, -1), to: addDays(today, 3) }];
  const p = plan(...ops);
  assert.equal(p.lines.length, ops.length);
  S.tx = S.tx.map((t) => { const x = p.txs.find(([k]) => k === "tx/" + t.id); return x ? { id: t.id, ...x[1] } : t; }); S.cfg = p.cfg;
  const q = plan(...ops);
  assert.deepEqual([q.lines, q.skipped, q.txs], [[], [], []]);
});

test("a transaction that was changed or deleted since is left alone", () => {
  setup();
  const p = plan({ do: "moveTransactions", from: "Food", to: "Toys", ids: ["a", "d", "gone"] }, { do: "moveTransactions", from: "Toys", to: "Food", ids: ["b"] });
  assert.deepEqual(p.txs.map(([k]) => k), ["tx/a"]);
  assert.equal(p.skipped.length, 1);
  assert.match(p.skipped[0], /^2 transactions were/);
});

test("things in use are never removed, and unpaid Afterpay stays", () => {
  setup();
  const p = plan({ do: "removeCategory", name: "Toys" }, { do: "removeCategory", name: "Fees" }, { do: "removeCategory", name: "Spare" }, { do: "removePaidAfterpay", ids: ["b1", "b2"] });
  assert.ok(cat(p, "Toys") && cat(p, "Fees") && !cat(p, "Spare"));
  assert.deepEqual(p.cfg.bnpl.map((b) => b.id), ["b2"]);
  assert.equal(p.skipped.length, 3);
});

test("a bill moves once, only from a real due date, and not if it's logged", () => {
  setup();
  const due = addDays(today, -1), to = addDays(today, 3);
  assert.deepEqual(plan({ do: "moveBill", id: "r1", date: due, to }).cfg.recurring[0].moved, { [due]: to });
  assert.equal(plan({ do: "moveBill", id: "r1", date: today, to }).skipped.length, 1);
  assert.equal(plan({ do: "moveBill", id: "r1", date: due, to: addDays(today, 60) }).skipped.length, 1);
  S.tx = [...S.tx, { id: "z", date: today, account: "Everyday", type: "Expense", category: "Toys", amount: 50, rec: "r1@" + due }];
  assert.match(plan({ do: "moveBill", id: "r1", date: due, to }).skipped[0], /already logged/);
});

test("bad values are refused", () => {
  setup();
  const p = plan({ do: "setBudget", category: "Food", amount: -5 }, { do: "setBudget", category: "Food", amount: "50" }, { do: "setBudget", category: "Nope", amount: 5 }, { do: "addCategory", name: " " }, { do: "addCategory", name: "pay", kind: "Expense" }, { do: "renameCategory", from: "Fees", to: "X" }, { do: "renameCategory", from: "Toys", to: "Food" });
  assert.equal(p.lines.length, 0);
  assert.equal(p.skipped.length, 7);
  assert.deepEqual(p.cfg, plain(S.cfg));
});

test("only a changes file is accepted", () => {
  setup();
  const ok = { app: "money-tracker-changes", version: 1, changes: [{ do: "setBudget", category: "Food", amount: 1 }] };
  assert.ok(read(ok).d);
  for (const x of ["nope", {}, { app: "money-tracker", format: 2, store: {} }, { ...ok, changes: [] }, { ...ok, version: 2 }, { ...ok, changes: [{ do: "wipe" }] }, { ...ok, changes: [{ do: "constructor" }] }, { ...ok, changes: [null] }]) assert.ok(read(x).err, JSON.stringify(x));
  assert.match(read({ app: "money-tracker-for-claude" }).err, /export for Claude/);
});

test("the export explains every change the app can load, and its example loads", () => {
  setup();
  const g = plain(get("CLAUDE_GUIDE")).changes_file;
  assert.deepEqual(Object.keys(g.changes).sort(), plain(get("Object.keys(CHG)")).sort());
  assert.ok(read(g.example).d);
});
