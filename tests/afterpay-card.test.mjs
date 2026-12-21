// Afterpay as a card in the stack: what's left to pay, the next payment, its place in the order, and its form's clean-up.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { loadApp } from "./app-harness.mjs";

const html = readFileSync(new URL("../index.html", import.meta.url), "utf8");
const get = loadApp();
const S = get("S"), today = get("today")(), addDays = get("addDays");
const plain = (x) => JSON.parse(JSON.stringify(x));

function setup(bnpl, tx = [], on = true) {
  S.cfg = { currency: "AUD", features: { bnpl: on }, recurring: [], goals: [], bnpl,
    categories: [{ name: "Shopping", kind: "Expense" }, { name: "Pay", kind: "Income" }],
    accounts: [{ name: "Everyday", kind: "everyday", opening: 1000 }, { name: "Savings", kind: "savings", opening: 500 }] };
  S.tx = tx; S.props = []; S.month = today.slice(0, 7);
}
const shoes = { id: "b1", name: "Shoes", amount: 25, count: 3, next: addDays(today, 3), cad: "fortnight", category: "Shopping", from: "", skipped: [] };
const desk = { id: "b2", name: "Desk", amount: 40.5, count: 2, next: addDays(today, 3), cad: "fortnight", category: "Shopping", from: "", skipped: [] };
const phone = { id: "b3", name: "Phone", amount: 60, count: 4, next: addDays(today, 10), cad: "fortnight", category: "Shopping", from: "", skipped: [] };

test("the card's total is everything still to pay, and the next payment adds up purchases due that day", () => {
  setup([shoes, desk, phone]);
  const s = get("bnplSum")();
  const sum = ["b1", "b2", "b3"].map((id) => get("bnplLeft")(S.cfg.bnpl.find((b) => b.id === id)).owing).reduce((a, b) => a + b, 0);
  assert.equal(s.owing, 75 + 81 + 240);
  assert.equal(s.owing, Math.round(sum * 100) / 100);
  assert.equal(s.next, addDays(today, 3));
  assert.equal(s.nextAmt, 65.5);
  assert.equal(s.on.length, 3);
});

test("a logged payment comes off, and a purchase with nothing left counts as paid off", () => {
  const one = { ...shoes, count: 1 };
  setup([one], [{ id: "t1", date: today, type: "Expense", account: "Everyday", category: "Shopping", amount: 25, rec: "bnpl:b1@" + one.next }]);
  const s = get("bnplSum")();
  assert.deepEqual([s.owing, s.on.length, s.all.length, s.next], [0, 0, 1, null]);
  assert.match(get("vBnpl")(), /Paid off/);
});

test("the card shows in the stack only when Afterpay is switched on, and isn't added into All cards", () => {
  setup([shoes]);
  const h = get("cardsHome")();
  assert.match(h, /data-act="bnplopen"/);
  assert.match(h, /Still to pay/);
  assert.match(h, /All 2 cards combined/);
  assert.equal(get("cardTotals")().net, 1500);
  setup([shoes], [], false);
  assert.doesNotMatch(get("cardsHome")(), /bnplopen/);
});

test("switched on with nothing bought yet, the card still shows, so there's a way to add one", () => {
  setup([]);
  assert.match(get("cardsHome")(), /Nothing to pay/);
  assert.match(get("vBnpl")(), /data-act="bnpladd"/);
});

test("Afterpay takes its place in the card order, and goes last until moved", () => {
  setup([shoes]);
  const order = () => [...get("cardsHome")().matchAll(/data-a="([^"]+)"/g)].map((m) => m[1]).filter((n) => !n.includes(" "));
  assert.deepEqual(order().slice(0, 3), ["Everyday", "Savings", "__afterpay"]);
  get("cardOrderIn")(S.cfg, ["__afterpay", "Savings", "Everyday"]);
  assert.equal(S.cfg.bnplPos, 0);
  assert.deepEqual(order().slice(0, 3), ["__afterpay", "Savings", "Everyday"]);
  assert.deepEqual(plain(get("bankCards")().map((a) => a.name)), ["Savings", "Everyday"], "pickers and totals still see only accounts");
});

test("with one account and Afterpay, there's no All cards and the front card is shown whole", () => {
  setup([shoes]);
  S.cfg.accounts = S.cfg.accounts.slice(0, 1);
  const h = get("cardsHome")();
  assert.doesNotMatch(h, /allcards/);
  assert.equal((h.match(/bcpeek/g) || []).length, 1);
});

test("a purchase is cleaned up the same way wherever it's saved", () => {
  const x = get("cleanBnpl")({ name: "  Lamp ", amount: "19.999", count: "99", cad: "" });
  assert.deepEqual([x.name, x.amount, x.count, x.cad, x.skipped.length], ["Lamp", 20, 60, "fortnight", 0]);
  assert.match(x.id, /^b/);
  assert.equal(get("cleanBnpl")({ count: -3 }).count, 0);
});

test("Settings no longer has an Afterpay section", () => {
  assert.doesNotMatch(html, /data-k="bnpl"/);
  assert.doesNotMatch(html, /\["bnpl","Afterpay",\(/);
  assert.match(html, /\["bnpl","Afterpay","Buy now, pay later/, "the on/off switch stays in What to track");
});

test("a total splits like Afterpay: equal payments, odd cents on the first", () => {
  const split = get("splitTotal");
  assert.deepEqual(plain(split(100.03, 4)), [25.03, 25, 25, 25]);
  assert.deepEqual(plain(split(100, 4)), [25, 25, 25, 25]);
  assert.deepEqual(plain(split(10, 3)), [3.34, 3.33, 3.33]);
  assert.equal(split(10, 3).reduce((a, b) => a + b, 0).toFixed(2), "10.00");
  assert.deepEqual(plain(split(0, 4)), []);
  assert.deepEqual(plain(split(50, 0)), []);
});

test("uneven payments: what's left and the next payment use each payment's own amount", () => {
  const lamp = get("cleanBnpl")({ id: "b9", name: "Lamp", amts: [25.03, 25, 25, 25], count: 4, next: addDays(today, 1), cad: "fortnight", category: "Shopping" });
  assert.deepEqual(plain(lamp.amts), [25.03, 25, 25, 25]);
  assert.equal(lamp.amount, 25);
  setup([lamp]);
  const l = get("bnplLeft")(lamp);
  assert.deepEqual([l.owing, l.nextAmt, l.same], [100.03, 25.03, false]);
  assert.equal(get("bnplSum")().nextAmt, 25.03);
  const due = get("upcomingIn")(today, addDays(today, 60)).filter((u) => u.r.bnplId === "b9").map((u) => u.r.amount);
  assert.deepEqual(plain(due), [25.03, 25, 25, 25]);
  // once the first is logged, the rest are all the same again
  setup([lamp], [{ id: "t1", date: today, type: "Expense", account: "Everyday", category: "Shopping", amount: 25.03, rec: "bnpl:b9@" + lamp.next }]);
  const l2 = get("bnplLeft")(lamp);
  assert.deepEqual([l2.owing, l2.n, l2.same], [75, 3, true]);
});

test("equal payments don't keep a list, and an old purchase without one still works", () => {
  const x = get("cleanBnpl")({ amts: [20, 20, 20], count: 3 });
  assert.equal(x.amts, undefined);
  assert.equal(x.amount, 20);
  setup([shoes]);
  assert.equal(get("bnplLeft")(shoes).owing, 75);
});

test("paying off early: the rest of the plan is skipped, so nothing's left and nothing's due", () => {
  const b = { ...phone, skipped: [] };
  setup([b]);
  b.paidOff = { date: today, amount: 240, dates: get("bnplLeft")(b).dates };
  const l = get("bnplLeft")(b);
  assert.equal(get("bnplLeft")(b, addDays(today, -1)).owing, 240, "before the day it was paid off, it was still owed");
  assert.deepEqual([l.n, l.owing], [0, 0]);
  assert.equal(get("upcomingIn")(today, addDays(today, 90)).filter((u) => u.r.bnplId === "b3").length, 0);
  assert.match(get("vBnpl")(), /Paid off early/);
});

test("the limit: what's owed counts against it, and the rest is left to spend", () => {
  setup([shoes, phone]);
  S.cfg.bnplLimit = 1000;
  const s = get("bnplSum")();
  assert.deepEqual([s.limit, s.owing, s.avail], [1000, 315, 685]);
  assert.match(get("bnplCard")(false, false), /\$685\.00<\/b> available/);
  assert.match(get("vBnpl")(), /Left to spend/);
  S.cfg.bnplLimit = 200;
  assert.equal(get("bnplSum")().avail, -115);
  assert.match(get("vBnpl")(), /Over your limit by/);
  delete S.cfg.bnplLimit;
  assert.equal(get("bnplSum")().limit, 0);
  assert.match(get("vBnpl")(), /Add your Afterpay limit/);
});

test("changing the total on a part-paid purchase only re-splits the payments still to make", () => {
  const lamp = { id: "b7", name: "Lamp", amount: 25, count: 4, next: today, cad: "fortnight", category: "Shopping", skipped: [] };
  setup([lamp], [{ id: "t1", date: today, type: "Expense", account: "Everyday", category: "Shopping", amount: 25, rec: "bnpl:b7@" + today }]);
  get("openBnpl")("b7");
  const BN = () => get("BN");
  assert.deepEqual(plain(get("bnplPaidIdx")()).length, undefined);
  assert.ok(get("bnplPaidIdx")().has(0));
  BN().total = "100.05";
  const a = get("bnplResplit")();
  assert.equal(a[0], 25, "the paid one keeps its amount");
  assert.deepEqual(plain(a.slice(1)), [25.03, 25.01, 25.01]);
  assert.equal(a.reduce((x, y) => x + y, 0).toFixed(2), "100.05");
  BN().count = 3; BN().total = "60";
  assert.deepEqual(plain(get("bnplResplit")()), [25, 17.5, 17.5]);
  get("closeSheets")();
});
