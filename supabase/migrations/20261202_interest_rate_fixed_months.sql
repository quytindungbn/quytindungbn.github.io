-- Kỳ cố định lãi suất (lãi ưu đãi) từng hợp đồng + giữ nguyên kỳ điều chỉnh của hợp đồng đã có (docs mục 10.141). Chạy SAU 20261130_interest_rate_adjustment.sql. Chạy lại không sao.
-- Lần đầu: thêm cột rate_fixed_months, và ghi sẵn kỳ điều chỉnh đang dùng cho mọi hợp đồng chưa có kỳ riêng, để sau này đổi "mặc định" chỉ áp cho hợp đồng nhập mới.

do $$
begin
  if not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'contracts' and column_name = 'rate_fixed_months') then
    alter table public.contracts add column rate_fixed_months int;
    alter table public.contracts add constraint contracts_rate_fixed_months_check check (rate_fixed_months is null or rate_fixed_months between 1 and 120);
    update public.contracts set rate_adjust_months = coalesce((select rate_default_months from public.orgs limit 1), 6) where rate_adjust_months is null;
  end if;
end $$;
