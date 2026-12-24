-- Kế hoạch năm (docs mục 10.220). Chạy trong SQL Editor, chạy lại vẫn an toàn.
create table if not exists public.annual_plans (
  year int primary key check (year between 2000 and 2100),
  targets jsonb not null default '{}'::jsonb check (jsonb_typeof(targets) = 'object'),
  visible boolean not null default true,
  updated_by text not null,
  updated_at timestamptz not null default now()
);

alter table public.annual_plans enable row level security;
revoke all on public.annual_plans from public, anon;
grant select, insert, update on public.annual_plans to authenticated;

-- Đọc: quản trị toàn quyền; người được xem cân đối chỉ đọc được khi mục đang hiện.
drop policy if exists "annual plan reads" on public.annual_plans;
create policy "annual plan reads" on public.annual_plans for select to authenticated
  using ((auth.jwt() ->> 'app_role') = 'admin' and exists (
    select 1 from public.admins a where a.id = (auth.jwt() ->> 'row_id')
      and (a.role = 'super' or (a.can_view_balance_sheet and annual_plans.visible))));

-- Ghi: chỉ quản trị toàn quyền.
drop policy if exists "annual plan super inserts" on public.annual_plans;
create policy "annual plan super inserts" on public.annual_plans for insert to authenticated
  with check ((auth.jwt() ->> 'app_role') = 'admin' and updated_by = (auth.jwt() ->> 'row_id') and exists (
    select 1 from public.admins a where a.id = (auth.jwt() ->> 'row_id') and a.role = 'super'));

drop policy if exists "annual plan super updates" on public.annual_plans;
create policy "annual plan super updates" on public.annual_plans for update to authenticated
  using ((auth.jwt() ->> 'app_role') = 'admin' and exists (
    select 1 from public.admins a where a.id = (auth.jwt() ->> 'row_id') and a.role = 'super'))
  with check ((auth.jwt() ->> 'app_role') = 'admin' and updated_by = (auth.jwt() ->> 'row_id') and exists (
    select 1 from public.admins a where a.id = (auth.jwt() ->> 'row_id') and a.role = 'super'));

-- Phiên đã bị thu hồi thì không đọc / ghi được (giống các bảng khác).
do $$ begin
  if to_regprocedure('public.session_live()') is not null then
    drop policy if exists "session live" on public.annual_plans;
    create policy "session live" on public.annual_plans as restrictive for all to authenticated
      using ((select public.session_live())) with check ((select public.session_live()));
  end if;
end $$;

select 'Đã tạo bảng kế hoạch năm' as ket_qua, count(*) as so_quy_tac
from pg_policies where schemaname = 'public' and tablename = 'annual_plans';
