begin;
create or replace function public.claim_appointment_reminder_now(p_id uuid,p_version integer)
returns setof public.appointment_reminders
language plpgsql set search_path='' as $$
declare t timestamptz; recent timestamptz[]; matched uuid;
begin
  select recent_claims into strict recent from public.morning_reminder_dispatch_control where id=1 for update;
  t := clock_timestamp();
  -- Close abandoned manual leases as uncertain, including jobs sent ahead of their original schedule.
  update public.appointment_reminders r set status='unknown',claimed_until=null,version=r.version+1,
    updated_at=t,error_message='Chưa rõ Zalo đã nhận tin. Đối chiếu trước khi gửi lại.'
    where r.status='processing' and r.claimed_until<=t;
  if exists(select 1 from public.appointment_reminders where status='processing' and claimed_until>t) then return; end if;
  if exists(select 1 from public.morning_reminder_dispatch_control
    where id=1 and (paused_slot at time zone 'Asia/Ho_Chi_Minh')::date=(t at time zone 'Asia/Ho_Chi_Minh')::date) then return; end if;
  select coalesce(array_agg(stamp order by stamp),'{}'::timestamptz[]) into recent
    from unnest(recent) w(stamp) where stamp>t-interval '60 seconds';
  if cardinality(recent)>=5 then return; end if;
  select r.id into matched from public.appointment_reminders r where r.id=p_id and r.version=p_version
    and r.status='pending' and r.visit_date>(t at time zone 'Asia/Ho_Chi_Minh')::date for update skip locked;
  if matched is null then return; end if;
  update public.morning_reminder_dispatch_control set recent_claims=array_append(recent,t) where id=1;
  return query update public.appointment_reminders r
      set status='processing',version=r.version+1,updated_at=t,claimed_until=t+interval '2 minutes'
      where r.id=matched and r.status='pending' and r.version=p_version returning r.*;
end;
$$;

create or replace function public.finish_appointment_reminder_now(
  p_id uuid,p_version integer,p_status text,p_msg_id text,p_error text,p_fee bigint,p_pause_reason text
)
returns boolean language plpgsql set search_path='' as $$
declare finished boolean; slot timestamptz;
begin
  if p_pause_reason is not null and p_pause_reason not in
    ('provider_quota','provider_rate_limit','provider_balance','provider_blocked','provider_unverified') then
    raise exception 'Invalid send-now pause reason' using errcode='22023';
  end if;
  perform 1 from public.morning_reminder_dispatch_control where id=1 for update;
  finished := public.finish_appointment_reminder(p_id,p_version,p_status,p_msg_id,p_error,p_fee);
  if finished and p_pause_reason is not null then
    slot := (((clock_timestamp() at time zone 'Asia/Ho_Chi_Minh')::date + time '09:00') at time zone 'Asia/Ho_Chi_Minh');
    update public.morning_reminder_dispatch_control
    set paused_slot=slot, pause_reason=p_pause_reason where id=1;
  end if;
  return finished;
end;
$$;

create or replace function public.list_pending_appointment_reminders_on_date(
  p_start timestamptz, p_end timestamptz, p_query text default ''
)
returns table (
  id uuid, version integer, customer_name text, customer_code text, phone text,
  visit_date date, send_at timestamptz, sent_at timestamptz, status text, error_message text
)
language sql stable set search_path = '' as $$
  with filters as (
    select lower(btrim(coalesce(p_query,''))) as raw,
           regexp_replace(coalesce(p_query,''),'[^0-9]','','g') as digits,
           'àáạảãâầấậẩẫăằắặẳẵèéẹẻẽêềếệểễìíịỉĩòóọỏõôồốộổỗơờớợởỡùúụủũưừứựửữỳýỵỷỹđ' as src,
           'aaaaaaaaaaaaaaaaaeeeeeeeeeeeiiiiiooooooooooooooooouuuuuuuuuuuyyyyyd' as dst
  )
  select r.id, r.version, c.name, c.customer_code, c.phone, r.visit_date, r.send_at, r.sent_at, r.status, r.error_message
  from public.appointment_reminders r join public.customers c on c.id = r.customer_id cross join filters f
  where r.status='pending' and r.send_at>=p_start and r.send_at<p_end
    and p_end=p_start+interval '24 hours' and (p_start at time zone 'Asia/Ho_Chi_Minh')::time=time '00:00'
    and (
    f.raw = '' or strpos(translate(lower(c.name),f.src,f.dst),translate(f.raw,f.src,f.dst)) > 0
    or strpos(lower(c.customer_code),f.raw) > 0
    or (f.raw ~ '^[0-9+(). -]+$' and f.digits <> '' and (
      strpos(c.phone,f.digits) > 0 or strpos('0' || substr(c.phone,3),f.digits) > 0
    ))
  )
  order by r.send_at,r.id
  limit 201;
$$;


revoke all on function public.claim_appointment_reminder_now(uuid,integer) from public,anon,authenticated;
revoke all on function public.list_pending_appointment_reminders_on_date(timestamptz,timestamptz,text) from public,anon,authenticated;
grant execute on function public.claim_appointment_reminder_now(uuid,integer) to service_role;
grant execute on function public.list_pending_appointment_reminders_on_date(timestamptz,timestamptz,text) to service_role;
revoke all on function public.finish_appointment_reminder_now(uuid,integer,text,text,text,bigint,text) from public,anon,authenticated;
grant execute on function public.finish_appointment_reminder_now(uuid,integer,text,text,text,bigint,text) to service_role;
commit;
