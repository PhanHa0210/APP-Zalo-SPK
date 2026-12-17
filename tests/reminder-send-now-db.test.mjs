import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {pathToFileURL} from "node:url";
const {PGlite}=await import(pathToFileURL(process.env.PGLITE_MODULE).href);
const db=new PGlite();
const q=(s,p)=>db.query(s,p), rows=async(s,p)=>(await q(s,p)).rows;
try {
 await db.exec("create role anon;create role authenticated;create role service_role bypassrls;");
 for(const f of ["supabase/schema.sql","supabase/migrations/202612160001_appointment_reminders.sql","supabase/migrations/202612170004_morning_reminder_dispatch.sql","supabase/migrations/202612170005_reminder_send_now.sql"])
   await db.exec(await readFile(f,"utf8"));
 await db.exec("update clinic_balance set balance_vnd=990; insert into customers(phone,name) values('84912345678','Trần An'),('84912345679','Mai Vy');");
 const slot=(await rows("select (((now() at time zone 'Asia/Ho_Chi_Minh')::date+5)+time '09:00') at time zone 'Asia/Ho_Chi_Minh' as t"))[0].t;
 const ending=new Date(Date.parse(slot)+15*3600000);
 const starting=new Date(Date.parse(slot)-9*3600000);
 const [a,b]=await rows("insert into appointment_reminders(customer_id,visit_date,send_at) select id,($1::timestamptz at time zone 'Asia/Ho_Chi_Minh')::date+1,$1 from customers order by phone returning id,version,send_at",[slot]);
 const filter=query=>rows("select * from list_pending_appointment_reminders_on_date($1,$2,$3)",[starting,ending,query]);
 assert.equal((await filter("tran an")).length,1);
 assert.equal((await filter("0912345679"))[0].id,b.id);
 const claim=(id,v)=>rows("select * from claim_appointment_reminder_now($1,$2)",[id,v]);
 assert.equal((await claim("00000000-0000-0000-0000-000000000000",1)).length,0);
 assert.equal((await claim(a.id,2)).length,0);
 const job=(await claim(a.id,a.version))[0];
 assert.equal(String(job.send_at),String(slot));
 assert.equal((await claim(a.id,a.version)).length,0);
 assert.equal((await claim(b.id,b.version)).length,0);
 const finish=(id,v,status,msg,fee,pause=null)=>rows("select finish_appointment_reminder_now($1,$2,$3,$4,null,$5,$6) as ok",[id,v,status,msg,fee,pause]);
 assert.equal((await finish(job.id,job.version,"accepted","fixture",330))[0].ok,true);
 assert.equal((await finish(job.id,job.version,"accepted","fixture",330))[0].ok,false);
 assert.equal(Number((await rows("select balance_vnd from clinic_balance"))[0].balance_vnd),660);
 assert.equal((await filter("tran an")).length,0);
 const next=(await claim(b.id,b.version))[0];
 assert.equal((await finish(next.id,next.version,"unknown",null,0))[0].ok,true);
 assert.equal((await claim(b.id,next.version+1)).length,0);
 // Move both SQL claimers to the same fixture morning; production SQL keeps the DB clock.
 await q("create table fixture_send_now_clock(t timestamptz)");
 await q("insert into fixture_send_now_clock values($1)",[slot]);
 await db.exec("create function public.fixture_send_now_now() returns timestamptz language sql stable as $$select t from public.fixture_send_now_clock$$");
 for (const f of ["202612170004_morning_reminder_dispatch.sql","202612170005_reminder_send_now.sql"])
   await db.exec((await readFile("supabase/migrations/"+f,"utf8")).replaceAll("clock_timestamp()","public.fixture_send_now_now()"));
 const [c,d]=await rows("insert into appointment_reminders(customer_id,visit_date,send_at) select id,($1::timestamptz at time zone 'Asia/Ho_Chi_Minh')::date+2,$1 from customers order by phone returning id,version",[slot]);
 const auto=()=>rows("select * from claim_morning_reminder($1,$2)",[slot,new Date(Date.parse(slot)+30*60_000)]);
 const manual=(await claim(c.id,c.version))[0];
 assert.ok(manual);
 assert.equal((await auto()).length,0);
 assert.equal((await finish(manual.id,manual.version,"unknown",null,0))[0].ok,true);
 const batch=(await auto())[0];
 assert.equal(batch.id,d.id);
 assert.equal((await claim(d.id,d.version)).length,0);
 assert.equal((await finish(batch.id,batch.version,"failed",null,0,"provider_rate_limit"))[0].ok,true);
 assert.equal((await rows("select pause_reason from morning_reminder_counts($1)",[slot]))[0].pause_reason,"provider_rate_limit");
 const later=(await rows("insert into appointment_reminders(customer_id,visit_date,send_at) select id,($1::timestamptz at time zone 'Asia/Ho_Chi_Minh')::date+3,$1 from customers limit 1 returning id,version",[slot]))[0];
 assert.equal((await claim(later.id,later.version)).length,0);
 assert.equal((await auto()).length,0);
 await assert.rejects(db.exec("set role authenticated;select * from claim_appointment_reminder_now(null,null)"),/permission denied/);
 console.log("PASS: early claim and exact version, one shared lease, no duplicate fee, unknown never reclaims, date + search, permissions");
} catch(e){console.error(e.message,e.code,e.where);process.exitCode=1} finally{await db.close()}
