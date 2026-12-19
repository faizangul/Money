// Tests for "Export for Claude": everything needed is in the file, private details aren't, and Restore won't take it.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { loadApp } from "./app-harness.mjs";

const html = readFileSync(new URL("../index.html", import.meta.url), "utf8");
const get = loadApp();
const S = get("S"), today = get("today")();
const file = () => get("claudeFile")();
const parse = () => JSON.parse(file());
const plain = (x) => JSON.parse(JSON.stringify(x));

function setup(tx) {
  S.cfg = { currency: "AUD", features: {}, profile: { name: "Robin" }, work: { rates: { ord: 98.76 } }, goals: [],
    recurring: [{ id: "r1", desc: "Rent", type: "Expense", category: "Food", account: "Everyday", amount: 10, cadence: "week", anchor: today, skipped: [] }],
    accounts: [{ name: "Everyday", kind: "everyday", opening: 1000, last4: "0123" }, { name: "Savings 12345678", kind: "savings", opening: 5 }, { name: "Visa", kind: "credit", opening: -100, last4: "8901" }],
    categories: [{ name: "Food", kind: "Expense", budget: 100 }, { name: "Fun", kind: "Expense", budget: 0 }, { name: "Pay", kind: "Income" }, { name: "Old", kind: "Expense", budget: 5 }] };
  S.tx = tx.map((t, i) => ({ id: "t" + i, date: "2026-03-0" + (1 + (i % 9)), account: "Everyday", type: "Expense", category: "Food", desc: "x" + i, amount: 1, ...t }));
  S.props = []; S.demo = false;
}
const find = (name) => plain(get("dataChecks")()).find((c) => c.check === name);

test("every transaction, account and category is in the file, with values as stored", () => {
  setup([{ amount: "12.5" }, { type: "Income", category: "Pay", amount: 900 }, { type: "Transfer", to: "Savings 12345678", amount: 50, rec: "card:Visa@2026-03-03" }]);
  const d = parse(), f = d.transactions.fields, at = (r, k) => r[f.indexOf(k)];
  assert.equal(d.transactions.count, 3);
  assert.deepEqual(d.transactions.rows.map((r) => at(r, "id")), ["t0", "t1", "t2"]);
  assert.strictEqual(at(d.transactions.rows[0], "amount"), "12.5");
  assert.equal(at(d.transactions.rows[2], "rec"), "card:Visa@2026-03-03", "dates are kept");
  assert.equal(d.setup.accounts.length, 3);
  assert.equal(d.setup.categories.length, 4);
  const m = d.app_shows.months.find((x) => x.month === "2026-03"), ms = get("monthStats")("2026-03");
  assert.deepEqual([m.income, m.spending], [ms.inc, ms.out]);
  assert.equal(d.app_shows.balances.Everyday, get("balances")().Everyday);
});

test("private details are left out, and names still match across the file", () => {
  setup([
    { type: "IOU out", person: "Priya", desc: "Dinner with priya", amount: 20 },
    { desc: "Transfer 4111 1111 1111 0123 to robin" }, { desc: "PayID sam@example.com 0412 345 678" },
    { type: "Transfer", to: "Savings 12345678" }, { desc: "Priyanka's cafe 7-Eleven 2031" },
  ]);
  const raw = file(), d = JSON.parse(raw), f = d.transactions.fields, col = (k) => d.transactions.rows.map((r) => r[f.indexOf(k)]);
  for (const s of ["Priya ", "priya\"", "Robin", "robin", "4111", "sam@example", "0412", "12345678", "98.76", "last4", "\"0123\"", "8901"]) assert.ok(!raw.includes(s), s);
  assert.equal(col("person")[0], "Person 1");
  assert.equal(col("desc")[0], "Dinner with Person 1");
  assert.equal(col("desc")[4], "Priyanka's cafe 7-Eleven 2031", "longer words and short numbers stay");
  assert.equal(col("to")[3], d.setup.accounts[1].name);
  assert.ok(d.setup.accounts[1].name in d.app_shows.balances);
  assert.ok(d.app_shows.months.every((m) => /^\d{4}-\d{2}$/.test(m.month)), "months aren't mistaken for long numbers");
  const scrub = (x) => get("claudeScrub")(x);
  assert.equal(scrub("2026-03-01 ref 99887766"), "2026-03-01 ref [number 1]");
  assert.equal(scrub("2012-34-56-78 and 062-000"), "[number 1] and [number 2]");
  assert.equal(d.setup.work, undefined);
  assert.equal(S.cfg.accounts[0].last4, "0123", "the app's own data isn't changed");
  assert.equal(S.tx[0].person, "Priya");
});

test("accounts that differ only by a long number stay separate", () => {
  setup([{ account: "Savings 12345678", amount: 1 }, { account: "Savings 8765 4321", amount: 2 }]);
  S.cfg.accounts.push({ name: "Savings 8765 4321", kind: "savings", opening: 70 });
  const raw = file(), d = JSON.parse(raw), f = d.transactions.fields, acct = d.transactions.rows.map((r) => r[f.indexOf("account")]);
  assert.notEqual(acct[0], acct[1]);
  assert.deepEqual(acct.map((n) => d.app_shows.balances[n]), [4, 68]);
  assert.deepEqual([d.setup.accounts[1].name, d.setup.accounts[3].name], acct);
  assert.ok(!raw.includes("12345678") && !raw.includes("8765"));
});

test("the app's own ids and codes aren't mistaken for long numbers", () => {
  setup([{ goal: "gm1234567", trip: "trip1234567", rec: "rm1234567@2026-03-01" }, { rec: "fee:Savings 12345678@2026-03-02" }]);
  S.cfg.method = "503020"; S.cfg.goals = [{ id: "gm1234567", name: "Trip", target: 10 }]; S.cfg.recurring[0].id = "rm1234567";
  const d = parse(), f = d.transactions.fields, at = (i, k) => d.transactions.rows[i][f.indexOf(k)];
  assert.equal(at(0, "goal"), d.setup.goals[0].id);
  assert.equal(at(0, "trip"), "trip1234567");
  assert.equal(at(0, "rec"), d.setup.recurring[0].id + "@2026-03-01");
  assert.equal(at(1, "rec"), "fee:" + d.setup.accounts[1].name + "@2026-03-02");
  assert.equal(d.setup.method, "503020");
});

test("likely mistakes are listed with their transactions", () => {
  setup([
    { desc: "Coffee", amount: 5, date: "2026-03-01" }, { desc: "coffee ", amount: 5, date: "2026-03-01" }, { desc: "Coffee", category: "Fun" },
    { account: "Gone" }, { category: "Nope" }, { category: "Pay" }, { type: "Transfer", to: "" }, { type: "Transfer", to: "Everyday" }, { amount: 0 },
    { date: get("addDays")(today, 3) }, { desc: "" }, { amount: 5000 },
  ]);
  assert.deepEqual(find("possible_duplicates").groups, [["t0", "t1"]]);
  assert.equal(find("same_description_different_categories").items.length, 1);
  for (const [k, id] of [["account_missing", "t3"], ["category_missing", "t4"], ["category_wrong_kind", "t5"], ["transfer_to_missing", "t6"], ["transfer_to_itself", "t7"], ["amount_zero_or_invalid", "t8"], ["dated_in_the_future", "t9"], ["no_description", "t10"]])
    assert.deepEqual(find(k).ids, [id], k);
  assert.deepEqual(find("unused_categories").items, ["Old"]);
  assert.deepEqual(find("spending_without_a_budget").items, ["Fun"]);
  assert.deepEqual(find("account_below_zero").items, ["Everyday"]);
});

test("tidy data has nothing to report, and an empty tracker still exports", () => {
  setup([{ desc: "Lunch" }, { desc: "Film", category: "Fun" }, { category: "Pay", type: "Income" }, { category: "Old" }]);
  S.cfg.categories[1].budget = 20;
  assert.deepEqual(plain(get("dataChecks")()), []);
  setup([]);
  assert.equal(parse().transactions.count, 0);
});

test("Restore refuses the file, so it can't replace someone's data", () => {
  setup([{}]);
  const window = { addEventListener() {}, scrollTo() {} };
  const ctx = vm.createContext({ window, document: { addEventListener() {} }, localStorage: { getItem: () => null, setItem() {}, removeItem() {} }, navigator: {}, location: {}, console, setTimeout, clearTimeout, URL });
  vm.runInContext(html.match(/<script>([\s\S]*?)<\/script>/)[1], ctx);
  assert.ok(window.__backup.read(parse()).err);
});

test("5,000 transactions stay a sensible size", () => {
  setup(Array.from({ length: 5000 }, (_, i) => ({ desc: "Groceries at the shop " + i, created: 1.7e12 + i })));
  const n = file().length;
  assert.ok(n < 1_500_000, String(n));
});

test("the More screen offers it", () => {
  setup([]); S.dl = { save() {} };
  assert.match(get("claudeCard")(), /data-act="claudeexport"/);
  assert.match(html, /\$\{claudeCard\(\)\}/);
});
