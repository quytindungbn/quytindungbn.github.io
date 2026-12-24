-- Bảo mật nâng cao (docs mục 10.182): thu hồi phiên ngay tại cơ sở dữ liệu và siết việc khách tạo yêu cầu.
-- Chạy SAU khi web bản 1.0.94 đã lên và create-account đã deploy lại. Chạy lại nhiều lần được (kể cả khi đã chạy bản trước).
-- Kết quả cuối file là một bảng nhỏ cho biết đã áp dụng được những gì.

-- 0) Cột "đã đọc" của yêu cầu và chat (docs mục 10.24) có thể chưa được thêm trên project: thêm nếu thiếu (không đổi dữ liệu),
--    rồi chỉ cho cập nhật đúng các cột web dùng (bước này ở 20261212 sẽ bị bỏ qua khi cột chưa có).
do $$
begin
  if to_regclass('public.requests') is not null then
    alter table public.requests add column if not exists read_at timestamptz;
    revoke update on public.requests from anon, authenticated;
    grant update (status, read_at) on public.requests to authenticated;
  end if;
  if to_regclass('public.chat_messages') is not null then
    alter table public.chat_messages add column if not exists read_at timestamptz;
    revoke update on public.chat_messages from anon, authenticated;
    grant update (read_at) on public.chat_messages to authenticated;
  end if;
end $$;

-- 1) Phiên còn hiệu lực = tài khoản còn tồn tại (khách còn mật khẩu) và chưa bị "buộc đăng xuất" SAU lúc cấp mã (claim iat).
--    Mã cũ không có iat thì chỉ xét tài khoản còn tồn tại. Trùng quy tắc với sessionRevoked() trong create-account.
create or replace function public.session_live() returns boolean
language sql stable security definer set search_path = '' as $$
  select case auth.jwt() ->> 'app_role'
    when 'admin' then exists (
      select 1 from public.admins a
       where a.id = auth.jwt() ->> 'row_id'
         and (a.force_logout_at is null or auth.jwt() ->> 'iat' is null
              or a.force_logout_at < to_timestamp((auth.jwt() ->> 'iat')::numeric + 1)))
    when 'customer' then exists (
      select 1 from public.customers c
       where c.id = auth.jwt() ->> 'row_id' and c.has_password
         and (c.force_logout_at is null or auth.jwt() ->> 'iat' is null
              or c.force_logout_at < to_timestamp((auth.jwt() ->> 'iat')::numeric + 1)))
    else false
  end
$$;
revoke all on function public.session_live() from public, anon;
grant execute on function public.session_live() to authenticated;

-- 2) Policy "restrictive" được AND với mọi policy hiện có: phiên bị thu hồi (hoặc không phải phiên của app) không đọc/ghi được gì.
do $$
declare
  t text;
begin
  foreach t in array array['admins', 'customers', 'contracts', 'requests', 'chat_messages', 'push_subscriptions', 'customer_notes', 'customer_note_log',
                           'call_log', 'monthly_snapshots', 'balance_sheet_reports', 'zalo_auto_send_list', 'zalo_customers', 'zalo_send_log',
                           'activity_log', 'interest_rate_table', 'annual_plans'] loop
    if to_regclass('public.' || t) is not null then
      execute format('drop policy if exists "session live" on public.%I', t);
      execute format('create policy "session live" on public.%I as restrictive for all to authenticated using ((select public.session_live())) with check ((select public.session_live()))', t);
    end if;
  end loop;
end $$;
-- orgs vẫn đọc công khai (màn đăng nhập cần), chỉ việc cập nhật cần phiên còn hiệu lực.
drop policy if exists "session live update" on public.orgs;
create policy "session live update" on public.orgs as restrictive for update to authenticated using ((select public.session_live())) with check ((select public.session_live()));

-- 3) Nhật ký cuộc gọi và cập nhật trạng thái yêu cầu: ai cũng được hỗ trợ thôn khác (quyết định của chủ quỹ) nên KHÔNG giới hạn theo thôn/xóm;
--    chỉ cần phiên còn hiệu lực (policy "session live" ở trên). Các lệnh dưới đây cũng trả về đúng như cũ nếu trước đó đã chạy bản có giới hạn.
--    Hai khối 3 và 4 tự bỏ qua (kèm cảnh báo) nếu bảng của project khác dự kiến, để không làm hỏng phần thu hồi phiên ở trên.
do $$
begin
  drop policy if exists "admins see calls in scope" on public.call_log;
  drop policy if exists "admins see all calls" on public.call_log;
  create policy "admins see all calls" on public.call_log for select using ((auth.jwt() ->> 'app_role') = 'admin');
  drop policy if exists "admin logs own call" on public.call_log;
  create policy "admin logs own call" on public.call_log for insert with check ((auth.jwt() ->> 'app_role') = 'admin' and admin_id = (auth.jwt() ->> 'row_id'));
  drop policy if exists "admin updates requests" on public.requests;
  create policy "admin updates requests" on public.requests for update using ((auth.jwt() ->> 'app_role') = 'admin');
exception when others then
  raise warning 'Bỏ qua phần nhật ký cuộc gọi / cập nhật yêu cầu: %', sqlerrm;
end $$;

-- 4) Khách tạo yêu cầu: chỉ trạng thái "mới", chưa đọc, mã đúng dạng web sinh ra, ghi chú không quá dài.
do $$
begin
  drop policy if exists "customer creates own request" on public.requests;
  create policy "customer creates own request" on public.requests for insert
    with check ((auth.jwt() ->> 'app_role') = 'customer' and customer_id = (auth.jwt() ->> 'row_id')
                and status = 'moi' and read_at is null and id ~ '^yc_[a-z0-9]{4,40}$'
                and length(coalesce(note, '')) <= 4000 and length(coalesce(purpose, '')) <= 4000);
exception when others then
  raise warning 'Bỏ qua phần siết việc khách tạo yêu cầu: %', sqlerrm;
end $$;

notify pgrst, 'reload schema';

-- Kết quả (phải ra 1 dòng): so_bang_session_live = số bảng được bảo vệ; chan_yeu_cau_xau = 1; co_cot_read_at = true.
select
  (select count(*) from pg_policies where schemaname = 'public' and policyname = 'session live') as so_bang_session_live,
  (select count(*) from pg_policies where schemaname = 'public' and tablename = 'requests' and policyname = 'customer creates own request' and with_check like '%yc_%') as chan_yeu_cau_xau,
  exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'requests' and column_name = 'read_at') as co_cot_read_at;

-- Hoàn tác nếu cần (trả lại như trước, không mất dữ liệu):
--   do $$ declare t text; begin for t in select tablename from pg_policies where schemaname = 'public' and policyname = 'session live' loop
--     execute format('drop policy "session live" on public.%I', t); end loop; end $$;
--   drop policy if exists "session live update" on public.orgs;
