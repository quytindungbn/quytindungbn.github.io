-- Nhân viên (role = 'staff') chỉ ĐỌC được dữ liệu của khách thuộc Thôn/Xóm được cấp, ở mọi bảng gắn với khách.
-- Quyền "Quản lý User" / "Quản lý Zalo OA" chỉ mở trang, không còn mở rộng địa bàn (bỏ nới lỏng của docs mục 10.11, 10.13, 10.15).
-- Quản trị viên toàn quyền không đổi gì. Quyền GHI (ghi cuộc gọi, đổi trạng thái yêu cầu...) giữ nguyên như cũ.
-- Mỗi bảng nằm trong một khối riêng: bảng nào chưa có trên project thì chỉ báo WARNING, các bảng khác vẫn chạy.
-- Chạy lại nhiều lần được. Docs mục 10.187.

-- 1) Khách hàng: nhân viên chỉ thấy khách trong địa bàn (toàn quyền dùng policy "super admin sees all customers" sẵn có).
do $$ begin
  drop policy if exists "staff sees scoped customers" on public.customers;
  create policy "staff sees scoped customers" on public.customers
    for select using (
      (auth.jwt() ->> 'app_role') = 'admin'
      and exists (
        select 1 from public.admins a
        where a.id = (auth.jwt() ->> 'row_id') and a.role = 'staff'
          and (thon = any(a.allowed_thon) or (thon || '||' || xom) = any(a.allowed_xom))
      )
    );
exception when others then raise warning 'customers: %', sqlerrm;
end $$;

-- 2) Hợp đồng
do $$ begin
  drop policy if exists "admin sees contracts in scope" on public.contracts;
  create policy "admin sees contracts in scope" on public.contracts
    for select using (
      (auth.jwt() ->> 'app_role') = 'admin'
      and exists (
        select 1 from public.customers c
        join public.admins a on a.id = (auth.jwt() ->> 'row_id')
        where c.id = contracts.customer_id
          and (a.role = 'super' or c.thon = any(a.allowed_thon) or (c.thon || '||' || c.xom) = any(a.allowed_xom))
      )
    );
exception when others then raise warning 'contracts: %', sqlerrm;
end $$;

-- 3) Thiết bị đã bật thông báo (số "Use đã bật thông báo")
do $$ begin
  drop policy if exists "admin sees push subscriptions in scope" on public.push_subscriptions;
  create policy "admin sees push subscriptions in scope" on public.push_subscriptions
    for select using (
      (auth.jwt() ->> 'app_role') = 'admin'
      and owner_type = 'customer'
      and exists (
        select 1 from public.admins a
        where a.id = (auth.jwt() ->> 'row_id')
          and (
            a.role = 'super'
            or exists (
              select 1 from public.customers c
              where c.id = push_subscriptions.owner_id
                and (c.thon = any(a.allowed_thon) or (c.thon || '||' || c.xom) = any(a.allowed_xom))
            )
          )
      )
    );
exception when others then raise warning 'push_subscriptions: %', sqlerrm;
end $$;

-- 4) Danh sách khách OA: toàn quyền, hoặc nhân viên có quyền Quản lý OA với khách trong địa bàn
do $$ begin
  drop policy if exists "admin sees zalo customers" on public.zalo_customers;
  drop policy if exists "admin sees zalo customers in scope" on public.zalo_customers;
  create policy "admin sees zalo customers" on public.zalo_customers
    for select using (
      (auth.jwt() ->> 'app_role') = 'admin'
      and exists (
        select 1 from public.admins a
        where a.id = (auth.jwt() ->> 'row_id')
          and (
            a.role = 'super'
            or (a.can_manage_zalo_oa = true and exists (
              select 1 from public.customers c
              where c.id = zalo_customers.customer_id
                and (c.thon = any(a.allowed_thon) or (c.thon || '||' || c.xom) = any(a.allowed_xom))
            ))
          )
      )
    );
exception when others then raise warning 'zalo_customers: %', sqlerrm;
end $$;

-- 5) Lịch sử gửi Zalo OA
do $$ begin
  drop policy if exists "admin sees zalo send log" on public.zalo_send_log;
  drop policy if exists "admin sees zalo send log in scope" on public.zalo_send_log;
  create policy "admin sees zalo send log" on public.zalo_send_log
    for select using (
      (auth.jwt() ->> 'app_role') = 'admin'
      and exists (
        select 1 from public.admins a
        where a.id = (auth.jwt() ->> 'row_id')
          and (
            a.role = 'super'
            or (a.can_manage_zalo_oa = true and exists (
              select 1 from public.customers c
              where c.id = zalo_send_log.customer_id
                and (c.thon = any(a.allowed_thon) or (c.thon || '||' || c.xom) = any(a.allowed_xom))
            ))
          )
      )
    );
exception when others then raise warning 'zalo_send_log: %', sqlerrm;
end $$;

-- 6) Gửi tự động: nhân viên thấy lựa chọn do chính mình thêm, và chỉ của khách trong địa bàn
do $$ begin
  drop policy if exists "admin sees own zalo auto send selections" on public.zalo_auto_send_list;
  drop policy if exists "admin sees zalo auto send list in scope" on public.zalo_auto_send_list;
  create policy "admin sees own zalo auto send selections" on public.zalo_auto_send_list
    for select using (
      (auth.jwt() ->> 'app_role') = 'admin'
      and exists (
        select 1 from public.admins a
        where a.id = (auth.jwt() ->> 'row_id')
          and (
            a.role = 'super'
            or (zalo_auto_send_list.created_by = a.id and exists (
              select 1 from public.customers c
              where c.id = zalo_auto_send_list.customer_id
                and (c.thon = any(a.allowed_thon) or (c.thon || '||' || c.xom) = any(a.allowed_xom))
            ))
          )
      )
    );
exception when others then raise warning 'zalo_auto_send_list: %', sqlerrm;
end $$;

-- 7) Tin nhắn tư vấn: toàn quyền, hoặc nhân viên có quyền Quản lý User với khách trong địa bàn
do $$ begin
  drop policy if exists "admin sees chat" on public.chat_messages;
  create policy "admin sees chat" on public.chat_messages
    for select using (
      (auth.jwt() ->> 'app_role') = 'admin'
      and exists (
        select 1 from public.admins a
        where a.id = (auth.jwt() ->> 'row_id')
          and (
            a.role = 'super'
            or (a.can_manage_users = true and exists (
              select 1 from public.customers c
              where c.id = chat_messages.customer_id
                and (c.thon = any(a.allowed_thon) or (c.thon || '||' || c.xom) = any(a.allowed_xom))
            ))
          )
      )
    );
exception when others then raise warning 'chat_messages: %', sqlerrm;
end $$;

-- 8) Nhật ký cuộc gọi: chỉ xem cuộc gọi của khách trong địa bàn (ghi cuộc gọi giữ nguyên)
do $$ begin
  drop policy if exists "admins see all calls" on public.call_log;
  drop policy if exists "admins see calls in scope" on public.call_log;
  drop policy if exists "super sees all calls" on public.call_log;
  drop policy if exists "staff sees own calls" on public.call_log;
  create policy "admins see all calls" on public.call_log
    for select using (
      (auth.jwt() ->> 'app_role') = 'admin'
      and exists (
        select 1 from public.admins a
        where a.id = (auth.jwt() ->> 'row_id')
          and (
            a.role = 'super'
            or exists (
              select 1 from public.customers c
              where c.id = call_log.customer_id
                and (c.thon = any(a.allowed_thon) or (c.thon || '||' || c.xom) = any(a.allowed_xom))
            )
          )
      )
    );
exception when others then raise warning 'call_log: %', sqlerrm;
end $$;

-- 9) Số liệu tháng đã chốt (có tên khách của cả quỹ): toàn quyền, hoặc nhân viên được cấp quyền xem mục Quản trị
do $$ begin
  drop policy if exists "any admin sees monthly snapshots" on public.monthly_snapshots;
  drop policy if exists "super sees monthly snapshots" on public.monthly_snapshots;
  create policy "any admin sees monthly snapshots" on public.monthly_snapshots
    for select using (
      (auth.jwt() ->> 'app_role') = 'admin'
      and exists (
        select 1 from public.admins a
        where a.id = (auth.jwt() ->> 'row_id')
          and (a.role = 'super' or a.can_view_balance_sheet = true)
      )
    );
exception when others then raise warning 'monthly_snapshots: %', sqlerrm;
end $$;

notify pgrst, 'reload schema';

-- Kết quả: số policy đã đặt theo địa bàn (đúng là 9).
select count(*) as so_policy_theo_dia_ban
from pg_policies
where schemaname = 'public'
  and (tablename, policyname) in (
    ('customers', 'staff sees scoped customers'), ('contracts', 'admin sees contracts in scope'),
    ('push_subscriptions', 'admin sees push subscriptions in scope'), ('zalo_customers', 'admin sees zalo customers'),
    ('zalo_send_log', 'admin sees zalo send log'), ('zalo_auto_send_list', 'admin sees own zalo auto send selections'),
    ('chat_messages', 'admin sees chat'), ('call_log', 'admins see all calls'), ('monthly_snapshots', 'any admin sees monthly snapshots')
  );

-- Hoàn tác (chỉ khi cần trở lại như trước, bỏ dấu -- rồi chạy): cho nhân viên có quyền Quản lý User/OA thấy toàn bộ khách như docs mục 10.13.
-- drop policy if exists "staff sees scoped customers" on public.customers;
-- create policy "staff sees scoped customers" on public.customers for select using ((auth.jwt() ->> 'app_role') = 'admin' and exists (select 1 from public.admins a where a.id = (auth.jwt() ->> 'row_id') and a.role = 'staff' and (a.can_manage_users = true or a.can_manage_zalo_oa = true or thon = any(a.allowed_thon) or (thon || '||' || xom) = any(a.allowed_xom))));
