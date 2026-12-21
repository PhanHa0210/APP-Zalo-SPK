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
export const ZALO_STATUS_TIMEOUT_MS = 10_000;
export function readFreshZaloAccessToken(db, signal, observe) { return db.readToken(signal, observe); }
export function getMessageStatus(...args) {
  return globalThis.__inquireTest(...args);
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

test("slow provider confirmation uses the normal status budget; telemetry contains no receipt details", async () => {
  const row = fixture("zalo-secret-receipt");
  const caps = [], logs = [];
  const timeout = AbortSignal.timeout, info = console.info;
  AbortSignal.timeout = ms => { caps.push(ms); return timeout(ms); };
  console.info = (...args) => { logs.push(args.join(" ")); };
  globalThis.__inquireTest = async (token, msgId, phone, signal, strict, observe) => {
    assert.equal(strict, true);
    await new Promise((resolve, reject) => {
      const timer = setTimeout(resolve, 3_600);
      signal.addEventListener("abort", () => {
        clearTimeout(timer);
        reject(signal.reason);
      }, { once: true });
    });
    observe({ outcome: "response", httpStatus: 200, providerError: 0, deliveryStatus: 1,
      token, msgId, phone, raw: "fixture raw provider body" });
    return { state: "delivered" };
  };
  try {
    const report = await service.refreshReminderDeliveries(memoryDb([row]), [row.id]);
    assert.equal(report.get(row.id).state, "delivered");
    assert.equal(row.status, "delivered");
    assert.deepEqual([...new Set(caps)].sort((a, b) => a - b), [2_000, 10_000, 20_000]);
    assert.equal(logs.length, 1);
    const event = JSON.parse(logs[0]);
    assert.equal(event.event, "reminder.delivery_check");
    assert.match(event.trace, /^[0-9a-f]{12}$/);
    assert.equal(event.deliveryStatus, 1);
    assert.equal(event.httpStatus, 200);
    assert.equal(event.providerError, 0);
    assert.equal(event.persisted, true);
    assert.ok(event.elapsedMs >= 3_500);
    for (const key of ["token", "msgId", "phone", "raw"]) assert.equal(Object.hasOwn(event, key), false);
    for (const value of ["synthetic-only", row.msg_id, row.id, row.customers.phone, "fixture raw provider body"]) {
      assert.equal(logs[0].includes(value), false);
    }
  } finally {
    AbortSignal.timeout = timeout;
    console.info = info;
  }
});

test("overdue accepted row stays unchanged if preclaim token is stale or PostgREST fails", async () => {
  const row = fixture("test-receipt-desktop");
  const version = row.version;
  row.next_delivery_check_at = new Date(Date.now() - 283_000).toISOString();
  const before = row.next_delivery_check_at, logs = [], info = console.info;
  console.info = value => { logs.push(JSON.parse(value)); };
  globalThis.__inquireTest = async () => { throw new Error("Provider must not be called in preclaim failure"); };
  try {
    const db = memoryDb([row]);
    db.readToken = async (_signal, observe) => {
      observe("token_not_fresh");
      return null;
    };
    const skipped = await service.refreshReminderDeliveries(db, [row.id], true);
    assert.equal(skipped.get(row.id).state, "unknown");
    assert.equal(row.version, version);
    assert.equal(row.next_delivery_check_at, before);
    assert.equal(logs.at(-1).step, "token_not_fresh");
    assert.match(logs.at(-1).trace, /^[0-9a-f]{12}$/);

    const badRead = {
      from(table) {
        const q = db.from(table);
        q.abortSignal = async () => ({ data: null, error: { code: "PGRST201", message: row.customers.phone } });
        return q;
      },
    };
    const invalid = await service.refreshReminderDeliveries(badRead, [row.id], true);
    assert.equal(invalid.size, 0);
    assert.equal(logs.at(-1).step, "read_error");
    assert.equal(logs.at(-1).code, "PGRST201");
    assert.equal(JSON.stringify(logs).includes(row.customers.phone), false);
    assert.equal(row.version, version);
    assert.equal(row.next_delivery_check_at, before);

    const badClaim = {
      readToken: () => "synthetic-only",
      from(table) {
        const q = db.from(table);
        const update = q.update;
        q.update = newValues => {
          update(newValues);
          q.maybeSingle = async () => ({ data: null, error: { code: "57014", message: row.msg_id } });
          return q;
        };
        return q;
      },
    };
    const lost = await service.refreshReminderDeliveries(badClaim, [row.id], true);
    assert.equal(lost.size, 0);
    assert.equal(logs.at(-1).step, "claim_error");
    assert.equal(logs.at(-1).code, "57014");
    assert.equal(JSON.stringify(logs).includes(row.msg_id), false);
    assert.equal(row.version, version);
    assert.equal(row.next_delivery_check_at, before);
  } finally {
    console.info = info;
  }
});
