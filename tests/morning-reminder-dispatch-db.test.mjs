// Isolated PostgreSQL/WASM. The production SQL uses clock_timestamp(); only this
// in-memory copy substitutes a controlled clock to exercise the whole 09:00–09:29 window.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
if (!process.env.PGLITE_MODULE) throw new Error("PGLITE_MODULE is required");
const { PGlite } = await import(pathToFileURL(process.env.PGLITE_MODULE).href);
const db = new PGlite();
const q = (s,p) => db.query(s,p);
const row = async (s,p) => (await q(s,p)).rows[0];
const scalar = async (s,p) => Object.values(await row(s,p))[0];
const MIN=60_000;
try {
  await db.exec("create role anon; create role authenticated; create role service_role bypassrls;");
  await db.exec(await readFile("supabase/schema.sql","utf8"));
  await db.exec(await readFile("supabase/migrations/202612160001_appointment_reminders.sql","utf8"));
  await db.exec("create table public.fixture_morning_clock (now_at timestamptz not null); create function public.fixture_morning_now() returns timestamptz language sql stable as $$ select now_at from public.fixture_morning_clock $$;");
  const src=await readFile("supabase/migrations/202612170004_morning_reminder_dispatch.sql","utf8");
  await db.exec(src); // Unmodified migration parses and applies on PostgreSQL first.
  const mock=src.replaceAll("clock_timestamp()","public.fixture_morning_now()");
  await db.exec(mock);
  await db.exec(mock); // repeated apply preserves control and grants

  const slot = await scalar("select ((((now() at time zone 'Asia/Ho_Chi_Minh')::date + 3) + time '09:00') at time zone 'Asia/Ho_Chi_Minh')");
  const start=Number(slot), deadline=new Date(start + 30*MIN);
  await q("insert into public.fixture_morning_clock values ($1)",[slot]);
  const setAt=(ms)=>q("update public.fixture_morning_clock set now_at=$1",[new Date(start+ms)]);
  const claim=(chosen=slot,end=deadline)=>q("select * from claim_morning_reminder($1,$2)",[chosen,end]);
  const count=(chosen=slot)=>row("select * from morning_reminder_counts($1)",[chosen]);
  const finish=(job,status="failed",pause=null)=>scalar("select finish_morning_reminder($1,$2,$3,$4,$5,$6,$7,$8)",
    [slot,job.id,job.version,status,status==="accepted"?"fixture-msg-id":null,null,status==="accepted"?330:0,pause]);
  const fail=(job)=>finish(job);
  const countNumber=async()=>Number((await count()).due_remaining);

  await db.exec("insert into customers (phone,name) select '849'||lpad(n::text,8,'0'), 'Synthetic '||n from generate_series(1,135) n; update clinic_balance set balance_vnd=990;");
  await q("insert into appointment_reminders (customer_id,visit_date,send_at) select id,($1::timestamptz at time zone 'Asia/Ho_Chi_Minh')::date+2,$1 from customers order by phone limit 130",[slot]);
  const offsets=["-13 hours","-24 hours","11 hours","1 day"];
  for(const [i,offset] of offsets.entries()) {
    await q("insert into appointment_reminders (customer_id,visit_date,send_at) select id,($1::timestamptz at time zone 'Asia/Ho_Chi_Minh')::date+2,$1::timestamptz+$2::interval from customers where phone=$3",
      [slot,offset,"849"+String(131+i).padStart(8,"0")]);
  }
  assert.equal(await countNumber(),130);
  assert.equal(Number((await count()).old_pending),2);
  assert.equal(Number((await count()).legacy_pending),2); // Includes the later same-day 20:00 row.
  await setAt(-1);
  assert.equal((await claim()).rows.length,0);
  await setAt(0);
  assert.equal((await claim(new Date(start-13*60*MIN))).rows.length,0);
  assert.equal((await claim(new Date(start+11*60*MIN))).rows.length,0);
  assert.equal((await claim(slot,new Date(start+30*MIN+1))).rows.length,0);
  assert.equal((await claim(slot,slot)).rows.length,0);

  const parallel=await Promise.all([claim(),claim(),claim()]);
  assert.equal(parallel.flatMap(r=>r.rows).length,1);
  const first=parallel.flatMap(r=>r.rows)[0];
  assert.equal(String(first.send_at),String(slot));
  assert.equal((await claim()).rows.length,0);
  assert.equal(await finish(first,"accepted"),true);
  assert.equal(await finish(first,"accepted","provider_quota"),false);
  assert.equal((await count()).paused,false);
  assert.equal(Number(await scalar("select balance_vnd from clinic_balance")),660);
  for(let i=0;i<4;i++) {
    const j=(await claim()).rows[0];
    assert.ok(j);
    assert.equal(await fail(j),true);
  }
  assert.equal((await claim()).rows.length,0);
  assert.equal(await countNumber(),125);
  await setAt(59_999);
  assert.equal((await claim()).rows.length,0);
  await setAt(60_000);

  // 25 passes of 5, plus the first 5: 130 distinct jobs before 09:30.
  for(let minute=1;minute<=25;minute++) {
    await setAt(minute*MIN);
    for(let i=0;i<5;i++) {
      const j=(await claim()).rows[0];
      assert.ok(j,"minute "+minute+" row "+i);
      assert.equal(await fail(j),true);
    }
    assert.equal((await claim()).rows.length,0);
  }
  assert.equal(await countNumber(),0);
  assert.equal(Number((await count()).old_pending),2);
  assert.equal(Number(await scalar("select count(*) from appointment_reminders where status='accepted' or status='failed'")),130);
  assert.equal(Number(await scalar("select count(*) from appointment_reminders where status='pending'")),4);

  // Insert fresh rows in the same exact slot to check hard deadline, expiration and quota pause.
  await q("insert into appointment_reminders (customer_id,visit_date,send_at) select id,($1::timestamptz at time zone 'Asia/Ho_Chi_Minh')::date+3,$1 from customers order by phone limit 4",[slot]);
  await setAt(26*MIN);
  const lost=(await claim()).rows[0];
  assert.ok(lost);
  await setAt(28*MIN);
  const next=(await claim()).rows[0];
  assert.ok(next);
  assert.notEqual(next.id,lost.id);
  assert.equal(await scalar("select status from appointment_reminders where id=$1",[lost.id]),"unknown");
  assert.equal(await finish(lost,"failed","provider_rate_limit"),false);
  assert.equal(await finish(next,"failed","provider_quota"),true);
  const paused=await count();
  assert.equal(paused.paused,true);
  assert.equal(paused.pause_reason,"provider_quota");
  assert.equal(Number(paused.due_remaining),2);
  assert.equal((await claim()).rows.length,0);

  // A later slot is not paused by this one; test the exact final millisecond and endpoint.
  const tomorrow=new Date(start+24*60*MIN), tomorrowEnd=new Date(Number(tomorrow)+30*MIN);
  const skipped=(await count(tomorrow)).old_pending;
  assert.ok(Number(skipped)>=4);
  await setAt(24*60*MIN + 30*MIN - 1);
  assert.equal((await claim(tomorrow,tomorrowEnd)).rows.length,1);
  await setAt(24*60*MIN + 30*MIN);
  assert.equal((await claim(tomorrow,tomorrowEnd)).rows.length,0);
  assert.equal((await count(tomorrow)).paused,false);
  await q("select pause_morning_reminders($1,'provider_balance')",[tomorrow]);
  assert.equal((await count(tomorrow)).pause_reason,"provider_balance");
  assert.equal((await count(slot)).paused,false);
  assert.equal(Number(await scalar("select count(*) from appointment_reminders where send_at<$1 and status='pending'",[slot])),2);
  assert.equal(Number((await count()).legacy_pending),2);
  assert.equal(await scalar("select status from appointment_reminders where send_at=$1::timestamptz+interval '11 hours'",[slot]),"pending");

  const priorMorning=new Date(start-24*60*MIN);
  const priorEvening=new Date(start-13*60*MIN);
  for (const [i,oldSlot] of [priorMorning,priorEvening].entries()) {
    await q("insert into appointment_reminders (customer_id,visit_date,send_at,status,claimed_until) select id,($1::timestamptz at time zone 'Asia/Ho_Chi_Minh')::date+1,$1,'processing',$1::timestamptz+interval '2 minutes' from customers where phone=$2",[oldSlot,'849'+String(130+i).padStart(8,'0')]);
  }
  await q("select sweep_morning_reminder_leases($1)",[priorMorning]); // Reject non-current requests.
  assert.equal(await scalar("select status from appointment_reminders where send_at=$1 and status='processing'",[priorMorning]),"processing");
  await q("select sweep_morning_reminder_leases($1)",[tomorrow]); // Valid even after this morning's window.
  assert.equal(await scalar("select status from appointment_reminders where send_at=$1 and status='unknown'",[priorMorning]),"unknown");
  assert.equal(await scalar("select status from appointment_reminders where send_at=$1 and status='processing'",[priorEvening]),"processing");

  await assert.rejects(db.exec("set role anon; select * from public.morning_reminder_dispatch_control;"),/permission denied/);
  await db.exec("reset role;");
  await assert.rejects(db.exec("set role authenticated; select * from public.claim_morning_reminder(null,null);"),/permission denied/);

  console.log("PASS: offline 130-row morning batch; exact day/09:00/deadline, old queue untouched, singleton lease, rolling global 5/60s, atomic finish/debit and quota pause, expiry→unknown, grants.");
} catch (error) {
  console.error(error.message,error.code,error.where,error.stack?.split("\n")[1]);
  process.exitCode=1;
} finally {
  await db.close();
}
