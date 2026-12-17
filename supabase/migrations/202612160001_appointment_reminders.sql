-- Additive: applies after the existing supabase/schema.sql baseline.
begin;

create table if not exists public.appointment_reminders (
  id uuid primary key default gen_random_uuid(),
  customer_id uuid not null references public.customers(id),
  visit_date date not null,
  send_at timestamptz not null,
  status text not null default 'pending'
    check (status in ('pending','processing','accepted','delivered','failed','unknown','canceled')),
  version integer not null default 1 check (version >= 1),
  tracking_id text not null unique default ('r681359' || replace(gen_random_uuid()::text,'-','')),
  msg_id text,
  error_message text,
  fee_pending boolean not null default false,
  claimed_until timestamptz,
  sent_at timestamptz,
  delivered_at timestamptz,
  next_delivery_check_at timestamptz,
  canceled_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (send_at < (visit_date::timestamp at time zone 'Asia/Ho_Chi_Minh')),
  check ((status = 'processing') = (claimed_until is not null)),
  check ((status in ('accepted','delivered')) = (msg_id is not null and sent_at is not null))
);

create unique index if not exists appointment_reminder_one_per_visit_idx
  on public.appointment_reminders(customer_id, visit_date) where status <> 'canceled';
create index if not exists appointment_reminder_due_idx
  on public.appointment_reminders(send_at, id) where status = 'pending';
create index if not exists appointment_reminder_sent_idx
  on public.appointment_reminders(sent_at desc) where status in ('accepted','delivered');
create index if not exists appointment_reminder_check_idx
  on public.appointment_reminders(next_delivery_check_at) where status = 'accepted';
create index if not exists appointment_reminder_processing_idx
  on public.appointment_reminders(claimed_until) where status = 'processing';

alter table public.appointment_reminders enable row level security;
revoke all on public.appointment_reminders from public, anon, authenticated;
grant select, insert, update on public.appointment_reminders to service_role;

create or replace function public.validate_appointment_reminder_schedule()
returns trigger language plpgsql set search_path = '' as $$
begin
  if (tg_op = 'UPDATE' and old.send_at <= clock_timestamp())
     or (new.status = 'pending' and new.send_at <= clock_timestamp()) then
    raise exception 'Reminder send time already passed' using errcode = '22007';
  end if;
  return new;
end;
$$;
drop trigger if exists appointment_reminder_schedule_guard on public.appointment_reminders;
create trigger appointment_reminder_schedule_guard before insert or update of visit_date, send_at
  on public.appointment_reminders for each row execute function public.validate_appointment_reminder_schedule();

-- Add search inside SQL before limit; client does not concatenate query grammar.
create or replace function public.list_appointment_reminders(
  p_view text, p_start timestamptz, p_end timestamptz, p_query text default ''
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
  where (
    (p_view = 'pending' and r.status = 'pending')
    or (p_view = 'today' and r.status in ('accepted','delivered') and r.sent_at >= p_start and r.sent_at < p_end)
    or (p_view = 'exceptions' and (r.status in ('processing','failed','unknown') or r.fee_pending)
      and r.updated_at >= p_start - interval '30 days')
  ) and (
    f.raw = '' or strpos(translate(lower(c.name),f.src,f.dst),translate(f.raw,f.src,f.dst)) > 0
    or strpos(lower(c.customer_code),f.raw) > 0
    or (f.raw ~ '^[0-9+(). -]+$' and f.digits <> '' and (
      strpos(c.phone,f.digits) > 0 or strpos('0' || substr(c.phone,3),f.digits) > 0
    ))
  )
  order by case when p_view='pending' then r.send_at end asc,
           case when p_view='today' then r.sent_at else r.updated_at end desc,
           r.id asc
  limit 201;
$$;

create or replace function public.sweep_appointment_reminders()
returns void language sql set search_path = '' as $$
  update public.appointment_reminders set status = 'unknown', claimed_until = null, version = version+1,
    updated_at = clock_timestamp(), error_message = 'Chưa rõ Zalo đã nhận tin. Đối chiếu trước khi gửi lại.'
    where status='processing' and claimed_until <= clock_timestamp();
  update public.appointment_reminders set status = 'failed', version = version+1,
    updated_at = clock_timestamp(), error_message = 'Đã tới ngày tái khám. Tin nhắc không được gửi.'
    where status='pending' and visit_date <= (clock_timestamp() at time zone 'Asia/Ho_Chi_Minh')::date;
$$;

create or replace function public.claim_appointment_reminder()
returns setof public.appointment_reminders
language sql set search_path = '' as $$
  update public.appointment_reminders r
  set status='processing', claimed_until=clock_timestamp()+interval '2 minutes', version=r.version+1, updated_at=clock_timestamp()
  from (
    select id from public.appointment_reminders
    where status='pending' and send_at <= clock_timestamp()
      and visit_date > (clock_timestamp() at time zone 'Asia/Ho_Chi_Minh')::date
    order by send_at,id limit 1 for update skip locked
  ) due
  where r.id=due.id and r.status='pending' returning r.*;
$$;

-- Ack/debit share one transaction and a version guard. An acknowledged job is never sent again.
create or replace function public.finish_appointment_reminder(
  p_id uuid, p_version integer, p_status text, p_msg_id text, p_error text, p_fee bigint
)
returns boolean language plpgsql set search_path = '' as $$
declare found_id uuid; charged bigint;
begin
  if p_status is null or p_status not in ('accepted','failed','unknown')
      or (p_status='accepted' and (p_msg_id is null or p_msg_id='' or p_fee is null or p_fee <= 0))
      or (p_status<>'accepted' and p_msg_id is not null) then
    raise exception 'Invalid reminder outcome';
  end if;
  update public.appointment_reminders r
  set status=p_status, msg_id=p_msg_id,
      sent_at=case when p_status='accepted' then clock_timestamp() end,
      next_delivery_check_at=case when p_status='accepted' then clock_timestamp()+interval '5 minutes' end,
      error_message=p_error, claimed_until=null, version=r.version+1, updated_at=clock_timestamp()
  where id=p_id and version=p_version and status='processing' and claimed_until>clock_timestamp()
  returning r.id into found_id;
  if found_id is null then return false; end if;
  if p_status='accepted' then
    -- Match existing behavior for a wallet which has not been activated.
    if exists(select 1 from public.clinic_balance where id=1 and balance_vnd is not null) then
      update public.clinic_balance
      set balance_vnd=balance_vnd-p_fee, updated_at=clock_timestamp()
      where id=1 and balance_vnd is not null and balance_vnd>=p_fee
      returning balance_vnd into charged;
      if charged is null then
        update public.appointment_reminders
        set fee_pending=true, error_message='Zalo đã tiếp nhận nhưng chưa trừ được số dư. Cần đối soát.'
        where id=found_id;
      end if;
    end if;
  end if;
  return true;
end;
$$;

revoke all on function public.validate_appointment_reminder_schedule() from public, anon, authenticated;
revoke all on function public.list_appointment_reminders(text,timestamptz,timestamptz,text) from public, anon, authenticated;
revoke all on function public.sweep_appointment_reminders() from public, anon, authenticated;
revoke all on function public.claim_appointment_reminder() from public, anon, authenticated;
revoke all on function public.finish_appointment_reminder(uuid,integer,text,text,text,bigint) from public, anon, authenticated;
grant execute on function public.list_appointment_reminders(text,timestamptz,timestamptz,text) to service_role;
grant execute on function public.sweep_appointment_reminders() to service_role;
grant execute on function public.claim_appointment_reminder() to service_role;
grant execute on function public.finish_appointment_reminder(uuid,integer,text,text,text,bigint) to service_role;
commit;
