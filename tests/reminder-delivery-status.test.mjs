import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { stripTypeScriptTypes } from "node:module";
import test from "node:test";

function moduleUrl(source) {
  return "data:text/javascript;base64," + Buffer.from(source).toString("base64");
}
const policyText = await readFile(new URL("../lib/reminder-delivery-policy.ts", import.meta.url), "utf8");
const policyUrl = moduleUrl(stripTypeScriptTypes(policyText));
const policy = await import(policyUrl);

test("interactive first inquiry skips a five-minute initial reservation, never a live lease", () => {
  const now = Date.now(), iso = ms => new Date(ms).toISOString();
  const sent = now - 10_000;
  const row = { sent_at: iso(sent), next_delivery_check_at: iso(sent + 300_000) };
  assert.equal(policy.deliveryInquiryEligible(row, now, true), true);
  assert.equal(policy.deliveryInquiryEligible(row, now, false), false);
  assert.equal(policy.deliveryInquiryEligible(row, sent + 4_000, true), false);
  const live = { ...row, next_delivery_check_at: iso(now + policy.DELIVERY_LEASE_MS) };
  assert.equal(policy.deliveryInquiryEligible(live, now, true), false);
  assert.equal(policy.deliveryInquiryEligible(live, now + policy.DELIVERY_LEASE_MS, true), true);
  // At 4:35 from acceptance, a lease can coincide with the initial timestamp.
  assert.equal(policy.deliveryInquiryEligible(row, sent + 275_000, true), false);
});

test("retried status checks are bounded and an unchecked receipt can recover", () => {
  const now = Date.now();
  const row = { sent_at: new Date(now - 20_000).toISOString(), next_delivery_check_at: null };
  assert.equal(policy.deliveryInquiryEligible(row, now, true), true);
  assert.equal(policy.deliveryInquiryEligible(row, now, false), false);
  assert.equal(policy.MAX_VISIBLE_DELIVERY_CHECKS, 6);
  assert.equal(policy.deliveryInquiryRetryDelay("pending", 20_000, true), 15_000);
  assert.equal(policy.deliveryInquiryRetryDelay("pending", 20_000, false), 60_000);
  assert.equal(policy.deliveryInquiryRetryDelay("missing", 20_000, true), 30_000);
  assert.equal(policy.deliveryInquiryRetryDelay("unknown", 20_000, true), 90_000);
});

const mockBindings = moduleUrl(`
export function readFreshZaloAccessToken(db) { return db.readToken(); }
export function getMessageStatus(token, msgId, phone) {
  return globalThis.__inquireTest(token, msgId, phone);
}
`);
const source = await readFile(new URL("../lib/reminder-delivery-server.ts", import.meta.url), "utf8");
const service = await import(moduleUrl(stripTypeScriptTypes(source
  .replace('from "@/lib/reminder-delivery-policy"', `from "${policyUrl}"`)
  .replace('import { getSupabase } from "@/lib/supabase";', '')
  .replace('from "@/lib/zalo"', `from "${mockBindings}"`))));
function memoryDb(rows) {
  return {
    readToken: async () => "synthetic-only",
    from(table) {
      assert.equal(table, "appointment_reminders");
      const matches = [];
      let values, limit = Infinity;
      const chain = {
        select() { return chain; },
        not() { return chain; },
        gte() { return chain; },
        or() { return chain; },
        order() { return chain; },
        limit(value) { limit = value; return chain; },
        in(field, choices) { matches.push(row => choices.includes(row[field])); return chain; },
        eq(field, value) { matches.push(row => row[field] === value); return chain; },
        is(field, value) { return chain.eq(field, value); },
        update(newValues) { values = newValues; return chain; },
        abortSignal() {
          if (values) return chain;
          return Promise.resolve({ data: rows.filter(row => matches.every(fn => fn(row))).slice(0, limit)
            .map(row => ({ ...row })), error: null });
        },
        async maybeSingle() {
          const row = rows.find(row => matches.every(fn => fn(row)));
          if (row) Object.assign(row, values);
          return { data: row ? { id: row.id } : null, error: null };
        },
      };
      return chain;
    },
  };
}

function fixture(state, index = 0) {
  const sent = Date.now() - 20_000;
  return {
    id: `fake-${state}-${index}`, version: 8, status: "accepted", msg_id: state,
    sent_at: new Date(sent).toISOString(),
    next_delivery_check_at: new Date(sent + 5 * 60_000).toISOString(),
    customers: { phone: "84000000000" },
  };
}

test("concurrent visible loads inquire once per receipt; only confirmed delivery mutates sent status", async () => {
  const rows = [fixture("delivered"), fixture("pending"), fixture("missing")];
  const seen = new Map();
  globalThis.__inquireTest = async (_token, id) => {
    seen.set(id, (seen.get(id) ?? 0) + 1);
    return { state: id };
  };
  const db = memoryDb(rows), ids = rows.map(row => row.id);
  const [one, two] = await Promise.all([service.refreshReminderDeliveries(db, ids), service.refreshReminderDeliveries(db, ids)]);
  const results = new Map([...one, ...two]);
  assert.equal(seen.get("delivered"), 1);
  assert.equal(seen.get("pending"), 1);
  assert.equal(seen.get("missing"), 1);
  assert.deepEqual(results.get(ids[0]), { state: "delivered", version: 10 });
  assert.equal(results.get(ids[1]).state, "pending");
  assert.equal(results.get(ids[2]).state, "unknown");
  assert.deepEqual(rows.map(row => row.status), ["delivered", "accepted", "accepted"]);
  assert.deepEqual(rows.map(row => row.msg_id), ["delivered", "pending", "missing"]);
  assert.equal((await service.refreshReminderDeliveries(db, ids)).size, 0);
  assert.equal([...seen.values()].reduce((a, b) => a + b, 0), 3);
});

test("visible refresh limits provider inquiries even with a larger list", async () => {
  const rows = Array.from({ length: 18 }, (_, i) => fixture("pending", i));
  let calls = 0;
  globalThis.__inquireTest = async () => { calls++; return { state: "pending" }; };
  await service.refreshReminderDeliveries(memoryDb(rows), rows.map(row => row.id));
  assert.equal(calls, 6);
});
