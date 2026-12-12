-- Bảo mật nâng cao (docs mục 10.182): thu hồi phiên ngay tại cơ sở dữ liệu và thu hẹp vài policy còn rộng.
-- Chạy SAU khi web bản 1.0.94 đã lên và create-account đã deploy lại. Chạy lại nhiều lần được.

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
                           'activity_log', 'interest_rate_table'] loop
    if to_regclass('public.' || t) is not null then
      execute format('drop policy if exists "session live" on public.%I', t);
      execute format('create policy "session live" on public.%I as restrictive for all to authenticated using ((select public.session_live())) with check ((select public.session_live()))', t);
    end if;
  end loop;
end $$;
-- orgs vẫn đọc công khai (màn đăng nhập cần), chỉ việc cập nhật cần phiên còn hiệu lực.
drop policy if exists "session live update" on public.orgs;
create policy "session live update" on public.orgs as restrictive for update to authenticated using ((select public.session_live())) with check ((select public.session_live()));

-- 3) Thu hẹp theo phạm vi khách hàng mà tài khoản được xem (dùng luôn RLS của bảng customers): nhật ký cuộc gọi và cập nhật yêu cầu.
drop policy if exists "admins see all calls" on public.call_log;
drop policy if exists "admins see calls in scope" on public.call_log;
create policy "admins see calls in scope" on public.call_log for select
  using ((auth.jwt() ->> 'app_role') = 'admin' and exists (select 1 from public.customers c where c.id = call_log.customer_id));
drop policy if exists "admin logs own call" on public.call_log;
create policy "admin logs own call" on public.call_log for insert
  with check ((auth.jwt() ->> 'app_role') = 'admin' and admin_id = (auth.jwt() ->> 'row_id') and exists (select 1 from public.customers c where c.id = call_log.customer_id));
drop policy if exists "admin updates requests" on public.requests;
create policy "admin updates requests" on public.requests for update
  using ((auth.jwt() ->> 'app_role') = 'admin' and exists (select 1 from public.customers c where c.id = requests.customer_id))
  with check ((auth.jwt() ->> 'app_role') = 'admin' and exists (select 1 from public.customers c where c.id = requests.customer_id));

-- 4) Khách tạo yêu cầu: chỉ trạng thái "mới", chưa đọc, mã đúng dạng web sinh ra, ghi chú không quá dài.
drop policy if exists "customer creates own request" on public.requests;
create policy "customer creates own request" on public.requests for insert
  with check ((auth.jwt() ->> 'app_role') = 'customer' and customer_id = (auth.jwt() ->> 'row_id')
              and status = 'moi' and read_at is null and id ~ '^yc_[a-z0-9]{4,40}$'
              and length(coalesce(note, '')) <= 4000 and length(coalesce(purpose, '')) <= 4000);

notify pgrst, 'reload schema';

-- Hoàn tác nếu cần (trả lại như trước, không mất dữ liệu):
--   do $$ declare t text; begin for t in select tablename from pg_policies where schemaname = 'public' and policyname = 'session live' loop
--     execute format('drop policy "session live" on public.%I', t); end loop; end $$;
--   drop policy if exists "session live update" on public.orgs;
-- Muốn trả lại các policy rộng cũ (không khuyến nghị):
--   drop policy if exists "admins see calls in scope" on public.call_log;
--   create policy "admins see all calls" on public.call_log for select using ((auth.jwt() ->> 'app_role') = 'admin');
--   drop policy if exists "admin updates requests" on public.requests;
--   create policy "admin updates requests" on public.requests for update using ((auth.jwt() ->> 'app_role') = 'admin');
