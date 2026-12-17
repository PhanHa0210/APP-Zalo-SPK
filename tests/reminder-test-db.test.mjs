import { randomUUID } from "node:crypto";
// Run with PGLITE_MODULE set to local PGlite dist/index.js. No network/database secrets.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
const { PGlite } = await import(pathToFileURL(process.env.PGLITE_MODULE).href);
const db = new PGlite();
const q = (sql, params) => db.query(sql, params);
const scalar = async (sql, params) => Object.values((await q(sql, params)).rows[0])[0];
const guard = "a".repeat(64);
const schedule = async (nonce = randomUUID()) => (await q("select * from schedule_reminder_test($1,$2,'2026-12-28')", [guard, nonce])).rows[0];
try {
  await db.exec("create role anon; create role authenticated; create role service_role bypassrls;");
  const migration = await readFile("supabase/migrations/202612160002_reminder_test.sql", "utf8");
  await db.exec(migration);
  const legacy = (await q("select * from schedule_reminder_test($1,$2)", [guard, randomUUID()])).rows[0];
  const visitMigration = await readFile("supabase/migrations/202612170003_reminder_test_real_visit.sql", "utf8");
  await db.exec(visitMigration);
  await db.exec(visitMigration);
  assert.equal(await scalar("select status from reminder_test_jobs where id=$1",[legacy.id]), "canceled");
  assert.equal(await scalar("select attempted_at from reminder_test_jobs where id=$1",[legacy.id]), null);
  assert.equal(await scalar("select to_regprocedure('schedule_reminder_test(text,uuid)')"), null);
  await assert.rejects(q("select * from schedule_reminder_test($1,$2,null)", [guard,randomUUID()]), e => e.code === "22007");
  const nonce = randomUUID();
  const first = await schedule(nonce);
  assert.equal(new Date(first.scheduled_at) - new Date(first.created_at), 900_000);
  assert.equal(first.recipient_guard, guard);
  assert.equal(new Date(first.visit_date).toISOString().slice(0,10),"2026-12-28");
  assert.equal(await schedule(),undefined);
  assert.equal((await q("select * from claim_reminder_test()")).rows.length, 0);
  assert.equal((await q("select * from cancel_reminder_test($1,$2)", [first.id,first.version+1])).rows.length, 0);
  assert.equal((await q("select * from cancel_reminder_test($1,$2)", [first.id,first.version])).rows[0].status, "canceled");
  await assert.rejects(schedule(nonce), e => e.code === "23505");
  const adjust = async (row, shift) => q("update reminder_test_jobs set created_at=t, scheduled_at=t+interval '15 minutes',expires_at=t+interval '25 minutes' from (select now()-$2::interval as t) x where id=$1",[row.id,shift]);
  const stale = await schedule();
  await adjust(stale,"26 minutes");
  assert.equal((await q("select * from claim_reminder_test()")).rows.length,0);
  assert.equal(await scalar("select status from reminder_test_jobs where id=$1",[stale.id]),"failed");
  assert.equal(await scalar("select attempted_at from reminder_test_jobs where id=$1",[stale.id]),null);
  const due = await schedule();
  await adjust(due,"16 minutes");
  assert.equal((await q("select * from cancel_reminder_test($1,$2)",[due.id,due.version])).rows.length,0);
  const claimed = (await q("select * from claim_reminder_test()")).rows[0];
  assert.equal(claimed.id,due.id);
  assert.equal(claimed.recipient_guard,guard);
  assert.ok(claimed.attempted_at);
  assert.equal(new Date(claimed.visit_date).toISOString().slice(0,10),"2026-12-28");
  assert.equal(await schedule(),undefined);
  assert.equal((await q("select * from claim_reminder_test()")).rows.length,0);
  assert.equal(await scalar("select finish_reminder_test($1,$2,'accepted','fixture-message',null)",[due.id,claimed.version]),true);
  assert.equal(await scalar("select finish_reminder_test($1,$2,'accepted','fixture-message',null)",[due.id,claimed.version]),false);
  assert.equal(await scalar("select status from reminder_test_jobs where id=$1",[due.id]),"accepted");
  assert.equal(await schedule(),undefined); // Accepted never reopens the one-time test.
  await db.exec("truncate reminder_test_jobs"); // Separate isolated fixtures for other terminal outcomes.
  const failed = await schedule();
  await adjust(failed,"16 minutes");
  const failedClaim = (await q("select * from claim_reminder_test()")).rows[0];
  assert.equal(await scalar("select finish_reminder_test($1,$2,'failed',null,'fixture decline')",[failed.id,failedClaim.version]),true);
  assert.equal(await schedule(),undefined); // Even explicit provider failure consumes the single attempt.
  await db.exec("truncate reminder_test_jobs");
  const interrupted = await schedule();
  await adjust(interrupted,"16 minutes");
  const leased = (await q("select * from claim_reminder_test()")).rows[0];
  await q("update reminder_test_jobs set claimed_until=now()-interval '1 minute' where id=$1",[leased.id]);
  assert.equal((await q("select * from claim_reminder_test()")).rows.length,0);
  assert.equal(await scalar("select status from reminder_test_jobs where id=$1",[leased.id]),"unknown");
  assert.equal(await schedule(),undefined); // Unknown cannot be resent or silently replaced.
  await assert.rejects(db.exec("set role anon; select * from reminder_test_jobs;"), /permission denied/);
  await db.exec("reset role;");
  await assert.rejects(db.exec("set role authenticated; select * from claim_reminder_test();"), /permission denied/);
  console.log("PASS: V2→V3 idempotent upgrade, legacy job canceled without consuming allowance, visit_date persisted and returned from claim; test DB isolated, +15 minutes precisely, one active, not-due/no premature claim, versioned cancellation before due, one claim and finish, stale pre-claim does not consume; accepted/failed/unknown consume one global attempt; non-service denied.");
} catch (error) {
  console.error(error.message, error.code, error.where);
  process.exitCode = 1;
} finally {
  await db.close();
}
