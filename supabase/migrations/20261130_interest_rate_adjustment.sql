-- Bảng lãi suất + tự điều chỉnh lãi suất hợp đồng (docs mục 10.137). An toàn chạy lại nhiều lần.
-- Chạy TRƯỚC khi deploy lại create-account và send-due-reminders. Chưa chạy thì web và hai hàm vẫn chạy như cũ (chưa có điều chỉnh nào).

create table if not exists public.interest_rate_table (
  effective_from date primary key,
  rate_secured numeric(7,4) not null check (rate_secured > 0 and rate_secured < 100),
  rate_unsecured numeric(7,4) not null check (rate_unsecured > 0 and rate_unsecured < 100),
  updated_by text references public.admins(id) on delete set null,
  updated_at timestamptz not null default now()
);

alter table public.interest_rate_table enable row level security;
grant select on public.interest_rate_table to authenticated;
grant select, insert, update, delete on public.interest_rate_table to service_role;

drop policy if exists "signed in read rate table" on public.interest_rate_table;
create policy "signed in read rate table" on public.interest_rate_table
  for select using ((auth.jwt() ->> 'app_role') in ('admin', 'customer'));

alter table public.orgs add column if not exists rate_auto_adjust boolean not null default true;
alter table public.orgs add column if not exists rate_default_months int not null default 6;
alter table public.orgs drop constraint if exists orgs_rate_default_months_check;
alter table public.orgs add constraint orgs_rate_default_months_check check (rate_default_months between 1 and 120);

alter table public.contracts add column if not exists rate_initial numeric(7,4);
alter table public.contracts add column if not exists rate_overrides jsonb not null default '[]'::jsonb;
alter table public.contracts add column if not exists rate_adjust_months int;
alter table public.contracts add column if not exists rate_adjust_off boolean not null default false;
alter table public.contracts drop constraint if exists contracts_rate_adjust_months_check;
alter table public.contracts add constraint contracts_rate_adjust_months_check check (rate_adjust_months is null or rate_adjust_months between 1 and 120);
