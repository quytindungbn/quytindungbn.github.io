-- Ngày bắt đầu điều chỉnh lãi suất (docs mục 10.140). Chạy SAU 20261130_interest_rate_adjustment.sql. Chạy lại không sao.
-- Lần đầu: mốc điều chỉnh đến hết 01/12/2026 coi như đã nằm trong file, và xóa lãi đầu / mức ghi đè cũ của hợp đồng để lấy đúng lãi trong file.

do $$
begin
  if not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'orgs' and column_name = 'rate_apply_from') then
    alter table public.orgs add column rate_apply_from date;
    update public.orgs set rate_apply_from = date '2026-12-01';
    update public.contracts set rate_initial = null, rate_overrides = '[]'::jsonb;
  end if;
end $$;
