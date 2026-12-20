// Tests for Activity's search and filters, category icons, and the grouped More page. Run with `npm test`.
import { test } from "node:test";
import assert from "node:assert/strict";
import { loadApp } from "./app-harness.mjs";

const get = loadApp();
const S = get("S"), today = get("today")(), ym = get("ym"), shiftMonth = get("shiftMonth");
const last = shiftMonth(ym(today), -1) + "-10";
let n = 0;
const tx = (date, type, category, desc, o = {}) => ({ id: "t" + ++n, date, type, account: "Main", category, amount: 10, desc, to: "", person: "", created: n, ...o });
function setup(o = {}) {
  S.cfg = { currency: "AUD", region: "au", features: { people: true, trading: true, loans: true }, recurring: [], loans: [], goals: [],
    accounts: [{ name: "Main", kind: "everyday", opening: 100 }, { name: "Spare", kind: "savings", opening: 0 }],
    categories: [{ name: "Groceries", kind: "Expense", essential: true }, { name: "Zzz", kind: "Expense" }, { name: "Salary", kind: "Income" }] };
  S.tx = [tx(today, "Expense", "Groceries", "Corner shop"), tx(today, "Expense", "Zzz", "Thing", { account: "Spare" }), tx(today, "Income", "Salary", "Work"),
    tx(today, "Transfer", "Transfer", "Move", { to: "Spare" }), tx(today, "IOU out", "IOU", "Lunch", { person: "Sam" }), tx(today, "IOU in", "IOU", "Paid back", { person: "Sam" }), tx(last, "Expense", "Groceries", "Old market")];
  S.props = []; S.view = "activity"; S.demo = false;
  Object.assign(S, { actMonth: ym(today), actQ: "", actType: "All", actAcct: "", actLim: 0 }, o);
}
const names = () => JSON.parse(JSON.stringify(get("actList")().map((t) => t.desc))).sort();

test("filters by type, account and month, and work together", () => {
  setup({ actType: "IOU" }); assert.deepEqual(names(), ["Lunch", "Paid back"]);
  setup({ actAcct: "Spare" }); assert.deepEqual(names(), ["Move", "Thing"]); // a transfer counts for both accounts
  setup({ actAcct: "Spare", actType: "Expense" }); assert.deepEqual(names(), ["Thing"]);
  setup({ actMonth: "all", actType: "Expense", actQ: "market" }); assert.deepEqual(names(), ["Old market"]);
  setup({ actAcct: "Renamed away" }); assert.equal(names().length, 6); // an account that's gone doesn't hide everything
});

test("the page shows which filters are on, and how to remove them", () => {
  setup(); assert.doesNotMatch(get("vActivity")(), /Filters on/);
  setup({ actType: "IOU", actAcct: "Main" });
  const h = get("vActivity")();
  assert.match(h, /Filter, 2 on/); assert.match(h, /data-act="actt" data-t="All"[^>]*>IOUs ×/); assert.match(h, /data-act="acta" data-v=""[^>]*>Main ×/);
});

test("a search with matches only in other months offers to look there", () => {
  setup({ actQ: "market" }); assert.match(get("vActivity")(), /1 match in other months.*Search all time/s);
  setup({ actQ: "nothing like this" }); assert.match(get("vActivity")(), /No transactions match that search/);
});

test("categories get a picture from their name, or keep their first letter", () => {
  setup();
  const icon = get("catIcon");
  for (const c of ["Groceries", "Eating out", "Rent", "Transport", "Subscriptions", "Phone", "Salary", "Interest", "Trading – Prop firm fees", "Clothes"]) assert.match(icon(c), /^<svg/, c);
  assert.notEqual(icon("Rent"), icon("Trading – Payout"));
  assert.equal(icon("Business income"), icon("Salary"));
  for (const c of ["Training", "Theatre", "Heating", "Parents"]) assert.equal(icon(c), "", c); // part of a word isn't a match
  assert.equal(icon("Zzz"), ""); assert.equal(icon("Catering"), ""); assert.equal(icon(undefined), "");
  assert.match(get("vActivity")(), /aria-hidden="true">Z<\/span>/);
});

test("More is grouped, and keeps every page it had", () => {
  setup();
  const h = get("vMore")();
  for (const v of ["calendar", "work", "people", "trading", "trips", "tax", "plan", "data", "settings"]) assert.match(h, new RegExp(`data-go="${v}"`), v);
  assert.match(h, /data-act="import"/); assert.doesNotMatch(h, /Erase all data/);
  S.cfg = { ...S.cfg, features: { people: false, trading: false, loans: false } }; assert.doesNotMatch(get("vMore")(), /data-go="(people|trading)"/);
  const d = get("vData")();
  assert.match(d, /Download CSV|Downloads aren't available/); assert.match(d, /Load changes from Claude/);
});
