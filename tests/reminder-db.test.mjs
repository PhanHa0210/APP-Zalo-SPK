// Offline PostgreSQL/WASM test: provide the path to a disposable PGlite dist/index.js.
if (!process.env.PGLITE_MODULE) {
  console.error("PGLITE_MODULE is required. See docs/appointment-reminders.md.");
  process.exit(1);
}
import { readFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import assert from "node:assert/strict";
try {
const { PGlite } = await import(pathToFileURL(process.env.PGLITE_MODULE).href);
const db = new PGlite();
const q = (s,p) => db.query(s,p);
const row = async (s,p) => (await q(s,p)).rows[0];
const one = async (s,p) => Object.values(await row(s,p))[0];
await db.exec("create role anon; create role authenticated; create role service_role bypassrls;");
await db.exec(await readFile("supabase/schema.sql","utf8"));
const migration = await readFile("supabase/migrations/202612160001_appointment_reminders.sql","utf8");
await db.exec(migration);
await db.exec(migration);
// Synthetic identifiers are generated in memory; no real people or stock data.
const testPhone = (prefix, n) => ["84", prefix, String(n).padStart(8, "0")].join("");
const fixturePhone = testPhone("8", 0);
const insertCustomer = "insert into customers (phone,name) values ($1,$2) returning id";
const id = await one(insertCustomer,[fixturePhone,"Phép Thử A"]);
const id2 = await one(insertCustomer,[testPhone("9",0),"Phép Thử B"]);
const dates = await row("select (now() at time zone 'Asia/Ho_Chi_Minh')::date + 3 as visit, (now() at time zone 'Asia/Ho_Chi_Minh')::date + 4 as other");
const add = "insert into appointment_reminders(customer_id,visit_date,send_at) values ($1,$2,now()+interval '12 hours') returning id";
const reminder = await one(add,[id,dates.visit]);
assert.equal(await one("select count(*)::int from list_appointment_reminders('pending',now()-interval '1 day',now()+interval '1 day','phep thu a')"),1);
assert.equal(await one("select count(*)::int from list_appointment_reminders('pending',now()-interval '1 day',now()+interval '1 day',$1)",["0"+fixturePhone.slice(2)]),1);
assert.equal(await one("select count(*)::int from list_appointment_reminders('pending',now()-interval '1 day',now()+interval '1 day','KH00126')"),1);
await assert.rejects(q(add,[id,dates.visit]), e=>e.code==="23505");
await assert.rejects(q("insert into appointment_reminders(customer_id,visit_date,send_at) values ($1,$2,now()-interval '12 hours')",[id,dates.other]),e=>e.code==="22007");
assert.equal((await q("update appointment_reminders set visit_date=$2,version=2 where id=$1 and status='pending' and version=1 returning id",[reminder,dates.other])).rows.length,1);
assert.equal((await q("update appointment_reminders set status='canceled' where id=$1 and status='pending' and version=1 returning id",[reminder])).rows.length,0);
assert.equal((await q("update appointment_reminders set status='canceled',version=3 where id=$1 and status='pending' and version=2 returning id",[reminder])).rows.length,1);
assert.equal(await one("select count(*)::int from appointment_reminders where id=$1 and status='canceled'",[reminder]),1);
assert.equal(await one("select count(*)::int from customers"),2);
await db.exec("update clinic_balance set balance_vnd=660; alter table appointment_reminders disable trigger appointment_reminder_schedule_guard;");
const due = await one("insert into appointment_reminders(customer_id,visit_date,send_at) values ($1,$2,now()-interval '1 minute') returning id",[id,dates.visit]);
const stale = await one("insert into appointment_reminders(customer_id,visit_date,send_at,status,claimed_until) values ($1,$2,now()-interval '1 hour','processing',now()-interval '1 minute') returning id",[id2,dates.visit]);
await db.exec("alter table appointment_reminders enable trigger appointment_reminder_schedule_guard;");
await q("select sweep_appointment_reminders()");
assert.equal(await one("select status from appointment_reminders where id=$1",[stale]),"unknown");
const claims = await Promise.all([q("select id,version from claim_appointment_reminder()"),q("select id,version from claim_appointment_reminder()")]);
const flattened = claims.flatMap(r=>r.rows);
assert.equal(flattened.length,1); assert.equal(flattened[0].id,due);
assert.equal((await q("update appointment_reminders set status='canceled' where id=$1 and status='pending' returning id",[due])).rows.length,0);
const finish = "select public.finish_appointment_reminder($1,$2,'accepted','synthetic-msg-id',null,330)";
assert.equal(await one(finish,[due,flattened[0].version]),true);
assert.equal(await one(finish,[due,flattened[0].version]),false);
assert.equal(String(await one("select balance_vnd from clinic_balance where id=1")),"330");
assert.equal(await one("select count(*)::int from list_appointment_reminders('today',now()-interval '1 day',now()+interval '1 day','')"),1);
// 31 December Vietnam is 30 Dec 17:00 UTC to 31 Dec 17:00 UTC.
// Deliberately leave visit_date/send_at as independently chosen fixture values.
const historical = "select count(*)::int from list_appointment_reminders('today','2026-12-30T17:00:00Z','2026-12-31T17:00:00Z','')";
for (const [sentAt, expected] of [
  ["2026-12-30T16:59:59.999Z",0], ["2026-12-30T17:00:00Z",1],
  ["2026-12-31T16:59:59.999Z",1], ["2026-12-31T17:00:00Z",0],
]) {
  await q("update appointment_reminders set sent_at=$2 where id=$1",[due,sentAt]);
  assert.equal(await one(historical), expected, sentAt);
}

assert.equal(await one("select count(*)::int from list_appointment_reminders('exceptions',now()-interval '1 day',now()+interval '1 day','')"),1);
await assert.rejects(db.exec("set role anon; select * from appointment_reminders;"),/permission denied/);
await db.exec("reset role;");
await assert.rejects(db.exec("set role authenticated; select * from claim_appointment_reminder();"),/permission denied/);
await db.close();
console.log("PASS: isolated PostgreSQL/WASM base + migration twice, role denial, queue/search, duplicate and past-time guards, edit/cancel CAS, claim, expired lease, accepted + one debit, today and exceptions.");
} catch(e){console.error(e.message,e.code,e.where,e.stack?.split('\n')[1]);process.exitCode=1;}
