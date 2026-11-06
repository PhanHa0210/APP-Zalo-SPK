-- Chạy một lần trong SQL Editor của Supabase.
-- Mã KH do sequence cấp. KH00125 trong mẫu Zalo chỉ là ví dụ,
-- nên số đầu tiên của app là KH00126. Nếu phòng khám đã có mã lớn hơn,
-- chạy lệnh setval ở cuối file trước khi lưu khách thật.

create sequence if not exists customer_code_seq start 126;

create or replace function next_customer_code()
returns text
language plpgsql
as $$
declare
  n bigint;
begin
  n := nextval('customer_code_seq');
  if n > 99999 then
    raise exception 'Đã hết dải mã KH';
  end if;
  return 'KH' || lpad(n::text, 5, '0');
end;
$$;

create table if not exists customers (
  id uuid primary key default gen_random_uuid(),
  phone text not null unique check (phone ~ '^84(3|5|7|8|9)[0-9]{8}$'),
  name text not null check (char_length(name) between 1 and 30),
  customer_code text not null unique default next_customer_code() check (customer_code ~ '^KH[0-9]{5}$'),
  created_at timestamptz not null default now()
);

create table if not exists zalo_tokens (
  id integer primary key default 1 check (id = 1),
  access_token text not null,
  refresh_token text not null,
  access_expires_at timestamptz not null,
  refresh_locked_until timestamptz,
  updated_at timestamptz not null default now()
);

create table if not exists messages (
  id uuid primary key default gen_random_uuid(),
  customer_id uuid not null references customers (id),
  template_id text not null,
  phone text not null,
  tracking_id text not null,
  msg_id text,
  status text not null check (status in ('sent', 'failed')),
  error_message text,
  notice_date text,
  consultation_type text,
  created_at timestamptz not null default now()
);

create index if not exists messages_created_at_idx on messages (created_at desc);

alter table messages add column if not exists notice_date text;
alter table messages add column if not exists consultation_type text;

create table if not exists clinic_balance (
  id integer primary key default 1 check (id = 1),
  balance_vnd bigint,
  updated_at timestamptz not null default now()
);

insert into clinic_balance (id)
values (1)
on conflict (id) do nothing;

create or replace function spend_message_fee(amount bigint)
returns bigint
language plpgsql
as $$
declare
  next_balance bigint;
begin
  if amount < 0 then
    raise exception 'Số tiền không hợp lệ';
  end if;
  update clinic_balance
  set balance_vnd = balance_vnd - amount,
      updated_at = now()
  where id = 1
    and balance_vnd is not null
    and balance_vnd >= amount
  returning balance_vnd into next_balance;
  return next_balance;
end;
$$;

create or replace function claim_zalo_token_refresh()
returns setof zalo_tokens
language plpgsql
as $$
begin
  return query
  update zalo_tokens
  set refresh_locked_until = now() + interval '30 seconds'
  where id = 1
    and (refresh_locked_until is null or refresh_locked_until < now())
  returning *;
end;
$$;

alter table customers enable row level security;
alter table zalo_tokens enable row level security;
alter table messages enable row level security;
alter table clinic_balance enable row level security;

revoke all on function public.next_customer_code() from public, anon, authenticated;
revoke all on function public.claim_zalo_token_refresh() from public, anon, authenticated;
revoke all on function public.spend_message_fee(bigint) from public, anon, authenticated;
grant execute on function public.next_customer_code() to service_role;
grant execute on function public.claim_zalo_token_refresh() to service_role;
grant execute on function public.spend_message_fee(bigint) to service_role;

-- Đổi 125 thành mã lớn nhất phòng khám đang dùng, rồi bỏ dấu -- ở đầu dòng.
-- select setval('customer_code_seq', 125, true);
