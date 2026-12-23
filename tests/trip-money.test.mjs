// Tests for trip money: foreign cash and accounts, exchange rates, trip mode and trip budgets. Run with `npm test`.
import { test } from "node:test";
import assert from "node:assert/strict";
import { loadApp } from "./app-harness.mjs";

const get = loadApp();
const S = get("S"), today = get("today")(), addDays = get("addDays"), r2 = get("r2");
const plain = (x) => JSON.parse(JSON.stringify(x));
const JPY = (amt) => ({ cur: "JPY", amt });
const trip = (o = {}) => ({ id: "t1", name: "Japan", start: addDays(today, -2), end: addDays(today, 7), budget: 2000, cur: "JPY", sep: true, ...o });
let n = 0;
const tx = (ago, type, account, amount, o = {}) => ({ id: "x" + ++n, date: addDays(today, -ago), type, account, category: type === "Transfer" ? "Transfer" : "Food", desc: "x", amount, to: "", person: "", created: n, ...o });
const topUp = (ago, aud, yen, to = "Yen cash") => tx(ago, "Transfer", "Bank", aud, { to, got: JPY(yen) });
const spend = (ago, yen, o = {}) => tx(ago, "Expense", "Yen cash", 0, { loc: JPY(yen), trip: "t1", ...o });
function setup(list = [], t = trip()) {
  S.cfg = { currency: "AUD", features: {}, recurring: [], goals: [], loans: [], trips: t ? [t] : [],
    accounts: [{ name: "Bank", kind: "everyday", opening: 3000 }, { name: "Yen cash", kind: "cash", cur: "JPY", trip: "t1", opening: 0 }, { name: "Yen account", kind: "everyday", cur: "JPY", trip: "t1", opening: 0 }],
    categories: [{ name: "Food", kind: "Expense", budget: 400 }, { name: "Bank fees", kind: "Expense" }, { name: "Salary", kind: "Income" }] };
  S.props = []; S.tx = list; settle();
}
// Save what the app would save, as the store does.
function settle() {
  const s = get("fxSettle")(S.tx), m = new Map(S.tx.map((t) => [t.id, t]));
  for (const [p, d] of s.puts) m.set(p.slice(3), { id: p.slice(3), ...d });
  for (const p of s.dels) m.delete(p.slice(3));
  S.tx = [...m.values()]; return plain(s);
}
const bal = () => plain(get("balances")()), loc = (a) => get("locBal")(a), amt = (t) => S.tx.find((x) => x.id === t.id).amount;

test("changing money and spending all of it leaves nothing in either currency", () => {
  const list = [topUp(2, 500, 48000), spend(1, 1000), spend(1, 33333), spend(0, 13667)];
  setup(list);
  assert.equal(loc("Yen cash"), 0); assert.equal(bal()["Yen cash"], 0); assert.equal(bal().Bank, 2500);
  const st = get("tripStats")(trip()); assert.equal(st.spent, 500); // the exchange itself isn't spending
  assert.equal(get("monthStats")(today.slice(0, 7)).xfer >= 0, true);
});

test("a second exchange averages the cost of what's left", () => {
  const a = spend(2, 5000), b = spend(0, 1000); setup([topUp(3, 100, 10000), a, topUp(1, 100, 5000), b]);
  assert.equal(amt(a), 50); assert.equal(amt(b), 15); // 10,000 yen that cost $150
});

test("correcting a withdrawal re-prices what was spent from it, and running again changes nothing", () => {
  const t = topUp(2, 100, 10000), a = spend(1, 4000), b = spend(0, 6000); setup([t, a, b]);
  assert.deepEqual([amt(a), amt(b)], [40, 60]);
  S.tx = S.tx.map((x) => (x.id === t.id ? { ...x, amount: 110 } : x)); settle();
  assert.deepEqual([amt(a), amt(b), bal()["Yen cash"]], [44, 66, 0]);
  assert.deepEqual(settle(), { puts: [], dels: [], miss: [] });
});

test("foreign account to cash moves the cost with it, so net worth stays the same", () => {
  const mv = tx(1, "Transfer", "Yen account", 0, { to: "Yen cash", loc: JPY(4000), got: JPY(4000) });
  setup([topUp(2, 100, 10000, "Yen account"), mv]);
  assert.deepEqual([bal()["Yen account"], bal()["Yen cash"], loc("Yen account"), loc("Yen cash")], [60, 40, 6000, 4000]);
  assert.equal(get("netWorthAt")(today).net, 3000);
});

test("changing leftovers back records the loss once, and drops it when the transfer goes", () => {
  const back = tx(0, "Transfer", "Yen cash", 85, { to: "Bank", loc: JPY(10000) }); setup([topUp(2, 100, 10000), back]);
  const d = S.tx.find((t) => t.fxd === back.id);
  assert.deepEqual([d.amount, d.type, d.category, d.account, d.trip], [15, "Expense", "Bank fees", "Yen cash", "t1"]);
  assert.deepEqual([bal()["Yen cash"], loc("Yen cash"), bal().Bank], [0, 0, 2985]);
  assert.deepEqual(settle().puts, []);
  S.tx = S.tx.filter((t) => t.id !== back.id); settle();
  assert.equal(S.tx.some((t) => t.fxd), false); assert.equal(bal()["Yen cash"], 100);
});

test("spending before any exchange uses the trip's rate; with no rate it's reported", () => {
  const a = spend(0, 5000); setup([a], trip({ rate: 100 })); assert.equal(amt(a), 50);
  setup([spend(0, 5000)]); assert.equal(get("fxSettle")(S.tx).miss.length, 1);
});

test("a refund in foreign money goes back in at the same cost", () => {
  const a = spend(1, 4000), r = spend(0, -4000); setup([topUp(2, 100, 10000), a, r]);
  assert.deepEqual([amt(a), amt(r), bal()["Yen cash"], loc("Yen cash")], [40, -40, 100, 10000]);
});

test("the trip rate is the one typed, or the average exchanged", () => {
  setup([topUp(2, 100, 9000), topUp(1, 100, 11000)]);
  assert.equal(get("tripRate")(trip()), 100); assert.equal(get("tripRate")(trip({ rate: 95 })), 95); assert.equal(get("tripRate")(trip({ cur: "AUD" })), 1);
});

test("trip money is kept out of safe to spend, the card stack and overdrawn warnings", () => {
  setup([topUp(1, 500, 48000)]);
  assert.equal(get("safeCalc")().have, 2500); assert.deepEqual(plain(get("bankCards")()).map((a) => a.name), ["Bank"]);
  setup([spend(0, 500)], trip({ rate: 100 })); assert.equal(get("overdrawn")(get("balances")()), "");
  assert.equal(get("payFrom")({}), "Bank");
});

test("a home-currency trip account rejoins everyday money when the trip ends", () => {
  const isT = (t) => { setup([], t); return get("isTripAcct")({ name: "Travel card", kind: "everyday", trip: "t1" }); };
  assert.equal(isT(trip()), true); assert.equal(isT(trip({ end: addDays(today, -1) })), false); assert.equal(isT(null), false);
});

test("trip spending skips monthly budgets only when the trip says so, and still counts as money out", () => {
  const e = () => tx(0, "Expense", "Bank", 70, { trip: "t1" }), m = today.slice(0, 7);
  setup([e()]); let st = get("monthStats")(m); assert.deepEqual([st.bud.Food || 0, st.out, st.fromTrips], [0, 70, 70]);
  setup([e()], trip({ sep: undefined })); st = get("monthStats")(m); assert.deepEqual([st.bud.Food, st.out, st.fromTrips], [70, 70, 0]);
});

test("trip mode turns on and off with its dates", () => {
  const on = (o) => { setup([], trip(o)); const t = get("tripOn")(); return t ? t.id : null; };
  assert.equal(on({}), null); assert.equal(on({ modeFrom: addDays(today, -2) }), "t1"); assert.equal(on({ modeFrom: today }), "t1");
  assert.equal(on({ modeFrom: addDays(today, 1) }), null); assert.equal(on({ modeFrom: addDays(today, -9), end: addDays(today, -1) }), null);
  const l = plain(get("setTripMode")([trip({ modeFrom: today }), trip({ id: "t2" })], "t2", today));
  assert.deepEqual(l.map((t) => t.modeFrom || ""), ["", today]);
});

test("money from a trip account, or spent early in trip mode, goes to the trip", () => {
  const later = { start: addDays(today, 5), end: addDays(today, 9) }, f = (o) => get("txTrip")({ type: "Expense", date: today, account: "Bank", ...o });
  setup([], trip(later)); assert.equal(f({}), null); assert.equal(f({ account: "Yen cash" }), "t1"); assert.equal(f({ account: "Yen cash", trip: false }), null);
  setup([], trip({ ...later, modeFrom: today })); assert.equal(f({}), "t1");
});

test("the total budget is the one typed, or what the categories add up to", () => {
  setup(); const b = { Food: 600, "Bank fees": 50.5 };
  assert.equal(get("tripStats")(trip({ budget: 0, budgets: b })).budget, 650.5); assert.equal(get("tripStats")(trip({ budgets: b })).budget, 2000);
});

test("renaming a category or an account carries the trip with it", () => {
  setup([topUp(1, 100, 10000)], trip({ budgets: { Food: 600 } }));
  assert.deepEqual(plain(get("renameCatIn")(plain(S.cfg), "Food", "Meals")).trips[0].budgets, { Meals: 600 });
  const c = plain(get("renameAcctIn")(plain(S.cfg), "Yen cash", "Wallet")), a = c.accounts.find((x) => x.name === "Wallet");
  assert.deepEqual([a.cur, a.trip], ["JPY", "t1"]);
  const t = get("renameAcctTx")(S.tx[0], "Yen cash", "Wallet"); assert.deepEqual([t.to, t.got.amt], ["Wallet", 10000]);
});

test("the add sheet takes the account's currency and shows it again when editing", () => {
  const a = spend(0, 4000); setup([topUp(1, 100, 10000), a]); const F = get("(f)=>{F=f}"), e = () => [get("entryCur")(), get("gotCur")()];
  F({ type: "Expense", account: "Yen cash", date: today }); assert.deepEqual(e(), ["JPY", ""]); assert.equal(get("homePrice")(6000), 60);
  F({ type: "Transfer", account: "Bank", to: "Yen cash", date: today }); assert.deepEqual(e(), ["AUD", "JPY"]);
  F({ type: "Transfer", account: "Yen account", to: "Yen cash", date: today }); assert.deepEqual(e(), ["JPY", ""]);
  F({ type: "Transfer", account: "Yen cash", to: "Bank", date: today }); assert.deepEqual(e(), ["JPY", "AUD"]);
  F({ type: "Expense", account: "Bank", date: today }); assert.equal(e()[0], "AUD"); // trip mode is off
  S.cfg = { ...S.cfg, trips: [trip({ modeFrom: today })] };
  assert.equal(e()[0], "JPY"); F({ type: "Expense", account: "Bank", date: today, inCur: "AUD" }); assert.equal(e()[0], "AUD");
  const i = get("editInit")(S.tx.find((t) => t.id === a.id)); assert.deepEqual([i.amount, i.inCur], ["4000", "JPY"]);
  F(null);
});

test("a usual never changes the currency of what's being typed", () => {
  setup([tx(3, "Expense", "Bank", 5, { desc: "Coffee" }), tx(2, "Expense", "Bank", 5, { desc: "Coffee" })]);
  get("(f)=>{F=f}")({ id: null, type: "Expense", amount: "", desc: "", category: "", account: "Yen cash", to: "", person: "", date: today, touched: {} });
  get("useUsual")(get("usualList")("Expense")[0], true); const f = get("F");
  assert.deepEqual([f.account, f.amount, f.category], ["Yen cash", "", "Food"]); get("(f)=>{F=f}")(null);
});

test("a trip at home has no currency questions", () => {
  setup([], trip({ cur: "AUD", modeFrom: today })); get("(f)=>{F=f}")({ type: "Expense", account: "Bank", date: today });
  assert.equal(get("fxBox")(), ""); assert.equal(get("entryCur")(), "AUD"); get("(f)=>{F=f}")(null);
});

test("amounts show in their own currency's style", () => {
  const m = get("moneyIn"); assert.equal(m(48000, "JPY"), "¥48,000"); assert.equal(m(4.5, "EUR"), "€4.50"); assert.equal(m(-12, "GBP"), "−£12");
  assert.equal(m(5, "USD"), "USD\u00a05"); // the same sign as at home, so the code
});

test("trip Home and the Trips page draw in every state", () => {
  for (const o of [{}, { start: addDays(today, 3) }, { budget: 0 }, { budgets: { Food: 100 } }, { cur: undefined, sep: undefined }, { end: addDays(today, -1) }]) {
    setup([topUp(1, 100, 10000), spend(0, 3000)], trip(o)); assert.match(get("vTripHome")(S.cfg.trips[0]), /Trip money/); assert.match(get("vTrips")(), /Japan/); }
});

test("switching currency converts what was typed instead of relabelling it", () => {
  const F = get("(f)=>{F=f}"), re = get("reCur"), v = tx(0, "Expense", "Bank", 10.4, { loc: JPY(960), trip: "t1" }); setup([v], trip({ rate: 96, modeFrom: today }));
  F({ type: "Expense", account: "Bank", date: today, amount: "960" }); assert.equal(re("AUD"), "10"); assert.equal(re("JPY"), "960");
  F({ type: "Expense", account: "Bank", date: today, amount: "10", inCur: "AUD" }); assert.equal(re("JPY"), "960");
  F(get("editInit")(v)); assert.equal(re("AUD"), "10.4"); // the saved amount, not a new estimate
  S.cfg = { ...S.cfg, trips: [trip({ modeFrom: today })] }; F({ type: "Expense", account: "Bank", date: today, amount: "10", inCur: "AUD" }); assert.equal(re("JPY"), ""); F(null);
});

test("an old expense stays on its trip when its account moves to a newer one", () => {
  const a = spend(1, 1000, { trip: "t0" }); setup([topUp(2, 100, 10000), a]); S.cfg = { ...S.cfg, trips: [trip(), trip({ id: "t0", start: addDays(today, -30), end: addDays(today, -20) })] };
  assert.equal(get("txTrip")({ ...a }), "t0");
});

test("the Home switch is there with no trip, before one, during one and in trip mode", () => {
  const sw = (t) => { setup([], t); return get("tripSwitch")(); };
  assert.match(sw(null), /tripfirst.*aria-pressed="false"/); assert.match(sw(trip({ end: addDays(today, -1) })), /tripfirst/);
  assert.match(sw(trip({ start: addDays(today, 3) })), /starts .*data-act="tripmode" data-id="t1" aria-pressed="false"/);
  assert.match(sw(trip()), /on now.*aria-pressed="false"/);
  assert.match(sw(trip({ modeFrom: today })), /aria-pressed="true"/);
  assert.match(get("vTripHome")(S.cfg.trips[0]), /^<section class="card triptop">/);
});

test("a budget from the money brought follows it through cash, exchange, deposit and spending", () => {
  const tr = trip({ fromCash: true, budget: 0 }), st = () => { const x = get("tripStats")(S.cfg.trips[0]); return [x.budget, x.remain, x.spent]; };
  const run = (l) => { setup(l, tr); S.cfg = { ...S.cfg, accounts: [...S.cfg.accounts, { name: "AUD cash", kind: "cash", trip: "t1", opening: 0 }] }; settle(); };
  const out = tx(2, "Transfer", "Bank", 1000, { to: "AUD cash" }), swap = tx(2, "Transfer", "AUD cash", 800, { to: "Yen cash", got: JPY(76000) });
  const dep = tx(1, "Transfer", "Yen cash", 0, { to: "Yen account", loc: JPY(38000), got: JPY(38000) });
  run([]); assert.deepEqual(st(), [0, 0, 0]);
  run([out]); assert.deepEqual(st(), [1000, 1000, 0]);
  run([out, swap]); assert.deepEqual(st(), [1000, 1000, 0]);
  run([out, swap, dep]); assert.deepEqual(st(), [1000, 1000, 0]); assert.equal(bal()["Yen account"], 400);
  run([out, swap, dep, spend(0, 9500), tx(0, "Expense", "Yen account", 0, { loc: JPY(9500), trip: "t1" })]); assert.deepEqual(st(), [1000, 800, 200]);
  run([out, swap, tx(0, "Expense", "Bank", 50, { trip: "t1" })]); assert.deepEqual(st(), [1050, 1000, 50]); // a home card doesn't use up the cash
});

test("a new expense starts on local money that has something in it", () => {
  const at = (l) => { setup(l, trip({ modeFrom: today })); S.cfg = { ...S.cfg, accounts: [...S.cfg.accounts.slice(0, 1), { name: "AUD cash", kind: "cash", trip: "t1", opening: 200 }, ...S.cfg.accounts.slice(1)] }; settle(); return get("defaultAccount")(); };
  assert.equal(at([]), "AUD cash"); // nothing changed yet
  assert.equal(at([topUp(1, 100, 10000)]), "Yen cash");
  assert.equal(at([tx(1, "Expense", "AUD cash", 5), topUp(1, 100, 10000)]), "Yen cash");
  assert.equal(at([topUp(2, 100, 10000), topUp(2, 100, 10000, "Yen account"), tx(1, "Expense", "Yen account", 0, { loc: JPY(500) })]), "Yen account");
  assert.equal(at([topUp(2, 100, 10000), topUp(2, 100, 10000, "Yen account"), spend(1, 10000)]), "Yen account");
});

test("once money is changed, the trip is counted in its own currency from the real amounts", () => {
  const view = (l, o) => { setup(l, trip({ fromCash: true, budget: 0, ...o })); return plain(get("tripView")(S.cfg.trips[0])); }, pick = (v) => [v.cur, v.budget, v.remain, v.spent, v.today, v.perDayLeft];
  assert.equal(view([]).cur, "AUD"); assert.equal(view([], { rate: 90 }).cur, "AUD"); // a typed rate isn't money changed
  assert.deepEqual(pick(view([topUp(2, 800, 76000), spend(1, 6000), spend(0, 2000)])), ["JPY", 76000, 68000, 8000, 2000, 8500]);
  // more yen at another rate adds exactly the yen received
  assert.deepEqual(pick(view([topUp(2, 800, 76000), spend(1, 6000), topUp(0, 100, 11000)])).slice(1, 4), [87000, 81000, 6000]);
  // paid by a card from home: goes by the rate
  assert.equal(view([topUp(2, 100, 10000), tx(0, "Expense", "Bank", 20, { trip: "t1" })]).spent, 2000);
});

test("category budgets typed in dollars or yen both show in the trip's currency", () => {
  const l = [topUp(2, 100, 10000), spend(0, 3000)], v = (o) => { setup(l, trip(o)); return plain(get("tripView")(S.cfg.trips[0])); };
  let x = v({ budgets: { Food: 600 } }); assert.deepEqual([x.bud.Food, x.budget, x.byCat.Food], [60000, 200000, 3000]);
  x = v({ budget: 0, budCur: "JPY", budgets: { Food: 50000 } }); assert.deepEqual([x.bud.Food, x.budget, x.home.budget], [50000, 50000, 500]);
  get("tripEdit")("t1"); assert.deepEqual([get("TR").bcur, get("TR").budgets.Food], ["JPY", "50000"]);
  setup(l, trip({ budgets: { Food: 600 } })); get("tripEdit")("t1"); assert.deepEqual([get("TR").bcur, get("TR").budgets.Food, get("TR").budget], ["JPY", "60000", "200000"]); get("()=>{TR=null}")();
});

test("trip lists lead with the local price, other lists with the home one", () => {
  setup([topUp(1, 100, 10000), spend(0, 3000)]); const t = S.tx.find((x) => x.loc), amt = (h) => h.match(/amt num[^>]*>([^<]*)</)[1];
  assert.equal(amt(get("tripRow")(t)), "−¥3,000"); assert.equal(amt([t].map(get("txRow"))[0]), "−$30.00");
});
