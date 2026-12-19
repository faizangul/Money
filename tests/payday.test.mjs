// Tests for expected pay, safe to spend around payday, the budget total and prop trading. Run with `npm test`.
import { test } from "node:test";
import assert from "node:assert/strict";
import { loadApp } from "./app-harness.mjs";

const get = loadApp();
const plain = (x) => JSON.parse(JSON.stringify(x));
const S = get("S"), today = get("today")(), addDays = get("addDays"), ym = get("ym");
const safe = () => plain(get("safeCalc")()), est = () => plain(get("payEst")());
let n = 0;
const tx = (d, type, account, category, amount, o = {}) => ({ id: "t" + ++n, date: d, type, account, category, amount, desc: "", to: "", created: n, ...o });

// paid every fortnight; inDays is how far away the next pay is (0 = today, negative = late)
function setup(inDays, txs = [], pay = {}) {
  const payday = addDays(today, inDays);
  S.cfg = {
    currency: "AUD", features: { trading: true, goals: false }, nudges: {},
    accounts: [{ name: "Main", kind: "everyday", opening: 80 }, { name: "Card2", kind: "everyday", opening: 0 }, { name: "Sav", kind: "savings", opening: 0 }],
    categories: [{ name: "Salary", kind: "Income", budget: 0 }, { name: "Rent", kind: "Expense", budget: 1200 }, { name: "Food", kind: "Expense", budget: 300 }, { name: "Fees", kind: "Expense", budget: 0, role: "propfees" }, { name: "Payouts", kind: "Income", budget: 0, role: "payout" }],
    recurring: [{ id: "pay", desc: "Job", type: "Income", category: "Salary", account: "Main", amount: 1000, cadence: "fortnight", anchor: addDays(payday, -28), pay: true, skipped: [addDays(payday, -28), addDays(payday, -14)], ...pay },
      { id: "rent", desc: "Rent", type: "Expense", category: "Rent", account: "Main", amount: 900, cadence: "4weeks", anchor: payday, skipped: [] }],
    goals: [], loans: [], bnpl: [],
  };
  S.tx = txs; S.props = []; S.draft = null; S.demo = false;
  return payday;
}

test("expected pay is the average of recent pays, once there are two", () => {
  setup(3); assert.equal(est(), null);
  const p = (k, a, o) => tx(addDays(today, 3 - 14 * k), "Income", "Main", "Salary", a, o);
  setup(3, [p(1, 1500)]); assert.equal(est(), null);
  setup(3, [p(1, 2000), p(2, 1500)]); assert.deepEqual(est(), { amt: 1750, n: 2 });
  setup(3, [p(1, 2000), p(2, 1500), p(3, 1000), p(4, 9000)]); assert.deepEqual(est(), { amt: 1500, n: 3 });
  assert.equal(get("upcoming")().find((u) => u.r.pay).r.amount, 1500);
  assert.equal(S.cfg.recurring[0].amount, 1000); // the saved amount isn't touched
  // money that isn't this pay doesn't count
  setup(3, [p(1, 2000), p(2, 1500, { rec: "other@x" }), tx(addDays(today, -4), "Income", "Main", "Salary", 50)]); assert.equal(est(), null);
  setup(3, [p(1, 2000), p(2, 1500)], { payFixed: true }); assert.equal(est(), null);
  assert.equal(get("payAmt")(), 1000);
});

test("before payday: free money now, and what's left after that pay and its bills", () => {
  const d = setup(3), c = safe();
  assert.equal(c.safe, 80); assert.equal(c.days, 3); assert.equal(c.due, null);
  assert.deepEqual([c.after.d, c.after.to, c.after.inc, c.after.bt, c.after.left, c.after.days], [d, addDays(d, 14), 1000, 900, 180, 14]);
});

for (const late of [0, -3]) test(`pay ${late ? "a few days late" : "due today"} and not logged: no false shortfall`, () => {
  const d = setup(late), c = safe();
  assert.equal(c.due, d); assert.equal(c.safe, 80); assert.equal(c.after.left, 180);
});

test("once the pay is logged, with or without its reminder, it isn't counted twice", () => {
  for (const o of [{ rec: "pay@" + today }, {}]) {
    setup(0, [tx(today, "Income", "Main", "Salary", 1100, o)]);
    const c = safe();
    assert.equal(c.due, null); assert.equal(c.safe, 80 + 1100 - 900);
    assert.equal(c.np, addDays(today, 14));
  }
});

test("a pay more than a week late stops being assumed, and a shortfall after payday shows", () => {
  setup(-8); let c = safe();
  assert.equal(c.due, null); assert.equal(c.safe, 80 - 900);
  setup(3, [], { amount: 500 }); c = safe();
  assert.equal(c.after.left, -320);
});

test("pay logged early moves safe to spend to the pay after", () => {
  const d = setup(2, [tx(today, "Income", "Main", "Salary", 1000, { rec: "pay@" + addDays(today, 2) })]);
  assert.equal(safe().np, addDays(d, 14));
});

test("the budget total counts unpaid bills and spending with no budget", () => {
  setup(0, [tx(today, "Expense", "Main", "Food", 100), tx(today, "Expense", "Main", "Fees", 450)]);
  S.month = ym(today);
  const h = get("vBudget")();
  assert.match(h, /\$900<\/b><small>Bills to come/);
  assert.match(h, /\$50<\/b><small>Left/); // 1500 - 550 - 900
  assert.match(h, /\$450 of your spending has no budget set/);
  S.cfg.recurring[1].amount = 1000;
  S.tx = [...S.tx];
  assert.match(get("vBudget")(), /\$50<\/b><small>Over budget/);
  S.cfg = { ...S.cfg, recurring: S.cfg.recurring.map((r) => (r.id === "rent" ? { ...r, amount: 1300 } : r)) };
  assert.match(get("vBudget")(), /\$100 over with bills/);
});

test("prop fees logged as spending count, and nothing counts twice", () => {
  setup(3, [tx(today, "Expense", "Card2", "Fees", 200), tx(today, "Expense", "Card2", "Fees", 100), tx(today, "Income", "Main", "Payouts", 150)]);
  const tt = () => plain(get("tradingTotals")());
  assert.deepEqual([tt().fees, tt().pay, tt().net, tt().buys, tt().loose.length], [300, 150, -150, 2, 2]);
  S.props = [{ id: "a", date: addDays(today, -2), cost: 200, payouts: 150, status: "Passed" }]; // the same fee, entered before the link existed
  assert.deepEqual([tt().fees, tt().pay, tt().buys, tt().loose.length], [300, 150, 2, 1]);
  S.props = [...S.props, { id: "b", date: today, cost: 75, payouts: 0, status: "Failed" }]; // never logged as spending
  assert.deepEqual([tt().fees, tt().buys], [375, 3]);
  S.props = [1, 2].map((k) => ({ id: "c" + k, date: today, cost: 100, payouts: 0, status: "Failed", tx: S.tx[0].id })); // two accounts in one purchase
  assert.deepEqual([tt().fees, tt().buys, tt().loose.length], [300, 2, 1]);
});

test("one purchase saves the move, the fee and each account, and leaves nothing behind", () => {
  setup(3, [tx(today, "Transfer", "Sav", "Transfer", 10, { to: "Card2" })]);
  const base = { firm: "Firm", size: 50000, stage: "Challenge", date: today, cost: "318.61", qty: "2", status: "In progress", payouts: 0, notes: "", logFee: true, feeAcct: "Card2", topFrom: "Main", top: "" };
  const before = plain(get("balances")());
  const add = (p) => { const l = plain(get("propDocs")(p, before)); return { l, tx: l.filter(([k]) => k.startsWith("tx/")).map(([k, d]) => ({ id: k.slice(3), ...d })), props: l.filter(([k]) => k.startsWith("props/")).map(([k, d]) => ({ id: k.slice(6), ...d })) }; };
  const r = add(base);
  assert.equal(new Set(r.l.map((x) => x[0])).size, 4);
  assert.deepEqual(r.tx.map((t) => [t.type, t.account, t.to, t.amount]), [["Transfer", "Main", "Card2", 308.61], ["Expense", "Card2", "", 318.61]]);
  assert.deepEqual(r.props.map((p) => [p.cost, p.tx]), [[159.30, r.tx[1].id], [159.31, r.tx[1].id]]);
  S.tx = [...S.tx, ...r.tx]; S.props = r.props;
  const bal = plain(get("balances")());
  assert.equal(bal.Card2, 0); assert.equal(bal.Main, 80 - 308.61);
  assert.equal(get("tradingTotals")().fees, 318.61);
  assert.deepEqual(add({ ...base, top: "350" }).tx.map((t) => t.amount), [350, 318.61]);
  assert.deepEqual(add({ ...base, topFrom: "No" }).tx.length, 1);
  assert.deepEqual(add({ ...base, logFee: false }).tx.length, 0);
});

test("the details open with and without bills before payday", () => {
  const sheet = () => get("safeSheet")(get("safeCalc")());
  for (const inDays of [3, 0]) { // the rent falls on payday, so nothing is due before it
    setup(inDays); assert.equal(safe().bills.length, 0);
    assert.match(sheet(), /After payday[\s\S]*Rent[\s\S]*Left after bills/);
  }
  setup(3); S.cfg.recurring[1].anchor = addDays(today, -1); S.tx = [];
  assert.equal(safe().bills.length, 1); assert.match(sheet(), /Overdue/);
});

test("a pay reminder shows the expected amount", () => {
  setup(5); S.cfg.recurring[0].remind = { on: true, before: 0, time: "09:00" };
  const title = (...a) => plain(get("reminderPlan")(S.cfg, today, "00:00", false, ...a)).items.find((x) => x.id.startsWith("pay@")).title;
  assert.match(title(1500), /1,500/); assert.match(title(), /1,000/);
});
