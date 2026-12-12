-- Bảo mật (docs mục 10.181): trình duyệt không còn đọc được mật khẩu băm (salt, hash) và các bảng nhạy cảm bớt quyền ghi.
-- Chạy SAU khi web bản 1.0.93 trở lên đã lên (web cũ đọc "select *" sẽ báo thiếu quyền). Chạy lại nhiều lần được.

-- 1) Cột has_password: web chỉ cần biết "đã có mật khẩu chưa", không cần tải salt/hash về máy.
alter table public.admins    add column if not exists has_password boolean generated always as (coalesce(salt, '') <> '' and coalesce(hash, '') <> '') stored;
alter table public.customers add column if not exists has_password boolean generated always as (coalesce(salt, '') <> '' and coalesce(hash, '') <> '') stored;

-- 2) Đăng nhập chỉ được ĐỌC mọi cột trừ salt, hash (Edge Function dùng service_role nên không bị ảnh hưởng).
--    Cột thêm về sau vào admins/customers phải được cấp lại: grant select (cột) on public.<bảng> to authenticated;
do $$
declare
  t text;
  cols text;
begin
  foreach t in array array['admins', 'customers'] loop
    select string_agg(quote_ident(column_name), ', ' order by ordinal_position) into cols
      from information_schema.columns
     where table_schema = 'public' and table_name = t and column_name not in ('salt', 'hash');
    execute format('revoke select on public.%I from anon, authenticated', t);
    execute format('grant select (%s) on public.%I to authenticated', cols, t);
  end loop;
end $$;

-- 3) Web không bao giờ ghi trực tiếp vào admins, customers, push_subscriptions (mọi thay đổi đi qua Edge Function).
revoke insert, update, delete on public.admins, public.customers, public.push_subscriptions from anon, authenticated;

-- 4) Cập nhật trực tiếp chỉ được đổi đúng các cột web dùng: chat_messages.read_at, requests.status và requests.read_at.
do $$
begin
  if exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'chat_messages' and column_name = 'read_at') then
    revoke update on public.chat_messages from anon, authenticated;
    grant update (read_at) on public.chat_messages to authenticated;
  end if;
  if exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'requests' and column_name = 'read_at') then
    revoke update on public.requests from anon, authenticated;
    grant update (status, read_at) on public.requests to authenticated;
  end if;
end $$;

notify pgrst, 'reload schema';

-- Kiểm tra (không bắt buộc), phải trả về 0 dòng:
--   select table_name, column_name, grantee from information_schema.column_privileges
--    where table_schema = 'public' and table_name in ('admins', 'customers') and column_name in ('salt', 'hash')
--      and privilege_type = 'SELECT' and grantee in ('anon', 'authenticated');
-- Hoàn tác nếu cần:
--   grant select on public.admins, public.customers to authenticated;
--   grant insert, update, delete on public.push_subscriptions to authenticated;
--   grant update on public.chat_messages, public.requests to authenticated;
