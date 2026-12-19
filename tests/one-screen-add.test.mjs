// Tests for the one-screen add sheet: suggestions, filling in from a description, and the category list. Run with `npm test`.
import { test } from "node:test";
import assert from "node:assert/strict";
import { loadApp } from "./app-harness.mjs";

const get = loadApp();
const plain = (x) => JSON.parse(JSON.stringify(x));
const S = get("S"), today = get("today")(), addDays = get("addDays");
let n = 0;
const tx = (ago, type, category, amount, desc, o = {}) => ({ id: "t" + ++n, date: addDays(today, -ago), type, account: "Main", category, amount, desc, to: "", person: "", created: n, ...o });
function setup(txs, f = {}, cats = ["Food", "Fun"]) {
  S.cfg = { currency: "AUD", features: {}, recurring: [], goals: [], loans: [], accounts: [{ name: "Main", kind: "everyday" }, { name: "Other", kind: "everyday" }],
    categories: [{ name: "Salary", kind: "Income" }, ...cats.map((name) => ({ name, kind: "Expense" }))] };
  S.tx = txs; S.props = [];
  get("(f)=>{F=f}")({ id: null, type: "Expense", amount: "", desc: "", category: "", account: "Main", to: "", person: "", date: today, touched: {}, ...f });
}
const F = () => plain(get("F")), names = (...a) => plain(get("usuals")(...a)).map((x) => x.desc);

test("usuals match the type, most used first, and search as you type", () => {
  setup([tx(1, "Income", "Salary", 900, "Work"), tx(2, "Income", "Salary", 900, "Work"), tx(3, "Expense", "Food", 5, "Cafe"), tx(4, "Expense", "Food", 20, "Aldi"), tx(5, "Expense", "Food", 30, "aldi"), tx(300, "Expense", "Fun", 9, "Old Place")]);
  assert.deepEqual(names("Expense", ""), ["Aldi", "Cafe"]);
  assert.deepEqual(names("Income", ""), ["Work"]);
  assert.deepEqual(names("Expense", "pl"), ["Old Place"]);
  assert.deepEqual(names("Expense", "aldi"), []); // already typed in full
});

test("a usual fills everything, and the amount only when it was the same twice", () => {
  setup([tx(1, "Expense", "Fun", 15, "Gym", { account: "Other" }), tx(31, "Expense", "Fun", 15, "Gym"), tx(1, "Expense", "Food", 8, "Cafe"), tx(2, "Expense", "Food", 6, "Cafe")]);
  const pick = (d) => get("useUsual")(get("usualList")("Expense").find((x) => x.desc === d), true);
  pick("Gym"); assert.deepEqual([F().desc, F().category, F().account, F().amount], ["Gym", "Fun", "Other", "15"]);
  setup(S.tx, { touched: { account: true }, amount: "4" }); pick("Gym");
  assert.deepEqual([F().account, F().amount], ["Main", "4"]); // what was picked or typed stays
  setup(S.tx); pick("Cafe"); assert.equal(F().amount, "");
});

test("typing a description never borrows from another type or overrides a choice", () => {
  const t = [tx(1, "Income", "Salary", 900, "Work"), tx(2, "Expense", "Food", 9, "Cafe")];
  setup(t); get("autofill")("work"); assert.equal(F().category, ""); assert.equal(F().type, "Expense");
  get("autofill")("CAFE "); assert.equal(F().category, "Food");
  setup(t, { category: "Fun", touched: { category: true } }); get("autofill")("cafe"); assert.equal(F().category, "Fun");
});

test("a category or account that's gone isn't filled in", () => {
  setup([tx(1, "Expense", "Gone", 9, "Shop", { account: "Closed" })]); get("autofill")("shop");
  assert.equal(F().category, ""); assert.equal(F().account, "Main");
});

test("a long category list leads with the most used and keeps the chosen one", () => {
  const list = ["A", "B", "C", "D", "E", "F1", "G", "H", "I", "J"];
  setup(["H", "I", "J", "A", "B", "C"].map((c) => tx(1, "Expense", c, 5, "x" + c)), { category: "G" }, list);
  const shown = () => [...get("catPicker")(list).matchAll(/data-v="([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(shown(), ["A", "B", "C", "G", "H", "I", "J"]);
  assert.match(get("catPicker")(list), /3 more/);
  get("(f)=>{F.allCats=true}")(); assert.deepEqual(shown(), list);
});
