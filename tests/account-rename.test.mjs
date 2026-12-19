// Tests for renaming an account: every saved reference follows, and balances don't change. Run with `npm test`.
import { test } from "node:test";
import assert from "node:assert/strict";
import { loadApp } from "./app-harness.mjs";

const get = loadApp();
const plain = (x) => JSON.parse(JSON.stringify(x));
const S = get("S"), today = get("today")(), ym = get("ym"), addDays = get("addDays");
const check = (raw, from, names) => plain(get("acctNameCheck")(raw, from, names));

// a store that applies writes to S the way the real snapshots do; failAfter stops it part-way
function fakeDb(batch, failAfter = Infinity) {
  let n = 0;
  const apply = (p, d) => {
    if (n++ >= failAfter) throw new Error("stopped");
    if (p === "app/config") S.cfg = plain(d);
    else { const id = p.slice(3), row = { id, ...plain(d) }; S.tx = S.tx.some((t) => t.id === id) ? S.tx.map((t) => (t.id === id ? row : t)) : [...S.tx, row]; }
  };
  return { doc: (p) => ({ set: async (d) => apply(p, d) }), batch: batch ? async (l) => l.forEach(([p, d]) => apply(p, d)) : null };
}
function load() {
  const st = plain(get("sampleStore")());
  S.cfg = st["app/config"]; S.draft = null; S.draftDirty = false; S.props = []; S.hist = []; S.acct = null; S._intBusy = false;
  S.tx = Object.entries(st).filter(([k]) => k.startsWith("tx/")).map(([k, d]) => ({ id: k.slice(3), ...d }));
}
// everything the app works out from account names, with the renamed account mapped back
function totals(back = (n) => n) {
  const bal = {}, b = plain(get("balances")());
  for (const k in b) bal[back(k)] = b[k];
  return {
    bal, net: plain(get("netWorthAt")(today)).net,
    months: [...new Set(S.tx.map((t) => ym(t.date)))].sort().map((m) => plain(get("monthStats")(m))),
    flow: S.cfg.accounts.map((a) => { const f = get("cardFlow")([a.name], ym(today)); return [back(a.name), f.inc, f.out, f.txs.length]; }),
    due: get("upcoming")().map((u) => [back(u.r.account), u.r.to ? back(u.r.to) : "", u.r.amount, u.d]),
  };
}
// the old name may stay only in text the person typed
const leftovers = (name) => {
  const hits = [], walk = (o, p) => { if (typeof o === "string") { if ((o === name || o.includes(":" + name + "@") || o.endsWith("|" + name)) && !/\.(desc|note|bank)$/.test(p)) hits.push(p); } else if (o && typeof o === "object") for (const k in o) { if (k === name) hits.push(p + "." + k + " (key)"); walk(o[k], p + "." + k); } };
  walk(plain({ cfg: S.cfg, tx: S.tx, draft: S.draft }), ""); return hits;
};

test("names are tidied, and ones that would cause trouble are refused", () => {
  const names = ["Debit 1", "Savings 1", "Old wallet"];
  assert.deepEqual(check("  Comm   Everyday ", "Debit 1", names), { name: "Comm Everyday" });
  assert.deepEqual(check("Debit 1", "Debit 1", names), { same: true });
  assert.deepEqual(check("DEBIT 1", "Debit 1", names), { name: "DEBIT 1" });
  assert.match(check("savings 1", "Debit 1", names).err, /already have/);
  assert.match(check("old wallet", "Debit 1", names).err, /already have/);
  for (const bad of ["  ", "a|b", "x".repeat(41)]) assert.ok(check(bad, "Debit 1", names).err);
});

for (const batch of [true, false]) test(`every sample account can be renamed without moving a cent (${batch ? "saved together" : "one at a time"})`, async () => {
  load(); S.db = fakeDb(batch);
  for (const from of S.cfg.accounts.map((a) => a.name)) {
    const to = from + " @ new", before = totals();
    await get("renameAccount")(from, to);
    assert.deepEqual(totals((n) => (n === to ? from : n)), before, from);
    assert.deepEqual(leftovers(from), [], from);
    assert.equal(S.cfg.acctRen, undefined);
  }
});

test("bills, goals, loans, Afterpay, import rules, drafts and open pages all follow", async () => {
  load();
  Object.assign(S.cfg, {
    accounts: [{ name: "A", kind: "everyday", opening: 1 }, { name: "V", kind: "credit", opening: 0, payFrom: "A" }],
    recurring: [{ id: "r", type: "Transfer", account: "A", to: "V", amount: 1, cadence: "month", anchor: today }],
    goals: [{ id: "g", name: "G", account: "A" }], doneGoals: [{ id: "h", name: "H", account: "A" }],
    loans: [{ id: "l", name: "L", from: "A" }], bnpl: [{ id: "b", name: "B", from: "A" }], impRules: { x: "T>|A", y: "T<|A", z: "E|A" },
  });
  S.tx = [{ id: "1", date: today, type: "Expense", account: "A", to: "", category: "A", desc: "A", amount: 1 }];
  S.draft = plain(S.cfg); S.draft.accounts[0]._orig = "A"; S.acct = "A"; S.hist = [{ view: "acct", acct: "A" }, { view: "home", acct: "V" }];
  S.db = fakeDb(true);
  await get("renameAccount")("A", "Main");
  assert.deepEqual(plain([S.acct, S.hist.map((h) => h.acct)]), ["Main", ["Main", "V"]]);
  for (const c of [S.cfg, S.draft].map(plain)) {
    assert.equal(c.accounts[0].name, "Main"); assert.equal(c.accounts[1].payFrom, "Main");
    assert.deepEqual([c.recurring[0].account, c.recurring[0].to, c.goals[0].account, c.doneGoals[0].account, c.loans[0].from, c.bnpl[0].from], ["Main", "V", "Main", "Main", "Main", "Main"]);
    assert.deepEqual(c.impRules, { x: "T>|Main", y: "T<|Main", z: "E|A" }); // z is a category that happens to share the name
  }
  assert.equal(S.draft.accounts[0]._orig, "Main");
  assert.deepEqual([S.tx[0].account, S.tx[0].category, S.tx[0].desc], ["Main", "A", "A"]);
  S.draft = null;
});

function interest() {
  load();
  Object.assign(S.cfg, { accounts: [{ name: "Sav", kind: "savings", opening: 5000, intOn: true, intAuto: "auto", intRate: 5, intCad: "month", intDate: addDays(today, -40), fee: 3, feeCad: "month", feeDate: addDays(today, -40), feeSkipped: [] }], recurring: [], goals: [], loans: [], bnpl: [] });
  S.tx = [{ id: "s", date: addDays(today, -60), type: "Income", account: "Sav", category: "Other", desc: "", amount: 10 }];
}
test("interest the app already added isn't added again under the new name", async () => {
  interest(); S.db = fakeDb(true);
  await get("autoInterest")();
  const n = S.tx.length, due = get("upcoming")().length;
  assert.ok(n > 1);
  await get("renameAccount")("Sav", "Rainy day");
  await get("autoInterest")();
  assert.equal(S.tx.length, n);
  assert.equal(get("upcoming")().length, due);
});

test("a rename cut off part-way finishes on the next start, and adds nothing meanwhile", async () => {
  interest(); S.db = fakeDb(false);
  await get("autoInterest")();
  const n = S.tx.length, bal = get("balances")().Sav;
  S.db = fakeDb(false, 1); // the settings save works, then storage stops
  await assert.rejects(get("renameAccount")("Sav", "Rainy day"));
  assert.ok(S.cfg.acctRen);
  S.db = fakeDb(false);
  await get("autoInterest")();
  assert.equal(S.tx.length, n);
  await get("resumeAcctRename")();
  assert.equal(S.cfg.acctRen, undefined);
  assert.deepEqual(leftovers("Sav"), []);
  assert.equal(get("balances")()["Rainy day"], bal);
  await get("autoInterest")();
  assert.equal(S.tx.length, n);
});

test("chart scales use round numbers that cover the data", () => {
  for (const [lo, hi] of [[1600, 3782], [-250, 900], [10400, 11800], [0, 7], [990000, 1340000], [5, 5.5]]) {
    const t = plain(get("niceTicks")(lo, hi));
    assert.ok(t.lo <= lo + 1e-6 && t.hi >= hi - 1e-6 && t.at.length >= 2 && t.at.length <= 5, JSON.stringify(t));
    const lab = t.at.map((v) => get("tickFmt")(v, t.step));
    if (t.step >= 1) assert.equal(new Set(lab).size, lab.length, lab.join());
  }
});
