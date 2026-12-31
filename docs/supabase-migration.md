# Chuyển sang Supabase (thay `localStorage` bằng database thật)

> Tài liệu này là hướng dẫn triển khai cho mục **"Trước khi dùng thật (bắt buộc)"** trong README —
> bước đầu tiên trong đó: *"Thay lớp lưu trữ `js/state.js` bằng kết nối tới database + backend thật (vd: Supabase)"*.
> "Supdata" trong yêu cầu ban đầu là tên gọi khác của **Supabase**.

## 1. Supabase là gì

Supabase = Postgres (database thật, có thật trên server) + Auth (đăng nhập) + API tự sinh + Storage,
có gói miễn phí đủ dùng cho quỹ tín dụng cỡ nhỏ/vừa. Nó thay thế đúng phần `localStorage` hiện tại —
dữ liệu nằm trên server, đồng bộ giữa mọi thiết bị/trình duyệt, thay vì mỗi máy 1 kho riêng như bây giờ.

## 2. Tạo project

1. Vào [supabase.com](https://supabase.com) → **Sign up** (dùng GitHub cho nhanh).
2. **New project** → chọn tổ chức (org) → đặt tên project (VD: `qtd-binh-nguyen`) → đặt **Database
   Password** (lưu lại chỗ an toàn, không phải thứ commit lên git) → chọn **Region** gần Việt Nam nhất
   (Singapore) → **Create new project**. Đợi ~2 phút để khởi tạo.
3. Vào **Project Settings → API**, lấy 2 giá trị:
   - **Project URL** (dạng `https://xxxx.supabase.co`)
   - **anon public key** (chuỗi JWT dài) — key này **được phép** để lộ ở phía trình duyệt/commit vào
     repo, vì Supabase thiết kế để bảo vệ dữ liệu bằng **Row Level Security (RLS)** chứ không phải
     bằng cách giấu key này.
   - **TUYỆT ĐỐI không** dùng `service_role key` ở phía trình duyệt — key đó bỏ qua toàn bộ RLS, chỉ
     dùng trong môi trường server tin cậy (Edge Function, backend riêng).

## 3. Thiết kế bảng (schema)

Mở **SQL Editor** trong Supabase, chạy đoạn sau — ánh xạ trực tiếp từ cấu trúc `state.js` hiện tại
(`org`, `admins`, `customers`, `contracts`, `requests`):

```sql
create extension if not exists pgcrypto;

create table orgs (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  short_name text,
  hotline text,
  address text,
  banner_enabled boolean default true,
  banner_title text,
  banner_text text,
  bank_bin text,
  bank_name text,
  bank_account_no text,
  bank_account_name text
);

create table admins (
  id text primary key,
  username text unique not null,
  name text not null,
  role text not null check (role in ('super', 'staff')),
  allowed_thon text[] default '{}',
  allowed_xom text[] default '{}',
  salt text,
  hash text,
  auth_user_id uuid unique default gen_random_uuid(), -- xem mục 5 — KHÔNG phải auth.users thật
  created_at timestamptz default now()
);

create table customers (
  id text primary key,
  cccd text unique not null,
  name text not null,
  phone text,
  address text,
  thon text,
  xom text,
  xa text,
  tinh text,
  salt text,
  hash text,
  must_change_password boolean default true,
  failed_attempts int default 0,
  locked_until timestamptz,
  auth_user_id uuid unique default gen_random_uuid(), -- xem mục 5 — KHÔNG phải auth.users thật
  created_at timestamptz default now()
);
-- KHÔNG có cột temp_password: mật khẩu tạm chỉ nên trả về 1 LẦN DUY NHẤT lúc tạo
-- tài khoản (qua kênh riêng: hiện trên màn hình admin, không lưu lại trong DB).

create table contracts (
  id text primary key,
  customer_id text not null references customers(id) on delete cascade,
  code text not null,
  principal numeric not null,
  disbursed_date date not null,
  due_date date not null,
  interest_rate numeric not null,
  balance numeric not null,
  interest_paid_until date,
  created_at timestamptz default now()
);
-- Bỏ cột "status" lưu sẵn — giữ đúng cách app đang làm: effectiveContractStatus()
-- luôn TỰ TÍNH từ balance + due_date, không dựa vào cột trạng thái tĩnh.

create table requests (
  id text primary key,
  customer_id text not null references customers(id) on delete cascade,
  type text not null,
  amount numeric,
  purpose text,
  term_months int,
  note text,
  status text not null default 'moi',
  created_at timestamptz default now()
);

create index on contracts (customer_id);
create index on requests (customer_id);
create index on customers (thon, xom);
```

## 4. Row Level Security (RLS) — bắt buộc, đây là lớp bảo mật chính

Mặc định Supabase để trống bảng qua API là **chặn hết** cho tới khi bật RLS + viết policy.

```sql
alter table orgs enable row level security;
alter table admins enable row level security;
alter table customers enable row level security;
alter table contracts enable row level security;
alter table requests enable row level security;
```

Policy cụ thể phụ thuộc vào việc bạn chọn **phương án xác thực** ở mục 5 bên dưới — vì RLS trong
Supabase dựa vào `auth.uid()` (người dùng đã đăng nhập qua Supabase Auth), nên cần map được
`auth_user_id` → đúng customer/admin tương ứng trước khi viết policy chi tiết.

> Nếu lúc tạo project bạn đã **bỏ tick "Automatically expose new tables"** (khuyến nghị, an toàn
> hơn) thì cần chạy thêm đoạn cấp quyền sau — thiếu bước này thì dù RLS/policy đúng, API vẫn không
> gọi được vào bảng (không có quyền ở tầng bảng, chưa tới lượt RLS xét từng dòng). **Lưu ý đã xác
> nhận qua thực tế**: `service_role` (Edge Function dùng) KHÔNG tự có quyền — chỉ tự động bỏ qua
> RLS, vẫn cần GRANT như bình thường, nên phải cấp quyền cho cả 3 vai trò:

```sql
grant usage on schema public to anon, authenticated, service_role;
grant select, insert, update, delete on orgs, admins, customers, contracts, requests
  to anon, authenticated, service_role;
```

*(Cấp quyền ở tầng bảng cho phép API "được thử" truy vấn; RLS + policy phía trên mới là lớp quyết
định thật sự lọc được đúng dòng nào — 2 lớp này bổ sung cho nhau, không lớp nào thay được lớp kia.)*

## 5. Xác thực (Auth) — đã chốt: đăng nhập tự chế + Edge Function, không tốn phí OTP

Quyết định thực tế (đã trao đổi trực tiếp): **hoãn OTP/SMS** (tốn phí thật, chưa cần ngay) nhưng
**vẫn phải an toàn** dù chưa có OTP — không chấp nhận để lộ toàn bộ dữ liệu qua "anon key" như 1
app bình thường không có gì canh gác. Giải pháp: **giữ nguyên logic kiểm tra mật khẩu hiện tại**
(CCCD/username + băm SHA-256 có muối, y hệt `js/state.js`), chỉ chuyển chỗ chạy nó ra
**Supabase Edge Function** (code chạy trên server của Supabase, không phải trong trình duyệt).

> **Cập nhật**: ban đầu tách 3 Edge Function riêng (login/create-account/import-data), sau đó **gộp
> lại thành 1 function duy nhất** (`supabase/functions/create-account/index.ts`, phân biệt bằng field
> `type` trong body — `type: 'login'` không cần JWT sẵn có, mọi `type` khác cần JWT admin role=super)
> để đỡ phải deploy nhiều nơi mỗi lần sửa. Chỉ cần 1 chỗ deploy từ giờ trở đi.

### Cách hoạt động
1. Khách/admin gõ CCCD (hoặc SĐT/tên đăng nhập) + mật khẩu trong app như bình thường.
2. Trình duyệt gọi Edge Function (file `supabase/functions/create-account/index.ts` trong repo này)
   — gửi kèm `{ type: 'login', role, identifier, password }`.
3. Edge Function dùng `service_role key` (chỉ tồn tại phía server, không lộ ra trình duyệt) tra
   đúng dòng trong `customers`/`admins`, so mật khẩu bằng đúng thuật toán cũ, xử lý khóa tài khoản
   sau nhiều lần sai y hệt logic hiện tại.
4. Đúng mật khẩu → Edge Function **tự ký 1 JWT** (không qua Supabase Auth/GoTrue) chứa:
   - `sub`: giá trị cột `auth_user_id` (uuid tự sinh sẵn khi tạo tài khoản, KHÔNG phải user thật
     trong `auth.users` — chỉ mượn định dạng để PostgREST hiểu).
   - `role: "authenticated"` — bắt buộc, để PostgREST cấp đúng quyền Postgres tương ứng.
   - `app_role`: `"customer"` hoặc `"admin"` — RLS dùng để phân biệt.
   - `row_id`: đúng `id` của dòng đó — RLS dùng để khớp chính xác không cần join qua `auth_user_id`.
5. Trình duyệt cầm JWT này gọi thẳng Supabase (`Authorization: Bearer <token>`) cho mọi thao tác
   sau đó — RLS ở bên dưới tự lọc đúng phần dữ liệu của người đó.

**Vì sao an toàn dù không có OTP**: bước băm/so mật khẩu CHỈ chạy trong Edge Function (server), dùng
`service_role key` không ai lấy được ngoài bạn — trình duyệt/`anon key` không tự tạo được JWT hợp lệ
nếu không đi qua đúng bước xác minh mật khẩu này trước.

### RLS policy (dùng JWT ở trên, không cần `auth.uid()`/`auth.users` thật)
```sql
-- Khách hàng chỉ thấy đúng hồ sơ + hợp đồng của chính mình
create policy "customer sees own profile" on customers
  for select using (
    (auth.jwt() ->> 'app_role') = 'customer'
    and id = (auth.jwt() ->> 'row_id')
  );

create policy "customer sees own contracts" on contracts
  for select using (
    (auth.jwt() ->> 'app_role') = 'customer'
    and customer_id = (auth.jwt() ->> 'row_id')
  );

-- Admin toàn quyền (role='super') thấy tất cả khách hàng
create policy "super admin sees all customers" on customers
  for select using (
    (auth.jwt() ->> 'app_role') = 'admin'
    and exists (
      select 1 from admins a where a.id = (auth.jwt() ->> 'row_id') and a.role = 'super'
    )
  );

-- Nhân viên (role='staff') chỉ thấy khách trong Thôn/Xóm được gán. LƯU Ý:
-- so khớp Xóm phải ghép CHUNG với Thôn (dạng "Thôn||Xóm", xem xomKey() ở
-- js/state.js) — KHÔNG được so khớp riêng mỗi tên Xóm, vì tên Xóm (VD:
-- "Xóm 8") có thể trùng nhau giữa nhiều Thôn khác nhau; so khớp riêng lẻ sẽ
-- cấp NHẦM quyền xem Xóm cùng tên ở Thôn khác (lỗi thật đã gặp — xem mục
-- "Sửa lỗi trùng tên Xóm" bên dưới nếu policy trên project đang là bản cũ).
create policy "staff sees scoped customers" on customers
  for select using (
    (auth.jwt() ->> 'app_role') = 'admin'
    and exists (
      select 1 from admins a
      where a.id = (auth.jwt() ->> 'row_id') and a.role = 'staff'
        and (thon = any(a.allowed_thon) or (thon || '||' || xom) = any(a.allowed_xom))
    )
  );

-- Admin xem hợp đồng: super thấy tất cả, staff chỉ thấy hợp đồng của khách trong phạm vi được gán
create policy "admin sees contracts in scope" on contracts
  for select using (
    (auth.jwt() ->> 'app_role') = 'admin'
    and exists (
      select 1 from customers c
      join admins a on a.id = (auth.jwt() ->> 'row_id')
      where c.id = contracts.customer_id
        and (a.role = 'super' or c.thon = any(a.allowed_thon) or (c.thon || '||' || c.xom) = any(a.allowed_xom))
    )
  );

-- Admin/nhân viên xem được danh sách quản trị viên (VD: trang Quản lý User)
create policy "admin sees admins" on admins
  for select using ((auth.jwt() ->> 'app_role') = 'admin');

-- Yêu cầu tư vấn/vay mới: khách tự tạo + tự xem của chính mình, KHÔNG qua
-- Edge Function nào (không nhạy cảm — chỉ cần RLS chặn đúng customer_id là
-- của chính người gọi, không tin trình duyệt tự khai customer_id khác).
-- NGOẠI LỆ: yêu cầu type='quen_mat_khau' (khách quên mật khẩu, bấm ở màn
-- đăng nhập lúc CHƯA có JWT) được Edge Function "forgot-password" ghi thẳng
-- bằng service_role (bỏ qua RLS) SAU KHI đã tự xác minh CCCD+SĐT khớp đúng
-- 1 khách hàng có thật — xem code trong supabase/functions/create-account/index.ts.
create policy "customer creates own request" on requests
  for insert with check (
    (auth.jwt() ->> 'app_role') = 'customer'
    and customer_id = (auth.jwt() ->> 'row_id')
  );
create policy "customer sees own requests" on requests
  for select using (
    (auth.jwt() ->> 'app_role') = 'customer'
    and customer_id = (auth.jwt() ->> 'row_id')
  );
create policy "admin sees requests in scope" on requests
  for select using (
    (auth.jwt() ->> 'app_role') = 'admin'
    and exists (
      select 1 from customers c
      join admins a on a.id = (auth.jwt() ->> 'row_id')
      where c.id = requests.customer_id
        and (a.role = 'super' or c.thon = any(a.allowed_thon) or (c.thon || '||' || c.xom) = any(a.allowed_xom))
    )
  );
create policy "admin updates requests" on requests
  for update using ((auth.jwt() ->> 'app_role') = 'admin');
```

**Nếu gặp lỗi "Không thể gửi yêu cầu tư vấn" (khách bấm Gửi mà báo lỗi) hoặc
"admin bấm Cập nhật trạng thái mà không có gì xảy ra"**: nhiều khả năng dự án
đang thiếu đúng 3 policy ở trên (`customer creates own request`,
`customer sees own requests`, `admin updates requests`) — có thể vì được thêm
vào tài liệu SAU lúc bạn đã chạy SQL ban đầu nên chưa chạy riêng đoạn này.
Chạy lại đoạn idempotent sau trong SQL Editor (an toàn chạy lại nhiều lần):
```sql
drop policy if exists "customer creates own request" on requests;
create policy "customer creates own request" on requests
  for insert with check (
    (auth.jwt() ->> 'app_role') = 'customer'
    and customer_id = (auth.jwt() ->> 'row_id')
  );
drop policy if exists "customer sees own requests" on requests;
create policy "customer sees own requests" on requests
  for select using (
    (auth.jwt() ->> 'app_role') = 'customer'
    and customer_id = (auth.jwt() ->> 'row_id')
  );
drop policy if exists "admin sees requests in scope" on requests;
create policy "admin sees requests in scope" on requests
  for select using (
    (auth.jwt() ->> 'app_role') = 'admin'
    and exists (
      select 1 from customers c
      join admins a on a.id = (auth.jwt() ->> 'row_id')
      where c.id = requests.customer_id
        and (a.role = 'super' or c.thon = any(a.allowed_thon) or (c.thon || '||' || c.xom) = any(a.allowed_xom))
    )
  );
drop policy if exists "admin updates requests" on requests;
create policy "admin updates requests" on requests
  for update using ((auth.jwt() ->> 'app_role') = 'admin');
```

-- orgs (banner + thông tin ngân hàng): ai cũng xem được (kể cả chưa đăng
-- nhập — màn đăng nhập cần hiện tên quỹ), không nhạy cảm vì số tài khoản
-- ngân hàng vốn phải công khai để khách chuyển khoản. CHỈ super admin sửa.
create policy "anyone sees org" on orgs for select using (true);
create policy "super admin updates org" on orgs
  for update using (
    (auth.jwt() ->> 'app_role') = 'admin'
    and exists (select 1 from admins a where a.id = (auth.jwt() ->> 'row_id') and a.role = 'super')
  );

## 5b. Sửa lỗi trùng tên Xóm giữa nhiều Thôn (BẮT BUỘC chạy nếu project đã tạo trước đoạn này)

**Lỗi thật đã gặp**: cấp quyền staff xem "Xóm 8" của "Thôn Bình Nguyên" thì staff đó lại xem được
CẢ "Xóm 8" của mọi Thôn khác — vì code cũ (cả policy RLS lẫn code app) so khớp CHỈ riêng tên Xóm,
không ghép kèm Thôn, mà tên Xóm hoàn toàn có thể trùng nhau giữa các Thôn khác nhau. Đây là lỗi lộ
dữ liệu THẬT ở tầng RLS (server), không chỉ hiển thị sai trên giao diện — **cần chạy SQL bên dưới
trên project Supabase thật của bạn** (không tự động áp dụng — sửa trong file này chỉ là cập nhật tài
liệu tham khảo cho project TẠO MỚI):

```sql
drop policy if exists "staff sees scoped customers" on customers;
create policy "staff sees scoped customers" on customers
  for select using (
    (auth.jwt() ->> 'app_role') = 'admin'
    and exists (
      select 1 from admins a
      where a.id = (auth.jwt() ->> 'row_id') and a.role = 'staff'
        and (thon = any(a.allowed_thon) or (thon || '||' || xom) = any(a.allowed_xom))
    )
  );

drop policy if exists "admin sees contracts in scope" on contracts;
create policy "admin sees contracts in scope" on contracts
  for select using (
    (auth.jwt() ->> 'app_role') = 'admin'
    and exists (
      select 1 from customers c
      join admins a on a.id = (auth.jwt() ->> 'row_id')
      where c.id = contracts.customer_id
        and (a.role = 'super' or c.thon = any(a.allowed_thon) or (c.thon || '||' || c.xom) = any(a.allowed_xom))
    )
  );

drop policy if exists "admin sees requests in scope" on requests;
create policy "admin sees requests in scope" on requests
  for select using (
    (auth.jwt() ->> 'app_role') = 'admin'
    and exists (
      select 1 from customers c
      join admins a on a.id = (auth.jwt() ->> 'row_id')
      where c.id = requests.customer_id
        and (a.role = 'super' or c.thon = any(a.allowed_thon) or (c.thon || '||' || c.xom) = any(a.allowed_xom))
    )
  );
```

**Sau khi chạy SQL trên**, dữ liệu `allowed_xom` cũ đã lưu trong bảng `admins` (dạng tên Xóm trần,
VD: `"Xóm 8"`) sẽ KHÔNG còn khớp với policy mới nữa (policy mới cần dạng `"Thôn||Xóm"`, xem `xomKey()`
ở `js/state.js`) — coi như quyền xem theo Xóm riêng lẻ (không phải "cả Thôn") của các staff đã cấu
hình trước đó bị reset về rỗng. **Việc cần làm thêm**: vào **Quản lý User → mở từng quản trị viên
"chỉ xem" đang có gán quyền theo Xóm riêng lẻ → tích lại đúng Xóm cần thiết → Lưu quyền** — chỉ ảnh
hưởng staff được gán theo TỪNG XÓM riêng, staff được gán theo CẢ THÔN (allowed_thon) không bị ảnh
hưởng gì (Thôn không có vấn đề trùng tên tương tự).

## 5c. Bắt buộc đổi mật khẩu lần đầu cho quản trị viên/nhân viên (BẮT BUỘC chạy nếu project đã tạo trước đoạn này)

Trước đây bảng `admins` thiếu hẳn 3 cột `must_change_password`/`failed_attempts`/`locked_until` mà
`customers` đã có — nên quản trị viên/nhân viên mới tạo (hoặc bị admin cấp lại mật khẩu) đăng nhập
lần đầu KHÔNG bị bắt đổi mật khẩu như khách hàng, và cơ chế khóa tạm sau nhiều lần sai mật khẩu
(code đã viết sẵn cho cả 2 vai trò, xem type: 'login' trong Edge Function) thực ra ÂM THẦM không có
tác dụng gì với admin (lệnh `update` nhắm vào cột không tồn tại, PostgREST báo lỗi ở tầng gọi nhưng
kết quả lỗi đó không được kiểm tra nên không ai biết). Chạy SQL sau (idempotent, chạy lại không sao):

```sql
alter table admins add column if not exists must_change_password boolean default true;
alter table admins add column if not exists failed_attempts int default 0;
alter table admins add column if not exists locked_until timestamptz;
```

**Lưu ý**: `default true` áp dụng cho CẢ những dòng đã có sẵn (Postgres tự điền `true` cho toàn bộ
admin/staff hiện tại, không chỉ dòng tạo mới sau này) — nghĩa là **mọi quản trị viên/nhân viên đang
có sẽ bị bắt đổi mật khẩu ở lần đăng nhập kế tiếp**, kể cả tài khoản đã dùng lâu. Đây là chủ đích (đồng
bộ với khách hàng, tăng bảo mật), nhưng cần báo trước cho các quản trị viên/nhân viên khác biết để
khỏi bất ngờ. Nếu muốn CHỈ áp dụng cho tài khoản tạo mới từ giờ trở đi (giữ nguyên tài khoản cũ không
bị bắt đổi), chạy thêm dòng này NGAY SAU đoạn trên để đặt lại `false` cho các dòng đã có từ trước:

```sql
update admins set must_change_password = false where created_at < now();
```

### Việc cần bạn làm để deploy Edge Function
1. Vào Supabase Dashboard → menu ☰ → **Edge Functions** → tạo/mở function (tên gì cũng được, URL
   thật mới là thứ quan trọng — báo lại cho Claude biết URL thật để cập nhật code app).
2. Copy toàn bộ nội dung file `supabase/functions/create-account/index.ts` trong repo này, dán vào
   — **Deploy**.
3. Vào **Project Settings → API → JWT Settings**, tìm dòng **"JWT Secret"** (hoặc "Legacy JWT
   Secret" nếu project mới hiển thị khác — nếu không thấy chữ nào giống vậy, chụp màn hình gửi tôi,
   Supabase hay đổi giao diện phần này).
4. Copy giá trị đó → vào **Edge Functions → Secrets** (dùng chung cho mọi function trong project,
   không cần thêm lại từng function) → thêm secret mới, đặt tên
   **`CUSTOM_JWT_SECRET`**, dán giá trị vừa copy vào → Save. **Không dán giá trị này vào chat** —
   đây là bí mật thật, khác hẳn URL/anon key.
5. Chạy đoạn SQL ở mục "RLS policy" trên (SQL Editor như bước tạo bảng) — nhớ **bỏ dòng
   `references auth.users(id)`** nếu bạn đã chạy schema cũ trước đó (chạy `alter table customers
   drop constraint if exists customers_auth_user_id_fkey;` và tương tự cho `admins` trước khi thêm
   lại default `gen_random_uuid()` nếu cần).

## 5d. Cho phép nhân viên "chỉ xem" được cấp thêm quyền Quản lý User (BẮT BUỘC chạy nếu project đã tạo trước đoạn này)

Trước đây trang "Quản lý User" (tạo/sửa/xóa Use + nhân viên khác, đổi vai trò) chỉ quản trị viên
**toàn quyền** vào được. Giờ thêm 1 cột `can_manage_users` trên bảng `admins` — tích cờ này cho 1 nhân
viên "chỉ xem" thì họ vào được hẳn trang Quản lý User, nhưng **CHỈ quản lý được Use KHÁCH HÀNG**
(tạo/cấp lại mật khẩu/khóa/xóa) — KHÔNG được tạo/sửa/xóa/xem chi tiết bất kỳ tài khoản Quản trị
viên/nhân viên nào khác (kể cả 1 nhân viên chỉ xem khác), server tự chặn 403 nếu cố gọi, UI cũng tự ẩn
hết nút liên quan. Chạy SQL sau (idempotent, chạy lại không sao):

```sql
alter table admins add column if not exists can_manage_users boolean default false;
```

Sau khi chạy xong, **deploy lại Edge Function `create-account`** (đã sửa thêm 2 type mới
`update-staff-role` và mở rộng `update-staff-permissions`/`staff` để hỗ trợ cờ này) — xem hướng dẫn
deploy ở mục 5 phía trên (copy code mới dán đè, Deploy).

## 5e. Ghi lại "lần đăng nhập" thật cho khách hàng (BẮT BUỘC chạy nếu project đã tạo trước đoạn này)

Cho 2 chấm trạng thái (đăng nhập/bật thông báo) ở trang Khách hàng & Hợp đồng / Quản lý User: trước
đây suy ra "đã đăng nhập" từ cờ `must_change_password` (sai — khách đăng nhập thành công rồi thoát
ngang khi CHƯA đổi xong mật khẩu bắt buộc lần đầu vẫn bị tính nhầm là "chưa đăng nhập"). Giờ thêm cột
`last_login_at`, ghi lại NGAY khi khách xác minh mật khẩu đúng (Edge Function `create-account`, type
`login`). Chạy SQL sau (idempotent, chạy lại không sao):

```sql
alter table customers add column if not exists last_login_at timestamptz;
```

Sau khi chạy xong, **deploy lại Edge Function `create-account`** (bản mới nhất, xem cuối tin nhắn có
đoạn code) rồi báo khách hàng nào đăng nhập lại 1 lần thì chấm mới đúng — các khách đã đăng nhập từ
TRƯỚC lúc chạy đoạn này vẫn hiện "chưa đăng nhập" cho tới khi họ đăng nhập lại lần kế tiếp (dữ liệu cũ
không có cách nào suy ngược lại được vì DB trước đó không lưu mốc này).

## 5f. Chấm "đã đăng nhập" chuyển thành "đang đăng nhập" (BẮT BUỘC chạy nếu project đã tạo trước đoạn này)

Mục 5e ở trên cho chấm "đã đăng nhập" (lịch sử, không đổi khi khách đăng xuất). Giờ đổi sang nghĩa
"ĐANG đăng nhập" (còn phiên hoạt động) — bật NGAY lúc đăng nhập, tắt NGAY lúc khách bấm "Đăng xuất".
Thêm cột `is_online` trên bảng `customers`. Chạy SQL sau (idempotent, chạy lại không sao):

```sql
alter table customers add column if not exists is_online boolean default false;
```

Sau khi chạy xong, **deploy lại Edge Function `create-account`** (bản mới nhất — thêm type
`customer-logout`, mở rộng type `login`) — xem hướng dẫn deploy ở mục 5 phía trên. Khách nào đang có
phiên đăng nhập TỪ TRƯỚC lúc chạy đoạn này (chưa đăng nhập lại) sẽ hiện "chưa đăng nhập" cho tới khi
họ đăng nhập lại 1 lần nữa — không có cách nào suy ngược lại được.

Lưu ý: nếu khách tắt app/đóng trình duyệt/rớt mạng mà KHÔNG bấm nút "Đăng xuất", server không có cách
nào chủ động biết để tắt `is_online` ngay — trường hợp này chấm vẫn hiện xanh cho tới khi qua mốc hiển
thị 1 năm (thuần túy để chấm không kẹt xanh mãi trên màn hình admin — xem `CUSTOMER_SESSION_HOURS` trong
`js/state.js`; **không phải hạn phiên đăng nhập thật**, xem mục 5g bên dưới — phiên đăng nhập thật giờ
không tự hết hạn nữa). Đây là giới hạn tự nhiên của cách đăng nhập bằng JWT (không có kết nối trực
tiếp/thường trực tới server để biết khách còn mở app hay không), không phải lỗi.

## 5g. Bỏ hẳn tự động đăng xuất theo thời gian — duy trì đăng nhập vĩnh viễn

Trước đây phiên đăng nhập (JWT) có hiệu lực 8 tiếng, sau đó tăng lên 1 năm — khách/nhân viên vẫn có thể
bị bắt đăng nhập lại sau 1 khoảng thời gian dài. Giờ **bỏ hẳn** mốc thời gian này: JWT cấp ra không còn
field `exp` (hết hạn) nữa — đăng nhập 1 lần là **duy trì vĩnh viễn**, không bao giờ tự bắt đăng nhập lại
chỉ vì thời gian trôi qua. Chỉ hết khi khách/nhân viên **tự bấm "Đăng xuất"**, hoặc tự xóa dữ liệu trình
duyệt (localStorage) trên máy đó.

Không cần đổi gì trong CSDL — chỉ cần **deploy lại Edge Function `create-account`** (bản mới nhất, xem
cuối tin nhắn có đoạn code) là áp dụng ngay cho các lượt đăng nhập MỚI (JWT đã cấp từ trước lúc deploy
vẫn giữ nguyên hạn cũ đã ký — 8 tiếng hoặc 1 năm tùy lúc đăng nhập — không tự gỡ hạn ngược; khách/nhân
viên cần đăng nhập lại 1 lần mới nhận được JWT không hạn).

Đánh đổi cần biết: JWT bị lộ (máy bị mất/lộ) thì kẻ xấu dùng được **vĩnh viễn**, không tự hết hạn —
chấp nhận được với quy mô app này (khách hàng quen biết, không phải app tài chính công khai quy mô
lớn). Đổi mật khẩu KHÔNG tự vô hiệu hóa JWT cũ đang có sẵn (không có cơ chế thu hồi token) — muốn thật
sự "đăng xuất mọi nơi" cho 1 tài khoản thì hiện tại chưa hỗ trợ, cần đổi `CUSTOM_JWT_SECRET` (sẽ làm
MỌI JWT đang có của TẤT CẢ tài khoản hết hiệu lực cùng lúc, không riêng 1 người) — chỉ nên làm khi thật
sự cần thiết (nghi lộ khóa bí mật).

## 6. Gắn Supabase JS client vào code (giữ đúng kiến trúc "0 dependency, ES Module thuần")

Dự án hiện không dùng bundler/npm — vẫn giữ được điều đó bằng import map trỏ tới CDN ESM:

`index.html` — thêm trước script chính:
```html
<script type="importmap">
{ "imports": { "@supabase/supabase-js": "https://esm.sh/@supabase/supabase-js@2" } }
</script>
```

`js/lib/supabaseClient.js` (file mới):
```js
import { createClient } from '@supabase/supabase-js';

// URL + anon key được phép public — bảo mật thật nằm ở RLS (mục 4), không phải ở đây.
const SUPABASE_URL = 'https://xxxx.supabase.co';
const SUPABASE_ANON_KEY = 'eyJ...';

export const supabase = createClient(SUPABASE_URL, SUPABASE_ANON_KEY);
```

## 7. Chiến lược thay thế trong `state.js`

Không cần viết lại toàn bộ UI — `state.js` đang có sẵn pattern `notify()`/`subscribe()` (pub-sub),
các view chỉ gọi hàm public (`S.listCustomers()`, `S.upsertContract()`...) chứ không đụng trực tiếp
vào `localStorage`. Vì vậy chỉ cần thay **bên trong** các hàm đó:

- `persist()` (hiện đang `localStorage.setItem(...)`) → xóa hẳn, vì giờ Postgres tự lưu.
- Các hàm đọc (`listCustomers`, `getContract`...) → giữ nguyên chữ ký, nhưng lấy dữ liệu từ 1 cache
  trong bộ nhớ được nạp sẵn lúc khởi động (`await supabase.from('customers').select('*')`), thay vì
  đọc trực tiếp `state.customers`.
- Các hàm ghi (`upsertCustomer`, `upsertContract`, `deleteContract`...) → gọi
  `supabase.from(...).upsert(...)` / `.delete()`, đợi kết quả thành công rồi mới cập nhật cache +
  gọi `notify()` như cũ (để UI tự vẽ lại, không đổi gì ở tầng view).
- Import Excel (`importFromPastedTable`) → vẫn đọc file ở trình duyệt như hiện tại (không đổi), chỉ
  đổi bước cuối: thay vì gộp vào `state` rồi `persist()`, gọi 1 loạt `upsert` lên Supabase.
- Nên làm dần từng bảng một (VD: `requests` trước — ít rủi ro nhất), test kỹ, rồi mới sang
  `customers`/`contracts` (có PII, rủi ro cao hơn).

## 8. Việc còn lại sau khi chuyển xong

- [ ] OTP thật cho đăng nhập khách hàng (nếu chọn Hướng A ở mục 5, coi như xong luôn).
- [ ] Rà soát tuân thủ **Nghị định 13/2023/NĐ-CP** trước khi lưu CCCD khách hàng thật.
- [ ] Bật **Point-in-time Recovery** / backup định kỳ trong Supabase (gói trả phí).
- [ ] Security review độc lập trước khi cho khách hàng thật dùng (đã ghi trong README).

## 9. Thông báo đẩy (Push) — nhắc lịch đến hạn

Đăng nhập xong tự xin quyền thông báo NGAY (không cần tự vào trang Đổi mật khẩu bấm nút bật nữa) →
nhận thông báo thẳng trên điện thoại theo đúng lịch — **kể cả khi không mở app**, miễn đã "Thêm vào
Màn hình chính" (bắt buộc với iPhone, xem `docs/dong-goi-android.md`). Trình duyệt vẫn bắt buộc tự
người dùng bấm "Cho phép" ở đúng hộp thoại xin quyền thật — không có cách nào bỏ qua bước này (quy
định bảo mật chung của mọi trình duyệt, không phải giới hạn riêng của app); từ chối 1 lần thì trình
duyệt tự nhớ, không hỏi lại nữa (vào cài đặt trình duyệt tự bật lại nếu đổi ý). Nút bật/tắt thủ công ở
trang Đổi mật khẩu vẫn còn, dùng khi cần tắt hẳn hoặc bật lại sau khi đổi ý. Kiến trúc dùng chuẩn **Web
Push** (không phụ thuộc Firebase/dịch vụ ngoài trả phí nào khác). Lịch nhắc
(`supabase/functions/send-due-reminders/index.ts`), quét lại **mỗi ngày** qua Supabase Cron:

1. **Lãi**: nhắc lại đúng **ngày trong tháng** của "Đã trả lãi đến ngày", bắt đầu từ **tháng sau** — VD:
   trả lãi đến ngày 17/08 thì 17/09 nhắc, rồi 17/10, 17/11... nhắc liên tục mỗi tháng cho tới khi khách
   đóng lãi (ngày "Đã trả lãi đến" đổi mới thì chu kỳ tự tính lại từ ngày mới). Riêng hợp đồng **mới giải
   ngân** — hệ thống tự set "Đã trả lãi đến ngày" = ngày giải ngân + 1 (quy ước tính lãi, không phải
   khách đã đóng lãi thật) — thì lấy **ngày giải ngân** làm mốc thay vì ngày bị lệch +1 đó.
2. **Gần đến hạn / quá hạn**: bắt đầu từ đúng **10 ngày trước** ngày đến hạn, nhắc lại mỗi **3 ngày** 1
   lần (10, 7, 4, 1 ngày trước hạn, rồi tiếp tục mỗi 3 ngày sau khi quá hạn) **liên tục cho tới khi tất
   toán** — không dừng lại như phiên bản trước. Trước ngày đến hạn: nhắc số tiền **gốc** sắp đến hạn +
   hạn chót thanh toán. Từ đúng ngày đến hạn trở đi: nhắc cả **gốc lẫn lãi**, lời lẽ mạnh hơn hẳn (khách
   đã trễ hạn thật).

Ngoài lịch tự động trên, **admin có thể tự soạn + gửi ngay 1 thông báo** cho 1 khách hàng bất kỳ — mở
chi tiết khách hàng (trang Khách hàng & Hợp đồng hoặc Quản lý User) → nút **"Gửi thông báo"** → nhập
tiêu đề + nội dung → Gửi ngay. Khách phải đã bật thông báo trên ít nhất 1 thiết bị thì mới gửi được
(báo lỗi rõ nếu chưa bật). Dùng chung y hệt 4 secret VAPID đã đặt ở mục 9.3 bên dưới, không cần thêm
secret nào khác.

```
Trình duyệt --(xin quyền + subscribe)--> Trình duyệt tự tạo "địa chỉ nhận"
  --(gửi lên)--> Edge Function "create-account" (type: save-push-subscription)
  --(lưu)--> bảng push_subscriptions
                                                                    |
Supabase Cron (chạy định kỳ, VD: mỗi ngày 8h sáng) ------------------
  --> gọi Edge Function "send-due-reminders" --> quét contracts + push_subscriptions
  --> gửi Web Push thật (ký bằng khóa VAPID) --> Service Worker (sw.js) nhận & hiện thông báo
```

### 9.1. Schema (SQL Editor)

```sql
create table push_subscriptions (
  id uuid primary key default gen_random_uuid(),
  owner_type text not null check (owner_type in ('customer', 'admin')),
  owner_id text not null,
  endpoint text not null unique, -- 1 thiết bị/trình duyệt = 1 endpoint riêng, unique tự chống đăng ký trùng
  p256dh text not null,
  auth text not null,
  created_at timestamptz default now()
);
create index on push_subscriptions (owner_type, owner_id);

create table notification_log (
  id uuid primary key default gen_random_uuid(),
  owner_id text not null,
  kind text not null, -- 'gan_den_han' | 'qua_han' | 'monthly'
  contract_id text references contracts(id) on delete cascade, -- null với kind='monthly' (nhắc chung, không gắn 1 hợp đồng)
  sent_at timestamptz not null default now()
);
create index on notification_log (owner_id, kind, contract_id, sent_at);

alter table push_subscriptions enable row level security;
alter table notification_log enable row level security;

grant usage on schema public to anon, authenticated, service_role;
grant select, insert, update, delete on push_subscriptions, notification_log to anon, authenticated, service_role;

-- Chỉ chính chủ (qua JWT tự ký, xem mục 5) mới thấy/sửa được subscription của
-- mình — thực tế app luôn gọi qua Edge Function (service_role, bỏ qua RLS)
-- nên policy này là lớp phòng thủ thêm, không phải đường đi chính.
create policy "owner manages own push subscription" on push_subscriptions
  for all using (owner_id = (auth.jwt() ->> 'row_id'))
  with check (owner_id = (auth.jwt() ->> 'row_id'));

-- (Thêm mới) Cho phép admin/nhân viên XEM (chỉ select) ai đã bật thông báo —
-- dùng cho "2 chấm trạng thái" (đăng nhập/bật thông báo) ở trang Khách hàng &
-- Hợp đồng và Quản lý User. Nhân viên "chỉ xem" chỉ thấy trong đúng Thôn/Xóm
-- được gán, giống hệt cách "staff sees scoped customers" ở mục 5 lọc phạm vi.
create policy "admin sees push subscriptions in scope" on push_subscriptions
  for select using (
    (auth.jwt() ->> 'app_role') = 'admin'
    and owner_type = 'customer'
    and exists (
      select 1 from admins a
      where a.id = (auth.jwt() ->> 'row_id')
        and (
          a.role = 'super'
          or exists (
            select 1 from customers c
            where c.id = push_subscriptions.owner_id
              and (c.thon = any(a.allowed_thon) or (c.thon || '||' || c.xom) = any(a.allowed_xom))
          )
        )
    )
  );

-- notification_log KHÔNG có policy nào cho anon/authenticated — RLS bật mà
-- không có policy = chặn hết với 2 vai trò đó, CHỦ ĐÍCH: bảng này chỉ
-- Edge Function "send-due-reminders" (dùng service_role, tự bỏ qua RLS) được
-- đọc/ghi, không ai qua trình duyệt cần đụng tới.
```

### 9.2. Tạo khóa VAPID (chữ ký cho Web Push — làm 1 lần duy nhất)

Đã tự sinh sẵn 1 cặp khóa thật cho bạn (không phải để trống chờ bạn tự tạo) — **Claude đã gửi riêng
2 giá trị `VAPID_PRIVATE_KEY` và `CRON_SECRET` trong tin nhắn chat**, không lưu trong file này/repo vì
đây là bí mật thật. Khóa CÔNG KHAI đã có sẵn trong code (`js/lib/push.js`), không cần làm gì thêm với
khóa đó.

*(Nếu muốn tự tạo cặp khóa khác về sau — VD: đổi sang project Supabase khác — chạy `npx web-push
generate-vapid-keys` bằng Node, rồi thay khóa công khai mới vào `js/lib/push.js` + khóa riêng mới vào
secret `VAPID_PRIVATE_KEY` bên dưới.)*

### 9.3. Việc cần bạn làm để deploy

1. Chạy SQL ở mục 9.1 trên Supabase Dashboard → SQL Editor.
2. Deploy Edge Function **`send-due-reminders`** (function MỚI, khác với `create-account`):
   Supabase Dashboard → Edge Functions → **Create a new function**, đặt tên `send-due-reminders` →
   copy toàn bộ nội dung `supabase/functions/send-due-reminders/index.ts` trong repo → **Deploy**.
   (Function `create-account` cũng có thay đổi nhỏ — nhớ deploy lại function đó nữa, xem mục 5
   "Việc cần bạn làm để deploy Edge Function".)
3. Vào **Edge Functions → Secrets**, thêm các secret sau (dùng chung cho mọi function trong project):
   - `VAPID_PUBLIC_KEY` — dán giá trị Claude gửi (khớp đúng khóa công khai đã có sẵn trong
     `js/lib/push.js`).
   - `VAPID_PRIVATE_KEY` — dán giá trị Claude gửi riêng trong chat. **Không dán vào đây bất kỳ đâu
     khác, không commit lên git.**
   - `VAPID_SUBJECT` — 1 email liên hệ thật dạng `mailto:ten@email.com` (dịch vụ push dùng liên hệ
     nếu key có vấn đề, không hiện ra cho khách hàng thấy).
   - `CRON_SECRET` — dán giá trị Claude gửi riêng trong chat (chuỗi ngẫu nhiên, dùng để Cron Job xác
     thực với `send-due-reminders`, chặn người ngoài gọi tràn lan gửi thông báo giả).
4. Đặt lịch chạy định kỳ — **Supabase Dashboard → Database → Cron Jobs** (hoặc chạy SQL sau trong SQL
   Editor nếu bản Dashboard chưa có mục này, cần bật extension `pg_cron` + `pg_net` trước — Dashboard
   thường tự bật sẵn 2 extension này):

```sql
select cron.schedule(
  'send-due-reminders-daily',
  '0 1 * * *', -- 1h sáng UTC = 8h sáng giờ Việt Nam
  $$
  select net.http_post(
    url := 'https://<project-ref>.supabase.co/functions/v1/send-due-reminders',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-cron-secret', '<CRON_SECRET_giống_hệt_secret_đã_đặt_ở_bước_3>'
    )
  );
  $$
);
```

Thay `<project-ref>` bằng đúng project ref của bạn (xem trong URL Supabase Dashboard), và
`<CRON_SECRET_...>` bằng đúng giá trị Claude đã gửi. Chạy xong, mỗi ngày 8h sáng hệ thống tự quét và
gửi thông báo — không cần làm gì thêm.

### 9.4. Giới hạn hiện tại (v1)

- Chỉ gửi cho **khách hàng** (nhắc lịch hợp đồng của chính họ) — quản trị viên/nhân viên đã có sẵn hạ
  tầng đăng ký (bảng `push_subscriptions` hỗ trợ `owner_type='admin'`) nhưng CHƯA có nội dung nhắc
  riêng cho vai trò này (VD: "X hợp đồng quá hạn trong phạm vi bạn quản lý") — có thể bổ sung sau nếu
  cần, chỉ cần thêm đoạn quét tương ứng trong `send-due-reminders`.
- iOS (iPhone) cần iOS 16.4 trở lên VÀ đã "Thêm vào Màn hình chính" trước mới nhận được thông báo —
  mở bằng Safari thường (chưa cài) sẽ không xin được quyền thông báo trên iPhone. Máy tính và Android
  (Chrome) thì nhận được bình thường, không bắt buộc phải cài.
- Cron BẮT BUỘC chạy đúng **mỗi ngày** (không được thưa hơn) — các mốc "sắp đến hạn" (5 ngày trước)
  và "đến hạn" (đúng ngày) chỉ khớp ĐÚNG 1 ngày duy nhất; cron bỏ lỡ ngày đó (VD: chạy cách ngày) thì
  mốc đó coi như trôi qua, không tự bù lại. Mốc "trễ hạn" (nhắc mỗi ngày) không bị ảnh hưởng vì luôn
  đúng miễn ngày đến hạn đã qua.
- Đổi số ngày (chu kỳ lãi 30 ngày, nhắc trước 5 ngày...) → sửa 2 hằng số `INTEREST_CYCLE_DAYS` và
  `NOTIFY_BEFORE_DUE_DAYS` ở đầu file `send-due-reminders/index.ts`.

## 10. Gửi thông báo qua Zalo OA (ZBS Template Message) — nhắc nợ khi ĐẾN HẠN/QUÁ HẠN

Gửi song song với thông báo đẩy (Web Push) ở mục 9 — KHÔNG thay thế, mà thêm 1 kênh nữa, riêng cho
tình huống hợp đồng đến/quá hạn (dùng mẫu tin đã đăng ký và được Zalo duyệt, xem trang "Quản lý OA"
trong app để chọn mẫu). Nếu chưa cấu hình Template ID nào thì hệ thống tự bỏ qua bước gửi Zalo, không
ảnh hưởng gì đến thông báo đẩy.

### 10.1. Schema (SQL Editor)

```sql
-- Lưu Template ID (không nhạy cảm) — quản lý qua trang "Quản lý OA" trong app,
-- admin toàn quyền chỉnh được (đúng policy "super admin updates org" đã có sẵn ở mục 3/4).
alter table orgs add column if not exists zalo_template_due_id text;

-- Access Token/Refresh Token của Zalo OA — KHÔNG lưu vào bảng orgs (bảng đó
-- cho SELECT công khai, kể cả chưa đăng nhập — lộ token thật ra ngoài). Bảng
-- riêng này bật RLS nhưng KHÔNG tạo policy nào cho anon/authenticated =>
-- hoàn toàn không ai qua trình duyệt (kể cả admin) đọc/sửa được — chỉ Edge
-- Function "send-due-reminders" (dùng service_role, tự bỏ qua RLS) đụng tới.
create table if not exists zalo_oa_tokens (
  id text primary key,
  refresh_token text not null,
  access_token text,
  updated_at timestamptz default now()
);
alter table zalo_oa_tokens enable row level security;
grant usage on schema public to service_role;
grant select, insert, update on zalo_oa_tokens to service_role;

-- Nạp Refresh Token BAN ĐẦU (lấy từ API Explorer bên Zalo for Developers) —
-- THAY ĐÚNG GIÁ TRỊ REFRESH TOKEN THẬT của bạn vào chỗ '<REFRESH_TOKEN_CỦA_BẠN>'
-- trước khi chạy (không dán chuỗi ví dụ này nguyên văn, và KHÔNG commit giá
-- trị thật lên GitHub ở bất kỳ đâu — chỉ chạy 1 lần ngay trong SQL Editor).
insert into zalo_oa_tokens (id, refresh_token) values ('default', '<REFRESH_TOKEN_CỦA_BẠN>')
on conflict (id) do update set refresh_token = excluded.refresh_token;
```

### 10.2. Việc cần bạn làm để deploy

1. Chạy SQL ở mục 10.1 trên Supabase Dashboard → SQL Editor (nhớ thay đúng Refresh Token thật vào
   trước khi chạy dòng `insert`).
2. Deploy lại Edge Function **`send-due-reminders`** (đã sửa thêm phần gửi Zalo) — Supabase Dashboard
   → Edge Functions → chọn function này → dán đè toàn bộ nội dung file `supabase/functions/send-due-reminders/index.ts`
   trong repo → **Deploy**.
3. Vào **Edge Functions → Secrets**, thêm 2 secret mới:
   - `ZALO_APP_ID` — App ID lấy từ Zalo for Developers (App đã tạo, liên kết với OA).
   - `ZALO_SECRET_KEY` — Khóa bí mật của App đó (mục Cài đặt của App). **Không dán vào đây bất kỳ đâu
     khác, không commit lên git.**
4. Vào app → **Quản lý OA** (menu chỉ quản trị viên toàn quyền thấy) → điền **Template ID** của mẫu
   tin dùng cho tình huống "Đến hạn/Quá hạn" (mẫu phải ở trạng thái "Đã duyệt" bên Zalo) → Lưu.

Xong cả 4 bước, lần chạy cron kế tiếp (xem mục 9.3) sẽ tự gửi Zalo cho khách hàng đến/quá hạn có số
điện thoại, song song với thông báo đẩy — không cần làm gì thêm định kỳ. Access Token tự làm mới bằng
Refresh Token mỗi lần chạy; Refresh Token do Zalo trả về mới hơn cũng tự ghi đè lại vào bảng
`zalo_oa_tokens`, không cần bạn tự lấy lại trừ khi Zalo báo Refresh Token hết hạn hẳn (thường sau vài
tháng không dùng).

### 10.3. Giới hạn hiện tại (v1)

- Mới chỉ có mẫu tin cho tình huống **"Đến hạn/Quá hạn"** (Template ID lưu ở `orgs.zalo_template_due_id`).
  "Gần đến hạn" và "Lãi hàng tháng" chưa gửi Zalo (chỉ còn thông báo đẩy) — cần tạo thêm mẫu bên Zalo
  rồi báo lại để bổ sung code + thêm ô nhập Template ID tương ứng trong trang "Quản lý OA".
- Chỉ gửi cho khách hàng **có số điện thoại** trong hồ sơ — thiếu SĐT thì tự bỏ qua khách đó, không lỗi.
- Không tự kiểm tra hạn mức gửi/ngày (`dailyQuota`) trước khi gửi — nếu vượt hạn mức, Zalo sẽ trả lỗi
  và tin đó được ghi log lỗi (xem Supabase → Edge Functions → Logs), không tự động thử lại trong ngày
  đó (sẽ tự gửi lại vào lần nhắc kế tiếp theo lịch — mỗi 3 ngày — như bình thường).

### 10.4. Danh sách gửi tự động (opt-in) + phân quyền riêng + log gửi tin (BẮT BUỘC chạy nếu project đã tạo trước đoạn này)

Đổi hành vi so với 10.1-10.3: Zalo KHÔNG còn tự động gửi cho MỌI hợp đồng đến/quá hạn có SĐT nữa — chỉ
gửi cho hợp đồng đã được admin **chủ động thêm vào danh sách** (do Zalo không có cách xác minh trước
SĐT có đúng chủ hay không — xem trang "Quản lý OA" trong app). Đồng thời quyền quản lý gửi tin OA giờ
là 1 cờ RIÊNG (`can_manage_zalo_oa`) có thể cấp cho từng nhân viên, tách biệt hẳn với `can_manage_users`.

```sql
-- Cờ RIÊNG cho quyền quản lý gửi tin Zalo OA (không dùng chung can_manage_users).
alter table admins add column if not exists can_manage_zalo_oa boolean default false;

-- Danh sách hợp đồng đã được thêm để gửi Zalo tự động.
create table if not exists zalo_auto_send_list (
  id text primary key,
  contract_id text not null references contracts(id) on delete cascade,
  customer_id text not null references customers(id) on delete cascade,
  kind text not null default 'den_han',
  created_by text,
  created_at timestamptz default now(),
  unique (contract_id, kind)
);
create index if not exists zalo_auto_send_list_customer_idx on zalo_auto_send_list (customer_id);

-- Log mọi lần gửi Zalo (tự động lẫn gửi tay) — thành công/lỗi, kèm nội dung lỗi.
create table if not exists zalo_send_log (
  id uuid primary key default gen_random_uuid(),
  contract_id text references contracts(id) on delete cascade,
  customer_id text not null,
  kind text not null,
  template_id text,
  phone text,
  status text not null check (status in ('success', 'error')),
  error_message text,
  triggered_by text not null check (triggered_by in ('auto', 'manual')),
  triggered_by_admin_id text,
  sent_at timestamptz not null default now()
);
create index if not exists zalo_send_log_contract_idx on zalo_send_log (contract_id, sent_at desc);
create index if not exists zalo_send_log_customer_idx on zalo_send_log (customer_id, sent_at desc);

alter table zalo_auto_send_list enable row level security;
alter table zalo_send_log enable row level security;
grant usage on schema public to anon, authenticated, service_role;
-- Chỉ cấp SELECT cho anon/authenticated (đọc để hiện lên trang "Quản lý OA")
-- — mọi thao tác thêm/xóa/ghi log đều đi qua Edge Function (service_role,
-- tự bỏ qua RLS), KHÔNG cho client ghi thẳng, xem type 'add-zalo-auto-send'/
-- 'remove-zalo-auto-send'/'send-zalo-manual' trong create-account/index.ts.
grant select on zalo_auto_send_list, zalo_send_log to anon, authenticated, service_role;
grant insert, update, delete on zalo_auto_send_list, zalo_send_log to service_role;

-- Chỉ admin có can_manage_zalo_oa=true (hoặc role='super') xem được, và
-- nhân viên "chỉ xem" CHỈ thấy đúng phạm vi Thôn/Xóm được gán — y hệt kiểu
-- "admin sees push subscriptions in scope" ở mục 9.
create policy "admin sees zalo auto send list in scope" on zalo_auto_send_list
  for select using (
    (auth.jwt() ->> 'app_role') = 'admin'
    and exists (
      select 1 from admins a
      where a.id = (auth.jwt() ->> 'row_id')
        and (a.role = 'super' or a.can_manage_zalo_oa = true)
        and (
          a.role = 'super'
          or exists (
            select 1 from customers c
            where c.id = zalo_auto_send_list.customer_id
              and (c.thon = any(a.allowed_thon) or (c.thon || '||' || c.xom) = any(a.allowed_xom))
          )
        )
    )
  );

create policy "admin sees zalo send log in scope" on zalo_send_log
  for select using (
    (auth.jwt() ->> 'app_role') = 'admin'
    and exists (
      select 1 from admins a
      where a.id = (auth.jwt() ->> 'row_id')
        and (a.role = 'super' or a.can_manage_zalo_oa = true)
        and (
          a.role = 'super'
          or exists (
            select 1 from customers c
            where c.id = zalo_send_log.customer_id
              and (c.thon = any(a.allowed_thon) or (c.thon || '||' || c.xom) = any(a.allowed_xom))
          )
        )
    )
  );
```

**Việc cần bạn làm**:
1. Chạy SQL ở trên trong SQL Editor.
2. Deploy lại **CẢ 2** Edge Function `create-account` và `send-due-reminders` (cả 2 đều có sửa) — dán
   đè toàn bộ nội dung file tương ứng trong repo, Deploy từng cái.
3. Không cần thêm secret mới cho phần này (dùng lại `ZALO_APP_ID`/`ZALO_SECRET_KEY` đã đặt ở mục 10.2).
4. Cấp quyền `can_manage_zalo_oa` cho nhân viên nào cần quản lý gửi tin OA — vào **Quản lý User** →
   chọn nhân viên → tích "Cho phép quản lý gửi tin Zalo OA" → Lưu quyền.
5. Vào chi tiết từng hợp đồng muốn gửi Zalo tự động (mục Khách hàng & Hợp đồng) → tích "Thêm vào danh
   sách gửi Zalo tự động" — hợp đồng nào KHÔNG tích thì cron sẽ KHÔNG gửi Zalo cho hợp đồng đó nữa (kể
   cả đã đến/quá hạn), chỉ còn thông báo đẩy như cũ.

### 10.5. 2 tầng danh sách OA (BẮT BUỘC chạy nếu project đã tạo trước đoạn này)

Đổi thêm so với 10.4, theo đúng yêu cầu:
- **Tầng 1 — "Danh sách đã thêm vào OA"** (bảng `zalo_customers`): theo KHÁCH HÀNG (không theo hợp
  đồng) — giống Use, KHÔNG tự xóa khi khách hết hợp đồng/dư nợ. Danh sách CHUNG — ai có quyền
  `canManageZaloOA` cũng xem/thêm được (trong đúng phạm vi Thôn/Xóm).
- **Tầng 2 — "Danh sách gửi tự động"** (bảng `zalo_auto_send_list` cũ): giờ RIÊNG TƯ theo từng nhân
  viên (chỉ người tự thêm mới thấy/xóa được lựa chọn của mình) — nhưng có ràng buộc DUY NHẤT 1 người
  được chọn 1 (hợp đồng, tình huống) tại 1 thời điểm; người khác cố chọn trùng bị chặn, báo rõ ai đã
  chọn. Bắt buộc khách phải có trong Tầng 1 trước mới thêm được vào Tầng 2 (ép bằng khóa ngoại).

```sql
create table if not exists zalo_customers (
  customer_id text primary key references customers(id) on delete cascade,
  added_by text,
  added_at timestamptz default now()
);
alter table zalo_customers enable row level security;
grant usage on schema public to anon, authenticated, service_role;
grant select on zalo_customers to anon, authenticated, service_role;
grant insert, update, delete on zalo_customers to service_role;
create policy "admin sees zalo customers in scope" on zalo_customers
  for select using (
    (auth.jwt() ->> 'app_role') = 'admin'
    and exists (
      select 1 from admins a
      where a.id = (auth.jwt() ->> 'row_id')
        and (a.role = 'super' or a.can_manage_zalo_oa = true)
        and (
          a.role = 'super'
          or exists (
            select 1 from customers c
            where c.id = zalo_customers.customer_id
              and (c.thon = any(a.allowed_thon) or (c.thon || '||' || c.xom) = any(a.allowed_xom))
          )
        )
    )
  );

-- Nạp sẵn vào Tầng 1 những khách đã có trong Tầng 2 từ trước (mục 10.4) —
-- BẮT BUỘC chạy trước bước thêm khóa ngoại bên dưới, không thì bước đó lỗi
-- vì có dòng "treo" (customer_id chưa có trong zalo_customers).
insert into zalo_customers (customer_id, added_by, added_at)
select distinct customer_id, created_by, now() from zalo_auto_send_list
on conflict (customer_id) do nothing;

alter table zalo_auto_send_list add column if not exists custom_day int;
alter table zalo_auto_send_list drop constraint if exists zalo_auto_send_list_customer_id_fkey;
alter table zalo_auto_send_list add constraint zalo_auto_send_list_customer_id_fkey
  foreign key (customer_id) references zalo_customers(customer_id) on delete cascade;

-- Đổi policy xem Tầng 2: TỪ "cả nhóm cùng Thôn/Xóm đều thấy" SANG "chỉ
-- người tự chọn mới thấy" (super vẫn thấy hết).
drop policy if exists "admin sees zalo auto send list in scope" on zalo_auto_send_list;
create policy "admin sees own zalo auto send selections" on zalo_auto_send_list
  for select using (
    (auth.jwt() ->> 'app_role') = 'admin'
    and (
      (auth.jwt() ->> 'row_id') = zalo_auto_send_list.created_by
      or exists (select 1 from admins a where a.id = (auth.jwt() ->> 'row_id') and a.role = 'super')
    )
  );
```

**Việc cần bạn làm**: chạy SQL trên (SQL Editor), rồi deploy lại `create-account` (có sửa thêm) —
`send-due-reminders` KHÔNG đổi ở bước này, không cần deploy lại.

### 10.6. "Đến hạn" tự động cho cả Danh sách OA + thêm mẫu "Báo lãi" (BẮT BUỘC nếu project đã tạo trước đoạn này)

Đổi thêm theo đúng yêu cầu:
- **"Đến hạn/Quá hạn" không cần chọn riêng từng hợp đồng nữa** — tự động áp dụng cho **MỌI hợp đồng**
  của khách đã có trong "Danh sách OA" (Tầng 1) — bỏ hẳn khỏi Tầng 2 "Gửi tin tự động".
- **Tầng 2 giờ chỉ còn đúng 2 mục** (loại trừ nhau — 1 hợp đồng chỉ ở 1 trong 2): **"Báo lãi tự động
  hàng tháng"** và **"Gửi theo ngày cụ thể"**.
- Thêm **Template ID thứ 2** (`zalo_template_interest_id`) cho mẫu **"Báo lãi"** (dùng chung cho cả 2
  mục Tầng 2 + cho gửi tay khi hợp đồng CHƯA đến hạn).
- Gửi tay ở chi tiết hợp đồng giờ **tự chọn mẫu**: chưa đến hạn → mẫu Báo lãi; gần đến hạn/quá hạn →
  mẫu Đến hạn — không cần tự chọn mẫu tay nữa.

```sql
alter table orgs add column if not exists zalo_template_interest_id text;

-- "Đến hạn" không còn cần chọn riêng từng hợp đồng — dọn các dòng kind
-- 'den_han' cũ (nếu có) khỏi Tầng 2, giờ vô nghĩa.
delete from zalo_auto_send_list where kind = 'den_han';

-- 1 hợp đồng chỉ được ở ĐÚNG 1 trong 2 mục còn lại — đổi ràng buộc duy nhất
-- từ (contract_id, kind) sang chỉ (contract_id) — PostgreSQL tự đặt tên
-- constraint dạng zalo_auto_send_list_contract_id_kind_key, dùng "if
-- exists" để an toàn dù tên có khác đôi chút.
alter table zalo_auto_send_list drop constraint if exists zalo_auto_send_list_contract_id_kind_key;
alter table zalo_auto_send_list add constraint zalo_auto_send_list_contract_id_key unique (contract_id);
```

**Việc cần bạn làm**: chạy SQL trên, deploy lại **CẢ 2** Edge Function (`create-account` và
`send-due-reminders` — cả 2 đều có sửa lần này), rồi vào **Quản lý OA → Cấu hình** điền thêm Template
ID cho "Mẫu Báo lãi" khi bạn tạo xong mẫu đó bên Zalo (để trống trước cũng được, không lỗi gì — chỉ là
lúc đó hợp đồng chưa đến hạn sẽ không gửi được Zalo cho tới khi điền).

### 10.7. Bỏ tự động gửi "Đến hạn", thêm giới hạn 5 ngày/lần cho gửi tay + điều kiện 20 ngày cho "Gửi theo ngày cụ thể" (KHÔNG cần chạy SQL — chỉ đổi hành vi trong code)

Đổi tiếp theo yêu cầu, không cần schema mới:

- **Bỏ hẳn tự động gửi Zalo mẫu "Đến hạn/Quá hạn"** — trước đây (mục 10.6) tự động gửi cho mọi hợp
  đồng đến/quá hạn của khách trong Danh sách OA; giờ mẫu này **CHỈ gửi được qua nút gửi tay** ở chi
  tiết hợp đồng. Thông báo đẩy (push) cho gần/đến hạn vẫn tự động như cũ, không đổi.
- **Gửi tay bắt buộc khách đã có sẵn trong Danh sách OA** (Tầng 1) — trước đây gửi tay sẽ TỰ ĐỘNG thêm
  khách vào OA luôn; giờ nếu chưa có sẽ báo lỗi "Khách hàng chưa có trong Danh sách OA", phải tự thêm
  trước (nút "Thêm vào OA"/"Bỏ khỏi OA" ở chi tiết khách hàng — mục Khách hàng & Hợp đồng lẫn Quản lý
  User).
- **Giới hạn gửi tay 5 ngày/lần cho mỗi hợp đồng** — tính theo lần gửi Zalo THÀNH CÔNG gần nhất (bất kể
  tự động hay gửi tay), báo rõ đã gửi ngày nào + còn bao nhiêu ngày nữa mới gửi lại được. Giao diện chi
  tiết hợp đồng cũng tự hiện cảnh báo này (và disable nút) TRƯỚC khi bấm, đỡ bấm hụt.
- **"Gửi theo ngày cụ thể"**: chỉ gửi nếu hợp đồng đã tính lãi > 20 ngày kể từ lần đóng lãi gần nhất —
  mới đóng lãi gần đây (≤ 20 ngày) thì bỏ qua đợt này, dồn qua đúng ngày đó tháng sau.
- **"Quản lý gửi tin"**: thêm bộ lọc theo trạng thái (Tất cả/Thành công/Lỗi) + khoảng thời gian (Từ
  ngày/Đến ngày).

**Việc cần bạn làm**: chỉ cần deploy lại **CẢ 2** Edge Function (`create-account` và
`send-due-reminders`) — không có SQL nào cần chạy thêm.

### 10.8. Thêm tham số NGAY_KE_HOACH, thêm "đ" sau số tiền trong mẫu OA + sửa lỗi bộ lọc/tìm kiếm còn sót lại sau khi đổi tài khoản (KHÔNG cần chạy SQL)

- **Mẫu Zalo OA**: thêm tham số `NGAY_KE_HOACH` = ngày GỬI tin (hôm nay) — khác với `NGAY_DAO_HAN` (ngày
  đến hạn thật của hợp đồng). Các tham số tiền (`SO_DU`, `GOC_PHAI_TRA`, `LAI_PHAI_TRA`,
  `SO_TIEN_CHUYEN_KHOAN`) giờ có thêm chữ **"đ"** ngay sau số (VD: `500000đ`).
- **Sửa lỗi**: bộ lọc/ô tìm kiếm ở trang Khách hàng & Hợp đồng, Quản lý OA, Yêu cầu tư vấn cố tình
  KHÔNG tự reset khi chuyển qua trang khác rồi quay lại (để tiện cho CÙNG 1 người) — nhưng biến lưu bộ
  lọc đó sống suốt vòng đời trang web (không phải theo phiên đăng nhập), nên đăng xuất xong đăng nhập
  tài khoản khác vẫn thấy nguyên bộ lọc/kết quả tìm kiếm của người trước để lại. Giờ `js/app.js` tự phát
  hiện đúng lúc ĐỔI người đăng nhập (so khớp "role:id") để reset các trang này — hoàn toàn ở phía trình
  duyệt (file .js tĩnh), không đụng gì tới Edge Function/Supabase.

**Việc cần bạn làm**: chỉ cần deploy lại **CẢ 2** Edge Function (`create-account` và
`send-due-reminders`) — phần sửa lỗi bộ lọc tự lên khi GitHub Pages deploy lại (không cần làm gì thêm
trên Supabase).

### 10.9. "Quản lý gửi tin" xem được TOÀN BỘ (bỏ giới hạn theo Thôn/Xóm) + thêm/bỏ OA không phụ thuộc chế độ chỉ xem (BẮT BUỘC chạy SQL nếu muốn có ngay)

- **"Quản lý gửi tin"**: trước đây nhân viên "chỉ xem" có quyền `can_manage_zalo_oa` chỉ thấy log gửi
  tin của khách trong đúng Thôn/Xóm được gán (giống các mục Zalo khác) — giờ đổi thành **bất kỳ ai có
  quyền `can_manage_zalo_oa` (hoặc super) đều xem được TOÀN BỘ log**, không giới hạn theo Thôn/Xóm nữa.
  Chỉ áp dụng cho `zalo_send_log` — "Danh sách OA" (`zalo_customers`) và "Gửi tin tự động"
  (`zalo_auto_send_list`, riêng tư theo từng người) vẫn giữ nguyên như cũ.
- **Thêm/bỏ OA ở chi tiết khách hàng**: sửa lỗi nút "Thêm vào OA"/"Bỏ khỏi OA" bị ẩn mất với nhân viên
  "chỉ xem" dù có quyền `can_manage_zalo_oa` — do màn chi tiết khách hàng mở ở chế độ chỉ xem (không sửa
  được hồ sơ) nên vô tình ẩn LUÔN cả 2 nút này. Giờ 2 nút này hiện độc lập với chế độ chỉ xem, chỉ cần
  có quyền `can_manage_zalo_oa` là thêm/bỏ được ngay từ trang Khách hàng & Hợp đồng.

```sql
drop policy if exists "admin sees zalo send log in scope" on zalo_send_log;
create policy "admin sees zalo send log" on zalo_send_log
  for select using (
    (auth.jwt() ->> 'app_role') = 'admin'
    and exists (
      select 1 from admins a
      where a.id = (auth.jwt() ->> 'row_id')
        and (a.role = 'super' or a.can_manage_zalo_oa = true)
    )
  );
```

**Việc cần bạn làm**: chạy SQL trên trong SQL Editor — **không cần deploy Edge Function nào** (chỉ đổi
policy đọc dữ liệu + sửa file .js tĩnh, GitHub Pages tự deploy khi push `main`).

### 10.10. Sửa lỗi tự nhảy về trang chủ sau khi lưu form + sửa lỗi định dạng chuyển khoản trong mẫu OA (KHÔNG cần chạy SQL)

- **Sửa lỗi tự nhảy về trang chủ**: các thao tác kiểu "đóng modal này, mở ngay modal khác" (VD: xem chi
  tiết khách hàng → Sửa → Lưu) trước đây có thể làm lệch con trỏ lịch sử trình duyệt (do
  `history.back()` của modal cũ chạy BẤT ĐỒNG BỘ trong khi `history.pushState()` của modal mới chạy
  NGAY — 2 việc đua nhau) — dồn qua vài lượt trong 1 phiên có thể lùi quá xa tới 1 trang CŨ khác (VD:
  Tổng quan lúc mới đăng nhập), trông y hệt "tự nhảy về trang chủ" dù chỉ vừa lưu xong 1 form. Sửa tận
  gốc trong `js/components/modal.js` (hoãn `history.back()` sang tick sau, hủy đi + tái dùng đúng mục
  lịch sử nếu có modal khác mở ra ngay sau đó) — áp dụng cho MỌI modal trong app, không riêng gì sửa
  khách hàng.
- **Sửa lỗi định dạng chuyển khoản trong mẫu OA**: tham số `SO_TIEN_CHUYEN_KHOAN` gắn với nút chuyển
  khoản có sẵn của Zalo — validate rất nghiêm ngặt, thử cả "80.000.000 đ" lẫn "80.000.000" (có dấu chấm)
  đều báo lỗi định dạng, CHỈ nhận đúng chuỗi chữ số thuần (VD: `80000000`, không chấm không đ) — xem cập
  nhật tiếp ở mục 10.11. Giữ nguyên "đ" ở 3 trường còn lại (`SO_DU`, `GOC_PHAI_TRA`, `LAI_PHAI_TRA` —
  chỉ hiển thị trong nội dung tin, không gắn nút chuyển khoản nên không bị giới hạn định dạng).

**Việc cần bạn làm**: deploy lại **CẢ 2** Edge Function (`create-account` và `send-due-reminders`) cho
phần sửa định dạng chuyển khoản — phần sửa lỗi tự nhảy về trang chủ tự lên khi GitHub Pages deploy lại,
không cần làm gì thêm trên Supabase.

### 10.11. SO_TIEN_CHUYEN_KHOAN chỉ còn số thuần + thêm ô tìm kiếm Danh sách OA + Danh sách OA cho TOÀN BỘ admin có quyền xem (BẮT BUỘC chạy SQL cho phần cuối)

- **SO_TIEN_CHUYEN_KHOAN**: bỏ luôn dấu chấm ngăn hàng nghìn (mục 10.10 vẫn còn báo lỗi) — giờ chỉ còn
  đúng chuỗi chữ số, không chấm không đ.
- **"Danh sách OA"**: thêm ô tìm kiếm theo tên/SĐT (kết hợp được với bộ lọc Thôn/Xóm sẵn có).
- **"Danh sách OA" cho TOÀN BỘ admin có quyền xem** — trước đây vẫn giới hạn theo Thôn/Xóm như "Gửi tin
  tự động"; giờ đổi giống `zalo_send_log` ở mục 10.9: bất kỳ ai có quyền `can_manage_zalo_oa` (hoặc
  super) đều xem được **toàn bộ** Danh sách OA, không giới hạn theo Thôn/Xóm. Ngược lại, **"Gửi tin tự
  động" (Tầng 2) vẫn RIÊNG TƯ theo từng người như cũ, KHÔNG đổi** — đã đúng theo yêu cầu từ trước
  (`created_by = chính người đó`, super mới thấy hết).

```sql
drop policy if exists "admin sees zalo customers in scope" on zalo_customers;
create policy "admin sees zalo customers" on zalo_customers
  for select using (
    (auth.jwt() ->> 'app_role') = 'admin'
    and exists (
      select 1 from admins a
      where a.id = (auth.jwt() ->> 'row_id')
        and (a.role = 'super' or a.can_manage_zalo_oa = true)
    )
  );
```

**Việc cần bạn làm**: chạy SQL trên (SQL Editor) cho phần Danh sách OA xem toàn bộ, và deploy lại **CẢ
2** Edge Function (`create-account` và `send-due-reminders`) cho phần sửa `SO_TIEN_CHUYEN_KHOAN` — ô tìm
kiếm tự lên khi GitHub Pages deploy lại, không cần làm gì thêm.

### 10.12. Định dạng số tiền Zalo OA về chuẩn ban đầu (số thuần) + thêm/bỏ OA nhanh hơn (KHÔNG cần chạy SQL)

- **Định dạng tiền trong mẫu Zalo OA**: `LAI_PHAI_TRA` tiếp tục báo lỗi định dạng dù đã bỏ "đ" + dấu
  chấm riêng cho `SO_TIEN_CHUYEN_KHOAN` ở mục 10.11 — hóa ra Zalo validate NGHIÊM NGẶT cho **mọi** tham
  số tiền, không chỉ riêng trường gắn nút chuyển khoản. Quay lại đúng định dạng CHUẨN ban đầu cho **cả 4
  trường** (`SO_DU`, `GOC_PHAI_TRA`, `LAI_PHAI_TRA`, `SO_TIEN_CHUYEN_KHOAN`): chuỗi chữ số thuần, không
  chấm không đ (VD: `80000000`).
- **Thêm/bỏ khỏi Danh sách OA nhanh hơn**: trước đây mỗi lần thêm/bỏ 1 khách đều gọi lại
  `refreshSessionData()` — tải lại TOÀN BỘ dữ liệu phiên (8 bảng cùng lúc), rất nặng cho 1 thao tác đơn
  giản, đặc biệt rõ khi thêm HÀNG LOẠT nhiều khách 1 lúc ở modal "Thêm khách hàng vào OA" (mỗi khách một
  lượt tải lại đầy đủ, trông như khung bị tải lại liên tục). Giờ vá thẳng vào cache cục bộ + `notify()`
  thay vì tải lại toàn bộ — nhanh hơn hẳn, đặc biệt khi chọn thêm nhiều khách cùng lúc. Trang "Quản lý
  OA" cũng chỉ vẽ lại đúng tab đang mở thay vì dựng lại cả khung (thanh tab + bộ lọc) mỗi lần có cập
  nhật, đỡ giật hơn.
- **Import Excel tự cập nhật SĐT/địa chỉ đổi**: đã có sẵn từ trước, không đổi gì — dòng nào trong file
  có SĐT/địa chỉ khác với hồ sơ hiện tại thì tự cập nhật đè lên (ô trống trong file thì GIỮ NGUYÊN dữ
  liệu cũ, không xóa mất — riêng SĐT người vay đã đổi từ mục 10.107: file mới để trống số thì xóa số cũ).

**Việc cần bạn làm**: deploy lại **CẢ 2** Edge Function (`create-account` và `send-due-reminders`) cho
phần định dạng tiền — phần tốc độ tự lên khi GitHub Pages deploy lại, không cần làm gì thêm trên
Supabase.

### 10.13. Nhân viên có can_manage_users/can_manage_zalo_oa xem TOÀN BỘ khách hàng+hợp đồng (không riêng gì zalo_customers/zalo_send_log) + bỏ hỏi lại khi xóa khỏi "Gửi tin tự động" (BẮT BUỘC chạy SQL)

Mục 10.9/10.11 mới chỉ nới lỏng đúng 2 bảng `zalo_send_log`/`zalo_customers` — nhưng bảng gốc
`customers`/`contracts` VẪN giới hạn theo Thôn/Xóm cho staff (kể cả có `can_manage_users`/
`can_manage_zalo_oa`), nên khi trang "Quản lý OA"/"Quản lý User" join sang lấy tên/SĐT/hợp đồng của
khách NGOÀI Thôn/Xóm được gán thì dữ liệu vẫn rỗng — kết quả nhìn như vẫn còn bị giới hạn. Sửa tận gốc:
nới lỏng luôn 2 bảng `customers`/`contracts` — staff có `can_manage_users` HOẶC `can_manage_zalo_oa`
xem được TOÀN BỘ khách hàng + hợp đồng (không riêng theo Thôn/Xóm nữa). Trang "Khách hàng & Hợp đồng"/
"Tổng quan"/"Yêu cầu tư vấn" đều tự lọc lại theo đúng Thôn/Xóm ở phía code (dùng `listCustomers({adminId})`)
nên KHÔNG bị ảnh hưởng — chỉ có "Quản lý User" và "Quản lý OA" (đọc thẳng dữ liệu gốc, không tự lọc lại)
là thấy được toàn bộ, đúng ý muốn.

```sql
drop policy if exists "staff sees scoped customers" on customers;
create policy "staff sees scoped customers" on customers
  for select using (
    (auth.jwt() ->> 'app_role') = 'admin'
    and exists (
      select 1 from admins a
      where a.id = (auth.jwt() ->> 'row_id') and a.role = 'staff'
        and (
          a.can_manage_users = true or a.can_manage_zalo_oa = true
          or thon = any(a.allowed_thon) or (thon || '||' || xom) = any(a.allowed_xom)
        )
    )
  );

drop policy if exists "admin sees contracts in scope" on contracts;
create policy "admin sees contracts in scope" on contracts
  for select using (
    (auth.jwt() ->> 'app_role') = 'admin'
    and exists (
      select 1 from customers c
      join admins a on a.id = (auth.jwt() ->> 'row_id')
      where c.id = contracts.customer_id
        and (
          a.role = 'super' or a.can_manage_users = true or a.can_manage_zalo_oa = true
          or c.thon = any(a.allowed_thon) or (c.thon || '||' || c.xom) = any(a.allowed_xom)
        )
    )
  );
```

Lưu ý: chỉ đổi quyền XEM. Việc THÊM/BỎ khách vào Danh sách OA hay tạo Use vẫn giữ nguyên giới hạn đúng
Thôn/Xóm được gán như cũ (không đổi) — nới lỏng RLS trên KHÔNG cho phép staff ghi/sửa dữ liệu ngoài
phạm vi, chỉ cho XEM.

Đồng thời (không cần SQL, chỉ sửa code JS): bỏ hộp thoại hỏi lại khi bấm "Bỏ khỏi danh sách" ở mục "Gửi
tin tự động" — bấm là xóa luôn, không cần xác nhận thêm bước nữa (chỉ là gỡ khỏi danh sách gửi tự động,
không xóa dữ liệu hợp đồng/khách hàng, thêm lại được ngay bất cứ lúc nào) — bỏ nhiều hợp đồng liên tiếp
giờ nhanh hơn hẳn.

**Việc cần bạn làm**: chạy SQL trên (SQL Editor) — **không cần deploy Edge Function nào** (chỉ đổi
policy đọc dữ liệu + sửa file .js tĩnh, GitHub Pages tự deploy khi push `main`).

### 10.14. Báo lãi tự động (hàng tháng/theo ngày) tự chuyển sang mẫu "Đến hạn/Quá hạn" khi gần đến hạn (KHÔNG cần chạy SQL)

Trước đây 2 mục Tầng 2 ("Báo lãi tự động hàng tháng"/"Gửi theo ngày cụ thể") LUÔN dùng mẫu "Báo lãi" bất
kể hợp đồng còn xa hạn hay đã sắp/tới hạn — dẫn tới tình huống báo lãi suông ngay lúc khách sắp phải trả
cả gốc lẫn lãi. Giờ CẢ 2 mục tự kiểm tra độ gần hạn mỗi lần tới lượt gửi, **báo trước khách hàng đúng 10
ngày** (ngưỡng RIÊNG cho 2 mục Tầng 2 này — KHÁC với ngưỡng 15 ngày của nút gửi tay ở create-account,
cố tình để khác nhau): còn xa hạn (> 10 ngày) → vẫn dùng mẫu "Báo lãi" như cũ; gần/tới/qua hạn (≤ 10
ngày) → tự đổi sang mẫu "Đến hạn/Quá hạn" (đủ cả Gốc lẫn Lãi). CHỈ áp dụng cho hợp đồng ĐÃ được thêm vào
1 trong 2 mục Tầng 2 — hợp đồng nào chưa thêm thì không gửi gì (như cũ). Lịch gửi (đúng ngày này tháng
sau/ngày tự chọn, điều kiện >20 ngày đã tính lãi...) không đổi gì — chỉ đổi ĐÚNG việc chọn mẫu nào để gửi.

**Việc cần bạn làm**: deploy lại **`send-due-reminders`** (file duy nhất có sửa lần này — `create-account`
không đổi, không cần deploy lại) — Supabase Dashboard → Edge Functions → chọn `send-due-reminders` →
dán đè toàn bộ → Deploy. Không có SQL nào cần chạy thêm.

### 10.15. "Use đã đăng nhập"/"Use đã bật thông báo" ở Quản lý User đúng cho cả nhân viên có can_manage_users (BẮT BUỘC chạy SQL)

Mục 10.13 mới nới lỏng `customers`/`contracts` — nhưng "Use đã bật thông báo" còn phải tra thêm bảng
`push_subscriptions`, bảng này VẪN giới hạn theo Thôn/Xóm cho staff (không có ngoại lệ can_manage_users/
can_manage_zalo_oa), nên số liệu "Use đã bật thông báo" ở trang "Quản lý User" vẫn sai/thiếu với nhân
viên có quyền này (không khớp số admin toàn quyền xem được) dù danh sách khách hàng đã đúng. Sửa tận
gốc bảng này giống hệt cách đã làm ở mục 10.13:

```sql
drop policy if exists "admin sees push subscriptions in scope" on push_subscriptions;
create policy "admin sees push subscriptions in scope" on push_subscriptions
  for select using (
    (auth.jwt() ->> 'app_role') = 'admin'
    and owner_type = 'customer'
    and exists (
      select 1 from admins a
      where a.id = (auth.jwt() ->> 'row_id')
        and (
          a.role = 'super' or a.can_manage_users = true or a.can_manage_zalo_oa = true
          or exists (
            select 1 from customers c
            where c.id = push_subscriptions.owner_id
              and (c.thon = any(a.allowed_thon) or (c.thon || '||' || c.xom) = any(a.allowed_xom))
          )
        )
    )
  );
```

Lưu ý: nếu bạn CHƯA chạy SQL ở mục 10.13 (nới lỏng `customers`/`contracts`) thì "Use đã đăng nhập" cũng
sẽ sai/thiếu — chạy CẢ 2 đoạn SQL (10.13 và đoạn trên) thì cả 2 số liệu mới đúng đầy đủ.

**Việc cần bạn làm**: chạy SQL trên (SQL Editor) — **không cần deploy Edge Function nào**.

### 10.16. Tự chuyển "Gửi tin tự động" sang hợp đồng mới khi khách còn vay (KHÔNG cần chạy SQL)

Trước đây, nhập file Excel kiểu "đồng bộ đầy đủ" (fullSync): hợp đồng nào không còn trong file bị XÓA
hẳn — nếu hợp đồng đó đang ở trong "Gửi tin tự động" (Tầng 2) thì lựa chọn đó cũng mất theo (khóa ngoại
tự xóa cascade), dù khách hàng thực ra CHỈ đổi số hợp đồng (tất toán hợp đồng cũ, mở hợp đồng mới) chứ
chưa hề trả hết nợ — phải vào thêm lại tay. Giờ trước khi xóa, hệ thống tự kiểm tra: nếu khách đó CHỈ
CÒN ĐÚNG 1 hợp đồng khác (còn dư nợ, chưa có sẵn trong Tầng 2) sau lượt đồng bộ này, thì tự CHUYỂN lựa
chọn "Gửi tin tự động" sang hợp đồng đó luôn — không cần thêm lại tay. Nếu khách hàng tất toán thật
(không còn hợp đồng nào khác) hoặc có NHIỀU hơn 1 khả năng cùng lúc (mơ hồ, không chắc hợp đồng nào mới
là hợp đồng tiếp diễn) thì vẫn xóa như cũ, không đoán mò. Kết quả nhập file sẽ hiện thêm dòng "Đã tự
chuyển N lựa chọn..." nếu có chuyển.

**Việc cần bạn làm**: deploy lại **`create-account`** (file duy nhất có sửa lần này) — `send-due-reminders`
không đổi, không cần deploy lại. Không có SQL nào cần chạy thêm.

---

### 10.17. Định kỳ báo 1/2/3/4 tháng cho cả 2 mục "Gửi tin tự động" (BẮT BUỘC chạy SQL)

Trước đây "Báo lãi tự động hàng tháng" và "Gửi theo ngày cụ thể" LUÔN báo hàng tháng (mỗi tháng 1 lần).
Giờ thêm cột `interval_months` (1-4, mặc định 1) cho mỗi lựa chọn ở Tầng 2 — chọn 2/3/4 thì báo thưa
hơn (2/3/4 tháng mới báo 1 lần), lặp lại đều đặn theo đúng NGÀY đã neo (đúng ngày này N tháng sau, tính
từ ngày lãi đã trả đến/ngày tạo lựa chọn tùy mục). Ô chọn "1/2/3/4 tháng" hiện ngay sau mã hợp đồng
trong từng dòng ở cả 2 mục — đổi là áp dụng luôn, không cần lưu riêng; lúc thêm mới hợp đồng vào 1 trong
2 mục cũng chọn được định kỳ ngay từ đầu (mặc định "Mỗi tháng" nếu không đổi).

```sql
alter table zalo_auto_send_list add column if not exists interval_months integer not null default 1;

alter table zalo_auto_send_list drop constraint if exists zalo_auto_send_list_interval_months_check;
alter table zalo_auto_send_list add constraint zalo_auto_send_list_interval_months_check
  check (interval_months in (1, 2, 3, 4));
```

**Việc cần bạn làm**:
1. Chạy SQL trên (SQL Editor).
2. Deploy lại CẢ 2 Edge Function: **`create-account`** (thêm/sửa định kỳ) và **`send-due-reminders`**
   (áp dụng định kỳ khi tính ngày báo hàng ngày lúc 8h sáng).

---

### 10.18. Nhúng cứng thông tin nhận thanh toán (ngân hàng/số TK) vào code (KHÔNG cần chạy SQL)

**Lý do**: trước đây 4 thông tin ngân hàng (tên NH, mã BIN, số tài khoản, tên chủ TK — dùng tạo mã QR
chuyển khoản cho khách) sửa được ngay trong "Cài đặt", chỉ cần đăng nhập tài khoản quản trị viên toàn
quyền (`role='super'`). Rủi ro: điện thoại đã đăng nhập sẵn tài khoản này mà bị mất/bị kẻ gian chiếm
được (không cần biết mật khẩu, chỉ cần điện thoại đang mở khóa + app còn đăng nhập, vì phiên đăng nhập
không tự hết hạn) thì đổi được số tài khoản nhận tiền ngay lập tức, không có bước xác nhận nào thêm.

Nhân viên thường (role='staff') thì KHÔNG có rủi ro này — RLS ở Supabase đã chặn cứng phía server (chỉ
`role='super'` mới UPDATE được bảng `orgs`), không phải chỉ ẩn nút trên giao diện.

**Đã sửa**: 4 giá trị này giờ NHÚNG CỨNG thành hằng số `BANK_INFO` trong `js/state.js` — ứng dụng
KHÔNG còn đọc 4 cột `bank_bin/bank_name/bank_account_no/bank_account_name` từ bảng `orgs` nữa (luôn
dùng đúng hằng số, bất kể trong bảng `orgs` đang có gì), và `updateOrg()` cũng bỏ hẳn 4 field này khỏi
danh sách được phép sửa — có patch cũng bị bỏ qua, im lặng không lỗi. Mục "Thông tin nhận thanh toán
(QR)" bỏ HẲN khỏi màn "Cài đặt" (không hiển thị nữa, kể cả dạng chỉ xem) — 4 giá trị này giờ chỉ còn
hiện ra đúng chỗ khách hàng cần thấy để chuyển khoản (mã QR ở trang hợp đồng). Muốn đổi ngân hàng/số
tài khoản thật (hiếm khi xảy ra) thì phải sửa trực tiếp hằng số `BANK_INFO` trong code + deploy lại qua
GitHub Pages (nhắn lại yêu cầu đổi, kèm 4 giá trị mới) — kẻ gian có điện thoại tuyệt đối không tự đổi
được nữa, vì không có quyền truy cập repo GitHub.

4 cột `bank_*` trong bảng `orgs` vẫn còn tồn tại (không xóa, tránh phải sửa schema) nhưng từ nay không
còn được ứng dụng đọc/ghi tới nữa — coi như đã "nghỉ hưu".

**Việc cần bạn làm**: KHÔNG cần chạy SQL, KHÔNG cần deploy Edge Function nào — chỉ là sửa file JS tĩnh,
GitHub Pages tự deploy khi push `main`.

---

### 10.19. Thử nút "Mở app ngân hàng" (VietQR deep link) rồi GỠ BỎ — API bắt buộc biết trước ngân hàng của khách

Từng thêm thử 1 nút "Mở app ngân hàng để thanh toán" dùng dịch vụ `dl.vietqr.io/pay` (deep link chuẩn
NAPAS). Bạn test thực tế báo lỗi `{"message":"Missing parameter app"}` — hóa ra dịch vụ này BẮT BUỘC
phải biết trước khách dùng đúng ngân hàng nào (tham số `app`, VD `app=vcb`/`app=mbbank`...) mới mở đúng
app được, KHÔNG có chế độ "để trống thì tự hiện bảng chọn mọi app" như tài liệu công khai gợi ý lúc đầu
(môi trường code không gọi thẳng được vietqr.io để tự kiểm thử trước, nên chỉ phát hiện được lỗi này khi
bạn bấm thử thật). Vì quỹ không biết trước khách dùng ngân hàng nào nên đã **GỠ BỎ nút này** — quay lại
đúng như cũ: chỉ còn mã QR để khách tự mở app ngân hàng rồi quét (+ nút tải ảnh/chia sẻ ảnh QR sẵn có).

Muốn làm lại đúng cách sau này thì cần thêm 1 bước "chọn ngân hàng của bạn" cho khách chọn trước (danh
sách icon các ngân hàng), rồi mới ghép đúng mã `app` tương ứng để mở — cần bảng mã `app` chính xác cho
từng ngân hàng (tra từ `https://api.vietqr.io/v2/android-app-deeplinks`/`ios-app-deeplinks`) và test kỹ
trên điện thoại thật trước khi dùng, vì đoán sai mã có thể mở nhầm app hoặc báo lỗi như lần này.

**Việc cần bạn làm**: KHÔNG cần chạy SQL, KHÔNG cần deploy Edge Function nào — chỉ là gỡ code JS tĩnh,
GitHub Pages tự deploy khi push `main`.

---

### 10.20. Làm lại đúng cách: popup "Chọn ngân hàng của bạn" trước khi mở app (KHÔNG cần chạy SQL)

Thay vì tự đoán/gõ tay bảng mã `app` cho từng ngân hàng (rủi ro sai như mục 10.19), giờ nút "Mở app ngân
hàng để thanh toán" (popup Thanh toán, `js/views/contractDetail.js`) mở ra 1 popup nhỏ **"Chọn ngân hàng
của bạn"** — danh sách logo + tên các app ngân hàng được **TẢI TRỰC TIẾP TỪ VIETQR lúc khách bấm** (API
công khai `https://api.vietqr.io/v2/android-app-deeplinks` hoặc `ios-app-deeplinks` tùy hệ điều hành máy
khách — cùng hệ thống Zalo dùng khi thanh toán VietQR), không hề gõ tay/đoán mã ngân hàng nào trong code
— luôn đúng, luôn cập nhật theo đúng danh sách thật của VietQR. Khách bấm đúng ngân hàng mình dùng → mở
app đó kèm sẵn số tài khoản Quỹ/số tiền/nội dung, khách chỉ cần xác nhận chuyển.

Lưu ý: môi trường code (Claude Code) vẫn bị chặn mạng ra vietqr.io nên **không tự bấm thử trực tiếp
được** — chỉ dựa trên cấu trúc JSON tra cứu được qua tìm kiếm công khai. Vẫn giữ nguyên **BỔ SUNG THÊM**
như trước: mã QR/nút tải ảnh/chia sẻ ảnh QR còn nguyên bên dưới làm phương án dự phòng nếu 1 ngân hàng
nào đó không mở đúng/không tự điền được thông tin. Fetch lỗi mạng (hoặc danh sách rỗng) thì popup tự báo
"Không tải được danh sách ngân hàng — dùng mã QR bên dưới", không chặn luồng thanh toán chính.

**Việc cần bạn làm**: KHÔNG cần chạy SQL, KHÔNG cần deploy Edge Function nào — chỉ là sửa file JS tĩnh,
GitHub Pages tự deploy khi push `main`. **Nhờ bạn tự bấm thử với vài tài khoản ngân hàng thật (Agribank,
Vietcombank, BIDV, VietinBank...) sau khi deploy** để xác nhận mở đúng app + điền đúng thông tin.

---

### 10.20b. Sửa lỗi mở app nhưng KHÔNG tự điền thông tin — dùng thẻ `<a>` thật thay vì `window.open()`

Bạn test mục 10.20: mở đúng app ngân hàng nhưng KHÔNG tự điền được số tiền/nội dung (phải tự nhập tay).
Nguyên nhân: code lúc đó tạo danh sách bằng `<button>` + gọi `window.open(url)` bằng JavaScript khi bấm —
cách này TRÊN NHIỀU ĐIỆN THOẠI (đặc biệt iPhone/Safari) vẫn mở được app nhưng KHÔNG chuyển được đầy đủ dữ
liệu kèm theo link qua cho app (app mở lên trống). Máy/trình duyệt chỉ nhận diện đúng để chuyển hẳn dữ
liệu qua app khi đó là 1 cú bấm vào 1 thẻ `<a href="...">` THẬT (giống bấm 1 chữ có gạch dưới màu xanh),
không phải mở bằng lệnh JS.

**Đã sửa**: mỗi dòng ngân hàng trong popup "Chọn ngân hàng của bạn" giờ là 1 thẻ `<a href="...">` thật —
link đầy đủ (kèm sẵn số tài khoản/số tiền/nội dung) được dựng sẵn ngay khi vẽ danh sách, không còn qua
`window.open()` bằng JS nữa.

**Việc cần bạn làm**: KHÔNG cần chạy SQL, KHÔNG cần deploy Edge Function nào — chỉ là sửa file JS tĩnh,
GitHub Pages tự deploy khi push `main`. **Nhờ bạn test lại đúng ngân hàng lúc nãy bị lỗi** để xác nhận
giờ đã tự điền được thông tin chưa.

---

### 10.20c. Sửa tiếp: `ba=` phải dùng mã VIẾT TẮT VietQR, không dùng mã số/BIN

Đổi sang thẻ `<a>` thật (10.20b) vẫn KHÔNG tự điền được thông tin. Xem lại toàn bộ ví dụ thực tế tra cứu
được thì phát hiện: tham số `ba=<số_TK>@<mã_ngân_hàng>` đòi hỏi **mã VIẾT TẮT VietQR** của ngân hàng
NHẬN tiền (VD: `icb`, `ocb`, `bidv`...), KHÔNG chấp nhận mã số/BIN (`970446`) như code đang dùng — đây là
2 hệ mã KHÁC NHAU của VietQR (mã số/BIN dùng cho ảnh QR ở `img.vietqr.io`, mã viết tắt dùng riêng cho
deep link `dl.vietqr.io/pay`). Dùng nhầm mã số khiến dịch vụ mở đúng app (vì tham số `app` đúng) nhưng
không nhận diện được ngân hàng nhận tiền nên bỏ qua luôn phần điền thông tin, y hệt triệu chứng đã gặp.

**Đã sửa**: thêm hằng số `bankShortCode: 'coopbank'` (mã viết tắt VietQR của Ngân hàng Hợp tác xã Việt
Nam) vào `BANK_INFO` (`js/state.js`), dùng riêng cho tham số `ba=` ở link "Mở app ngân hàng"
(`js/views/contractDetail.js`) — mã số/BIN (`970446`) vẫn giữ nguyên dùng cho ảnh QR như cũ, không đổi.

**Việc cần bạn làm**: KHÔNG cần chạy SQL, KHÔNG cần deploy Edge Function nào — chỉ là sửa file JS tĩnh,
GitHub Pages tự deploy khi push `main`. **Nhờ bạn test lại lần nữa** để xác nhận đã tự điền được thông
tin chưa — nếu vẫn chưa được, khả năng cao tính năng tự điền đầy đủ chỉ dành cho đối tác đã đăng ký
merchant với VietQR (không mở công khai), cần cân nhắc hướng đăng ký cổng thanh toán riêng.

---

### 10.20d. KẾT LUẬN: gỡ hẳn nút "Mở app ngân hàng" — VietQR public deep link chưa hỗ trợ tự điền

Sau khi sửa lại lần nữa (10.20c) vẫn không tự điền được — tra thêm tài liệu công khai từ VietQR/payOS/
SePay thì xác nhận chắc chắn: đây là **giới hạn hiện tại của chính dịch vụ `dl.vietqr.io/pay` (bản công
khai, miễn phí)** — dịch vụ này hiện CHỈ mở được đúng app, CHƯA hỗ trợ chuyển tiếp số tiền/nội dung cho
app ngân hàng đọc (VietQR ghi rõ đây là tính năng dành cho tương lai). Không phải lỗi code, không có
cách nào sửa được từ phía Quỹ với dịch vụ miễn phí công khai này.

**Cách THẬT SỰ tự điền được** (khách đã tự tay xác nhận thành công, KHÔNG tốn phí gì): dùng chính app
Zalo — bấm "Chia sẻ ảnh QR" → chọn Zalo → gửi cho chính mình → bấm vào ảnh QR trong Zalo → Zalo tự nhận
diện, hiện màn xác nhận Ngân hàng/Số tiền/Nội dung + chọn app ngân hàng → bấm "Chuyển khoản" → app ngân
hàng tự điền đầy đủ. Đây là khả năng có sẵn TRONG APP ZALO của khách (nhận diện bất kỳ mã QR VietQR hợp
lệ nào), không liên quan gì đến SePay/payOS hay bất kỳ đăng ký merchant nào — hoàn toàn miễn phí.

**Đã gỡ**: nút "Mở app ngân hàng để thanh toán" + popup "Chọn ngân hàng của bạn" (gây hiểu lầm vì không
tự điền được như hứa). Thay bằng dòng chữ **in đậm màu xanh** phía trên nút "Tải ảnh mã QR": *"Tải mã QR
này để thực hiện thanh toán"* — bỏ luôn dòng chữ "Quét mã QR này để thanh toán" cũ ở dưới ảnh QR (không
cần thiết nữa, dòng mới ở trên đã đủ rõ). Xóa `bankShortCode`/`openBankChooserModal`/`fetchBankApps` khỏi
code (không còn dùng).

**Việc cần bạn làm**: KHÔNG cần chạy SQL, KHÔNG cần deploy Edge Function nào — chỉ là sửa file JS tĩnh,
GitHub Pages tự deploy khi push `main`.

---

### 10.21. Thử tách "Đến khách hàng"/"Đến trung tâm Zalo" rồi GỠ — trùng Webhook URL với phần mềm đang dùng thật

Từng làm thử (Edge Function mới `zalo-webhook` + cột `tracking_id`/`delivered_at` ở `zalo_send_log` + 3
trạng thái ở "Quản lý gửi tin") để phân biệt tin Zalo mới gửi thành công (tới "trung tâm" Zalo) với tin
đã THỰC SỰ tới máy khách — dựa trên webhook Zalo báo lại. Khi ra thực tế thì phát hiện: ứng dụng Zalo của
Quỹ (App ID `506937899189567646`) **ĐÃ CÓ SẴN 1 Webhook URL đang chạy thật**, trỏ về
`https://epas.qtd.vn/api-zalo/webhook` — đây là **phần mềm đang được Quỹ sử dụng thật** (không phải hệ
thống cũ/bỏ), và Zalo chỉ cho phép **1 Webhook URL duy nhất** cho mỗi ứng dụng — không đổi được sang
webhook mới của mình mà không làm `epas.qtd.vn` ngừng nhận sự kiện Zalo.

**Đã GỠ HẲN** toàn bộ thay đổi (revert đúng 1 commit) — quay lại y như cũ: "Quản lý gửi tin" chỉ còn 2
trạng thái "Thành công"/"Lỗi" (đúng nghĩa "đã gửi thành công tới Zalo", không phân biệt đã tới máy khách
hay chưa). **KHÔNG cần chạy SQL đã nêu ở lần thử trước, KHÔNG có Edge Function `zalo-webhook` nào cần
deploy** — coi như bỏ qua mục 10.21 (giữ lại đoạn này để nhớ đã thử và vì sao dừng).

**Muốn làm lại đúng cách sau này** thì cần 1 trong 2 hướng: (1) hỏi bên quản lý/phát triển `epas.qtd.vn`
xem có thể để chính hệ thống đó CHUYỂN TIẾP lại sự kiện cần thiết sang hệ thống mới không, hoặc (2) đổi
Webhook URL sang hệ thống mới nhưng hệ thống mới đó phải TỰ CHUYỂN TIẾP y nguyên mọi dữ liệu nhận được
sang `epas.qtd.vn/api-zalo/webhook` như cũ (rủi ro nhỏ: có sự cố mạng đúng lúc chuyển tiếp thì
`epas.qtd.vn` có thể trễ/mất 1 sự kiện) — CẦN người quản lý `epas.qtd.vn` xác nhận đồng ý trước khi đổi
Webhook URL, tránh làm gián đoạn phần mềm đang dùng thật.

---

### 10.22. Cấp lại mật khẩu cho use → TỰ ĐĂNG XUẤT NGAY phiên cũ (không cần tải lại trang)

Trước đây admin cấp lại mật khẩu cho ai đó (nhân viên/khách hàng) chỉ đổi được mật khẩu ở server — nếu
người đó ĐANG mở sẵn phiên đăng nhập cũ ở máy khác thì phiên đó vẫn dùng bình thường, chỉ khi nào họ tự
tải lại trang mới bị bắt đặt mật khẩu mới.

**Lần đầu thử bằng Supabase Realtime (WebSocket)** — đã chạy SQL bật Realtime cho 2 bảng, test thực tế
thì kênh kết nối được (`SUBSCRIBED`) nhưng KHÔNG nhận được bất kỳ sự kiện nào cả — nhiều khả năng do RLS
chặn Realtime nhận diện đúng JWT tùy biến của app (khác REST bình thường, vốn đã hoạt động tốt), cần cấu
hình thêm "Third-Party Auth" khá phức tạp trên Supabase Dashboard mà không chắc giải quyết được (đã bỏ,
xem mục 10.22b để biết chi tiết SQL nào không còn cần thiết nữa).

**Lần 2 — tự thêm 1 bộ hẹn giờ riêng (setInterval)** — chạy được nhưng RACE với 1 cơ chế CÓ SẴN từ trước
trong app (`refreshSessionData()`, tự tải lại dữ liệu phiên khi quay lại tab/chuyển trang — xem
`startAutoRefresh()`/`hashchange` ở `js/app.js`): cơ chế có sẵn đó cũng tự phát hiện
`must_change_password=true` nhưng lại rẽ vào đúng nhánh cũ (hiện màn "nhập mật khẩu mới" ngay trong phiên
cũ) TRƯỚC KHI bộ hẹn giờ mới kịp chạy — 2 cơ chế giẫm chân nhau, kết quả không ổn định. Codebase này vốn
đã CHỦ ĐÍCH bỏ hẳn `setInterval` cho việc tự làm mới dữ liệu từ trước (xem ghi chú trong `js/app.js`) vì
gây khó chịu (mất bộ lọc/chữ đang gõ dở) — thêm 1 bộ hẹn giờ riêng ở đây là đi ngược lại chủ đích đó.

**Đã sửa lại đúng cách — không thêm cơ chế mới nào cả**: tận dụng LUÔN đúng `refreshSessionData()` có sẵn
(gọi khi quay lại tab/chuyển trang, không phải hẹn giờ riêng) — so `must_change_password` của CHÍNH mình
TRƯỚC/SAU mỗi lần hàm này tải dữ liệu mới: chuyển từ `false` sang `true` nghĩa là VỪA BỊ NGƯỜI KHÁC cấp
lại ngay trong lúc đang dùng phiên này (mới đăng nhập bằng mật khẩu tạm thì cờ này đã `true` SẴN từ đầu
phiên, không tính) → **đăng xuất ngay, không cần tải lại trang** — về thẳng màn đăng nhập, phải đăng nhập
lại bằng mật khẩu mới, không còn hiện màn "nhập mật khẩu mới" trong phiên cũ nữa. Áp dụng cho CẢ quản trị
viên/nhân viên lẫn khách hàng — gọn hơn hẳn (không thêm bảng/hẹn giờ/kết nối nào mới), không còn race.

**Việc cần bạn làm**: KHÔNG cần chạy SQL, KHÔNG cần deploy Edge Function nào — chỉ là sửa file JS tĩnh,
GitHub Pages tự deploy khi push `main`. Nhờ bạn test lại (2 trình duyệt/2 máy, cấp lại mật khẩu ở máy A,
rồi chuyển qua lại tab hoặc bấm sang trang khác ở máy B) để xác nhận hoạt động đúng và ổn định.

---

### 10.22b. Không còn cần bật Realtime cho admins/customers nữa (KHÔNG bắt buộc, có thể để nguyên)

Sau khi đổi sang cách kiểm tra định kỳ (10.22), SQL đã chạy trước đó ở lần thử Realtime không còn được
dùng tới nữa:
```sql
alter publication supabase_realtime add table admins, customers;
```
Không cần gỡ lại (`alter publication supabase_realtime drop table admins, customers;`) — để nguyên không
ảnh hưởng/không tốn phí gì thêm, chỉ đơn giản là không dùng tới. Bỏ qua mục này nếu bạn không quan tâm
tới việc dọn dẹp.

---

### 10.23. Nút "Đăng xuất" CHỈ cho Use/khách hàng, CHỈ khi đã đăng nhập — dùng lại đúng cơ chế của mục 10.22 (BẮT BUỘC chạy SQL + deploy Edge Function)

Thêm nút **"Đăng xuất"** cạnh nút "Cấp lại mật khẩu" — bấm là buộc tài khoản đó thoát khỏi mọi phiên đang
đăng nhập ngay, **KHÔNG** đặt mật khẩu tạm/không bắt đổi mật khẩu (khác hẳn "Cấp lại mật khẩu"). Dùng
đúng cơ chế tự phát hiện đã làm cho mục 10.22 (`refreshSessionData()` so sánh trước/sau mỗi lần tự làm
mới dữ liệu) — tự "bung ra" đăng xuất y hệt, không cần tải lại trang: thêm cột mới `force_logout_at`,
admin bấm "Đăng xuất" chỉ ghi lại đúng thời điểm bấm vào cột này, phiên đang mở của use đó phát hiện mốc
thời gian vừa đổi khác lần trước đã biết thì tự đăng xuất.

**Phạm vi**: cho CẢ khách hàng (Use) lẫn quản trị viên/nhân viên, quyền hạn giống hệt "Cấp lại mật khẩu"
tương ứng của từng loại:
- **Use (khách hàng)**: nút chỉ hiện ở chi tiết khách hàng mở TỪ "Quản lý User" (`context === 'use'`) —
  không hiện khi mở từ "Khách hàng & Hợp đồng"; và CHỈ hiện khi Use đó **đang đăng nhập**
  (`S.hasCustomerLoggedIn(c)`, đúng cờ dùng cho 2 chấm trạng thái/ô thống kê "Use đã đăng nhập" có sẵn) —
  chưa từng đăng nhập/đã đăng xuất từ trước thì ẩn nút (không có gì để đăng xuất). Quyền: toàn quyền HOẶC
  nhân viên có quyền "Quản lý User".
- **Quản trị viên/nhân viên**: nút hiện ở chi tiết 1 tài khoản Quản trị viên/nhân viên KHÁC (không tự
  đăng xuất chính mình) — bảng `admins` KHÔNG có cờ "đang đăng nhập" như `customers` nên nút LUÔN hiện
  (không lọc theo trạng thái online). Quyền: CHỈ quản trị viên toàn quyền (khớp đúng quyền của "Cấp lại
  mật khẩu" cho quản trị viên/nhân viên).

```sql
alter table admins add column if not exists force_logout_at timestamptz;
alter table customers add column if not exists force_logout_at timestamptz;
```

**Việc cần bạn làm**:
1. Chạy SQL trên (SQL Editor).
2. Deploy lại **`create-account`** (file duy nhất có sửa lần này).
3. Tự test lại cho cả 2 loại tài khoản (đăng nhập ở máy B, thao tác ở máy A, chuyển tab/bấm sang trang
   khác ở máy B để thấy tự đăng xuất — đúng như cơ chế mục 10.22).

---

### 10.23b. Sửa lỗi "báo thiếu hoặc sai type" khi đăng xuất quản trị viên/nhân viên

Ở lần sửa trước (10.23) đã gỡ nhầm hẳn tính năng "Đăng xuất" khỏi tài khoản Quản trị viên/nhân viên (hiểu
lầm "Use" chỉ có nghĩa khách hàng) — bấm đăng xuất 1 tài khoản Quản trị viên/nhân viên báo lỗi "thiếu
hoặc sai type" vì nút vẫn còn ở giao diện cũ nhưng server đã bỏ hẳn `type: 'force-logout-staff'`. Đã khôi
phục lại đầy đủ cho cả 2 loại tài khoản như mô tả ở mục 10.23 — nếu bạn đã chạy SQL/deploy Edge Function
ở lần 10.23 trước, chạy lại đúng 2 dòng SQL + deploy lại `create-account` 1 lần nữa cho chắc.

---

### 10.24. Chat hỗ trợ — khách hàng hỏi, quản trị viên/nhân viên trả lời (BẮT BUỘC chạy SQL, KHÔNG cần deploy Edge Function)

Thêm 1 kênh hỏi-đáp trực tiếp trong app, tách riêng với "Yêu cầu tư vấn" (mục kia vẫn giữ nguyên, dùng cho
yêu cầu vay/tư vấn có cấu trúc — chat này dùng cho hỏi nhanh, qua lại nhiều lượt):

- **Khách hàng**: 1 nút tròn nổi góc màn hình (mọi trang, sau khi đăng nhập), có chấm đỏ số tin quản trị
  viên/nhân viên vừa trả lời mà khách CHƯA xem — bấm vào mở khung chat của chính mình.
- **Quản trị viên/nhân viên**: mục **"Hỗ trợ"** mới trong menu (đi CHUNG quyền với "Quản lý User" — toàn
  quyền HOẶC nhân viên được cấp `can_manage_users`, xem đúng người của mục 10.13) — liệt kê TOÀN BỘ hội
  thoại (không giới hạn theo Thôn/Xóm, khớp đúng ý muốn: ai quản lý được Use thì cũng trả lời chat được),
  sắp theo tin mới nhất, kèm chấm đỏ số tin khách CHƯA đọc ở mỗi hội thoại. Bấm vào 1 hội thoại mở đúng
  khung chat của khách đó, gõ trả lời như nhắn tin thường.

Tin nhắn mới cập nhật bằng **tự tải lại mỗi 7 giây, CHỈ khi khung chat đang mở** (đóng khung chat là tắt
ngay, không có bộ đếm nào chạy ngầm ở nền) — tách hẳn khỏi cơ chế `refreshSessionData()` chung của toàn
app (mục 9/10.22, chỉ chạy khi đổi tab/chuyển trang) vì chat cần thấy tin mới nhanh hơn hẳn trong lúc đang
thật sự đứng nhìn màn hình đó, nhưng không được phép biến thành 1 bộ đếm chạy khắp nơi trong app như đã
từng bị lỗi ở mục 10.22 (làm mất bộ lọc/chữ đang gõ dở ở các trang khác).

Ghi tin nhắn **thẳng qua Row Level Security**, giống hệt cách bảng `requests` (Yêu cầu tư vấn) đang làm —
KHÔNG qua Edge Function `create-account` nào cả, nên lần này **không cần deploy lại Edge Function**, chỉ
cần chạy SQL bên dưới.

```sql
create table if not exists chat_messages (
  id text primary key,
  customer_id text not null references customers(id) on delete cascade,
  sender_role text not null check (sender_role in ('customer', 'admin')),
  sender_admin_id text references admins(id) on delete set null,
  message text not null,
  created_at timestamptz not null default now(),
  read_at timestamptz
);
create index if not exists chat_messages_customer_idx on chat_messages (customer_id, created_at);

alter table chat_messages enable row level security;
grant select, insert, update on chat_messages to anon, authenticated, service_role;

-- Khách hàng: chỉ thấy/gửi/đánh dấu-đã-đọc đúng hội thoại của CHÍNH MÌNH.
create policy "customer sees own chat" on chat_messages
  for select using (
    (auth.jwt() ->> 'app_role') = 'customer'
    and customer_id = (auth.jwt() ->> 'row_id')
  );
create policy "customer sends own chat" on chat_messages
  for insert with check (
    (auth.jwt() ->> 'app_role') = 'customer'
    and customer_id = (auth.jwt() ->> 'row_id')
    and sender_role = 'customer'
  );
create policy "customer marks admin messages read" on chat_messages
  for update using (
    (auth.jwt() ->> 'app_role') = 'customer'
    and customer_id = (auth.jwt() ->> 'row_id')
    and sender_role = 'admin'
  );

-- Quản trị viên toàn quyền HOẶC nhân viên có can_manage_users: xem/trả lời TOÀN BỘ hội thoại (không giới
-- hạn Thôn/Xóm — khớp đúng phạm vi "Quản lý User" hiện có, xem mục 10.13).
create policy "admin sees chat" on chat_messages
  for select using (
    (auth.jwt() ->> 'app_role') = 'admin'
    and exists (
      select 1 from admins a
      where a.id = (auth.jwt() ->> 'row_id')
        and (a.role = 'super' or a.can_manage_users = true)
    )
  );
create policy "admin sends chat" on chat_messages
  for insert with check (
    (auth.jwt() ->> 'app_role') = 'admin'
    and sender_role = 'admin'
    and sender_admin_id = (auth.jwt() ->> 'row_id')
    and exists (
      select 1 from admins a
      where a.id = (auth.jwt() ->> 'row_id')
        and (a.role = 'super' or a.can_manage_users = true)
    )
  );
create policy "admin marks customer messages read" on chat_messages
  for update using (
    (auth.jwt() ->> 'app_role') = 'admin'
    and exists (
      select 1 from admins a
      where a.id = (auth.jwt() ->> 'row_id')
        and (a.role = 'super' or a.can_manage_users = true)
    )
  );
```

**Việc cần bạn làm**:
1. Chạy SQL trên (SQL Editor) — xong là dùng được ngay, **không cần deploy Edge Function nào** (chỉ sửa
   file `.js`/`.css` tĩnh, GitHub Pages tự deploy khi push `main`).
2. Tự test: đăng nhập 1 tài khoản khách hàng ở 1 máy, bấm nút chat nổi gửi thử 1 câu hỏi; đăng nhập quản
   trị viên toàn quyền (hoặc nhân viên có quyền "Quản lý User") ở máy khác, vào menu "Hỗ trợ" để trả lời.

---

### 10.25. Cấp lại mật khẩu/"Đăng xuất" cho use → bung ra NGAY, không cần đợi quay lại tab (KHÔNG cần chạy SQL)

Cơ chế ở mục 10.22/10.23 (so `must_change_password`/`force_logout_at` trước/sau mỗi lần `refreshSessionData()`
chạy) chỉ tự phát hiện được lúc người đó **quay lại tab hoặc chuyển trang** — đứng yên 1 màn hình không
làm gì thì phải đợi tới lúc đó mới bung. Giờ thêm 1 bộ đếm giờ (`setInterval`) RIÊNG, chạy mỗi **5 giây**,
gọi 1 hàm kiểm tra CỰC NHẸ (`checkForceLogout()` — chỉ đọc đúng 2 cột `must_change_password`/
`force_logout_at` của CHÍNH mình, không tải lại cả phiên như `refreshSessionData()`) — phát hiện là đăng
xuất ngay, không cần chờ tín hiệu quay lại tab/chuyển trang nữa.

**Vì sao trước đây từng bỏ hẳn `setInterval` mà giờ lại thêm lại** (xem ghi chú trong `js/app.js`): lần
trước (mục 10.22) bộ đếm giờ **tải lại TOÀN BỘ dữ liệu phiên** mỗi vài chục giây — làm mất bộ lọc/chữ
đang gõ dở khắp nơi trong app, nên đã bỏ. Lần này khác hẳn: `checkForceLogout()` **không bao giờ đụng tới
màn hình đang xem** (không gọi `persist()`/`notify()`) trừ phi THẬT SỰ cần đăng xuất ngay — nên chạy định
kỳ hoàn toàn an toàn, không lặp lại vấn đề cũ.

**Việc cần bạn làm**: KHÔNG cần chạy SQL, KHÔNG cần deploy Edge Function nào — chỉ sửa file JS tĩnh,
GitHub Pages tự deploy khi push `main`. Nhờ bạn test lại (2 trình duyệt/2 máy, cấp lại mật khẩu hoặc bấm
"Đăng xuất" ở máy A, để yên máy B không chạm gì) — trong vòng khoảng 5 giây, máy B tự bung đăng xuất, không
cần bấm hay chuyển tab gì cả.

---

### 10.25b. Sửa lỗi nhân viên tự bị đăng xuất OAN dù không ai đụng gì đến tài khoản (KHÔNG cần chạy SQL)

Sau khi triển khai mục 10.25, ghi nhận tình trạng 1 tài khoản **nhân viên** (không phải toàn quyền) đang
dùng bình thường thì tự nhiên bị đăng xuất, dù xác nhận KHÔNG ai cấp lại mật khẩu/bấm "Đăng xuất" cho tài
khoản đó. Nghi ngờ 1 lượt đọc dữ liệu hiếm khi bị "xui" — trùng đúng thời điểm với 1 tick khác
(`refreshSessionData()`) đang thay hẳn `state.admins` bằng dữ liệu mới — khiến `checkForceLogout()` so
sánh nhầm ra "khác nhau" dù thực ra không có gì đổi thật trên máy chủ.

**2 lớp phòng hờ đã thêm** (không đổi gì ở phần "Việc cần bạn làm" của mục 10.25, chỉ sửa code JS):
1. So mốc thời gian `force_logout_at` bằng `Date`/`getTime()` thay vì so chuỗi trực tiếp — tránh báo
   "khác nhau" giả nếu 2 lần đọc format chuỗi hơi khác nhau dù cùng 1 giá trị thật.
2. **CHỈ đăng xuất khi thấy dấu hiệu bất thường ở 2 lượt kiểm tra LIÊN TIẾP** (~5 giây/lượt) — 1 lượt đọc
   lệch thoáng qua rồi tự đúng lại ngay lượt sau sẽ KHÔNG còn bị coi là "bị cấp lại mật khẩu/đăng xuất"
   nữa. Trường hợp bị cấp lại mật khẩu/"Đăng xuất" THẬT thì dấu hiệu vẫn giữ nguyên qua 2 lượt liền — chỉ
   chậm thêm tối đa khoảng 5 giây so với trước, không ảnh hưởng gì đến trải nghiệm "gần như tức thì".

**Việc cần bạn làm**: KHÔNG cần chạy SQL/deploy gì thêm — chỉ sửa file JS tĩnh. Nhờ bạn theo dõi thêm vài
ngày xem tài khoản nhân viên còn tự bị đăng xuất oan nữa không; nếu vẫn còn thì báo lại kèm càng nhiều chi
tiết càng tốt (đang làm gì lúc đó, có mở nhiều tab/nhiều thiết bị cùng lúc không) để tìm tiếp.

---

### 10.26. Gộp menu "Yêu cầu tư vấn" + "Hỗ trợ" thành 1 mục "Hỗ trợ" (2 tab: Tư vấn/Hỗ trợ) — chấm đỏ chưa đọc cho cả 2 (BẮT BUỘC chạy SQL, KHÔNG cần deploy Edge Function)

Gộp 2 mục menu quản trị trước đây thành 1 mục **"Hỗ trợ"** duy nhất, bên trong chia 2 tab:

- **Tư vấn** — nội dung y hệt trang "Yêu cầu tư vấn" cũ (danh sách yêu cầu tư vấn/vay mới, lọc theo trạng
  thái, cập nhật trạng thái...). Luôn hiện cho MỌI quản trị viên/nhân viên — giữ đúng phạm vi cũ, không
  đổi gì về quyền truy cập.
- **Hỗ trợ** — nội dung y hệt trang "Hỗ trợ" (chat) cũ. CHỈ hiện tab này cho ai có quyền xem chat (toàn
  quyền hoặc `can_manage_users`, khớp đúng RLS mục 10.24) — nhân viên "chỉ xem" không có quyền này sẽ
  không thấy tab "Hỗ trợ" đâu cả, chỉ còn đúng nội dung "Tư vấn" như trước (không có thanh chuyển tab).

Cả 2 tab đều có **chấm đỏ số CHƯA ĐỌC**, tự tắt ngay khi admin xem xong — tab "Hỗ trợ" dùng lại đúng cơ
chế đã có (mục 10.24); tab "Tư vấn" là MỚI, cần thêm 1 cột `read_at` cho bảng `requests`:

```sql
alter table requests add column if not exists read_at timestamptz;
```

Không cần thêm policy RLS nào — policy `admin updates requests` sẵn có (mục 3) đã cho phép admin ghi mọi
cột của bảng `requests`, tự áp dụng luôn cho cột mới này.

**"Đã đọc" của tab Tư vấn được tính khác tab Hỗ trợ 1 chút** — danh sách "Tư vấn" đã hiện TRỌN VẸN nội
dung từng yêu cầu ngay tại đó (không như "Hỗ trợ", chỉ hiện xem trước 1 dòng) — nên **CHỈ CẦN MỞ TAB "Tư
vấn" ra xem là tự tính là đã đọc hết** (không cần bấm thêm gì), tự tắt chấm đỏ ngay.

Mục menu **"Hỗ trợ"** (cấp cao nhất) hiện chấm đỏ **gộp chung cả 2 tab** (chat + tư vấn cộng lại) — vào
xem đúng tab nào thì đúng phần đó tự hết, số ở mục menu giảm theo tương ứng.

**Việc cần bạn làm**:
1. Chạy SQL trên (SQL Editor) — **không cần deploy Edge Function nào** (chỉ sửa file `.js`/`.css` tĩnh).
2. Kiểm tra lại: mục "Yêu cầu tư vấn" ở menu cũ đã biến mất, thay bằng "Hỗ trợ" (đã gộp) — bấm vào thấy 2
   tab "Tư vấn"/"Hỗ trợ" (nếu có quyền xem chat) hoặc thẳng nội dung "Tư vấn" (nếu không có quyền).

---

### 10.27. Đảo tên 2 tab trang Hỗ trợ, ẩn thông báo yêu cầu đã xử lý xong, dời Quản lý OA lên nhóm menu chính, lọc Nợ quá hạn/Gần đến hạn chỉ chọn 1 (KHÔNG cần chạy SQL)

Gộp 4 chỉnh sửa nhỏ cùng đợt, đều CHỈ sửa file `.js`/`.css` tĩnh, không đụng gì tới database:

1. **Đảo tên 2 tab ở trang "Hỗ trợ"** (mục 10.26) cho hợp lý hơn: tab yêu cầu tư vấn/vay mới đổi tên
   hiển thị thành **"Hỗ trợ"** (mỗi yêu cầu là 1 việc cần hỗ trợ xử lý), tab chat đổi tên hiển thị thành
   **"Tư vấn"** (trò chuyện trực tiếp = tư vấn ngay cho khách). Tên mục menu cấp cao nhất ("Hỗ trợ") và
   toàn bộ chức năng/quyền hạn bên trong KHÔNG đổi gì — chỉ đổi đúng 2 chữ hiển thị trên 2 tab.
2. **Yêu cầu tư vấn đã chuyển "Đã liên hệ" (xử lý xong) không tính vào chấm đỏ chưa đọc nữa** — dù trước
   đó chưa từng mở ra xem, đã xử lý xong thì thôi báo, khớp đúng cách "Yêu cầu mới nhất" ở Tổng quan cũng
   tự ẩn các yêu cầu đã xử lý xong.
3. **"Quản lý OA" dời lên đi cùng nhóm 3 mục chính** (Tổng quan/Khách hàng & Hợp đồng/Hỗ trợ) thay vì xếp
   sau "Quản lý User" như trước — vẫn giữ nguyên điều kiện hiển thị (toàn quyền hoặc được cấp
   `can_manage_zalo_oa`), chỉ đổi vị trí trong danh sách menu.
4. **Lọc "Nợ quá hạn"/"Gần đến hạn" ở trang Khách hàng & Hợp đồng giờ CHỈ chọn được 1 trong 2** (giống nút
   radio, bấm mục này tự bỏ chọn mục kia) — trước đây chọn được cả 2 cùng lúc. Đồng thời **"Gần đến hạn"
   mở rộng ngưỡng lên 45 ngày** (trước chỉ đúng 15 ngày) và **hiển thị y hệt popup "Gần đến hạn" ở Tổng
   quan**: hợp đồng còn trong đúng 15 ngày mới tô khung vàng cảnh báo, còn xa hơn (16-45 ngày) chỉ hiện
   chữ nhỏ bình thường kèm số ngày, không khung — áp dụng cho cả badge ở đầu thẻ khách hàng lẫn dòng hợp
   đồng gọn khi khách có nhiều hợp đồng.

**Việc cần bạn làm**: KHÔNG cần chạy SQL/deploy Edge Function gì — chỉ cần đợi GitHub Pages tự deploy sau
khi push `main` (thường vài phút), rồi tải lại trang để thấy thay đổi.

---

### 10.27b. Sửa 2 thiếu sót của mục 10.27: sắp xếp theo số ngày + "Quản lý OA" chưa thật sự hiện trên thanh menu điện thoại (KHÔNG cần chạy SQL)

1. **Danh sách "Nợ quá hạn"/"Gần đến hạn" (trang Khách hàng & Hợp đồng) giờ tự sắp theo số ngày tăng dần
   (0, 1, 2, 3...)** — đúng số ngày đáng chú ý nhất của từng khách hàng — khi đang chọn đúng 1 trong 2
   bộ lọc đó (thay hẳn cho lựa chọn ở nút "Sắp xếp" trong lúc đó, vì Gốc/Lãi không còn ý nghĩa ưu tiên
   bằng số ngày khi đang xem đúng 1 nhóm cần chú ý này).
2. **"Quản lý OA" nay THẬT SỰ hiện trực tiếp trên thanh menu dưới điện thoại** — mục 10.27 mới dời được
   vị trí trong danh sách menu (ảnh hưởng sidebar máy tính + bảng "Thêm"), nhưng thanh menu dưới điện
   thoại vẫn giới hạn cứng đúng 3 mục đầu tiên nên chưa thấy gì đổi — đã nâng giới hạn đó lên 4 mục, tài
   khoản có quyền xem OA giờ thấy đủ 4 icon trực tiếp (Tổng quan/Khách hàng/Hỗ trợ/Quản lý OA) thay vì
   phải mở "Thêm". Tài khoản không có quyền OA không bị ảnh hưởng gì (vẫn đúng 3 mục như cũ).

**Việc cần bạn làm**: KHÔNG cần chạy SQL/deploy gì — chỉ cần đợi GitHub Pages deploy xong rồi tải lại
trang (trên điện thoại có thể cần đóng hẳn app/xóa cache trình duyệt nếu vẫn thấy giao diện cũ).

---

### 10.28. Ngưỡng đổi mẫu "Đến hạn" của 2 mục "Gửi tin tự động" (Tầng 2) đổi từ 10 → 15 ngày, khớp với gửi tay (BẮT BUỘC deploy lại `send-due-reminders`)

Trước đây "Báo lãi tự động hàng tháng" và "Gửi theo ngày cụ thể" (Tầng 2) tự chuyển sang mẫu "Đến hạn/
Quá hạn" khi hợp đồng còn ≤ **10 ngày** nữa tới hạn (mục 10.14) — CỐ TÌNH khác với ngưỡng **15 ngày** của
nút gửi tay (mục create-account). Theo yêu cầu, đổi ngưỡng của 2 mục Tầng 2 này thành **15 ngày**, khớp
đúng ngưỡng gửi tay — hợp đồng còn ≤ 15 ngày là tự động dùng mẫu "Đến hạn/Quá hạn" (gồm cả gốc lẫn lãi)
thay vì tiếp tục dùng mẫu "Báo lãi" (chỉ lãi), dù đang tới lượt gửi tự động hàng tháng hay theo ngày cụ
thể đã chọn. Không đổi gì khác — lịch gửi (đúng ngày này tháng sau/ngày tự chọn, điều kiện > 20 ngày đã
tính lãi cho "Gửi theo ngày cụ thể"...) và ngưỡng riêng của thông báo đẩy (Web Push, vẫn 10 ngày,
`NEAR_DUE_START_DAYS`, không liên quan tới mẫu Zalo) giữ nguyên như cũ.

**Việc cần bạn làm**: deploy lại **`send-due-reminders`** (file duy nhất có sửa lần này — `create-account`
không đổi, không cần deploy lại) — Supabase Dashboard → Edge Functions → chọn `send-due-reminders` → dán
đè toàn bộ nội dung file mới → Deploy. Không có SQL nào cần chạy thêm.

---

### 10.29. Vẫn hiện ngày gửi Zalo gần nhất kể cả khi đã hết 5 ngày chờ (KHÔNG cần chạy SQL)

Ở popup chi tiết hợp đồng (nút "Gửi tin Zalo OA ngay"), dòng "Đã gửi Zalo gần nhất ngày X — còn N ngày
nữa mới gửi lại được" trước đây CHỈ hiện trong lúc còn đang chờ đủ 5 ngày — hết hạn chờ (gửi lại được rồi)
thì dòng này biến mất hẳn, thay bằng gợi ý chung "Muốn gửi tự động hàng tháng thì vào mục Quản lý OA",
không còn thấy lần gửi gần nhất là ngày nào nữa. Giờ dù đã hết hạn chờ vẫn giữ lại đúng ngày gửi gần nhất
("Đã gửi Zalo gần nhất ngày X — đã đủ 5 ngày, gửi lại được rồi"), kèm thêm gợi ý cũ ngay sau đó.

Ngày gửi gần nhất này vốn đã tính đúng cho **cả gửi tay lẫn gửi tự động** (2 luồng đều ghi vào cùng bảng
`zalo_send_log` — gửi tay ghi `triggered_by = 'manual'`, tự động ghi `triggered_by = 'auto'` — hàm phía
client `lastSuccessfulZaloSend()` không lọc theo cột này nên luôn lấy đúng lần gửi thành công gần nhất bất
kể nguồn nào) — không có gì cần sửa ở phần này, chỉ là màn hình trước đây có lúc không CHO XEM đúng ngày
đó thôi.

**Việc cần bạn làm**: KHÔNG cần chạy SQL/deploy Edge Function gì — chỉ sửa file JS tĩnh, GitHub Pages tự
deploy khi push `main`.

---

### 10.30. Gửi tay Zalo OA nhanh hơn (BẮT BUỘC deploy lại CẢ 2 Edge Function)

"Bấm Gửi tin Zalo OA ngay" thấy lâu mới báo kết quả — do 2 nguyên nhân, đã sửa cả 2:

1. **Client đợi thừa**: sau khi gửi xong, code cũ còn đợi thêm 1 lượt tải lại TOÀN BỘ dữ liệu phiên (8
   bảng) rồi mới báo kết quả cho người bấm — trong khi việc tải lại đó chỉ để cập nhật số ngày chờ cho
   LẦN SAU, không cần thiết phải có ngay mới báo được kết quả lần gửi này. Giờ báo kết quả (thành công/lỗi)
   NGAY khi server trả lời, việc tải lại dữ liệu chạy ngầm phía sau — không ảnh hưởng gì đến việc cập nhật
   đúng số liệu, chỉ là không còn bắt người bấm phải đợi thêm nữa. Nút cũng đổi thành "Đang gửi..." ngay
   lúc bấm để biết chắc đã bấm trúng, không phải app bị đứng.
2. **Máy chủ tự làm mới Access Token Zalo THỪA**: mỗi lần gửi (kể cả gửi tay lẫn 1 hợp đồng trong lượt
   gửi tự động hàng ngày) đều gọi thêm 1 lượt xin Access Token mới từ Zalo — dù Access Token cũ (được lưu
   sẵn) vẫn còn dùng tốt (Access Token của Zalo sống được ~1 tiếng). Mỗi lượt xin mới này là 1 lượt gọi
   mạng ra ngoài, cộng dồn thêm thời gian chờ ngoài lượt gửi tin thật sự. Giờ chỉ xin mới khi Access Token
   đã lưu quá 50 phút (an toàn hơn hạn thật ~60 phút) — còn mới thì dùng lại luôn.

**Không ảnh hưởng gì tới cơ chế Refresh Token tự xoay vòng của Zalo** (đã có ghi chú kỹ trong code) — xoay
vòng chỉ xảy ra ĐÚNG lúc gọi API xin Access Token mới, không liên quan gì tới việc dùng lại Access Token
đã có sẵn để gửi tin — gọi xin mới ít lại còn giảm rủi ro đá nhau giữa nhiều lượt gửi cùng lúc.

**Việc cần bạn làm**: KHÔNG cần chạy SQL — deploy lại **CẢ 2** Edge Function (cả 2 đều có sửa lần này):
Supabase Dashboard → Edge Functions → chọn từng function (`create-account`, rồi `send-due-reminders`) →
dán đè toàn bộ nội dung file mới → Deploy.

---

### 10.31. Nút "Gửi tin Zalo OA ngay" tự chìm xuống ngay khi gửi thành công (KHÔNG cần chạy SQL)

Trước đây gửi Zalo tay thành công xong, nút "Gửi tin Zalo OA ngay" vẫn hiện sáng lại (bấm được tiếp) dù
thật ra đang trong 5 ngày chờ — phải đóng popup rồi mở lại mới thấy nút chìm xuống đúng. Giờ gửi thành
công là nút tự đổi thành "Đã gửi" (chìm xuống, không bấm tiếp được) NGAY LẬP TỨC, không cần đóng/mở lại
popup — dòng chú thích ngay dưới nút cũng tự cập nhật theo (hiện đúng ngày vừa gửi + còn bao nhiêu ngày
nữa mới gửi lại được), khớp với đúng những gì sẽ thấy nếu đóng rồi mở lại popup ngay sau đó.

**Việc cần bạn làm**: KHÔNG cần chạy SQL/deploy Edge Function gì — chỉ sửa file JS tĩnh, GitHub Pages tự
deploy khi push `main`.

---

### 10.32. Gửi tay Zalo OA nhanh hơn NỮA (BẮT BUỘC deploy lại `create-account`)

Đã bỏ bớt token thừa + đợi tải lại toàn bộ dữ liệu ở mục 10.30 rồi nhưng vẫn còn chậm — do lúc gửi tay,
server còn tra cứu dữ liệu LẦN LƯỢT từng bước một (tra hợp đồng, rồi tra khách hàng, rồi tra đã có trong
Danh sách OA chưa, rồi tra lần gửi gần nhất để tính hạn chờ 5 ngày, rồi tra cấu hình mẫu Zalo, rồi lấy
Access Token...) — mỗi bước là 1 lượt hỏi máy chủ riêng, cộng dồn lại thành thời gian chờ khá dài dù
từng bước chỉ mất chút ít. Đã dồn lại thành 2 "đợt" chạy song song (đợt nào không cần chờ kết quả đợt
kia thì cho chạy cùng lúc luôn) thay vì 6 bước nối đuôi nhau — xem chi tiết code trong file vừa gửi.
Không đổi bất kỳ điều kiện/logic nào (vẫn đủ các bước kiểm tra quyền, Danh sách OA, hạn chờ 5 ngày, chọn
đúng mẫu Zalo... y hệt như cũ) — chỉ đổi CÁCH sắp xếp thứ tự gọi cho nhanh hơn.

**Đến đây gần như đã tối ưu hết phần server có thể tối ưu được** — phần thời gian còn lại (thường là
phần LỚN NHẤT trong lúc chờ) là lượt gọi thật sự sang máy chủ của Zalo để gửi tin (`business.openapi.
zalo.me`) — đây là mạng ra NGOÀI hệ thống, tốc độ phụ thuộc vào chính máy chủ Zalo lúc đó, không có
cách nào rút ngắn thêm được từ phía mình. Nếu sau khi deploy bản này vẫn thấy chậm rõ rệt (nhiều giây),
nhiều khả năng là do Zalo đang phản hồi chậm hơn bình thường vào thời điểm đó, không phải do code.

**Việc cần bạn làm**: deploy lại **`create-account`** (file vừa gửi) — Supabase Dashboard → Edge
Functions → chọn `create-account` → dán đè toàn bộ nội dung file mới → Deploy. Không có SQL nào cần
chạy thêm.

---

### 10.33. Nhật ký sử dụng — chỉ quản trị viên toàn quyền xem được (BẮT BUỘC chạy SQL + deploy lại `create-account`)

Trang **"Nhật ký"** mới (menu riêng, chỉ hiện cho tài khoản **toàn quyền** — `role='super'`) ghi lại
**hầu như mọi** thao tác của quản trị viên/nhân viên: đăng nhập, tạo/xóa/sửa tài khoản (cả nhân viên lẫn
khách hàng), cấp lại mật khẩu, đăng xuất ngay 1 tài khoản, xóa hợp đồng, nhập dữ liệu Excel, gửi thông
báo đẩy thủ công, thêm/bỏ khách khỏi Danh sách OA, thêm/bỏ/sửa gửi Zalo tự động, gửi tay Zalo OA, trả lời
chat với khách hàng, cập nhật trạng thái yêu cầu tư vấn, **xem chi tiết khách hàng, xem chi tiết hợp
đồng, đổi bộ lọc "Tất cả/Nợ quá hạn/Gần đến hạn" ở trang Khách hàng**... Mỗi dòng nhật ký ghi rõ **ai** đã
làm, làm **gì**, và **lúc nào**. Có ô tìm theo tên/nội dung và nút "Tải thêm" để xem các dòng cũ hơn.

**Lưu ý 3 điều nhỏ**:
- Gửi tin Zalo OA vẫn có trang riêng "Quản lý gửi tin" trong "Quản lý OA" ghi chi tiết đầy đủ hơn (kể cả
  lượt gửi lỗi) — Nhật ký chỉ ghi thêm 1 dòng NGẮN cho lượt gửi THÀNH CÔNG để không phải qua lại 2 trang.
- Trả lời chat ghi **MỖI TIN NHẮN 1 dòng** — hội thoại qua lại nhiều lượt sẽ ra nhiều dòng nhật ký tương
  ứng (đúng nghĩa "bất kể thao tác gì"), không gộp lại thành 1 dòng. Xem chi tiết khách hàng/hợp đồng
  cũng vậy — MỖI LẦN bấm vào là 1 dòng, kể cả xem lại đúng khách/hợp đồng vừa xem xong.
- Với các thao tác gắn với 1 khách hàng/hợp đồng/yêu cầu cụ thể, server LUÔN tự tra cứu tên thật trong
  database để soạn nội dung (không tin bất kỳ mô tả nào client tự gửi lên) — tránh 1 quản trị viên tự ghi
  sai sự thật vào nhật ký của chính mình. Riêng dòng "đổi bộ lọc" (không gắn với 1 bản ghi cụ thể nào,
  cũng không có gì nhạy cảm) mới cho phép mô tả ngắn từ client.

**Chặn 2 lớp — chỉ tài khoản toàn quyền xem được**:
1. Giao diện: mục menu "Nhật ký" chỉ hiện cho `role='super'`, nhân viên (kể cả có quyền "Quản lý User"
   hay "Quản lý OA") không thấy mục này, cố vào thẳng đường link cũng bị tự chuyển hướng ra khỏi trang.
2. **Database (lớp chặn THẬT SỰ, không chỉ ẩn giao diện)**: Row Level Security trên bảng `activity_log`
   chỉ cho phép `role='super'` đọc — nhân viên dù có cố tình gọi thẳng API cũng không lấy được dữ liệu.
   Việc GHI vào bảng này chỉ làm được qua Edge Function `create-account` (bằng service role, bỏ qua RLS)
   — không ai (kể cả tài khoản toàn quyền) sửa/xóa được nhật ký từ phía trình duyệt, đảm bảo nhật ký
   không bị chỉnh sửa lại.

```sql
create table if not exists activity_log (
  id text primary key,
  admin_id text references admins(id) on delete set null,
  admin_name text not null,
  action text not null,
  description text not null,
  created_at timestamptz not null default now()
);
create index if not exists activity_log_created_idx on activity_log (created_at desc);

alter table activity_log enable row level security;
-- CHỈ cấp select cho anon/authenticated (không cấp insert/update/delete) —
-- ghi nhật ký CHỈ làm được qua Edge Function bằng service_role (tự bỏ qua
-- RLS, không cần cấp quyền insert cho vai trò nào ở đây).
grant select on activity_log to anon, authenticated;
grant select, insert on activity_log to service_role;

-- CHỈ quản trị viên toàn quyền (role='super') mới xem được nhật ký — đúng
-- yêu cầu "chỉ một mình tài khoản admin mới xem được".
create policy "super sees activity log" on activity_log
  for select using (
    (auth.jwt() ->> 'app_role') = 'admin'
    and exists (
      select 1 from admins a where a.id = (auth.jwt() ->> 'row_id') and a.role = 'super'
    )
  );
```

**Việc cần bạn làm**:
1. Chạy đoạn SQL trên trong Supabase Dashboard → SQL Editor (bảng `activity_log` KHÔNG đổi gì thêm so
   với lần trước — nếu đã chạy rồi thì bỏ qua bước này, `create table if not exists` tự bỏ qua nếu bảng
   đã có sẵn).
2. Deploy lại **`create-account`** (file MỚI NHẤT vừa gửi — bản này có thêm phần ghi log cho xem chi
   tiết khách hàng/hợp đồng + đổi bộ lọc, ngoài phần Zalo OA/chat/yêu cầu tư vấn đã có ở lần gửi trước) —
   Supabase Dashboard → Edge Functions → chọn `create-account` → dán đè toàn bộ nội dung file mới → Deploy.

Thiếu bước 1 (chưa có bảng) là nguyên nhân phổ biến nhất khiến trang "Nhật ký" báo **"Không tải được"** —
kiểm tra lại đã chạy đúng đoạn SQL trên trong SQL Editor chưa (không phải chỉ đọc qua, phải bấm Run).
Thiếu bước 2 thì trang tải được nhưng không có dòng nào mới (thao tác vẫn làm thẳng bằng code cũ, chưa
biết ghi log).

---

### 10.34. Nhật ký: thêm lọc Thôn/Xóm/Gốc-Lãi + chuyển trang, tự xóa sau 60 ngày (BẮT BUỘC chạy SQL + deploy lại CẢ 2 Edge Function)

Thêm 3 việc theo yêu cầu:

1. **Ghi thêm khi lọc theo Thôn, theo Xóm, và theo "Gốc/Lãi"** (nút "Sắp xếp theo" ở trang Khách hàng —
   4 lựa chọn Gốc thấp→cao/cao→thấp, Lãi thấp→cao/cao→thấp) — trước đó mục 10.33/10.33-mở-rộng chỉ ghi
   log cho bộ lọc "Tất cả/Nợ quá hạn/Gần đến hạn", còn thiếu 3 loại lọc này.
2. **Ghi log mỗi lần bấm vào 1 mục menu (chuyển trang)** — VD "Vào trang Tổng quan", "Vào trang Khách
   hàng & Hợp đồng"... Chỉ ghi khi THẬT SỰ chuyển sang trang khác (không ghi lặp lại nếu vẫn đứng nguyên
   1 trang mà có dữ liệu mới/đổi quyền khiến màn hình vẽ lại).
3. **Tự động xóa nhật ký cũ hơn 60 ngày** — trước đây (mục 10.33) CHƯA có cơ chế này, nhật ký sẽ phình to
   dần mãi theo thời gian. Giờ mỗi ngày (tận dụng LUÔN lịch chạy hàng ngày có sẵn của `send-due-reminders`
   — function nhắc nợ tự động, KHÔNG cần tạo thêm lịch riêng) tự xóa hết dòng nhật ký cũ hơn 60 ngày, chạy
   sau cùng, không ảnh hưởng gì tới việc nhắc nợ/gửi Zalo tự động ở function đó.

**Lưu ý quan trọng về việc tự xóa**: cơ chế này CHỈ chạy được nếu `send-due-reminders` vẫn đang được lên
lịch chạy hàng ngày trên Supabase Dashboard (Edge Functions → chọn function đó → tab Schedules/Cron —
phần này bạn đã cấu hình sẵn từ trước cho việc nhắc nợ). Nếu sau này tắt/xóa lịch chạy của function đó vì
lý do khác, việc tự xóa nhật ký cũ cũng dừng theo — nhật ký sẽ lại phình to dần, cần nhớ bật lại lịch hoặc
báo lại để dọn bằng cách khác.

```sql
-- Cấp thêm quyền XÓA cho service_role trên bảng activity_log — mục 10.33
-- trước đây chỉ cấp select+insert (đủ cho ghi/đọc nhật ký), giờ cần thêm để
-- Edge Function tự xóa được dòng cũ.
grant delete on activity_log to service_role;
```

**Việc cần bạn làm**:
1. Chạy đoạn SQL trên (chỉ 1 dòng, KHÔNG cần chạy lại toàn bộ SQL mục 10.33 — bảng đã có sẵn rồi).
2. Deploy lại **CẢ 2** Edge Function (cả 2 đều có sửa lần này):
   - `create-account` (file vừa gửi — thêm ghi log lọc Thôn/Xóm/Gốc-Lãi + chuyển trang).
   - `send-due-reminders` (file vừa gửi — thêm bước tự xóa nhật ký cũ hơn 60 ngày).
   Supabase Dashboard → Edge Functions → chọn từng function → dán đè toàn bộ nội dung file mới → Deploy.

---

### 10.35. Nhật ký hiện "Quản trị viên" thay vì tên thật + tự che mất thao tác vừa làm (BẮT BUỘC deploy lại `create-account`, KHÔNG cần SQL)

Sau khi lọc Thôn/Xóm/Gốc-Lãi hoặc bấm menu rồi vào xem Nhật ký, thấy dòng mới nhất luôn là "Quản trị
viên — Vào trang 'Nhật ký'" chứ không phải đúng thao tác vừa làm. 2 nguyên nhân khác nhau, đã sửa cả 2:

1. **Tên hiển thị "Quản trị viên" không phải lỗi ghi log** — đây là tên THẬT đang lưu trong hồ sơ của
   chính tài khoản đang dùng (tài khoản toàn quyền khởi tạo ban đầu thường để tên chung chung như vậy,
   chưa từng đổi lại). Nhật ký chỉ hiển thị ĐÚNG tên đang lưu — sửa lại tên thật thì Nhật ký tự hiện đúng
   từ lần ghi tiếp theo (các dòng ĐÃ GHI trước đó vẫn giữ nguyên tên cũ, vì tên ghi vào Nhật ký là "ảnh
   chụp" tại đúng lúc đó, không tự đổi theo sau này).
   **Đã thêm chỗ sửa**: vào **Quản lý User** → bấm vào tài khoản cần sửa (bấm vào chính mình cũng được)
   → ô "Tên hiển thị" ở đầu → sửa rồi bấm "Lưu tên". Chỉ quản trị viên toàn quyền sửa được (sửa tên chính
   mình hoặc của người khác).
2. **Vào xem Nhật ký lại tự che mất đúng thao tác vừa muốn kiểm tra** — do bản thân việc BẤM VÀO MENU
   "Nhật ký" để xem cũng đang được tính là 1 lần chuyển trang, tự ghi thêm dòng "Vào trang 'Nhật ký'" đứng
   đầu danh sách (mới nhất lên đầu) — che mất đúng dòng ghi thao tác trước đó mà người dùng đang muốn
   thấy. Đã sửa: KHÔNG tự ghi log khi vào xem chính trang Nhật ký nữa — các trang khác vẫn ghi bình
   thường.

**Việc cần bạn làm**: deploy lại **`create-account`** (file vừa gửi) — Supabase Dashboard → Edge
Functions → chọn `create-account` → dán đè toàn bộ nội dung file mới → Deploy. Không có SQL nào cần
chạy thêm. Sau khi deploy xong, nhớ vào Quản lý User sửa lại tên thật cho tài khoản đang thấy hiện
"Quản trị viên".

---

### 10.36. Nhật ký: gộp nhiều thao tác liên tiếp của cùng 1 người (KHÔNG cần chạy SQL/deploy Edge Function)

1 người thao tác liên tục (VD: bấm qua lại nhiều menu) trước đây lặp lại avatar + tên ở MỖI dòng, dài
dòng khó theo dõi. Giờ các dòng LIÊN TIẾP NHAU của CÙNG 1 người được gộp thành 1 khối — avatar/tên chỉ
hiện 1 lần ở đầu khối, bên dưới chỉ còn giờ + nội dung từng thao tác, gọn hơn hẳn. 2 dòng của cùng 1
người nhưng bị CHEN NGANG bởi thao tác của người khác thì KHÔNG gộp (giữ đúng thứ tự thời gian thật).

**Việc cần bạn làm**: KHÔNG cần chạy SQL/deploy Edge Function gì — chỉ sửa file JS/CSS tĩnh, GitHub Pages
tự deploy khi push `main`.

---

### 10.37. Tài khoản đăng nhập "admin" không bị ghi vào Nhật ký (BẮT BUỘC deploy lại `create-account`, KHÔNG cần SQL)

Theo yêu cầu: mọi tài khoản quản trị viên toàn quyền/chỉ xem vẫn ghi nhật ký bình thường, RIÊNG tài khoản
có **tên đăng nhập đúng "admin"** (không phân biệt hoa/thường) thì KHÔNG ghi bất kỳ thao tác nào của tài
khoản đó vào Nhật ký nữa — kể cả đăng nhập, xem chi tiết, lọc danh sách, chuyển trang, quản lý tài
khoản/hợp đồng, gửi Zalo OA... Chặn ngay tại nơi ghi log (`logActivity()` trong `create-account`) — chặn
ở 1 chỗ DUY NHẤT áp dụng cho MỌI loại thao tác, không cần sửa từng chỗ gọi riêng lẻ.

Lưu ý: các dòng nhật ký đã ghi TỪ TRƯỚC của tài khoản "admin" (nếu có) vẫn còn nguyên trong bảng — thay
đổi này chỉ áp dụng cho thao tác MỚI từ lúc deploy trở đi, không tự xóa lịch sử cũ.

**Việc cần bạn làm**: deploy lại **`create-account`** (file vừa gửi) — Supabase Dashboard → Edge
Functions → chọn `create-account` → dán đè toàn bộ nội dung file mới → Deploy. Không có SQL nào cần
chạy thêm.

---

### 10.38. Nhật ký: đưa ngày lên đầu mỗi ngày (in đậm), chỉ ghi giờ ở từng dòng, in đậm nội dung chính (KHÔNG cần chạy SQL/deploy Edge Function)

Trang "Nhật ký" giờ chia theo TỪNG NGÀY — ngày ("Hôm nay"/"Hôm qua"/dd-mm-yyyy) đưa lên làm tiêu đề **in
đậm** riêng ở đầu mỗi ngày (giống vạch chia ngày trong khung chat), các dòng thao tác bên dưới chỉ còn
ghi GIỜ (không lặp lại ngày ở từng dòng nữa, đỡ rối mắt).

Nội dung chính của thao tác được **in đậm** — TRỪ RIÊNG dòng "Vào trang..." (chỉ là chuyển menu, không
phải thao tác quan trọng cần nổi bật) vẫn để chữ thường như trước, phân biệt rõ với các thao tác thật sự
đáng chú ý (VD: "**Xóa hợp đồng HD-001**", "**Cấp lại mật khẩu khách hàng "Trần Văn A"**"...).

**Việc cần bạn làm**: KHÔNG cần chạy SQL/deploy Edge Function gì — chỉ sửa file JS/CSS tĩnh, GitHub Pages
tự deploy khi push `main`.

---

### 10.39. Nhật ký tự cập nhật dòng mới, không cần bấm tải lại (KHÔNG cần chạy SQL/deploy Edge Function)

Trang "Nhật ký" giờ tự kiểm tra dòng mới mỗi 5 giây, CHỈ khi đang thật sự đứng ở trang này — tự dừng
ngay khi rời trang. Cùng kiểu polling phạm vi hẹp đã dùng cho khung chat (mục 10.24), KHÁC HẲN kiểu
`setInterval` chạy khắp toàn app đã bị bỏ trước đây (mục 10.22) — chỉ ảnh hưởng đúng trang Nhật ký,
không đụng gì tới trang khác. Nếu đang gõ dở trong ô tìm kiếm thì tạm hoãn vẽ lại (tránh mất focus/con
trỏ đang gõ giữa chừng, đúng lỗi đã từng gặp) — dữ liệu mới vẫn lấy được ở lượt kế tiếp sau khi gõ xong.

**Việc cần bạn làm**: KHÔNG cần chạy SQL/deploy Edge Function gì — chỉ sửa file JS tĩnh, GitHub Pages tự
deploy khi push `main`.

---

### 10.40. Nhật ký: chỉ in đậm ĐÚNG phần giá trị chính trong từng dòng, chữ nối câu vẫn thường (BẮT BUỘC deploy lại `create-account`)

Trước đó in đậm CẢ CÂU mô tả (trừ riêng "Vào trang..." để thường) — giờ đổi cách làm chính xác hơn: chỉ
in đậm ĐÚNG đoạn giá trị/tên riêng trong câu, phần chữ nối câu xung quanh vẫn để thường, áp dụng ĐỒNG LOẠT
cho MỌI loại thao tác (kể cả "Vào trang..." — "Vào trang" thường, tên trang in đậm). VD:

- `Vào trang "**Tổng quan**"` → "Vào trang" thường, **Tổng quan** đậm.
- `Lọc danh sách khách hàng — Xóm: **Xóm 01, Xóm 02...**` → phần đầu thường, danh sách Xóm đậm.
- `Lọc danh sách khách hàng — Sắp xếp: **Lãi: Cao → Thấp**` → phần đầu thường, kiểu sắp xếp đậm.
- `Xóa hợp đồng **HD-001**`, `Cấp lại mật khẩu khách hàng "**Trần Văn A**"`... — tên/mã đậm, còn lại thường.

Cách làm: server tự đánh dấu đúng đoạn giá trị bằng `**...**` ngay lúc soạn câu mô tả (xem `logActivity()`
trong `create-account`), trang Nhật ký (client) đọc marker này để in đậm ĐÚNG đoạn đó — **LUÔN chống chèn
HTML lạ**: toàn bộ câu được `escapeHtml()` (biến an toàn) TRƯỚC, marker `**...**` chỉ được thay thành in
đậm SAU KHI đã an toàn, không bao giờ chèn thẳng HTML thô từ tên khách hàng/nội dung người dùng nhập.

**Việc cần bạn làm**: deploy lại **`create-account`** (file vừa gửi) — Supabase Dashboard → Edge
Functions → chọn `create-account` → dán đè toàn bộ nội dung file mới → Deploy. Không có SQL nào cần
chạy thêm.

---

### 10.41. Khung chat khách hàng: đổi tiêu đề + chữ trống chưa có tin nhắn, in đậm/nổi hơn (KHÔNG cần chạy SQL/deploy Edge Function)

Khung chat phía khách hàng (nút tròn nổi góc màn hình):
- Tiêu đề "Hỗ trợ" → **"Hỗ trợ tư vấn"**.
- Chưa có tin nhắn nào: "Chưa có tin nhắn nào, hãy gửi câu hỏi của bạn." → **"Hãy đặt câu hỏi để gặp
  trực tiếp nhân viên tư vấn."** — chữ này cũng chỉnh **nổi hơn** (in đậm, cỡ chữ lớn hơn 1 chút, màu đậm
  hơn thay vì màu xám mờ như trước) để khách vừa mở khung chat trống là thấy ngay, dễ hiểu cần làm gì.

Phía quản trị viên/nhân viên (mở hộ 1 hội thoại của khách trong trang "Hỗ trợ") KHÔNG đổi gì — tiêu đề ở
đó vẫn luôn là TÊN THẬT của khách hàng, không liên quan tới tiêu đề mặc định này.

**Việc cần bạn làm**: KHÔNG cần chạy SQL/deploy Edge Function gì — chỉ sửa file JS/CSS tĩnh, GitHub Pages
tự deploy khi push `main`.

---

### 10.42. Nhấn phím Esc để đóng nhanh popup trên máy tính (KHÔNG cần chạy SQL/deploy Edge Function)

Trên máy tính, trước đây phải bấm đúng nút "x" (hoặc bấm ra vùng nền mờ xung quanh) mới đóng được popup —
giờ nhấn phím **Esc** cũng đóng được, y hệt bấm "x". Nếu đang mở NHIỀU popup chồng nhau (VD: đang chọn
Thôn/Xóm bên trong popup chi tiết khách hàng), Esc chỉ đóng ĐÚNG popup trên cùng trước, giống cách nút
"quay lại" của điện thoại/trình duyệt vẫn hoạt động — nhấn Esc thêm lần nữa mới đóng tiếp popup bên dưới.

**Việc cần bạn làm**: KHÔNG cần chạy SQL/deploy Edge Function gì — chỉ sửa file JS tĩnh, GitHub Pages tự
deploy khi push `main`.

---

### 10.43. Hỗ trợ nhập từ mẫu Excel "Sao kê hợp đồng tín dụng" mới (KHÔNG cần chạy SQL/deploy Edge Function)

Trang Khách hàng & Hợp đồng → "Nhập từ Excel" giờ đọc được thêm mẫu file mới (file in ra từ phần mềm
nghiệp vụ, dạng "IN SAO KÊ HỢP ĐỒNG TÍN DỤNG THEO SẢN PHẨM" — có vài dòng quốc hiệu/tiêu đề ở trên, dòng
tiêu đề cột thật có ô "STT", xen giữa các dòng khách hàng là các dòng "cộng dồn theo loại vay"/"Tổng
cộng"/chữ ký cuối file), NGOÀI mẫu phẳng cũ (đúng 11 cột cố định) vẫn dùng được như trước — **tự nhận
diện đúng loại file, không cần chọn**.

**Cách nhận diện + xử lý mẫu mới**:
- Tìm dòng có ô "STT" để biết đây là mẫu báo cáo (không có thì coi là mẫu cũ, xử lý y hệt trước giờ).
- Từ dòng đó, tự dò đúng cột cần dùng theo **TÊN cột** (Tên khách hàng, Địa chỉ, Số CMND, Điện thoại, Số
  HĐ, Ngày vay, Ngày đáo hạn, Lãi suất, Số tiền vay, Số dư, Thu lãi đến ngày) — **không quan tâm thứ tự
  cột trong file, có thêm cột khác (Mã KH, Sổ thành viên, Dự thu lũy kế, Phân kỳ theo từng năm...) cũng
  không ảnh hưởng gì**, những cột đó chỉ đơn giản không được dùng tới.
- Lọc bỏ mọi dòng KHÔNG PHẢI hợp đồng thật (dòng cộng dồn theo loại vay/"Tổng cộng"/chữ ký cuối file) —
  nhận biết qua việc dòng đó KHÔNG có đúng 1 số CMND/CCCD hợp lệ (9-12 số) ở cột "Số CMND".

**Đã sửa thêm 1 lỗi số liệu quan trọng** phát hiện trong lúc làm mẫu mới: mẫu mới ghi số tiền kiểu
"100,000,000" (dấu **phẩy** ngăn cách hàng nghìn) — code đọc số cũ chỉ hiểu đúng kiểu Việt Nam "100.000.000"
(dấu **chấm**), gặp kiểu có phẩy sẽ hiểu sai nghiêm trọng (chỉ đổi đúng dấu phẩy ĐẦU TIÊN thành dấu chấm
rồi dừng đọc luôn ở dấu phẩy kế tiếp — "100,000,000" bị đọc thành **100**, sai đến hàng triệu lần). Đã
sửa để đọc đúng CẢ 2 kiểu (chấm hoặc phẩy ngăn cách hàng nghìn) — không ảnh hưởng gì tới mẫu cũ.

**Đã tự kiểm tra kỹ với đúng file mẫu bạn gửi**: 548 hợp đồng đọc đúng, không dòng nào lỗi, tổng Số tiền
vay + Số dư của toàn bộ 548 dòng sau khi đọc **khớp chính xác từng đồng** với dòng "Tổng cộng" có sẵn
trong chính file đó (49.582.825.420đ và 45.539.744.000đ).

**Việc cần bạn làm**: KHÔNG cần chạy SQL/deploy Edge Function gì — chỉ sửa file JS tĩnh, GitHub Pages tự
deploy khi push `main`. Thử nhập lại file mẫu mới, kiểm tra kỹ danh sách hợp đồng sau khi nhập cho chắc.

---

### 10.44. Ghi nhận thêm "Mã khế ước" + "Phân kỳ trả nợ theo năm" khi nhập Excel (BẮT BUỘC chạy SQL + deploy lại `create-account`)

**1. Dòng "cộng dồn theo loại vay" ở giữa các dòng khách hàng — ĐÃ tự bỏ từ mục 10.43, không cần sửa
thêm**: bộ lọc dòng thật ở mục 10.43 không dựa vào ĐÚNG CHỮ "ngắn hạn"/"trung hạn" (nên không sợ đổi tên
loại vay khác đi là bị sót) — mà dựa vào việc dòng đó có ĐÚNG 1 số CMND/CCCD hợp lệ hay không. Dòng
"cộng dồn theo loại vay" nào cũng đều KHÔNG có CCCD (chỉ có số tiền cộng dồn) nên tự động bị loại bỏ, dù
sau này có thêm loại vay khác (VD: "Cho vay vốn trong nước dài hạn") cũng tự loại đúng, không cần sửa
code thêm.

**2. Mã khế ước** — thêm cột mới lưu lại "Mã khế ước" từ file Excel (hiện tại luôn trùng với "Số HĐ",
nhưng ghi nhận riêng phòng khi sau này khác nhau) — hiện thêm 1 dòng trong chi tiết hợp đồng, KHÔNG thay
đổi gì cách tính/hiển thị các số liệu hiện có.

**3. Phân kỳ trả nợ theo năm (tính năng ĐANG THỬ NGHIỆM)** — file Excel mẫu mới có thể có các cột "Phân
kỳ năm 2026", "Phân kỳ năm 2027"... và sẽ có thêm các năm sau này (2031, 2032...) — hệ thống tự dò các
cột này theo MẪU TÊN CỘT (không liệt kê cứng danh sách năm) nên KHÔNG cần sửa code khi file có thêm cột
năm mới.

- Hợp đồng nào chỉ có **1 năm** ghi số liệu > 0 (hoặc không có cột nào) → **coi như KHÔNG có phân kỳ trả
  nợ**, tính và hiển thị Y HỆT hiện tại (dùng "Ngày đáo hạn" như bình thường) — **không đổi gì**.
- Hợp đồng có **từ 2 năm trở lên** ghi số liệu > 0 → coi là có **nhiều kỳ trả nợ**, mỗi năm là 1 kỳ:
  - Ngày đến hạn của kỳ đó = **Ngày vay, đổi sang đúng năm của kỳ** (giữ nguyên tháng/ngày). VD: vay ngày
    03/08/2026, kỳ năm 2027 → đến hạn 03/08/2027; kỳ năm 2028 → đến hạn 03/08/2028.
  - Mỗi kỳ tự xét có cảnh báo đến hạn hay không dựa vào **số tiền đã trả LŨY KẾ tới hiện tại** (= Số
    tiền vay ban đầu − Số dư hiện tại), so với **TỔNG các kỳ tính đến kỳ đang xét** (cộng dồn từ kỳ đầu
    tiên, không phải chỉ riêng số tiền của kỳ đó): kỳ đã tới/qua ngày đến hạn nhưng đã trả lũy kế **≥**
    tổng các kỳ tính đến kỳ đó → coi như đã trả đủ (hoặc vượt) mốc này rồi (trả sớm/trả nhiều hơn lịch
    cho các kỳ trước) → **không cảnh báo kỳ đó nữa**, và cứ thế xét tiếp các kỳ sau. Ngược lại (đã trả
    lũy kế < tổng các kỳ tính đến kỳ đó) → cảnh báo, số tiền báo = **phần còn thiếu** để đủ tổng các kỳ
    tính đến đó (= tổng lũy kế − đã trả lũy kế), KHÔNG phải nguyên số tiền ghi trong kỳ — nếu kỳ trước đã
    trả thiếu (VD kỳ cần 10tr nhưng mới trả 5tr) thì kỳ đó chỉ báo thêm đúng phần còn thiếu (5tr) cho đủ.
  - **Riêng KỲ CUỐI CÙNG** (trùng "Ngày đáo hạn" hợp đồng): nếu còn số dư nợ → chắc chắn sẽ báo, và số
    tiền báo luôn **đúng bằng số dư nợ hiện tại còn lại** (không dùng số tính lũy kế nữa, để không lệ
    thuộc việc tổng các kỳ khai báo trong Excel có khớp tuyệt đối với Số tiền vay hay không).
    - VD thực tế (khách NGUYỄN THỊ NHƯ Ý, HĐ 259/26): vay 280tr, dư nợ hiện tại 140tr → đã trả lũy kế
      140tr. Phân kỳ 2027: 10tr, 2028: 10tr, 2029: 260tr (kỳ cuối). Kỳ 2027: lũy kế đến kỳ này = 10tr, đã
      trả 140tr ≥ 10tr → **không báo**. Kỳ 2028: lũy kế 2 kỳ = 20tr, đã trả 140tr ≥ 20tr → **không báo**.
      Kỳ 2029 (kỳ cuối): đã trả 140tr < lũy kế 280tr → **sẽ báo**, đúng bằng **số dư nợ còn lại** lúc đó
      (không cố định 260.000.000đ theo Excel) khi tới 04/06/2029.
    - VD trả thiếu: vay 100tr 01/01/2026, phân kỳ 2027: 10tr, 2028: 10tr — nhưng trong năm chỉ trả được
      5tr (dư nợ còn 95tr) → đến 01/01/2027 hệ thống sẽ báo **thêm đúng 5.000.000đ** (phần còn thiếu cho
      đủ 10tr của kỳ 2027), không báo lại nguyên 10 triệu.
- **CHƯA gắn vào bất kỳ chỗ nào khác** (Tổng quan, danh sách "Gần đến hạn", nhắc nợ tự động, Zalo OA...)
  — đúng yêu cầu "bảng này chưa cần thể hiện". Chỉ xem được khi bấm vào **chi tiết 1 hợp đồng cụ thể**
  (chỉ hiện khối này nếu hợp đồng đó thật sự có ≥ 2 kỳ), có ghi rõ "(thử nghiệm)" để biết đây là tính
  năng đang thử, chưa dùng cho cảnh báo/nhắc nợ thật.

**Đã tự kiểm tra với đúng file mẫu bạn gửi**: 547/548 hợp đồng chỉ có 1 năm có số liệu (tính như bình
thường, không đổi gì) — đúng 11/548 hợp đồng có từ 2 năm trở lên (có phân kỳ trả nợ thật), đã tự tính thử
ra đúng ngày đến hạn theo từng năm và số tiền từng kỳ.

**Cập nhật 26/08/2026 (lần 1)**: sửa lại đúng quy tắc "cộng dồn" ở trên (bản đầu tiên chỉ so từng kỳ riêng
lẻ với Số dư hiện tại — với hợp đồng có kỳ CUỐI là kỳ LỚN NHẤT như VD trên thì bị suy ra sai, kỳ lớn
nhất/quan trọng nhất lại không báo).

**Cập nhật 26/08/2026 (lần 2)**: sửa thêm số tiền BÁO khi cảnh báo — trước đó báo nguyên số tiền ghi
trong kỳ theo Excel, giờ báo đúng **phần còn thiếu thực tế** (đã trừ phần trả dư từ kỳ trước), và riêng
KỲ CUỐI CÙNG luôn báo đúng **số dư nợ hiện tại còn lại** thay vì con số cố định theo Excel — xem 2 VD ở
trên.

**Cập nhật 26/08/2026 (lần 3)**: đổi khối hiển thị trong chi tiết hợp đồng thành **bảng đúng 3 cột "Kỳ hạn
trả nợ | Ngày | Số tiền"** (trước đó là danh sách dòng) — để dễ theo dõi hơn. Kỳ GẦN NHẤT chưa tới hạn
(kỳ tới) được tô nền xám riêng + ghi chú "(kỳ tới)" để nhìn ra ngay kỳ sắp tới là kỳ nào, ngày nào, số
tiền dự kiến bao nhiêu — kể cả những kỳ CHƯA đến hạn cũng hiện số tiền dự kiến (số tiền THỰC SỰ còn thiếu
tính đến kỳ đó theo đúng lũy kế, không phải số tiền cố định ghi trong Excel). Vẫn giữ nguyên vị trí xem
(bấm vào chi tiết 1 hợp đồng, chưa gắn vào Tổng quan/nhắc nợ/Zalo OA).

**Cập nhật 26/08/2026 (lần 4)**: 2 thay đổi lớn theo đúng yêu cầu:

1. **Hiện cả bên khách hàng** (trước đó chỉ có bên quản trị): trang "Chi tiết hợp đồng" của khách hàng
   (`js/views/contractDetail.js`) giờ cũng có ô "Kỳ tới" y hệt bên quản trị.
2. **Đổi cách hiển thị**: thay vì hiện LUÔN cả bảng đầy đủ trong chi tiết hợp đồng, giờ chỉ hiện 1 Ô TÓM
   TẮT đúng **kỳ đến hạn TIẾP THEO** (kỳ đầu tiên còn thiếu tiền — có thể đã quá hạn hoặc còn ở tương
   lai): "Kỳ N — Ngày — Số tiền trả". Bấm vào ô này mới mở popup xem bảng đầy đủ TỪNG kỳ (dùng chung 1
   component `installmentNextBoxHtml()` / `openInstallmentPlanModal()` trong `js/components/ui.js` cho
   cả 2 bên, tránh lặp code, đảm bảo tính toán/hiển thị giống hệt nhau).
3. **Cảnh báo "gần đến hạn"/"quá hạn" cho TỪNG KỲ** — dùng ĐÚNG ngưỡng `NEAR_DUE_DAYS` (15 ngày) sẵn có
   (y hệt cảnh báo "Gần đến hạn"/"Quá hạn" của ngày đáo hạn HỢP ĐỒNG GỐC hiện tại): còn ≤ 15 ngày nữa đến
   kỳ đó → tô vàng cảnh báo "Còn N ngày nữa đến hạn kỳ này"; đã qua ngày mà kỳ đó vẫn còn thiếu tiền → tô
   đỏ cảnh báo "Kỳ này đã quá hạn N ngày". Số tiền cảnh báo luôn là **số tiền THỰC SỰ còn thiếu của kỳ đó**
   (đã trừ phần trả dư từ kỳ trước — xem 2 lần cập nhật trước), không phải số cố định ghi trong Excel.
4. VD thực tế (khách Nguyễn Tưởng, HĐTĐ 329/26): vay 200tr 24/07/2026, phân kỳ 2027: 20tr, 2028: 20tr,
   2029: 160tr. Nếu trong năm 2026 đã trả 10tr (dư nợ còn 190tr) → kỳ tới là **24/07/2027, còn thiếu
   10.000.000đ** (20tr của kỳ đó − 10tr đã trả trước) — khi còn ≤ 15 ngày tới 24/07/2027 sẽ tự tô vàng
   cảnh báo, qua ngày đó mà chưa đủ tiền sẽ tự chuyển sang tô đỏ "quá hạn".

**Cập nhật 26/08/2026 (lần 5)**: 3 sửa đổi theo đúng yêu cầu:

1. **Bỏ hiển thị "Mã khế ước"** khỏi chi tiết hợp đồng (bên quản trị) — vẫn LƯU đầy đủ trong DB
   (`contracts.agreement_code`), chỉ không hiện ra màn hình nữa. Dữ liệu này để dành riêng cho việc gửi
   Zalo OA sau này (chưa làm, chỉ ghi nhận trước).
2. **Sửa lại đúng số tiền hiển thị cho từng kỳ** — bug ở "lần 1-2": các kỳ CHƯA đến hạn (kể cả kỳ cuối)
   trước đó bị tính "dự kiến" theo kiểu cộng dồn/theo dư nợ hiện tại, ra số SAI khi chưa có gì bất thường
   xảy ra (VD SAI: phân kỳ 20tr/20tr/160tr nhưng hiển thị 20tr/40tr/200tr). Sửa lại: MẶC ĐỊNH mỗi kỳ hiện
   ĐÚNG số tiền ghi trong kỳ theo Excel (20tr/20tr/160tr) — chỉ kỳ ĐÃ đến/quá hạn mới trừ bớt phần trả dư
   từ các kỳ TRƯỚC nó; riêng KỲ CUỐI chỉ đổi thành SỐ DƯ NỢ CÒN LẠI khi số tiền đã trả LŨY KẾ đã VƯỢT quá
   tổng tất cả các kỳ TRƯỚC kỳ cuối (không phải cứ tới kỳ cuối là dùng dư nợ như trước).
3. **Bộ lọc "Gần đến hạn"/"Nợ quá hạn" ở trang Khách hàng giờ xét CẢ kỳ hạn trả nợ** (trước chỉ xét ngày
   đáo hạn hợp đồng gốc): hợp đồng có 1 kỳ GIỮA CHỪNG (không phải kỳ cuối/ngày đáo hạn hợp đồng) đã đến
   hoặc gần đến hạn cũng tự lọt vào đúng bộ lọc, hiện đúng badge "Quá hạn N ngày"/"Gần đến hạn N ngày" +
   dòng "Kỳ trễ hạn: Kỳ N — số tiền" ngay ở dòng hợp đồng gọn, y hệt cách cảnh báo ngày đáo hạn hợp đồng
   gốc hiện có (`contractAttentionInfo()`/`S.nextInstallmentInfo()`).

**Cập nhật 26/08/2026 (lần 6)**: sửa tiếp — số tiền đã trả dư ra phải PHÂN BỔ NGAY cho kỳ sau (kỳ trước
"no" đủ mới tới lượt kỳ sau), áp dụng cho MỌI kỳ, kể cả kỳ CHƯA tới hạn (bản "lần 5" chỉ trừ bớt khi kỳ đã
đến/quá hạn, kỳ chưa tới hạn luôn hiện nguyên số ghi Excel dù đã trả dư — chưa đúng). VD: phân kỳ
20tr/20tr/160tr (kỳ cuối):
- Trả dư 30tr (dư nợ 170tr) → kỳ 1 dùng hết 20tr (dư 10tr) → hiển thị **0đ**; kỳ 2 chỉ còn thiếu
  20tr − 10tr = **10tr**; kỳ cuối vẫn 160tr (30tr chưa vượt tổng 2 kỳ đầu 40tr).
- Trả dư 50tr (dư nợ 150tr) → kỳ 1 và kỳ 2 đều **0đ** (dùng hết 40tr cho cả 2 kỳ); kỳ cuối đổi thành
  đúng **150tr** (= số dư nợ hiện tại, vì 50tr đã vượt tổng 2 kỳ đầu).

**Cập nhật 26/08/2026 (lần 7)**: "Trạng thái" (badge Trong hạn/Gần đến hạn/Quá hạn/Đã tất toán) + dòng
cảnh báo ở **chi tiết hợp đồng CẢ 2 BÊN** (quản trị VÀ khách hàng) + **trang chủ khách hàng** ("Hợp đồng
vay của bạn") giờ cũng xét luôn "Kỳ tới" của phân kỳ trả nợ (không chỉ ngày đáo hạn hợp đồng gốc như
trước) — dùng hàm mới `S.contractStatusInfo()`. Hợp đồng có 1 kỳ GIỮA CHỪNG (không phải kỳ cuối/ngày đáo
hạn hợp đồng) đến/gần đến/quá hạn thì "Trạng thái" tự chuyển màu + hiện đúng cảnh báo, số tiền cảnh báo
= đúng số tiền đến hạn của KỲ đó (không phải toàn bộ dư nợ). VD thực tế: hợp đồng đáo hạn 24/07/2029
(còn rất xa) nhưng kỳ 2027 (20tr) đã trễ 22 ngày → "Trạng thái" tự chuyển đỏ **"Quá hạn 22 ngày"**, dòng
cảnh báo hiện **"Kỳ trả nợ đã quá hạn 22 ngày"** — dù ngày đáo hạn hợp đồng vẫn còn 2 năm nữa.

Ô "Kỳ tới" (đã có từ lần 4) đã tự động chuyển sang kỳ kế tiếp khi kỳ trước đã trả đủ (dueAmount = 0) —
không cần sửa gì thêm.

CHỦ Ý: `contractUrgency()`/`effectiveContractStatus()` gốc (dùng cho mẫu tin Zalo OA/nhắc nợ tự động)
**giữ NGUYÊN VẸN, KHÔNG đổi** — đúng yêu cầu "chưa gắn phân kỳ vào Zalo OA". Chỗ mới
(`contractStatusInfo()`) là hàm RIÊNG, chỉ dùng cho "Trạng thái" ở chi tiết hợp đồng + trang chủ khách
hàng.

**Cập nhật 26/08/2026 (lần 8)**: 5 tinh chỉnh theo đúng yêu cầu:

1. **Bỏ dòng cảnh báo TRÙNG lặp bên khách hàng (và cả bên quản trị)**: trước đó khi 1 KỲ gần/quá hạn, có
   2 dòng cảnh báo giống nhau (1 ở ô "Kỳ tới", 1 ở cuối khung chi tiết) — giờ chỉ còn ĐÚNG 1 dòng (gắn
   liền với ô "Kỳ tới"), chữ to hơn (13px, đậm). Dòng cảnh báo cuối khung chỉ còn hiện khi cảnh báo đến từ
   NGÀY ĐÁO HẠN hợp đồng gốc (không phải từ 1 kỳ cụ thể) — không còn trùng lặp.
2. **Tự động điền sẵn "Thanh toán" khi có kỳ gần/quá hạn (bên khách hàng)**: nếu hợp đồng đang có 1 kỳ
   gần đến hạn/quá hạn, bấm nút "Thanh toán" sẽ tự chọn sẵn **"Trả gốc"** + điền sẵn đúng **số tiền của kỳ
   đó** (không cần tự gõ tay) — hợp đồng thường (không có kỳ, hoặc cảnh báo từ ngày đáo hạn hợp đồng gốc)
   vẫn mặc định "Trả lãi" như trước giờ.
3. **Trang chủ khách hàng: hợp đồng gần/quá hạn lên đầu danh sách** — sắp xếp theo mức độ: Quá hạn > Gần
   đến hạn > Trong hạn > Đã tất toán (xét cả kỳ hạn trả nợ, không chỉ ngày đáo hạn hợp đồng gốc).
4. **Tổng quan (Tổng quan quản trị) giờ đã gắn phân kỳ trả nợ vào** — ô "Hợp đồng quá hạn"/"Gần đến hạn"
   (số lượng + tổng tiền) và popup danh sách khi bấm vào 2 ô đó giờ xét CẢ kỳ hạn trả nợ, không chỉ ngày
   đáo hạn hợp đồng gốc — dùng hàm mới `S.contractAttentionInfo()` (chuyển từ hàm cục bộ trong
   `admin/customers.js` sang `state.js` để dùng chung cho cả 2 trang). Vẫn CHƯA gắn vào mẫu tin Zalo
   OA/nhắc nợ tự động (`contractUrgency()` gốc giữ nguyên, xem CHỦ Ý ở trên).
5. **Dòng "Kỳ trễ hạn: Kỳ N — số tiền" ở trang Khách hàng rõ hơn** — chữ to hơn (13px), đậm, tô màu đỏ
   (quá hạn) hoặc vàng (gần đến hạn) thay vì chữ nhỏ xám mờ như trước.

**Cập nhật 26/08/2026 (lần 9)**: sửa tiếp — khách hàng CHỈ CÓ 1 hợp đồng trước đó KHÔNG hiện dòng "Kỳ
trễ hạn:.../Kỳ gần đến hạn:..." dưới dòng địa chỉ (chỉ khách có TỪ 2 hợp đồng trở lên mới hiện, do dùng 2
đường code khác nhau: `contractRowCompact()` cho nhiều hợp đồng, `contractAmountsHtml()` cho 1 hợp đồng —
dòng cảnh báo chỉ có ở đường đầu). Tách riêng `installmentHintHtml()` dùng CHUNG cho cả 2 trường hợp — giờ
khách chỉ có 1 hợp đồng cũng hiện đúng dòng cảnh báo này (to/đậm, đỏ/vàng theo đúng mức, y hệt khách có
nhiều hợp đồng).

**Cập nhật 26/08/2026 (lần 10)**: 2 tinh chỉnh theo đúng yêu cầu:

1. **Số tiền ở Tổng quan (ô "Hợp đồng quá hạn"/"Gần đến hạn" + popup danh sách khi bấm vào)** giờ là ĐÚNG
   số tiền của KỲ đến hạn (nếu cảnh báo đến từ 1 kỳ cụ thể trong phân kỳ trả nợ), KHÔNG phải toàn bộ dư nợ
   hợp đồng như trước — mở rộng `S.contractAttentionInfo()` trả thêm `dueAmount`/`source` (y hệt cách
   `contractStatusInfo()` đã làm), áp dụng cho cả tổng cộng của cả nhóm LẪN từng dòng trong popup.
2. **Dòng "Kỳ trễ hạn:.../Kỳ gần đến hạn:..." ở trang Khách hàng** — bỏ in đậm + tô màu cho CẢ DÒNG (bản
   "lần 8/9"), giờ chữ nhãn bình thường như field-hint, CHỈ riêng SỐ TIỀN mới in đậm + tô màu (đỏ = trễ
   hạn, vàng = gần đến hạn).

**Cập nhật 26/08/2026 (lần 11)**: trang chủ khách hàng — bỏ chữ "Quá hạn N ngày"/"Gần đến hạn — còn N
ngày" ngay cạnh dòng "Ngày đến hạn" (dễ gây hiểu lầm là NGÀY ĐÁO HẠN HỢP ĐỒNG quá/gần hạn, trong khi có
thể chỉ 1 KỲ giữa chừng đang cảnh báo, ngày đáo hạn hợp đồng thật ra còn xa) — badge ở đầu mỗi thẻ hợp
đồng ("Trong hạn"/"Gần đến hạn N ngày"/"Quá hạn N ngày") đã đủ để cảnh báo rồi, "Ngày đến hạn" giờ chỉ
hiện đúng ngày, không kèm chữ trạng thái nữa.

**Cập nhật 26/08/2026 (lần 12) — BẮT BUỘC deploy lại 2 Edge Function**: đây là lần đầu tiên phân kỳ trả
nợ được gắn vào Zalo OA/thông báo đẩy tự động (trước đó CHỦ Ý chưa gắn, theo đúng yêu cầu ban đầu — giờ
người dùng yêu cầu gắn vào).

1. **App (thông báo đẩy) + Zalo OA**: khi khách có 1 KỲ (không nhất thiết phải là kỳ cuối) gần đến
   hạn/quá hạn, hệ thống tự chuyển sang mẫu "Gần đến hạn"/"Quá hạn" y hệt cách đang làm với ngày đáo hạn
   hợp đồng gốc — nhưng **"Số tiền gốc"/"GỐC_PHẢI_TRA" giờ là ĐÚNG số tiền của KỲ đó**, không phải toàn bộ
   dư nợ hợp đồng nữa (`SO_DU`/dư nợ trong mẫu Zalo vẫn luôn là dư nợ thật, không đổi — chỉ riêng
   `GOC_PHAI_TRA` đổi).
2. **Lịch gửi TỰ ĐỘNG (App + Zalo OA "báo lãi tự động") được MỞ RỘNG** để xét luôn kỳ hạn trả nợ — trước
   đó CHỈ tính theo ngày đáo hạn hợp đồng gốc (bắt đầu nhắc 10 ngày trước hạn, lặp mỗi 3 ngày). Giờ nếu 1
   kỳ giữa chừng (VD: kỳ 2027, trong khi hợp đồng đáo hạn 2029) gần/quá hạn TRƯỚC ngày đáo hạn hợp đồng
   gốc, lịch nhắc sẽ tự bắt đầu SỚM HƠN, đúng theo kỳ đó — công thức "10 ngày trước + lặp mỗi 3 ngày" và
   toàn bộ cơ chế chống gửi trùng/giới hạn 5 ngày/lần Zalo **giữ nguyên không đổi**, chỉ đổi MỐC để tính.
3. **Gửi tay Zalo OA** (nút "Gửi tin Zalo OA ngay") cũng tự chọn đúng mẫu + đúng số tiền gốc theo kỳ y
   hệt gửi tự động (đồng nhất giữa gửi tay/gửi tự động như quy ước sẵn có của hệ thống).
4. **SMS KHÔNG đổi gì** — tin nhắn SMS hiện tại CHỈ báo số tiền lãi (không có trường "gốc"/không có mẫu
   "gần đến hạn"/"quá hạn" riêng nào cả, luôn 1 mẫu cố định) nên không có gì để sửa theo yêu cầu này —
   nếu muốn SMS cũng có mẫu gần/quá hạn kèm số tiền gốc thì đây là việc MỚI, báo lại để làm riêng.
5. VD thực tế (Nguyễn Tưởng, HĐTĐ 329/26): hợp đồng đáo hạn 24/07/2029 (còn rất xa), nhưng phân kỳ 2027:
   20tr, 2028: 20tr, 2029: 160tr — kỳ 2027 gần/quá hạn thì App + Zalo OA tự động nhắc SỚM (từ 14/07/2027
   trở đi, lặp mỗi 3 ngày), báo đúng **20.000.000đ** (số tiền của kỳ 2027), KHÔNG đợi tới gần 2029 và
   KHÔNG báo nguyên dư nợ 200 triệu.

**Cập nhật 26/08/2026 (lần 13) — BẮT BUỘC deploy lại 2 Edge Function lần nữa**: sửa thêm — trường
`NGAY_DAO_HAN` trong mẫu Zalo OA (lần 12 CHỦ Ý để nguyên = ngày đáo hạn hợp đồng gốc, coi là tên tham số
cố định của mẫu ZNS đã đăng ký) giờ ĐỔI theo đúng yêu cầu "tất cả ngày đáo hạn đều lấy theo ngày của kỳ
trả nợ": khi mẫu "Đến hạn" được gửi vì 1 KỲ đang cần chú ý, `NGAY_DAO_HAN` lấy ĐÚNG ngày đến hạn của KỲ
đó (không phải ngày đáo hạn hợp đồng gốc nữa). Áp dụng cho cả gửi tự động (`send-due-reminders`) lẫn gửi
tay (`create-account`). Dòng "Vui lòng thanh toán trước ngày..." trong thông báo đẩy (App) và "Số tiền
gốc"/"hạn chót" trong popup admin tự gửi tay (`buildContractNotificationPreset`) đã ĐÚNG đúng theo kỳ từ
lần 12, không cần sửa thêm.

Việc cần bạn làm: **deploy lại CẢ 2 Edge Function `send-due-reminders` và `create-account`** (2 file vừa
gửi lại lần này) — vào Supabase Dashboard → Edge Functions → chọn từng function → dán đè toàn bộ nội dung
file mới → Deploy. Không cần chạy SQL gì thêm (chỉ dùng cột `installment_schedule` đã có sẵn từ mục 10.44).

**Cập nhật 26/08/2026 (lần 14)**: 2 tinh chỉnh cuối, CHỈ sửa code JS phía trình duyệt (`js/components/ui.js`),
KHÔNG cần deploy lại Edge Function:

1. **Đổi nhãn cột "Số tiền" → "Số tiền trả nợ gốc"** ở cả ô tóm tắt "Kỳ tới" LẪN bảng "Kế hoạch trả nợ"
   (popup chi tiết từng kỳ) — dùng chung 1 component (`installmentNextBoxHtml()`/`openInstallmentPlanModal()`
   trong `js/components/ui.js`) nên đổi 1 chỗ là cả bên khách hàng lẫn bên quản trị đều tự cập nhật.
2. **Bỏ dòng chú thích "Chưa gửi nhắc nợ tự động qua Zalo..."** ở cuối popup "Kế hoạch trả nợ" — dòng này
   đã LỖI THỜI từ mục 10.44 lần 12-13 (đã thật sự gắn vào Zalo OA/thông báo đẩy tự động rồi, không còn
   đúng nữa).

**Cập nhật 26/08/2026 (lần 15) — BẮT BUỘC deploy lại 2 Edge Function lần nữa**: 2 sửa đổi:

1. **SỬA LỖI QUAN TRỌNG — lệch ngày các kỳ do múi giờ**: `computeInstallmentPlan()` (cả `js/state.js` LẪN
   2 Edge Function) trước đó dùng `date.toISOString().slice(0,10)` để đổi ngày của kỳ ra chuỗi — SAI, vì
   `toISOString()` luôn quy đổi sang GIỜ UTC trước khi lấy chuỗi, mà ở múi giờ Việt Nam (UTC+7, sớm hơn
   UTC) thì 00:00 giờ VN sẽ lùi về 17:00 NGÀY HÔM TRƯỚC theo UTC — làm NGÀY CÁC KỲ BỊ LÙI LẠI ĐÚNG 1 NGÀY
   (VD thực tế: vay 23/08/2025 → đáng lẽ kỳ năm 2026 là 23/08/2026 nhưng lại hiện 22/08/2026). Sửa bằng
   hàm mới `toLocalISODate()` — lấy thẳng năm/tháng/ngày ĐỊA PHƯƠNG của chính Date đã dựng, không quy đổi
   qua UTC nữa. Ảnh hưởng TẤT CẢ chỗ hiện ngày đến hạn từng kỳ (ô "Kỳ tới", bảng "Kế hoạch trả nợ", Trạng
   thái/cảnh báo ở chi tiết hợp đồng, Tổng quan, thông báo đẩy/Zalo OA) — SỬA XONG là tự đúng lại hết,
   không cần sửa thêm chỗ nào khác.
2. **Thêm dòng "Kỳ trễ hạn/Kỳ gần đến hạn: Kỳ N — số tiền" vào popup "Hợp đồng quá hạn"/"Gần đến hạn" ở
   Tổng quan** — đúng định dạng y hệt trang "Khách hàng & Hợp đồng" (tách `installmentHintHtml()` từ
   `admin/customers.js` sang `js/components/ui.js` để dùng CHUNG cho cả 3 nơi: dòng hợp đồng gọn, khách
   chỉ có 1 hợp đồng, VÀ popup Tổng quan — sửa 1 chỗ, cả 3 nơi tự đồng bộ).

Việc cần bạn làm: **deploy lại CẢ 2 Edge Function `send-due-reminders` và `create-account`** (2 file vừa
gửi lại lần này, sửa lỗi lệch ngày) — vào Supabase Dashboard → Edge Functions → chọn từng function → dán
đè toàn bộ nội dung file mới → Deploy. Không cần chạy SQL gì thêm.

**Cập nhật 26/08/2026 (lần 16, ĐÃ SỬA LẠI Ở LẦN 17 BÊN DƯỚI)**: bản đầu tiên đổi `installmentHintHtml()`
sang chỉ hiện dòng "Kỳ gần/trễ hạn" trong đúng ngưỡng chính thức 15 ngày (khớp badge in đậm) — SAU ĐÓ xác
nhận lại đây là HIỂU SAI yêu cầu, xem lần 17.

**Cập nhật 26/08/2026 (lần 17) — QUYẾT ĐỊNH CUỐI CÙNG**: dòng "Kỳ gần/trễ hạn: Kỳ N — số tiền" LUÔN hiện
bất kể còn bao nhiêu ngày, MIỄN LÀ cảnh báo đến từ 1 kỳ cụ thể (`S.contractAttentionInfo(ct).source ===
'installment'`) — kể cả khi còn NGOÀI đúng NEAR_DUE_DAYS (15 ngày, tức đang ở khoảng xem trước RỘNG 16-45
ngày, badge/tên vẫn hiện chữ nhỏ KHÔNG in đậm như cũ, KHÔNG đổi). Mục đích: biết TRƯỚC kỳ nào/bao nhiêu
tiền ngay khi hợp đồng vừa lọt vào diện "Gần đến hạn" (dù còn xa), không phải đợi đúng 15 ngày mới thấy —
đỡ khó nhìn/khó phân biệt hợp đồng nào đang có kỳ sắp tới. Áp dụng CẢ trang "Khách hàng & Hợp đồng" LẪN
Tổng quan (dùng chung 1 hàm `installmentHintHtml()` trong `js/components/ui.js`).

**Cập nhật 26/08/2026 (lần 18) — BẮT BUỘC chạy SQL + deploy lại CẢ 2 Edge Function**: theo yêu cầu tự cấu
hình mà không cần sửa code, thêm 2 mục mới trong **"Quản lý OA" > "Cấu hình"** và **"Cài đặt"**:

1. **Ngưỡng "Gần đến hạn" của Zalo OA tự nhập được** (trước đó cố định cứng 15 ngày trong code) — 1 ô "Số
   ngày" mới trong "Quản lý OA" > "Cấu hình", dùng CHUNG cho cả gửi tay LẪN gửi tự động (đúng yêu cầu "Gửi
   tay hay gửi tự động đều đồng bộ thành 1 ngày để nhập") — còn đúng số ngày này (hoặc đã quá hạn) thì tự
   chuyển từ mẫu "Báo lãi" sang mẫu "Đến hạn/Quá hạn", xét cả ngày đáo hạn hợp đồng gốc lẫn kỳ hạn trả nợ
   như trước, chỉ riêng SỐ NGÀY giờ admin tự đổi được (1-90 ngày), lưu ở cột `orgs.zalo_near_due_days`
   (null = mặc định 15 ngày như trước giờ, không cần đụng gì nếu không muốn đổi).
2. **Nội dung thông báo qua ứng dụng (App) tự soạn được** — chuyển sang mục **"Cài đặt"** (không để
   chung "Quản lý OA" nữa, vì đây là nội dung Push App, không phải riêng Zalo): 1 ô "Tiêu đề" (dùng chung
   cho cả 3 tình huống) + 3 ô nội dung riêng (Báo lãi/Gần đến hạn/Đã trễ hạn), gõ đúng các TOKEN có sẵn
   (liệt kê ngay trên form) như `<Ten_KH>`, `<Ma_HD>`, `<So_tien_goc>`, `<So_tien_lai>`, `<So_du>`,
   `<Ngay_dao_han>`, `<Ten_quy>` — hệ thống tự thay bằng thông tin thật của từng khách/hợp đồng khi gửi,
   token nào gõ sai tên thì GIỮ NGUYÊN chữ gốc (không mất chữ, dễ nhận ra gõ sai). Áp dụng cho CẢ gửi tay
   (nút "Thông báo cho khách hàng qua ứng dụng" ở chi tiết hợp đồng) LẪN gửi tự động hàng tháng/gần-quá
   hạn (`send-due-reminders`) — đổi chữ trong "Cài đặt" có hiệu lực NGAY, không cần sửa code/deploy lại gì
   thêm cho riêng việc đổi CHỮ (chỉ lần đầu thêm tính năng này mới cần deploy Edge Function 1 lần, như bên
   dưới). Có nút "Khôi phục về mẫu mặc định" nếu sửa hỏng muốn quay lại. Lưu ở cột `orgs.push_templates`
   (jsonb, null = dùng đúng 4 mẫu mặc định như hành vi cũ, không cần đụng gì nếu không muốn tự soạn).
   `<Ho_ten>` bạn hỏi ví dụ trong yêu cầu — đã gộp chung vào đúng token `<Ten_KH>` có sẵn (tên khách hàng),
   không cần thêm token trùng ý nghĩa.

**Cập nhật 26/08/2026 (lần 19) — KHÔNG cần chạy SQL/deploy Edge Function**: nút "Nhắn SMS cho khách" (chi
tiết hợp đồng, bên quản trị) giờ **dùng chung ĐÚNG 1 nội dung** với thông báo App ở trên (mục "Cài đặt" —
tự chuyển đúng mẫu Báo lãi/Gần đến hạn/Đã trễ hạn theo tình trạng hợp đồng, đổi chữ trong "Cài đặt" thì
SMS cũng tự đổi theo) — trước đó SMS có câu chữ RIÊNG, cứng, chỉ có đúng 1 mẫu "báo lãi". Nội dung SMS chỉ
khác App ở 2 điểm: (1) KHÔNG in đậm (chữ số Unicode đậm không phải chữ số thường, điện thoại/mạng SMS cũ
không hiểu, dễ vỡ chữ), (2) **tự bỏ hết dấu tiếng Việt** cả tiêu đề lẫn nội dung trước khi đưa vào tin
nhắn (giữ nguyên hoa/thường) — máy điện thoại đời cũ/mạng SMS truyền thống không hiển thị đúng được tiếng
Việt có dấu, dễ vỡ chữ/mất chữ/tốn nhiều tin nhắn hơn. Cơ chế gửi vẫn như cũ — mở app nhắn tin sẵn có trên
điện thoại quản trị viên (liên kết `sms:`), không qua dịch vụ SMS ngoài nào.

Cả 19 lần cập nhật (11 lần đầu + lần 14, 16, 17, 19 chỉ sửa JS/CSS phía trình duyệt; lần 12, 13, 15 và 18
BẮT BUỘC deploy lại 2 Edge Function; riêng lần 18 còn BẮT BUỘC chạy thêm SQL bên dưới) — không đụng dữ
liệu cũ.

```sql
alter table contracts add column if not exists agreement_code text;
alter table contracts add column if not exists installment_schedule jsonb;
alter table orgs add column if not exists zalo_near_due_days integer;
alter table orgs add column if not exists push_templates jsonb;
```

**Việc cần bạn làm**:
1. Chạy đoạn SQL trên (4 dòng, chỉ thêm cột mới, không đụng dữ liệu đã có) — vào thẳng SQL Editor:
   https://supabase.com/dashboard/project/amwiyxhawueqlmnzkdls/sql/new
2. Deploy lại **CẢ 2 Edge Function** (2 file vừa gửi lần này) — Supabase Dashboard → Edge Functions →
   chọn từng function → dán đè toàn bộ nội dung file mới → Deploy:
   - `create-account`
   - `send-due-reminders`
3. Vào **"Quản lý OA" > "Cấu hình"** kiểm tra/đổi lại "Số ngày" ngưỡng "Gần đến hạn" nếu muốn khác 15.
4. Vào **"Cài đặt"** kiểm tra/tự soạn lại nội dung thông báo App nếu muốn khác 4 mẫu mặc định hiện có
   (không bắt buộc — không đụng gì thì vẫn dùng đúng chữ như trước giờ).
5. (Việc cũ, còn hiệu lực) Nhập lại file Excel mẫu mới — bấm vào 1-2 hợp đồng có nhiều kỳ trả nợ (VD: các
   hợp đồng vay lớn, chia trả nhiều năm) để xem thử khối "Phân kỳ trả nợ (thử nghiệm)" trong chi tiết hợp
   đồng, kiểm tra đúng ý trước khi quyết định có gắn vào các cảnh báo/nhắc nợ chính thức hay không.

### 10.45. Sửa app mở chậm — màn đăng nhập không còn phải chờ mạng mới hiện ra (KHÔNG cần chạy SQL/deploy Edge Function)

**Nguyên nhân**: `S.init()` (js/state.js) trước đó `await` xong 1 lượt gọi mạng tới Supabase (tải tên
quỹ/banner, bảng `orgs`) rồi mới cho `renderApp()` vẽ màn hình ĐẦU TIÊN (đăng nhập) — nghĩa là dù dữ liệu
để hiện màn đăng nhập đã có sẵn (tên quỹ demo lúc mở app lần đầu, hoặc tên quỹ THẬT lưu từ lần trước ở
localStorage), app vẫn cứ đứng im chờ xong lượt gọi mạng đó (PostgREST/Supabase có thể mất thêm vài trăm
mili-giây đến vài giây, nhất là sau lúc project "nghỉ" một lúc rồi mới có request đầu tiên — gọi là "cold
start") mới chịu hiện ra — dù mạng wifi/4G tại chỗ có nhanh cỡ nào cũng không giúp được, vì đây là độ trễ
phía server Supabase, không phải đường truyền của bạn.

**Sửa**: tách việc tải tên quỹ/banner thật ra khỏi `init()` — giờ `init()` trả về NGAY (không đợi mạng),
`renderApp()` vẽ màn hình đầu tiên bằng dữ liệu ĐÃ CÓ SẴN (không cần đợi gì), rồi mới âm thầm gọi
`S.refreshOrgPublic()` chạy NGẦM phía sau — tải xong tự cập nhật lại đúng tên quỹ/banner thật (nếu khác
với dữ liệu đã hiện tạm), người dùng không nhận ra có sự thay đổi này trừ khi để ý kỹ tên quỹ đổi trong
tích tắc lúc mới mở (trường hợp hiếm — chỉ xảy ra ở LẦN ĐẦU TIÊN mở app trên 1 máy, chưa từng lưu gì).
Chỉ sửa code JS phía trình duyệt (`js/state.js`, `js/app.js`), không đụng dữ liệu/schema/Edge Function.

### 10.46. Dashboard "Dư nợ · Lãi phải thu · Nợ xấu" ở Tổng quan (BẮT BUỘC chạy SQL + deploy lại CẢ 2 Edge Function)

Thêm dưới 4 ô thống kê chính ở trang **Tổng quan** — **CHỈ quản trị viên toàn quyền (role='super') xem
được** (giống trang "Nhật ký" đã dành riêng cho super từ trước), vì đây là số liệu tài chính TOÀN QUỸ,
không giới hạn theo phạm vi Thôn/Xóm của 1 nhân viên.

**Nhóm nợ 1-5** — xếp theo ĐÚNG quy định phân loại nợ hiện hành của Ngân hàng Nhà nước (Thông tư
02/2013, khớp chính xác với số ngày bạn đã cho): Nhóm 1 = quá hạn dưới 10 ngày, Nhóm 2 = 10-90 ngày, Nhóm 3 =
91-180 ngày, Nhóm 4 = 181-360 ngày, Nhóm 5 = trên 360 ngày — xét CẢ ngày đáo hạn hợp đồng gốc LẪN "Kỳ tới"
của phân kỳ trả nợ (nếu có), lấy nguồn nào quá hạn nhiều hơn, y hệt cách các cảnh báo khác trong app đã
làm. **"Nợ xấu"** = tổng dư nợ Nhóm 3+4+5 (KHÔNG tính Nhóm 2, đúng chuẩn phân loại chính thức dù Nhóm 2 đã
là "nợ cần chú ý"). **"Lãi phải thu"** chỉ tính lãi của hợp đồng Nhóm 1-4 (Nhóm 5 coi như khó thu, không
tính lãi phải thu nữa).

**Hiện gồm**:
1. 3 ô số liệu hiện tại: Tổng dư nợ, Lãi phải thu (Nhóm 1-4), Tỷ lệ nợ xấu/Tổng dư nợ (tô màu xanh/vàng/đỏ
   theo mức — chỉ mang tính tham khảo trực quan, không phải ngưỡng quy định nào).
2. Biểu đồ cột: dư nợ theo từng Nhóm nợ 1-5 (tại thời điểm hiện tại) — xanh (Nhóm 1) → vàng (Nhóm 2) → các
   sắc đỏ đậm dần (Nhóm 3-5).
3. 3 biểu đồ đường: Tổng dư nợ / Lãi phải thu / Tỷ lệ nợ xấu **biến động theo từng tháng**.

**LƯU Ý QUAN TRỌNG về mục 3 (biểu đồ theo tháng)**: app từ trước giờ **KHÔNG hề lưu lại lịch sử biến động**
— mỗi lần nhập file Excel mới là GHI ĐÈ thẳng lên số liệu cũ (dư nợ, ngày đáo hạn...), không giữ lại bản
ghi cũ ở đâu cả. Vì vậy **không có cách nào tính lại được số liệu các tháng ĐÃ QUA** — 3 biểu đồ này sẽ
BẮT ĐẦU TỪ CON SỐ 0 (trống trơn) và tự tích luỹ dần lịch sử thật kể từ THÁNG BẠN BẮT ĐẦU DÙNG tính năng
này trở đi, KHÔNG hiển thị được số liệu các tháng trước đó (vì dữ liệu đó thực sự không còn tồn tại, không
phải app thiếu sót gì để sửa được).

Cơ chế chốt số liệu (bảng mới `monthly_snapshots`, xem SQL bên dưới):
- **Tự động**: `send-due-reminders` (đã chạy sẵn hàng ngày) tự kiểm tra — đúng NGÀY CUỐI CÙNG mỗi tháng
  thì tự tính và lưu 1 dòng số liệu cho đúng tháng đó.
- **Chốt tay ngay**: nút "Chốt số liệu tháng này" ở dashboard — bấm bất cứ lúc nào để chốt NGAY số liệu
  hôm nay cho tháng hiện tại (không cần đợi tới cuối tháng) — dùng để có ngay điểm dữ liệu ĐẦU TIÊN thay vì
  phải đợi hết cả tháng mới thấy gì. Bấm nhiều lần trong cùng 1 tháng chỉ cập nhật đúng 1 dòng của tháng đó
  (không tạo trùng, ghi đè theo `year_month`).

```sql
create table if not exists monthly_snapshots (
  id uuid primary key default gen_random_uuid(),
  year_month text not null unique,       -- 'YYYY-MM'
  snapshot_date date not null,           -- ngày thực tế chốt số liệu
  total_balance numeric not null default 0,
  interest_receivable numeric not null default 0,  -- lãi phải thu, CHỈ Nhóm 1 (xem mục 10.49)
  group_balances jsonb not null default '{}',       -- {"1":.., "2":.., "3":.., "4":.., "5":..}
  bad_debt_balance numeric not null default 0,      -- Nhóm 3+4+5
  bad_debt_ratio numeric not null default 0,        -- % (0-100)
  general_provision numeric,   -- Dự phòng CHUNG phải trích — NULL (không phải 0) = tháng này chưa có dữ liệu (xem mục 10.52)
  specific_provision numeric,  -- Dự phòng CỤ THỂ phải trích — NULL = chưa có dữ liệu, y hệt trên
  contracts_detail jsonb,      -- Danh sách hợp đồng TỪNG NHÓM NỢ tại đúng tháng này — [] = chưa có dữ liệu (xem mục 10.53)
  created_at timestamptz not null default now()
);
alter table monthly_snapshots enable row level security;
grant select on monthly_snapshots to anon, authenticated;
grant select, insert, update on monthly_snapshots to service_role;

-- CHỈ quản trị viên toàn quyền (role='super') mới xem được — y hệt cách
-- activity_log (trang "Nhật ký") đã chặn ở mục 10.33.
create policy "super sees monthly snapshots" on monthly_snapshots
  for select using (
    (auth.jwt() ->> 'app_role') = 'admin'
    and exists (
      select 1 from admins a where a.id = (auth.jwt() ->> 'row_id') and a.role = 'super'
    )
  );
```

**Việc cần bạn làm**:
1. Chạy đoạn SQL trên — vào thẳng SQL Editor:
   https://supabase.com/dashboard/project/amwiyxhawueqlmnzkdls/sql/new
2. Deploy lại **CẢ 2 Edge Function** — Supabase Dashboard → Edge Functions → chọn từng function → dán đè
   toàn bộ nội dung file mới (mã 2 file lấy ở "Cập nhật (lần 1)" ngay bên dưới, vì đây là bản đã sửa gần
   nhất) → Deploy:
   - `create-account`
   - `send-due-reminders`
3. Vào **Tổng quan** (đăng nhập tài khoản toàn quyền) — dashboard tự hiện ngay, không cần bấm gì.

**Cập nhật (lần 1) — KHÔNG cần chạy thêm SQL, KHÔNG cần deploy lại Edge Function (lần này chỉ sửa code
JS phía trình duyệt)**: bỏ hẳn nút "Chốt số liệu tháng này" — 3 biểu đồ theo tháng giờ **tự thêm 1 điểm
"SỐNG" ở cuối** (nét đứt + chấm rỗng, có ghi chú `*` bên dưới) = số liệu THÁNG HIỆN TẠI tính thẳng từ dữ
liệu hợp đồng đang có, tự đổi theo TỪNG NGÀY, không cần bấm gì cả — ngay khi hết tháng, hệ thống tự động
chốt lại thành điểm CHÍNH THỨC (nét liền + chấm đặc) đúng như trước, không cần thao tác gì thêm. Nút chốt
tay + hàm `S.captureMonthlySnapshotNow()`/Edge Function `capture-monthly-snapshot` vẫn còn giữ lại trong
code (không xoá) để dự phòng — chỉ không còn nút bấm ở giao diện nữa.

### 10.47. "Dư nợ theo nhóm nợ" mở cho MỌI quản trị viên + Dự phòng chung/cụ thể + TSBĐ (BẮT BUỘC chạy SQL, KHÔNG cần deploy lại Edge Function)

**Đổi quyền xem**: mục "Dư nợ theo nhóm nợ" (biểu đồ cột theo Nhóm 1-5) tách RIÊNG khỏi phần "Biến động
hàng tháng"/"Tổng hợp tăng giảm" (2 phần đó vẫn CHỈ super xem, vì đọc từ bảng `monthly_snapshots` RLS
super-only ở mục 10.46) — giờ **MỌI quản trị viên đều xem được** (staff chỉ thấy đúng phạm vi Thôn/Xóm
được gán, super thấy toàn quỹ — y hệt cách 4 ô thống kê chính đang lọc).

**Thêm Dự phòng rủi ro** (Thông tư 02/2013 NHNN), hiện ngay dưới biểu đồ nhóm nợ, tính "SỐNG" (ngay bây
giờ, không có lịch sử theo tháng):
- **Dự phòng CHUNG** = 0,75% × tổng dư nợ Nhóm 1-4 (không tính Nhóm 5).
- **Dự phòng CỤ THỂ** = với từng hợp đồng Nhóm 2-5 (Nhóm 1 = 0%, không trích): tỷ lệ theo nhóm (Nhóm 2 =
  5%, Nhóm 3 = 20%, Nhóm 4 = 50%, Nhóm 5 = 100%) × phần dư nợ còn lại SAU khi trừ 50% giá trị TSBĐ (nếu
  có khai báo) — dư nợ vượt quá phần được khấu trừ đó vẫn phải trích đúng phần vượt.

**TSBĐ (tài sản bảo đảm)**: bấm vào 1 cột/nhãn Nhóm 2-5 ở biểu đồ mở ra danh sách hợp đồng đúng nhóm đó,
mỗi hợp đồng có thêm ô "Có TSBĐ" (tích) + ô nhập giá trị (chỉ hiện khi đã tích) — **CHỈ tài khoản toàn
quyền (super) tích/sửa được**, nhân viên thường chỉ xem giá trị đã lưu (đúng dạng chỉ đọc). Đã tích + lưu
trong khi hợp đồng còn dư nợ (còn ở Nhóm 2-5) thì **KHÔNG cho bỏ tích lại** — chỉ sửa được giá trị, tránh
mất dữ liệu giữa chừng; hợp đồng tất toán (dư nợ = 0) tự động không còn hiện trong danh sách nữa nên
không cần thao tác "xóa" riêng.

```sql
alter table contracts add column if not exists has_collateral boolean not null default false;
alter table contracts add column if not exists collateral_value numeric not null default 0;

-- CHỈ super admin được SỬA (tích/nhập TSBĐ) — nhân viên thường/khách hàng
-- không sửa được gì trên contracts (trước giờ contracts chỉ ghi qua Excel,
-- đây là lần ĐẦU TIÊN có đường ghi trực tiếp từ trình duyệt, nên cần policy
-- UPDATE riêng — trước đó bảng chỉ có policy SELECT, mặc định KHÔNG ai UPDATE
-- được qua RLS dù đã GRANT ở tầng bảng tại mục 4). drop trước cho AN TOÀN
-- chạy lại nhiều lần (create policy KHÔNG tự có "if not exists").
drop policy if exists "super admin updates collateral" on contracts;
create policy "super admin updates collateral" on contracts
  for update using (
    (auth.jwt() ->> 'app_role') = 'admin'
    and exists (
      select 1 from admins a where a.id = (auth.jwt() ->> 'row_id') and a.role = 'super'
    )
  )
  with check (
    (auth.jwt() ->> 'app_role') = 'admin'
    and exists (
      select 1 from admins a where a.id = (auth.jwt() ->> 'row_id') and a.role = 'super'
    )
  );
```

**Gặp lỗi `policy "super admin updates collateral" for table "contracts" already exists`?** Nghĩa là
đoạn SQL này ĐÃ chạy thành công lần trước rồi (không phải lỗi thật) — tính năng TSBĐ đã dùng được, không
cần chạy lại. Bản SQL trên đã thêm dòng `drop policy if exists` ở trước để chạy lại bao nhiêu lần cũng
không còn báo lỗi này nữa.

**Vì sao KHÔNG cần deploy lại Edge Function**: `has_collateral`/`collateral_value` ghi thẳng từ trình
duyệt qua RLS (policy trên), không qua `create-account`. Việc NHẬP EXCEL (`type: 'import'` trong
`create-account`) build object hợp đồng KHÔNG đụng tới 2 cột này (không có trong danh sách cột được ghi)
— nên mỗi lần nhập Excel lại (kể cả nhập đè khách/hợp đồng đã có) **KHÔNG xóa mất dữ liệu TSBĐ đã lưu**,
đúng yêu cầu chỉ được xóa khi tất toán.

**Việc cần bạn làm**: chạy đoạn SQL trên — vào thẳng SQL Editor:
https://supabase.com/dashboard/project/amwiyxhawueqlmnzkdls/sql/new

**Cập nhật (lần 1) — KHÔNG cần chạy thêm SQL cho phần này (SQL bổ sung nằm ở mục 10.48 ngay dưới), KHÔNG
cần deploy lại Edge Function**: theo yêu cầu mới —
1. **Bỏ khóa checkbox TSBĐ**: tích/bỏ tích "Có TSBĐ" giờ tự do, không còn giới hạn "đã lưu thì không cho
   bỏ tích khi còn dư nợ" như bản đầu.
2. **Ô nhập giá trị TSBĐ** tự ngăn cách hàng nghìn bằng dấu chấm lúc gõ (VD `4.000.000`) cho dễ đọc.
3. **"Biến động hàng tháng"/"Tổng hợp tăng giảm"** (trước CHỈ super xem) nay **MỞ CHO MỌI quản trị viên**
   luôn, gộp chung 1 hệ thống chọn tháng với "Dư nợ theo nhóm nợ" — xem mục 10.48 ngay dưới.

### 10.48. "Biến động hàng tháng" + "Tổng hợp tăng giảm" mở cho MỌI quản trị viên, gộp chung chọn tháng với "Dư nợ theo nhóm nợ" (BẮT BUỘC chạy SQL, KHÔNG cần deploy lại Edge Function)

**Đổi quyền xem**: mục 10.46 cho "Biến động hàng tháng"/"Tổng hợp tăng giảm" CHỈ super xem (đọc từ bảng
`monthly_snapshots` RLS super-only) — giờ đổi thành **MỌI quản trị viên đều xem được**, y hệt "Dư nợ theo
nhóm nợ" ở mục 10.47. Bảng `monthly_snapshots` chỉ chứa số TỔNG HỢP toàn quỹ (không có tên/thông tin
khách hàng nào) nên mở rộng an toàn, không lộ thông tin khách hàng ngoài phạm vi nhân viên được gán.

```sql
drop policy if exists "super sees monthly snapshots" on monthly_snapshots;
create policy "any admin sees monthly snapshots" on monthly_snapshots
  for select using ((auth.jwt() ->> 'app_role') = 'admin');
```

**Gộp chung hệ thống chọn tháng**: bỏ hẳn dãy chip "chọn tháng" riêng dưới biểu đồ (dư thừa, trục ngang
biểu đồ đã ghi rõ từng tháng rồi) — giờ **bấm THẲNG vào 1 cặp cột tháng** ở biểu đồ "Biến động hàng
tháng" để chọn xem tháng đó (tô khung mờ + đậm nhãn tháng đang chọn, biểu đồ vẫn luôn vẽ TOÀN BỘ lịch
sử, không thu gọn lại) — chọn xong thì **CẢ "Dư nợ theo nhóm nợ" LẪN "Tổng hợp tăng giảm" đều chuyển
sang đúng tháng đó cùng lúc**, xem trực quan lịch sử dễ nhất. *(Cập nhật sau: "Dư nợ theo nhóm nợ" của
tháng ĐÃ CHỐT trong quá khứ ban đầu KHÔNG bấm vào cột được — nay đã đổi lại, bấm được ở MỌI tháng, hiện
ĐÚNG danh sách của tháng đó (tháng chốt từ nay về sau, xem mục 10.53) hoặc danh sách HIỆN TẠI kèm ghi chú
(tháng chốt trước đó, chưa có dữ liệu chi tiết); "Dự phòng chung/cụ thể phải trích" cũng đã đổi từ "luôn
tính sống" sang chốt theo từng tháng — xem đầy đủ ở mục 10.52/10.53.)*

**LƯU Ý về tháng ĐANG SỐNG (hiện tại, chưa chốt)**: số liệu tháng này tính trực tiếp từ dữ liệu hợp đồng
hiện có — nhân viên (staff) chỉ thấy đúng phạm vi Thôn/Xóm được gán do RLS bảng `contracts` chặn ở tầng
bảng (không đổi gì, giữ nguyên bảo mật khách hàng). **Mọi tháng ĐÃ CHỐT** (đã lưu sẵn trong
`monthly_snapshots` bằng service_role lúc chốt cuối tháng) thì **AI CŨNG THẤY SỐ TOÀN QUỸ NHƯ NHAU**, kể
cả staff — đây là điểm khác biệt duy nhất giữa 2 vai trò trong toàn bộ dashboard này.

**Việc cần bạn làm**: chạy đoạn SQL trên — vào thẳng SQL Editor:
https://supabase.com/dashboard/project/amwiyxhawueqlmnzkdls/sql/new

---

### 10.49. "Lãi phải thu" chỉ tính Nhóm 1 + số liệu theo tháng ra đến đơn vị đồng (BẮT BUỘC deploy lại `send-due-reminders`, KHÔNG cần chạy SQL)

**"Lãi phải thu" đổi thành CHỈ tính Nhóm 1** (trước tính cả Nhóm 1-4) — từ Nhóm 2 trở lên (đã quá hạn
trên 10 ngày) coi như khó thu lãi đúng hạn, không tính vào lãi phải thu nữa. Áp dụng ở CẢ 2 nơi tính:
`js/state.js` (`debtGroupSummary()`, tính lúc xem trực tiếp) VÀ `supabase/functions/send-due-reminders/
index.ts` (`captureMonthlySnapshot()`, tính lúc CHỐT số liệu cuối tháng) — **BẮT BUỘC deploy lại
`send-due-reminders`** để các lần chốt SAU này tính đúng theo quy tắc mới (các tháng ĐÃ chốt trước đó
trong `monthly_snapshots` giữ nguyên số cũ, không tự tính lại).

**Số liệu theo tháng ra đến đơn vị đồng**: bảng "Tổng hợp tăng giảm" (1 tháng đang chọn) và modal "Xem
chi tiết" (nhiều tháng) — cột Dư nợ/Nợ xấu/Lãi phải thu giờ ghi ĐẦY ĐỦ số tiền (VD `44.850.000.000 ₫`)
thay vì rút gọn `44,85 tỷ` như trước. Biểu đồ "Biến động hàng tháng" (trên cột, không phải bảng) vẫn giữ
nguyên đơn vị tỷ đồng rút gọn như cũ — chỉ đủ chỗ cho số rút gọn trên 1 cột nhỏ.

**Xác nhận đã có sẵn — tự động chốt số liệu cuối tháng**: `send-due-reminders` chạy lịch HÀNG NGÀY, tự
kiểm tra đúng ngày cuối cùng mỗi tháng thì tự gọi `captureMonthlySnapshot()` lưu 1 dòng vào
`monthly_snapshots` cho đúng tháng đó — không cần bấm gì. *(Lưu ý ghi lại sau: cơ chế này thực ra MỚI ra
đời cùng ngày 31/08 — đúng ngày cần chốt lần đầu — nên lượt chốt đầu tiên đã bị lỡ; xem mục 10.50 để biết
lý do cụ thể và cách đã sửa để việc này khó lặp lại.)*

**Việc cần bạn làm**: deploy lại Edge Function `send-due-reminders` — Supabase Dashboard → Edge Functions
→ `send-due-reminders` → dán đè toàn bộ nội dung file `supabase/functions/send-due-reminders/index.ts`
mới nhất trong repo này → Deploy. KHÔNG cần chạy SQL.

---

### 10.50. Chốt bù DUY NHẤT tháng 08 (tại sao tháng 08 không được lưu) — vẫn 100% tự động, KHÔNG có nút bấm tay (BẮT BUỘC deploy lại `send-due-reminders`, KHÔNG cần chạy SQL)

**Vì sao tháng 08 không được lưu lại**: toàn bộ tính năng "dashboard Tổng quan" (bảng `monthly_snapshots`
+ cơ chế tự chốt cuối tháng) mới được xây dựng và giao cho bạn **ĐÚNG vào ngày 31/08** — trùng ngay ngày
cần tự chốt lần đầu tiên. Cơ chế tự chốt chạy dựa vào lịch cron hàng ngày (8h sáng giờ VN, xem mục 9.3) —
rất có thể lượt cron chạy sáng 31/08 đã diễn ra TRƯỚC KHI kịp deploy code mới lên Supabase, nên lượt chạy
đó vẫn dùng bản Edge Function CŨ (chưa có đoạn tự lưu số liệu) — không có gì được ghi. Điều kiện tự chốt
chỉ kiểm tra "đúng ngày cuối tháng" — **duy nhất 1 ngày trong cả tháng** — lỡ đúng ngày đó thì mất, không
tự bù. Cơ chế tự chốt cuối tháng cho các tháng SAU NÀY (09, 10, 11...) **giữ nguyên như cũ, không đổi gì**
— vẫn 100% tự động, không cần thao tác gì.

**Chỉ chốt bù đúng tháng 08** (không phải cơ chế tổng quát dò mọi tháng thiếu) — các tháng lịch sử trước
đó bạn sẽ tự nạp qua tính năng nạp Excel riêng sau này, không cần app tự đoán. Đoạn code chốt bù này chỉ
nhắm đúng `year_month = '2026-08'`, tự kiểm tra đã có dòng đó chưa trước khi chốt (vô hại nếu chạy lại
nhiều lần) — vẫn hoàn toàn tự động (chạy ở lượt cron hàng ngày kế tiếp sau khi deploy, không cần bấm gì).

**Về độ chính xác của tháng 08**: cách tính "Dư nợ theo nhóm nợ" cần dữ liệu hợp đồng TẠI ĐÚNG ngày 31/08,
nhưng hệ thống không lưu "ảnh chụp" hợp đồng theo từng ngày trong quá khứ, chỉ có dữ liệu HIỆN TẠI. Nếu từ
31/08 tới lúc deploy đã có phát sinh thu tiền/tất toán/giải ngân mới, số liệu tháng 08 chốt bù có thể lệch
so với đúng ngày 31/08 thật.

**Việc cần bạn làm**: deploy lại Edge Function `send-due-reminders` — Supabase Dashboard → Edge Functions
→ `send-due-reminders` → dán đè toàn bộ nội dung file `supabase/functions/send-due-reminders/index.ts`
mới nhất trong repo này → Deploy. KHÔNG cần chạy SQL. Deploy xong, lượt cron tự động kế tiếp (8h sáng giờ
VN hôm sau) sẽ tự chốt tháng 08 — không cần bấm gì.

---

### 10.51. Nút "Nạp dữ liệu cũ" — nạp file Excel của 1 tháng đã qua để xem lại lịch sử (BẮT BUỘC deploy lại `create-account`, KHÔNG cần chạy SQL)

**Vì sao có nút này**: `monthly_snapshots` chỉ bắt đầu có dữ liệu từ tháng tính năng ra đời (08/2026) —
những tháng TRƯỚC đó (VD cuối năm 2025, để so "tăng trưởng so với đầu năm") không tự có được vì dữ liệu đó
thực sự không còn tồn tại trong `contracts` (mỗi lần nhập Excel mới GHI ĐÈ số liệu cũ, không giữ lịch
sử). Nút "Nạp dữ liệu cũ" cho phép tự bù các tháng lịch sử đó — tải lên đúng file "Sao kê hợp đồng tín
dụng" tại 1 THỜI ĐIỂM ĐÃ QUA (file có dòng "Đến ngày DD/MM/YYYY" ở đầu, giống hệt mẫu Excel nhập hợp đồng
bình thường) — đọc trực tiếp trong trình duyệt, tính TỔNG (dư nợ theo nhóm/nợ xấu/lãi phải thu, dùng
ĐÚNG hàm `debtGroupSummary()` như mọi chỗ khác) rồi lưu 1 dòng lịch sử cho đúng tháng đó.

**Đặt TÁCH RIÊNG hẳn khỏi nút "Nhập dữ liệu từ Excel"** ở trang Khách hàng & Hợp đồng — nút đó coi file là
danh sách hợp đồng ĐANG SỐNG đầy đủ (ghi đè/xóa hợp đồng không còn trong file). Nút "Nạp dữ liệu cũ" ở
Tổng quan (cạnh "Xem lại tháng", chỉ tài khoản toàn quyền thấy) **KHÔNG đụng gì tới bảng `contracts`** —
chỉ tính tổng rồi lưu vào `monthly_snapshots`, có thể tải lên nhiều tháng khác nhau lần lượt (mỗi tháng 1
file, mỗi file 1 dòng "Đến ngày" khác nhau) mà không ảnh hưởng gì tới dữ liệu khách hàng/hợp đồng thật.

**Luồng**: chọn file → đọc + tính tổng ngay trong trình duyệt → hiện **bản xem trước** (tháng, ngày chốt,
số hợp đồng, dư nợ/nợ xấu/lãi phải thu từng nhóm, cảnh báo nếu tháng đó đã có sẵn số liệu) → bấm "Xác nhận
lưu" mới thật sự ghi vào `monthly_snapshots` (upsert theo year_month — nạp lại đúng tháng đã có sẽ GHI ĐÈ,
đúng ý để sửa nếu nạp nhầm). Server (`create-account`, type `import-historical-snapshot`, CHỈ super) chỉ
kiểm tra số liệu hợp lệ rồi ghi thẳng — không tự tính lại được vì không có "danh sách hợp đồng lúc đó" nào
lưu ở server để đối chiếu, nguồn sự thật DUY NHẤT là file Excel người dùng tự tải lên.

**Việc cần bạn làm**: deploy lại Edge Function `create-account` — Supabase Dashboard → Edge Functions →
`create-account` → dán đè toàn bộ nội dung file `supabase/functions/create-account/index.ts` mới nhất
trong repo này → Deploy. KHÔNG cần chạy SQL (bảng `monthly_snapshots` đã có đủ cột từ mục 10.46).

---

### 10.52. "Dự phòng phải trích" tự cập nhật ngay khi dư nợ đổi + lưu lại theo từng tháng (BẮT BUỘC chạy SQL + deploy lại CẢ 2 Edge Function)

**"Tự động cập nhật ngay khi tải file Excel có dư nợ thay đổi"**: đã đúng như vậy từ trước (không phải lỗi
cần sửa) — "Dự phòng phải trích" ở tháng ĐANG SỐNG luôn tính lại NGAY từ dữ liệu hợp đồng mới nhất mỗi lần
trang vẽ lại, mà trang TỰ vẽ lại ngay sau khi tải file Excel xong (không cần thoát ra vào lại/bấm gì
thêm). Xác nhận lại để bạn yên tâm — không có gì phải sửa ở phần này.

**"Lưu lại theo từng tháng"**: đây là phần MỚI — trước đây "Dự phòng phải trích" LUÔN tính SỐNG theo TSBĐ
+ dư nợ NGAY BÂY GIỜ, kể cả khi đang xem lại 1 tháng đã qua (không khớp đúng dư nợ của tháng đó, chỉ là số
của HÔM NAY hiện dưới nhãn tháng khác). Giờ Dự phòng được CHỐT CÙNG LÚC với Dư nợ/Nợ xấu/Lãi phải thu mỗi
tháng (`captureMonthlySnapshot()`) — xem lại 1 tháng đã chốt sẽ thấy ĐÚNG Dự phòng của tháng đó, không đổi
theo TSBĐ/dư nợ hiện tại nữa; CHỈ tháng đang sống mới tiếp tục tự tính lại theo thời gian thực như trước.

**Giới hạn thật**: TSBĐ chưa từng được lưu lại lịch sử (chỉ là 1 thuộc tính "hiện tại" trên hợp đồng, sửa
là mất bản cũ) — nên Dự phòng chỉ CHÍNH XÁC cho các tháng chốt TỪ NAY VỀ SAU. Các tháng chốt bù/nạp qua
"Nạp dữ liệu cũ" (mục 10.50/10.51, mẫu Excel đó không có cột TSBĐ) sẽ hiện "— chưa có dữ liệu" ở 2 dòng
Dự phòng thay vì một con số sai — trung thực còn hơn ghi liều 1 số không đúng.

```sql
alter table monthly_snapshots add column if not exists general_provision numeric;
alter table monthly_snapshots add column if not exists specific_provision numeric;
```

**Việc cần bạn làm**:
1. Chạy đoạn SQL trên — vào thẳng SQL Editor:
   https://supabase.com/dashboard/project/amwiyxhawueqlmnzkdls/sql/new
2. Deploy lại **CẢ 2** Edge Function — Supabase Dashboard → Edge Functions → chọn từng cái → dán đè toàn
   bộ nội dung file mới nhất trong repo → Deploy:
   - `send-due-reminders` (`supabase/functions/send-due-reminders/index.ts`)
   - `create-account` (`supabase/functions/create-account/index.ts`)

---

### 10.53. Xem lại ĐÚNG danh sách hợp đồng từng nhóm nợ của tháng đã chốt (BẮT BUỘC chạy SQL + deploy lại CẢ 2 Edge Function)

**Trước đây**: bấm vào cột nhóm nợ ở 1 tháng đã chốt trong quá khứ chỉ hiện được danh sách hợp đồng HIỆN
TẠI (kèm cảnh báo) — vì `monthly_snapshots` chỉ lưu TỔNG theo nhóm, không lưu chi tiết từng hợp đồng nào.

**Giờ**: mỗi lần chốt tháng (tự động, bấm tay, LẪN "Nạp dữ liệu cũ") lưu kèm luôn danh sách hợp đồng của
TỪNG NHÓM NỢ tại đúng tháng đó (tên, địa chỉ, dư nợ, số ngày quá hạn, TSBĐ nếu có) vào cột mới
`contracts_detail`. Bấm vào cột nhóm nợ ở 1 tháng ĐÃ CÓ dữ liệu này sẽ hiện ĐÚNG danh sách của tháng đó
(đông cứng, không đổi theo dữ liệu hiện tại nữa) — chỉ xem, không click mở hồ sơ khách hàng/sửa TSBĐ được
(đây là ảnh chụp lúc chốt, không phải hợp đồng sống). Các tháng chốt TRƯỚC khi có tính năng này (VD tháng
08 chốt bù, mục 10.50) sẽ không có `contracts_detail` — vẫn hiện danh sách HIỆN TẠI kèm cảnh báo như cũ,
không tự bịa ra dữ liệu không có.

```sql
alter table monthly_snapshots add column if not exists contracts_detail jsonb;
```

**Việc cần bạn làm**:
1. Chạy đoạn SQL trên — vào thẳng SQL Editor:
   https://supabase.com/dashboard/project/amwiyxhawueqlmnzkdls/sql/new
2. Deploy lại **CẢ 2** Edge Function — Supabase Dashboard → Edge Functions → chọn từng cái → dán đè toàn
   bộ nội dung file mới nhất trong repo → Deploy:
   - `send-due-reminders` (`supabase/functions/send-due-reminders/index.ts`)
   - `create-account` (`supabase/functions/create-account/index.ts`)

---

### 10.54. "Nạp dữ liệu cũ" giờ tính kèm Dự phòng, xem lại được lịch sử (BẮT BUỘC deploy lại `create-account`, KHÔNG cần chạy SQL)

**Trước đây**: "Nạp dữ liệu cũ" chỉ tính Dư nợ/Nợ xấu/Lãi phải thu — bỏ trống Dự phòng chung/cụ thể (mẫu
Excel "Sao kê hợp đồng tín dụng" không có cột TSBĐ, tưởng không tính được).

**Giờ**: Dự phòng CHUNG không cần TSBĐ (chỉ cần dư nợ + nhóm nợ) nên luôn tính được. Dự phòng CỤ THỂ cần
TSBĐ để khấu trừ — mẫu này không có, nên tính coi như **CHƯA khách nào có TSBĐ** (giả định AN TOÀN: trích
ĐỦ, không trích THIẾU — nếu thực tế có TSBĐ thì số trích lập đúng ra sẽ THẤP hơn số này). Bản xem trước
lúc nạp file ghi rõ giả định này. Từ nay các tháng nạp qua "Nạp dữ liệu cũ" đều xem lại được đầy đủ 2
dòng Dự phòng như tháng đang sống, không còn "— chưa có dữ liệu" nữa.

**Việc cần bạn làm**: deploy lại Edge Function `create-account` — Supabase Dashboard → Edge Functions →
`create-account` → dán đè toàn bộ nội dung file `supabase/functions/create-account/index.ts` mới nhất
trong repo này → Deploy. KHÔNG cần chạy SQL (đã có đủ cột từ mục 10.52). Các tháng đã nạp trước đó (chưa
có Dự phòng) tải file lên lại là được — ghi đè lại đúng dòng đó, tính kèm luôn Dự phòng.

---

### 10.55. Tự chốt số liệu tháng đổi giờ sang 00h ngày 01 đầu tháng (BẮT BUỘC deploy lại `send-due-reminders` + chạy SQL thêm 1 Cron Job mới)

**Trước đây**: tự chốt số liệu dashboard "Tổng quan" (mục 10.46) chạy chung với lượt cron nhắc lãi hàng
ngày, tức là **8h sáng giờ VN ngày CUỐI CÙNG** của tháng. Nếu khách nộp tiền/tất toán/giải ngân sau 8h
sáng hôm đó (còn cả 1 ngày nữa mới hết tháng), phần phát sinh đó bị lỡ mất, không có trong số liệu tháng
đã chốt.

**Giờ**: tách riêng việc chốt tháng ra khỏi lượt cron nhắc lãi (không đổi gì lượt 8h sáng — vẫn nhắc lãi
như cũ). Thêm 1 Cron Job MỚI, chạy vào đúng **00h (nửa đêm) giờ Việt Nam mỗi ngày** — tức đúng lúc vừa
"bước qua" ngày mới. Nội bộ code tự nhận biết đúng lúc nào vừa "bước qua ngày 01 đầu tháng" thì mới thật
sự chốt (mọi lượt chạy khác trong tháng không làm gì) — nhờ vậy số liệu tháng chốt luôn trọn vẹn hết
NGÀY CUỐI CÙNG của tháng đó (không bị lỡ giao dịch phát sinh buổi chiều/tối như trước).

**Việc cần bạn làm** (2 bước):

1. Deploy lại Edge Function `send-due-reminders` — Supabase Dashboard → Edge Functions →
   `send-due-reminders` → dán đè toàn bộ nội dung file `supabase/functions/send-due-reminders/index.ts`
   mới nhất trong repo này → Deploy.

2. Chạy thêm SQL sau để tạo 1 Cron Job MỚI (Cron Job cũ `send-due-reminders-daily` ở mục 9.3 **giữ
   nguyên, không cần sửa/xoá gì**) — mở SQL Editor:
   https://supabase.com/dashboard/project/amwiyxhawueqlmnzkdls/sql/new

```sql
select cron.schedule(
  'send-due-reminders-monthly-close',
  '0 17 * * *', -- 17h UTC = 0h (nửa đêm) giờ Việt Nam mỗi ngày
  $$
  select net.http_post(
    url := 'https://amwiyxhawueqlmnzkdls.supabase.co/functions/v1/send-due-reminders?purpose=monthly-close',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-cron-secret', '<CRON_SECRET_giống_hệt_secret_đã_đặt_ở_mục_9.3>'
    )
  );
  $$
);
```

Thay `<CRON_SECRET_...>` bằng đúng giá trị `CRON_SECRET` đã đặt ở Edge Functions → Secrets (mục 9.3,
GIỐNG HỆT secret đang dùng cho Cron Job cũ). Chạy xong, mỗi đêm hệ thống sẽ tự kiểm tra — chỉ đúng đêm
giao sang ngày 01 đầu tháng mới thật sự chốt số liệu tháng vừa qua, các đêm khác chạy xong không làm gì
cả (vô hại).

### 10.56. Người thừa kế/đồng vay (cột D file số 1) + Zalo "chưa đăng ký" (BẮT BUỘC chạy SQL + deploy lại CẢ 2 Edge Function)

- **Người thừa kế/đồng vay**: cột D của file số 1 được lưu vào cột mới `contracts.heir_name`. Tiêu đề chi tiết hợp đồng
  (trang Khách hàng & Hợp đồng) hiện `Hợp đồng 455/26 - PHẠM THỊ TÀI và NGUYỄN DUY HUY`; cột D trống (hoặc chỉ có số/ký
  hiệu, hoặc trùng tên khách) thì chỉ hiện `Hợp đồng 455/26 - PHẠM THỊ TÀI` như cũ. Hợp đồng cũ chỉ có người thừa kế sau khi
  tải lại file số 1. **Chạy SQL TRƯỚC khi deploy `create-account`** (file `supabase/migrations/20261020_contract_heir_name.sql`):
  `alter table public.contracts add column if not exists heir_name text;`
- **Zalo "Số điện thoại này chưa đăng ký Zalo"**: khi Zalo báo `Zalo account not existed` (hoặc mã -118) khi gửi tay/gửi tự
  động, hệ thống ghi lỗi tiếng Việt này vào "Quản lý gửi tin" và tự bỏ khách khỏi Danh sách OA + mọi lựa chọn gửi tự động.
  Deploy lại `create-account` và `send-due-reminders`.
- **Nút về đầu trang** trên trang Khách hàng & Hợp đồng (chỉ giao diện, không cần deploy gì).

### 10.57. Xem trước khi nhập file, lịch sử các lần nhập và quay lại bản trước (BẮT BUỘC chạy SQL + deploy lại `create-account`)

- Trước khi nhập (file số 1, file số 2, dán tay), app hiện **bản xem trước cụ thể**: hợp đồng mới (số HĐ, tên khách), hợp đồng
  thay đổi (từng trường: cũ → mới), hợp đồng sẽ bị xóa (kèm tên khách + lý do: dư nợ về 0 / không còn trong file), khách
  hàng mới / đổi thông tin / bị dọn, dòng bị bỏ qua. Bấm **Xác nhận nhập** mới ghi thật. Xem trước dùng type riêng
  `import-preview` / `import-supplement-preview` — KHÔNG ghi gì vào database.
- Mỗi lần nhập thật ghi 1 dòng vào bảng mới `import_history` (người nhập, tên file, số liệu, danh sách cụ thể, dữ liệu cũ).
  Nút **Lịch sử nhập** trong cửa sổ "Nhập dữ liệu từ Excel" xem lại các lần nhập và **Quay lại bản trước**
  (giữ 30 lần gần nhất). Quay lại tạo lại hợp đồng/khách đã xóa, trả giá trị đã đổi về như cũ, xóa hợp đồng/khách do lần nhập
  đó tạo ra, nối lại "Gửi tin tự động"/Danh sách OA/nhật ký gửi tin. Chỉ quay lại được **lần nhập mới nhất chưa quay lại**
  (đúng thứ tự từ mới đến cũ) và mỗi lần chỉ quay lại 1 lần. Giữa chừng lỗi thì không đánh dấu hoàn tất, bấm lại lần nữa là an toàn.
- **Chỉ tài khoản toàn quyền** thấy và dùng được (giao diện + Edge Function chặn `SUPER_ONLY_TYPES`; bảng không cấp quyền cho
  anon/authenticated). Mật khẩu tạm của tài khoản mới tạo **không** được lưu vào lịch sử.
- Chạy SQL `supabase/migrations/20261021_import_history.sql` TRƯỚC khi deploy lại `create-account`. Chưa có bảng thì nhập thật
  bị từ chối trước khi ghi gì (xem trước vẫn dùng được).

### 10.58. Quản lý gửi tin 1 tháng, Nhật ký ghi thiết bị đăng nhập (deploy lại `create-account`; phần còn lại chỉ giao diện)

- **Quản lý gửi tin** (Quản lý OA) chỉ hiển thị các lần gửi trong **1 tháng gần nhất** (tải tối đa 1.000 lần gửi của 31 ngày qua).
- **Nhật ký**: dòng đăng nhập của quản trị viên/nhân viên ghi thêm `bằng máy tính / điện thoại / máy tính bảng` (trình duyệt gửi
  `device` lúc đăng nhập, Edge Function `create-account` ghi vào mô tả). Bản `create-account` cũ vẫn chạy, chỉ chưa ghi thiết bị.
- **Tổng quan** (điện thoại): khung "Kỳ báo cáo tháng" rộng bằng các khung bên dưới.

### 10.59. Tổng quan: chọn kỳ báo cáo thì MỌI số liệu đổi theo tháng đó (deploy lại `create-account` + `send-due-reminders`)

- Chọn tháng ở "Kỳ báo cáo tháng" (hoặc bấm cột biểu đồ) thì **Tổng dư nợ, số khách hàng, số hợp đồng, nợ xấu, Cần chú ý**
  (Hợp đồng quá hạn, Gần đến hạn), nhóm nợ, dự phòng, biểu đồ, tổng hợp tăng giảm đều là số của đúng tháng đó. Tháng dương lịch hiện
  tại luôn tính sống. Thanh "Kỳ báo cáo tháng" **dính ngay dưới tiêu đề** khi cuộn trang.
- Bản chốt tháng (`monthly_snapshots.contracts_detail`) lưu thêm cho từng hợp đồng `attention` (`qua_han` / `gan_den_han` / `null`),
  `attentionDays`, `attentionAmount` — tính Y HỆT `contractAttentionInfo()` trong `js/state.js` (xét cả "Kỳ tới" của phân kỳ, ngưỡng
  gần đến hạn rộng 45 ngày; ô thống kê chỉ đếm trong 15 ngày như tháng sống). Ghi bởi `captureMonthlySnapshot()` (send-due-reminders,
  tự động cuối tháng), type `capture-monthly-snapshot` (create-account, bấm tay) và "Nạp dữ liệu cũ" (trình duyệt tự tính, chỉ cần
  tải lại giao diện). **Không cần SQL** (cột jsonb sẵn có).
- Tháng chốt TRƯỚC khi có 3 trường này: "Hợp đồng quá hạn" vẫn suy ra được từ `daysOverdue`, còn "Gần đến hạn" hiện "—" (không tính
  lại được vì chưa lưu ngày đến hạn). Muốn có đủ cho tháng cũ: chốt lại tháng hiện tại hoặc "Nạp dữ liệu cũ" lại file của tháng đó.
- Bản `create-account`/`send-due-reminders` cũ vẫn chạy bình thường, chỉ chưa lưu các trường mới.
- **Sửa nhóm nợ cho khớp**: Nhóm 1 = quá hạn **dưới 10 ngày**, Nhóm 2 = từ đúng 10 đến 90 ngày (trước đây 2 Edge Function xếp quá hạn
  đúng 10 ngày vào Nhóm 1 còn trang web xếp vào Nhóm 2). Bản chốt các tháng ĐÃ lưu giữ nguyên số cũ; chỉ lần chốt sau mới tính theo quy tắc mới.

### 10.60. Gửi tự động: mỗi khách chỉ MỘT người được thêm; Danh sách OA + số tổng hiện của tất cả mọi người (BẮT BUỘC deploy lại `create-account`, KHÔNG cần chạy SQL)

- **Mỗi khách hàng chỉ một người được thêm vào gửi tự động** (kể cả quản trị toàn quyền). Trước đây chỉ chặn trùng *hợp đồng* nên người khác vẫn thêm được
  hợp đồng khác của cùng khách. Nay `add-zalo-auto-send` từ chối nếu khách đã có hợp đồng do **người khác** thêm, kèm tên người đã thêm; cùng một người thì thêm
  tiếp được các hợp đồng khác của khách đó. Muốn đổi người phụ trách: người đang giữ bỏ hết lựa chọn của khách, người kia mới thêm được.
- **Action mới `list-zalo-auto-overview`** (cần quyền quản lý OA hoặc super): trả về mọi lựa chọn (khách, hợp đồng, mục, người đã thêm) — KHÔNG trả ngày gửi/định kỳ riêng.
  Trang Quản lý OA dùng để: hiện nhãn "Báo lãi tự động / Ngày cụ thể" ở Danh sách OA cho mọi khách đã có BẤT KỲ AI thêm; số "Tự động" ở đầu trang là tổng của tất cả nhân viên
  (ai có quyền quản lý OA cũng thấy cùng một số); cửa sổ "Thêm hợp đồng" ẩn các khách đã do người khác thêm (gõ tìm thì hiện mờ kèm tên người đã thêm).
- Chính sách RLS của bảng `zalo_auto_send_list` GIỮ NGUYÊN (mỗi người chỉ đọc trực tiếp được lựa chọn của mình); tab "Gửi tự động" vẫn chỉ liệt kê lựa chọn của chính người xem.
- Chưa deploy bản mới: app vẫn chạy, chỉ thấy nhãn/số của riêng mình (ô số ghi "của bạn") và việc thêm trùng khách vẫn chưa bị chặn.

### 10.61. Gửi tự động: mỗi người chỉ thấy danh sách của mình (kể cả quản trị); ô "Tự động" là tổng cả nhóm, chỉ quản trị bấm xem từng người (KHÔNG cần deploy hay SQL thêm)

- Tab **Gửi tự động** chỉ liệt kê lựa chọn của CHÍNH người đang xem — quản trị toàn quyền cũng vậy (máy chủ vẫn cho super đọc được dòng của mọi người, nhưng app chỉ hiện phần của mình).
  Người này thêm khách vào gửi tự động thì KHÔNG hiện sang danh sách của người kia, và ngược lại. Khung "Báo lãi tự động hàng tháng" / "Gửi theo ngày cụ thể" không hiện số "N hợp đồng" ở tiêu đề.
- Ô **Tự động** ở đầu trang = tổng số hợp đồng đang gửi tự động của TẤT CẢ mọi người (ví dụ 64), ai có quyền quản lý OA cũng thấy cùng số (nhân viên cần đã deploy bản
  `create-account` của mục 10.60 mới thấy được phần của người khác). Tổng không lọc theo khách nằm trong địa bàn của nhân viên.
  **Chỉ quản trị toàn quyền (super) bấm được vào ô này** để xem từng người bao nhiêu hợp đồng (ví dụ quản trị viên 63, Ba 1); nhân viên chỉ thấy con số tổng, ô không bấm được.
- Thêm hợp đồng vào gửi tự động chạy nhanh hơn: sau khi máy chủ báo xong, app chỉ đọc đúng dòng vừa tạo (1 truy vấn) rồi vá vào bộ nhớ, không tải lại cả 10 bảng dữ liệu phiên như trước; dòng đang thêm mờ đi và ghi "Đang thêm…". Không cần deploy thêm.
- **Tăng tốc thêm lần 2 (deploy lại `create-account`, KHÔNG cần SQL):** màn hình phản hồi NGAY khi bấm (dòng thành "✓ Đã thêm", gọn khỏi danh sách sau ~0,5 giây, việc gửi lên máy chủ chạy ngầm; bị từ chối thì trả dòng lại + báo lỗi). Máy chủ `add-zalo-auto-send`: lấy người gọi và hợp đồng (kèm khách, 1 truy vấn nhúng) cùng lúc, kiểm tra trùng người và khách đã có trong Danh sách OA cùng lúc, chỉ thêm khách vào Danh sách OA khi chưa có, ghi nhật ký chạy nền (EdgeRuntime.waitUntil) — từ 7 truy vấn nối đuôi còn khoảng 4 bước.
- Danh sách gửi tự động sắp theo thời điểm thêm: hợp đồng mới thêm hiện ĐẦU TIÊN (cả trang chính lẫn cửa sổ "Xem thêm"). Thùng rác màu đỏ, bấm thì hỏi xác nhận trước khi bỏ.
- Danh sách OA: nhãn "Báo lãi tự động / Ngày cụ thể" nằm ngay sau tên khách (hết chỗ trên điện thoại thì xuống dòng ngay dưới tên), dòng dưới chỉ còn địa chỉ.

### 10.62. Tải lại trang không còn mất danh sách; vào mục Quản trị nhanh hơn (chỉ sửa giao diện, KHÔNG cần deploy hay SQL)

- **Lỗi mất danh sách khi tải lại** (Danh sách OA ghi "0 khách hàng" dù ô trên cùng vẫn ghi 165): khi một lượt tải dữ liệu từ máy chủ BỊ LỖI (hết thời gian chờ, rớt mạng thoáng qua),
  app trước đây coi như "bảng trống" → xóa sạch danh sách khách/hợp đồng đang có và lưu luôn bản trống vào máy, nên tải lại vẫn trống cho tới khi một lượt tải sau thành công.
  Nay lượt tải lỗi thì **giữ nguyên dữ liệu đang có** (cả với khách hàng đăng nhập — không bị đăng xuất nhầm), tự **thử lại** sau 3/6/9 giây; đăng nhập cũng tự thử lại tối đa 3 lần.
- **Mở/tải lại trang là tự làm mới dữ liệu ngay** (trước đây phải bấm menu mới cập nhật). Bấm menu liên tục: mỗi lúc chỉ chạy **một** lượt tải, và bỏ qua nếu vừa tải đủ dưới 15 giây
  (đổi quyền ở máy khác vẫn thấy ở lần bấm menu sau đó). Số liệu chốt các tháng (phần nặng nhất, ít đổi) chỉ tải lại mỗi ~10 phút thay vì mọi lượt.
- **Mục "Quản trị" (cân đối kế toán) tải lâu:** mỗi lần dữ liệu phiên làm mới xong, trang bị vẽ lại và **bỏ lượt tải bảng cân đối đang chạy dở để tải lại từ đầu** (và tính lại dự phòng
  mỗi lần). Nay chỉ một lượt tải duy nhất, vẽ lại khi có dữ liệu mới thì dùng số liệu đã có.
- Kiểm tra bằng máy chủ giả (`scratchpad/uitest/reload_test.cjs`): bản cũ tái hiện đúng lỗi (khách 3 → 0, 5 lần chuyển trang = 5 lượt tải, bảng cân đối tải 2 lần), bản mới đều đạt.

### 10.63. Chuyển menu mượt hơn: trang Khách hàng vẽ dần, tab Tư vấn không tải lại mỗi lần (chỉ sửa giao diện, KHÔNG đổi công thức, KHÔNG cần deploy hay SQL)

- **Trang Khách hàng & Hợp đồng** trước đây dựng một lúc toàn bộ danh sách (~900 khách ≈ 30.000 phần tử trang) nên vào trang rất nặng (đo giả lập điện thoại: ~3 giây). Nay: vào trang chỉ vẽ ngay 30 khách đầu, phần còn lại thêm dần từng đợt phía dưới
  (~0,5 giây); khối khách nằm xa màn hình được trình duyệt bỏ qua việc tính bố cục (`content-visibility: auto` trong `css/styles.css`, có chiều cao ước lượng theo số hợp đồng để thanh cuộn không nhảy).
  Giao diện giữ NGUYÊN (đã so từng điểm ảnh bản cũ/bản mới ở điện thoại, máy tính, cuộn ngang: khác biệt tối đa 2/255 ở viền bo tròn). Đang cuộn giữa danh sách mà vẽ lại (đổi lọc/có dữ liệu mới) thì vẽ đủ ngay để vị trí cuộn không nhảy.
  Nút ↓ "xuống cuối" vẽ nốt phần còn lại rồi cuộn tới đúng đáy. Mỗi nút trong danh sách không còn gắn bộ lắng nghe riêng (dùng 1 bộ chung) — bấm khách/hợp đồng/Gửi OA vẫn như cũ, cả ở cửa sổ cảnh báo ở Tổng quan.
- **Ghi bộ nhớ máy gộp lại:** mỗi lần dữ liệu cập nhật app ghi cả kho dữ liệu (vài MB) vào máy ngay lập tức (~100 ms trở lên trên điện thoại, chặn giao diện). Nay nhiều lần cập nhật liên tiếp chỉ ghi 1 lần sau ~0,4 giây và ghi ngay khi rời/ẩn trang.
- **Làm mới dữ liệu mà không có gì mới thì không vẽ lại trang** (so dấu vân tay dữ liệu trước/sau) — trước đây lần nào làm mới xong trang Khách hàng cũng bị vẽ lại toàn bộ.
- **Tab "Tư vấn" (chat) không tải lại mỗi lần vào:** hiện ngay danh sách hội thoại đã có (không "Đang tải..."), chỉ tải lại ngầm khi đã cũ hơn 20 giây hoặc vừa đóng một khung chat; làm mới dữ liệu phiên khi đang ở tab này không còn kéo theo tải lại; danh sách chỉ lấy các cột cần dùng.
- Kiểm tra: `scratchpad/uitest/perf_big.cjs` (đo thời gian vào trang với dữ liệu lớn, `THROTTLE=4` giả lập điện thoại), `pix_cmp.cjs` + `pix_diff.cjs` (so ảnh), `perf_func_test.cjs`, `ov_ledger_test.cjs`.

### 10.64. Tạo User: bỏ dòng giải thích CCCD, thêm dòng lưu ý đỏ; tạo quản trị viên có sẵn ô "Quản lý OA" (KHÔNG bắt buộc deploy, KHÔNG cần SQL)

- Màn **Tạo User** (loại "Use (khách hàng)"): bỏ dòng "Không cần nhập họ tên/SĐT/địa chỉ — nhập file Excel có CCCD này thì User sẽ tự động đồng bộ…", thay bằng dòng lưu ý màu đỏ **"Lưu ý: nhập chính xác số căn cước (CCCD) của khách hàng."**
- Màn **Tạo User** (loại "Quản trị viên", vai trò "Chỉ xem"): thêm ô **"Cho phép quản lý gửi tin Zalo OA"** (giữa "Cho phép quản lý User" và "Cho phép xem mục Quản trị") — trước đây chỉ bật được sau khi tạo, ở màn sửa quyền.
- App gửi cờ `canManageZaloOA` ngay lúc tạo; `create-account` bản mới ghi `can_manage_zalo_oa` vào dòng `admins` lúc tạo. **Chưa deploy lại cũng dùng được**: nếu máy chủ bản cũ bỏ qua cờ,
  app tự gọi lệnh `update-staff-permissions` sẵn có ngay sau khi tạo để đặt đúng quyền. Kiểm tra: `scratchpad/uitest/createuser_test.cjs` (cả máy chủ mới lẫn cũ).

### 10.65. Nhân viên chỉ được cấp vài Xóm: bộ lọc + thêm gửi tự động chỉ hiện đúng địa bàn được cấp (chỉ sửa giao diện, KHÔNG cần deploy hay SQL)

- Nhân viên có quyền quản lý OA nhưng chỉ được cấp một số Xóm (VD 3 Xóm của thôn Bình Bắc): **mọi ô chọn Thôn/Xóm trong bộ lọc** (Danh sách OA, "Xem thêm" của Gửi tự động, cửa sổ Thêm vào OA, cửa sổ Thêm hợp đồng vào gửi tự động, bộ lọc trang Khách hàng & Hợp đồng) chỉ liệt kê
  đúng phần được cấp: Thôn = Thôn được cấp trọn + Thôn chứa từng Xóm được cấp (đã cấp Xóm thì Thôn đó mặc nhiên có trong bộ lọc); Xóm = mọi Xóm của Thôn cấp trọn + từng Xóm được cấp riêng, theo Thôn đang chọn. Không còn hiện cả Thôn/Xóm ngoài phạm vi (trước đây hiện toàn bộ, và bộ lọc Thôn trang Khách hàng
  để trống với nhân viên chỉ được cấp theo Xóm). Quản trị toàn quyền không đổi (thấy hết).
- **Thêm hợp đồng vào gửi tự động** chỉ liệt kê khách thuộc địa bàn được cấp (Danh sách OA vẫn liệt kê toàn bộ như mục 10.11 — máy chủ vốn đã từ chối thêm khách ngoài địa bàn, nay giao diện cũng không cho chọn nữa). Chọn Xóm mà chưa chọn Thôn thì không lẫn Xóm trùng tên ở Thôn khác.
- Hàm mới ở `js/state.js`: `isCustomerInTerritory`, `territoryThonList`, `territoryXomList`. Kiểm tra: `scratchpad/uitest/territory_test.cjs` (bản cũ tái hiện đúng lỗi, bản mới đạt).

### 10.66. Trang Khách hàng: khung nổi khối, khe giữa hai khách có viền + bóng, nút Gửi OA nền trắng; sửa chữ hàng tab Quản lý OA (chỉ giao diện, KHÔNG cần deploy hay SQL)

- **Khung danh sách khách hàng** (`.customer-ledger-wrap.is-framed`): viền xanh đậm 1,5px, bo góc lớn, đổ bóng hai lớp ngắn + vạch sáng mép trên để nổi lên như một tảng; **khe giữa hai khách giữ rộng 8px** nhưng có viền đậm hai mép và bóng đổ xuống từ cả hai phía (vẽ bằng `::before` của khối khách). Chỉ trang Khách hàng; hai danh sách ở Tổng quan không đổi.
- **Vạch dọc** ngăn giữa số tiền và nút Gửi OA (chỉ khi tài khoản có nút Gửi OA). Bảng trên máy tính hẹp từ 1120px xuống 1040px để laptop 1366px thấy đủ cột Gửi OA không phải kéo ngang.
- **Nút Gửi OA** nền trắng, biểu tượng máy bay giấy + chữ xanh ngọc, viền xanh dịu, bóng nhẹ; chưa gửi được thì xám nhạt.
- **Hàng tab Quản lý OA**: khai báo `font: 700 11.5px/1 inherit` sai cú pháp (từ khóa `inherit` không được dùng trong `font` rút gọn) nên trình duyệt bỏ cả dòng, chữ tab rơi về mặc định (mảnh, 13px). Nay khai báo đúng: font Inter, tab đang chọn 700, các tab khác 600.
  Còn 5 chỗ khác ở Quản lý OA mắc cùng lỗi cú pháp (`.oa-ban-go`, `.oa-flt`, `.oa-sadd`, `.oa-more`, `.oa-cfg-row select/input`) — chưa sửa, chờ duyệt kiểu chữ.

### 10.67. Quản lý OA: Danh sách OA + Lịch sử gửi vào khung; khe giữa hai khách rõ hơn (chỉ giao diện, KHÔNG cần deploy hay SQL)

- Tab **Danh sách OA** và **Lịch sử gửi** nay nằm trong khung trắng bo góc (cùng thẻ `card card-pad` với các khung của tab Gửi tự động), có tiêu đề kiểu chữ có chân: "Khách hàng trong danh sách OA (N)" và "Lịch sử gửi tin" (dòng tổng kết số lần gửi/thành công/lỗi nằm ngay dưới tiêu đề). Bộ lọc/ô tìm kiếm vẫn ở phía trên khung.
- Trang Khách hàng: khe giữa hai khách vẫn rộng 8px nhưng màu sẫm hơn (xanh xám) và hai mép có viền xanh đậm 2px, bóng đổ xuống từ khung trên — để thấy rõ ranh giới.

### 10.68. Lịch sử gửi: nhãn màu; trang Khách hàng trên máy tính: dòng hợp đồng thấp lại (chỉ giao diện, KHÔNG cần deploy hay SQL)

- Tab **Lịch sử gửi** (Quản lý OA): nhãn **"Báo lãi"** và **"Tự động"** màu xanh, nhãn **"Đến hạn"** màu vàng; **"Gửi tay"** giữ màu vàng như cũ.
- Trang **Khách hàng & Hợp đồng** trên máy tính (≥ 961px): nút Gửi OA nằm ngang (biểu tượng + chữ trên một dòng, rộng 74px, cao 30px) thay vì xếp dọc, khoảng đệm dòng 11px — dòng hợp đồng từ 72px xuống 53px; tiêu đề cột "GỬI OA" căn thẳng hàng với nút. Điện thoại giữ nút xếp dọc nhưng thu thấp lại (khoảng đệm 4px, biểu tượng 13px) để dòng hợp đồng giữ đúng chiều cao như trước khi đổi nút (dòng "Trong hạn" 59px thay vì 65px).

### 10.69. Khách hàng: 2 chấm đăng nhập/thông báo chuyển vào chi tiết; nút Gọi ra mép phải có vạch ngăn (chỉ giao diện, KHÔNG cần deploy hay SQL)

- **Danh sách Khách hàng & Hợp đồng**: bỏ 2 chấm trạng thái (chấm trái = đã đăng nhập, chấm phải = đã bật thông báo) khỏi từng dòng khách; chuyển vào **chi tiết khách hàng** — dòng "Trạng thái" rồi từng trạng thái đi kèm chấm: ● Đăng nhập ● Thông báo (xanh = đã có, đỏ = chưa; tooltip giữ nguyên). Trang Quản lý User vẫn giữ 2 chấm như cũ.
- **Nút Gọi** (chỉ điện thoại, máy tính vốn không có): nằm sát mép phải dòng tên khách, là viên nhỏ nằm ngang (cao 26px) có khung đậm như nút Gửi OA (viền xanh 1,5px, bóng nhẹ, chữ đậm), có vạch dọc ngăn bên trái như nút Gửi OA; cùng rộng 56px với nút Gửi OA (đã đặt cả hai = 56px) nên 2 vạch dọc của dòng tên và dòng hợp đồng thẳng hàng. Chiều cao dòng tên khách giữ 53px. **Khách chưa có số điện thoại**: nút Gọi vẫn hiện nhưng mờ đi (xám nhạt, không bấm được, tooltip "Chưa có số điện thoại") để các dòng không bị lệch.
- Hai danh sách cảnh báo ở Tổng quan dùng chung bảng nên đổi theo.

### 10.70. Hỗ trợ > Tư vấn và Quản trị > Bảng cân đối: lưu sẵn trên máy + tải trước ngầm để tải lại trang không phải chờ (chỉ phía app, KHÔNG cần deploy hay SQL)

Nguyên nhân: danh sách hội thoại Tư vấn và bảng cân đối chỉ được giữ **trong bộ nhớ** của trang — tải lại trang (F5) là mất, lần vào đầu tiên phải chờ máy chủ từ đầu (lại tranh mạng với lượt tải dữ liệu chính vừa mở app); bảng cân đối còn nặng vì mỗi tháng là cả bảng số liệu (`figures`).

- **Tư vấn** (`js/views/admin/support.js`): danh sách hội thoại được lưu thêm trong localStorage theo từng quản trị viên (`qtd_cache:conv:<id>`). Vào tab → hiện NGAY bản đã lưu, rồi tải lại ngầm và cập nhật; tải lỗi thì giữ nguyên danh sách đang hiện. `prefetch()` tải sẵn ngầm (chỉ người có quyền Quản lý User).
- **Bảng cân đối** (`js/views/admin/balanceSheet.js`): số liệu lưu trong IndexedDB (`js/lib/kvCache.js`, DB `qtd_cache`, theo từng người dùng). Có bản lưu → vẽ ngay, rồi chỉ hỏi máy chủ danh sách NHẸ (`year_month, period_end, source_name, imported_at`) và chỉ tải lại đúng các tháng mới/đổi (`.in('year_month', [...])`); tháng bị xóa tự bỏ khỏi bản lưu. Chưa có bản lưu (lần đầu trên máy) → tải đầy đủ như cũ. Nút **Làm mới** và ngay sau khi **Nạp cân đối** luôn tải đầy đủ từ máy chủ, bỏ qua bản lưu. Bản lưu có mà máy chủ lỗi → giữ nguyên bảng, không hiện thông báo lỗi; chưa có bản lưu mà lỗi → báo lỗi như cũ. `prefetch()` (chỉ người có quyền xem bảng cân đối) tải sẵn ngầm.
- **Tải sẵn** (`js/app.js` → `scheduleWarmUp()`): sau khi lượt làm mới dữ liệu chính khi mở app xong (hoặc vừa đăng nhập) chờ ~1,2 giây rồi tải Tư vấn, thêm ~1,5 giây nữa tải bảng cân đối — không tranh mạng với dữ liệu chính; người không có quyền thì không gọi gì.
- **Đăng xuất** xóa sạch bản lưu (`clearDeviceCaches()` trong `logout()`), người dùng chung máy không thấy dữ liệu của nhau. IndexedDB/localStorage bị chặn thì app chạy y như cũ (không có đệm).
- Không đụng công thức nào (dự phòng, lãi, tỷ số...) — chỉ đổi cách/lúc tải dữ liệu.

### 10.71. Khách hàng: lọc theo khoảng Số ngày lãi / Số tiền lãi / Gốc (chỉ giao diện, KHÔNG cần deploy hay SQL)

- **Máy tính**: bấm nút **Sắp xếp** mở hộp "Sắp xếp & lọc" — phần trên là 5 kiểu sắp xếp cũ (đổi là áp dụng ngay), phần dưới "Lọc theo khoảng" có 3 dòng theo thứ tự **Số ngày lãi**, **Số tiền lãi**, **Gốc**, mỗi dòng 2 ô "Từ …" / "Đến …" (tiền có đơn vị ₫ và tự thêm dấu chấm hàng nghìn khi gõ, ngày có đơn vị "ngày"; để trống = không giới hạn phía đó). Nút **Xóa lọc số tiền & ngày** bỏ riêng phần lọc khoảng; **Xong** đóng hộp. Nút Sắp xếp ghi thêm "· Lọc ngày + lãi + gốc" (chỉ các mục đang lọc) khi đang lọc, dấu ✕ trên nút bỏ cả sắp xếp lẫn lọc khoảng.
- **Điện thoại**: bảng **Bộ lọc** có thêm mục "Lọc theo khoảng" (cùng 3 dòng, cùng nút **Xóa lọc số tiền & ngày** bên phải tiêu đề) dưới Thôn/Xóm/Sắp xếp; hộp chọn Sắp xếp trên điện thoại giữ nguyên như cũ. **Xóa lọc** (góc trên) xóa luôn cả phần khoảng; chấm đỏ trên nút Lọc tính thêm mỗi mục khoảng đang lọc.
- **Bấm Enter = xong**: trong bất kỳ ô "Từ/Đến" nào, bấm Enter sẽ lọc ngay (không chờ 0,25 giây), ẩn bàn phím rồi đóng hộp "Sắp xếp & lọc" / bảng "Bộ lọc" như bấm Xong / Áp dụng; ô có `enterkeyhint="done"` nên bàn phím điện thoại hiện nút "Xong".
- **Điện thoại — xóa nhanh**: dấu **✕** nhỏ ở góc trên-trái nút **Lọc** (chỉ hiện khi đang lọc) xóa cùng lúc Thôn/Xóm/Sắp xếp/khoảng (không đụng ô tìm kiếm và 3 nút Tất cả/Nợ quá hạn/Gần đến hạn). Máy tính không thêm nút riêng — vẫn dùng dấu ✕ trên từng nút Thôn/Xóm/Sắp xếp.
- **Máy tính — Thôn/Xóm/Sắp xếp luôn 1 hàng**: lọc nhiều làm nhãn dài thì các nút co lại và nhãn bị cắt "…" (rê chuột để xem đủ — `title` của nút), nút Sắp xếp co trước; không xuống dòng, không đè lên 3 nút Tất cả/Quá hạn/Gần đến hạn (màn ≥1220px: lưới 3 cột `auto minmax(0,1fr) auto`). `pillSelectHtml()` bọc nhãn trong `<span class="pill-text">` để cắt chữ được (trang Quản lý OA dùng chung, hiển thị không đổi).
- **Số tiền lãi / Gốc**: lọc theo **tổng gốc (dư nợ) và tổng lãi tạm tính của từng khách** (đúng 2 con số dùng cho sắp xếp Gốc/Lãi). **Số ngày lãi**: khách khớp khi có **ít nhất 1 hợp đồng đang vay** có số ngày lãi (`S.interestDaysAccrued`, đúng con số ở cột "Số ngày lãi") nằm trong khoảng; khách khớp vẫn hiện đủ các hợp đồng của họ. Bao gồm 2 đầu mút; áp dụng trước khi đếm số khách các nhóm Tất cả/Nợ quá hạn/Gần đến hạn nên 3 con số đó khớp với danh sách. "Từ" lớn hơn "Đến" thì hiện cảnh báo đỏ (không khách nào khớp). Gõ xong ~0,25 giây mới lọc; ghi Nhật ký "Lọc số tiền: …" khi rời ô.
- Bộ lọc số tiền giữ khi chuyển trang rồi quay lại như Thôn/Xóm; đổi người đăng nhập thì được xóa (cùng `resetFilters()`). Không đụng công thức tính lãi/gốc nào.

### 10.72. Thiết kế lại "Thông báo nộp lãi" và "Giấy báo hợp đồng đến hạn" (chỉ giao diện bản in, KHÔNG cần deploy hay SQL)

File `js/lib/printNotices.js` (hàm `buildNoticeHtml()`/`printNotice()`), vẫn A4 một trang, mở ở cửa sổ mới rồi tự in như cũ:
- **Kiểu trình bày trang trọng, chỉ đen/xám**: không khung viền, không màu nền/màu nhấn; chữ có chân (Source Serif 4, dự phòng Noto Serif/Cambria/Times New Roman; tải từ Google Fonts, `printNotice()` chờ tối đa 3 giây cho chữ tải xong rồi mới in).
- **Đầu giấy**: logo quỹ (`icons/logo-pcf.png`, tự ẩn nếu không tải được) + tên quỹ in hoa + dòng địa chỉ/hotline lấy từ `org` (thiếu thì ẩn) + đường kẻ đôi; dòng "Số: ……" bên trái, "Bình Sơn, ngày … tháng … năm …" bên phải.
- **Dải thông tin hợp đồng** (cả 2 giấy): Số HĐTD · Dư nợ hiện tại · Ngày đến hạn HĐ · **Lãi suất** (lãi suất ở cuối cùng).
- **Số tiền**: cả 2 giấy dùng khung kẻ ngang một kiểu. Nộp lãi: một dòng "Lãi tạm tính đến ngày <ngày in>" + số tiền, rồi "Bằng chữ: …" (bỏ dòng "Lãi tính từ ngày … đến ngày …"). Đến hạn: Nợ gốc còn phải trả / Lãi tạm tính đến ngày <ngày in> / Tổng gốc và lãi tạm tính, rồi "Bằng chữ".
- **Câu yêu cầu gọn**: nộp lãi — "Đề nghị ông/bà thanh toán lãi phát sinh cho Quỹ tín dụng nhân dân Bình Nguyên trước <hạn>, theo đúng cam kết tại hợp đồng tín dụng."; đến hạn — "Yêu cầu ông/bà trước <hạn> phải thanh toán gốc và lãi phát sinh theo hợp đồng tín dụng đã cam kết cho Quỹ tín dụng Nhân dân Bình Nguyên." Các đoạn còn lại, cách đọc số thành chữ và cách tính hạn thanh toán (`noticeDeadlineDate()`) giữ nguyên.
- Test: `tests/printNotices.test.mjs` (thêm kiểm tra thứ tự dải thông tin, logo/dòng liên hệ có mã hóa HTML).

### 10.73. Dòng chú thích lần gửi Zalo gần nhất ở chi tiết hợp đồng (chỉ giao diện, KHÔNG cần deploy hay SQL)

Dưới nút "Gửi tin Zalo OA ngay" (`zaloHintHtml()` trong `js/views/admin/customers.js`): nói rõ lần gửi thành công gần nhất là **tự động** hay **bằng tay** (lấy từ `triggeredBy` của nhật ký gửi; lượt vừa bấm gửi trong phiên là gửi tay) và in đậm ngày tháng:
- Còn trong 5 ngày (chữ đỏ, nút khóa): "Đã gửi Zalo tự động|bằng tay gần nhất ngày **dd/mm/yyyy** — còn **N ngày** nữa mới gửi lại được (giới hạn 5 ngày/lần)."
- Đã qua 5 ngày: "Đã gửi Zalo tự động|bằng tay gần nhất ngày **dd/mm/yyyy**." (bỏ cụm "đã đủ 5 ngày, gửi lại được rồi").
Thông báo lỗi do máy chủ trả về và chú thích trong ô Gửi OA ở danh sách khách hàng giữ nguyên.

### 10.74. Sửa lỗi: ô tìm kiếm trong Nhật ký sử dụng mất con trỏ sau mỗi chữ (điện thoại tự tắt bàn phím)

Nguyên nhân: `drawList()` trong `js/views/admin/logs.js` thay TOÀN BỘ nội dung trang (kể cả ô nhập) mỗi khi lọc xong (sau 0,2 giây ngừng gõ), nên ô nhập mới không còn focus. Sửa: ô tìm kiếm dựng 1 lần và giữ nguyên, mỗi lần chỉ vẽ lại phần danh sách (`#log-list`); ô chỉ được đưa về đúng giá trị khi `searchQuery` bị đặt lại từ nơi khác lúc ô không đang được gõ. Các ô tìm kiếm khác (Khách hàng, Hỗ trợ/Tư vấn, Quản lý User, Quản lý OA) vốn nằm ngoài vùng vẽ lại nên không bị.

### 10.75. Tính lãi vay: nút xả xuống nhập số tiền trả mỗi tháng + Ngày đáo hạn (chỉ giao diện, KHÔNG cần deploy hay SQL)

Menu Công cụ > Tính lãi vay > "Theo thời hạn vay":
- **Nút xả xuống** ở thẻ "Gốc trả đều mỗi tháng" và "Gốc + lãi trả đều mỗi tháng" (`js/views/admin/loanCalc.js`, trạng thái `open_*`/`fixed_*`): mở ra ô nhập số gốc (hoặc số gốc + lãi) trả mỗi tháng; kỳ 1 đến kỳ áp chót trả đúng số đó, phần dư nợ còn lại trả hết ở kỳ cuối (VD vay 200tr, 24 tháng, gốc 5tr/tháng: kỳ 24 trả nốt gốc 85.000.000 cùng lãi). Đóng nút (hoặc để trống) thì tính như cũ. Lỗi báo bằng chữ: số quá lớn (trả hết trước kỳ cuối, kèm số tối đa), số gốc + lãi không đủ trả lãi kỳ đầu.
- **Ô Ngày đáo hạn** cùng hàng Ngày vay (máy tính 5 ô một hàng; điện thoại: Số tiền vay riêng một hàng, Lãi suất | Thời hạn, Ngày vay | Ngày đáo hạn). Bình thường tự tính = Ngày vay + Thời hạn vay (23/10/2026 + 12 tháng = 23/10/2027), ô có nền xanh nhạt. Nhập thẳng một ngày đáo hạn khác (đổi lãi suất giữa chừng) thì Thời hạn tự thành số kỳ đến ngày đó (kỳ cuối có thể ngắn hơn 1 tháng, lãi theo đúng số ngày) và kết quả không còn phụ thuộc Thời hạn; sửa lại Thời hạn, hoặc xóa trống ô rồi rời ô, thì quay về tự tính. Dùng được cho cả 3 cách trả; tab "Theo số tiền trả hàng tháng" không có ô này.
- Thư viện `js/lib/loanCalc.js`: `scheduleByTerm` nhận thêm `fixedAmount` và `endDate` (không truyền thì kết quả y hệt trước; công thức lãi/làm tròn không đổi), thêm `periodsUntil(startDate, endDate)`. Excel/bản in/PDF chỉ ghi thêm vào hai dòng sẵn có "Thời hạn vay" ("12 tháng (đến ngày 22/10/2027)" khi nhập tay ngày đáo hạn) và "Cách trả" (", 5.000.000 ₫/tháng"), không thêm dòng. Kiểm thử: `tests/loanCalc.test.mjs`, `tests/loanCalcExport.test.mjs`.

### 10.76. Tính lãi vay: làm tròn số tiền "Gốc + lãi trả đều mỗi tháng" như Excel (chỉ công cụ Tính lãi vay, KHÔNG cần deploy hay SQL)

Trong `js/lib/loanCalc.js`, số tiền trả đều mỗi tháng của cách "Gốc + lãi trả đều" trước đây luôn làm tròn LÊN đến nghìn (`Math.ceil`), kể cả khi phần lẻ dưới 500. Nay làm tròn như hàm ROUND của Excel: từ 500 trở lên làm tròn lên, dưới 500 làm tròn xuống (VD 4.947.111 -> 4.947.000; đúng 17.614.500 -> 17.615.000); phần chênh do làm tròn dồn vào kỳ cuối (kỳ cuối luôn trả nốt dư nợ). Lãi từng kỳ và gốc chia đều vốn đã làm tròn đúng quy tắc này nên không đổi; các nơi tính lãi khác trong app (hợp đồng, Zalo, hàm máy chủ) không đụng tới. Kiểm thử: `tests/loanCalc.test.mjs`.

### 10.77. Tính lãi vay: khung xả xuống tự khép, nhập ngày sửa ngay trong ô, Ngày đáo hạn ở tab "Theo số tiền trả hàng tháng" (chỉ công cụ Tính lãi vay, KHÔNG cần deploy hay SQL)

- **Khung xả xuống** (`js/views/admin/loanCalc.js`, CSS `.lc-panelw`): khung nay luôn có trong trang, đóng/mở bằng lớp `open` với hiệu ứng chiều cao (grid 0fr → 1fr) thay vì dựng lại cả trang; chọn thẻ cách trả khác (hoặc bấm mũi tên của thẻ khác) thì khung của thẻ cũ tự khép lại (`closeOthers`). Số đã nhập trong khung vẫn giữ.
- **Nhập ngày** (`js/lib/dateInput.js`, hàm thuần, kiểm thử `tests/dateInput.test.mjs`): ô Ngày vay và Ngày đáo hạn khi ngày đã đủ dd/mm/yyyy thì gõ số = ĐÈ lên số tại con trỏ và tự nhảy qua dấu "/"; gõ "/", ".", "-", "," hoặc dấu cách = sang phần kế tiếp (1 số thì thêm số 0 phía trước); xóa sát dấu "/" xóa luôn số bên cạnh; con trỏ sau khi định dạng lại tính theo số chữ số đứng trước. Chỉ áp dụng cho 2 ô ngày của công cụ này (`maskViDate` dùng ở màn hình khác không đổi); trên điện thoại ô ngày vẫn mở lịch.
- **Ngày đáo hạn ở tab "Theo số tiền trả hàng tháng"**: cùng hàng Ngày vay (điện thoại: Số tiền vay một hàng, Lãi suất | Số tiền trả mỗi tháng, Ngày vay | Ngày đáo hạn). Tự tính = ngày trả kỳ cuối; nhập tay thì `scheduleByPayment` nhận `endDate`: kỳ chứa ngày đó là kỳ cuối, dừng đúng ngày và trả nốt dư nợ; ngày muộn hơn ngày trả hết thì trả hết sớm như cũ (có dòng báo); không truyền thì y hệt trước. Excel/in/PDF ghi vào dòng "Số tiền này là" (không thêm dòng).

### 10.78. Tính lãi vay: dòng "Ngày đáo hạn" trong Excel / In / Chia sẻ PDF, tự cập nhật khi nhập số tiền trả mỗi tháng (chỉ công cụ Tính lãi vay, KHÔNG cần deploy hay SQL)

- `inputLines()` (`js/lib/loanCalcExport.js`) có thêm dòng **Ngày đáo hạn** = ngày trả của kỳ cuối trong bảng (tự tính, hoặc ngày đã nhập tay), ngay sau Ngày vay, ở cả hai cách tính. Dòng **Thời hạn vay** đã bỏ khỏi phần "Điều kiện vay" vì ngày đáo hạn có thể sửa tay nên số tháng có thể khác số đã nhập (số tháng thật nằm ở ô tổng "Thời hạn"). Cách theo thời hạn còn 5 dòng, cách theo số tiền trả hàng tháng 6 dòng.
- Excel: cột trái Số tiền vay / Ngày vay / Ngày đáo hạn (hai ngày ở hai hàng liền nhau), cột phải Lãi suất / Cách trả (hoặc Số tiền trả mỗi tháng / Số tiền này là). In và PDF: danh sách dọc, khi có 6 dòng thì dòng sát lại (`.params.dense` ở bản in, `GEO.paramH` và `GEO.firstTableTop` ở `js/lib/loanCalcPdf.js`) để vẫn vừa cạnh bốn ô tổng; số trang không đổi.
- Tab "Theo số tiền trả hàng tháng": sửa Số tiền trả mỗi tháng thì Ngày đáo hạn tự cập nhật ngay (giống sửa Thời hạn ở tab kia — ô sửa sau cùng thắng); muốn giữ một ngày đáo hạn cố định thì nhập số tiền trước, nhập ngày đáo hạn sau cùng.

### 10.79. Chi tiết khách hàng thiết kế lại + Lịch sử cuộc gọi (CẦN chạy 1 đoạn SQL, KHÔNG cần deploy Edge Function)

**Giao diện** (`openCustomerDetail()` trong `js/views/admin/customers.js`, CSS `.cd-*` cuối `css/styles.css`; dùng chung cho trang Khách hàng, Quản lý User, Quản lý OA, Hỗ trợ):
- Phần đầu hồ sơ tối màu viền vàng: tên, CCCD, địa chỉ ngay dưới CCCD, 3 nhãn trạng thái (Đăng nhập / Thông báo / OA — bật thì cả nhãn xanh, chưa thì ngả đỏ nhạt). Đã bỏ mục "Thông tin" (kể cả "Danh sách OA") và dòng "Mật khẩu hiện tại" — cần mật khẩu mới thì dùng "Cấp lại mật khẩu" (vẫn hiện mật khẩu mới sau khi cấp).
- Thanh Gọi (dính khi cuộn): số điện thoại, "Gọi gần nhất" (bao lâu trước, ngày giờ, ai gọi) và nút **Gọi ngay**. Lịch sử cuộc gọi: giờ phút to bên trái, ngày/thứ ngay dưới, tên người gọi bên phải (không hiện số điện thoại/quyền); hiện sẵn 4 dòng, còn lại "Xem thêm". Ai cũng có lọc "Tất cả | Của tôi".
- Máy tính 2 cột: trái Lịch sử cuộc gọi, phải Hợp đồng + Thao tác. Điện thoại 1 cột: Gọi, Thao tác, Hợp đồng, Lịch sử cuộc gọi. Nút **Thêm vào OA** (dấu +, vàng đặc) / **Bỏ khỏi OA** (dấu −) luôn nằm ngay sau nhãn OA ở đầu hồ sơ, không nằm trong khung Thao tác. Khung Thao tác hiện theo quyền — xem mục 10.81.
- Bấm **Gọi** ở danh sách khách hàng (nút "Gọi") hoặc **Gọi ngay** trong hồ sơ đều ghi 1 dòng (`logCall()` trong `js/state.js`) — chỉ ghi được LÚC BẤM GỌI, điện thoại không cho biết cuộc gọi có nghe máy hay kéo dài bao lâu. Hàm thuần định dạng ngày giờ: `js/lib/callHistory.js` (kiểm thử `tests/callHistory.test.mjs`).

**Quyền xem**: MỌI quản trị viên/nhân viên đều xem được cuộc gọi của tất cả mọi người (để biết ai đã gọi khách, tránh gọi trùng); chỉ ghi được cuộc gọi mang tên chính mình; không ai sửa/xóa được. (Bản đầu của mục này từng cho nhân viên chỉ xem cuộc gọi của mình — nếu bạn đã chạy bản SQL cũ thì chạy lại đoạn SQL dưới đây, nó tự bỏ 2 policy cũ.)

Ghi/đọc **thẳng qua Row Level Security** (giống `chat_messages`, mục 10.24) nên không cần deploy lại Edge Function. Lịch sử chỉ tải khi mở hồ sơ 1 khách (`loadCallsForCustomer()`), không tải sẵn lúc đăng nhập.

```sql
create table if not exists call_log (
  id text primary key,
  customer_id text not null references customers(id) on delete cascade,
  admin_id text references admins(id) on delete set null,
  admin_name text not null,
  phone text not null default '',
  created_at timestamptz not null default now()
);
create index if not exists call_log_customer_idx on call_log (customer_id, created_at desc);

alter table call_log enable row level security;
-- Không cấp update/delete: lịch sử cuộc gọi không sửa/xóa được từ trình duyệt.
grant select, insert on call_log to anon, authenticated, service_role;

drop policy if exists "admin logs own call" on call_log;
create policy "admin logs own call" on call_log
  for insert with check (
    (auth.jwt() ->> 'app_role') = 'admin'
    and admin_id = (auth.jwt() ->> 'row_id')
  );

-- Mọi quản trị viên/nhân viên đã đăng nhập đều xem được cuộc gọi của tất cả mọi người.
drop policy if exists "super sees all calls" on call_log;
drop policy if exists "staff sees own calls" on call_log;
drop policy if exists "admins see all calls" on call_log;
create policy "admins see all calls" on call_log
  for select using ((auth.jwt() ->> 'app_role') = 'admin');
```

**Việc cần bạn làm**: chạy đoạn SQL trên trong Supabase Dashboard → SQL Editor (chạy lại nhiều lần được). Chưa chạy thì app vẫn dùng bình thường nhưng lịch sử cuộc gọi chỉ hiện trong phiên đang mở (không lưu lại, không thấy trên máy khác).

### 10.80. Nhật ký sử dụng: ghi thêm bấm Gọi và các thao tác còn thiếu (CẦN deploy lại Edge Function `create-account`, KHÔNG cần SQL)

Trước đây Nhật ký (mục 10.33) đã ghi: đăng nhập, vào trang, lọc danh sách, xem khách/hợp đồng, trả lời chat, đổi trạng thái yêu cầu, gửi thông báo, thêm/bỏ OA, gửi Zalo, tạo/sửa/xóa tài khoản, cấp lại mật khẩu, đăng xuất khách, xóa hợp đồng, nhập Excel, chụp bảng cân đối... Mục này ghi thêm các thao tác còn thiếu, qua `type: 'log-admin-action'` của `supabase/functions/create-account/index.ts`:
- `action: 'call-customer'` — **bấm Gọi** khách (nút "Gọi" ở danh sách hoặc "Gọi ngay" trong hồ sơ): "Bấm gọi khách hàng "X" (số 09...)". Server tự tra tên + số điện thoại thật từ bảng `customers`, không tin mô tả từ client.
- `action: 'ui-action'` + `kind` + `label` — các thao tác trên màn hình không gắn với 1 bản ghi để server tự tra cứu. `kind` chỉ gồm chữ thường/số/gạch ngang (≤ 40), ghi vào cột `action` dạng `ui-<kind>`; `label` bỏ ký tự điều khiển, tối đa 200 ký tự; người thao tác luôn lấy từ JWT (client không giả được). Hiện được ghi: Tính lãi vay (`loan-calc`: số vay, lãi suất, thời hạn/số tiền trả — chỉ khi bấm "Tính lãi" hoặc Enter, tính lại tự động không ghi), tải Excel/PDF (`loan-calc-export`), In (`loan-calc-print`), Chia sẻ (`loan-calc-share`), In Thông báo nộp lãi / Giấy báo đến hạn (`print-notice`), Nhắn SMS (`sms`), tải/chia sẻ mã QR (`qr`), sao chép thông tin khoản vay (`copy-loan`), sao chép số điện thoại khách ở hồ sơ (`copy-phone` — nút sao chép cạnh số điện thoại, chép dãy số liền không dấu cách), sửa Cài đặt (`settings` — chỉ ghi tên mục, không ghi giá trị), tự đổi mật khẩu (`change-password`), đăng xuất (`logout`).
- Phía app: `logUiAction(kind, label)` và `logCall()` trong `js/state.js`; câu mô tả dựng ở `js/lib/activityLabels.js` (kiểm thử `tests/activityLabels.test.mjs`). Muốn ghi thêm 1 thao tác mới chỉ cần gọi `S.logUiAction('<kind>', '<câu mô tả>')` — không phải sửa/deploy Edge Function nữa.
- Tài khoản có tên đăng nhập đúng `admin` vẫn KHÔNG bị ghi nhật ký (như `logActivity()` hiện có).

**Việc cần bạn làm**: deploy lại **`create-account`** (file MỚI NHẤT) — Supabase Dashboard → Edge Functions → chọn `create-account` → dán đè toàn bộ nội dung file mới → Deploy. Chưa deploy thì app vẫn dùng bình thường, các thao tác mới chỉ chưa hiện trong Nhật ký.

### 10.81. Chi tiết khách hàng / Quản lý User: nút Thao tác theo quyền (CẦN deploy lại Edge Function `create-account`, KHÔNG cần SQL)

Khung **Thao tác** trong chi tiết khách hàng (`openCustomerDetail()` trong `js/views/admin/customers.js`) hiện theo **quyền của tài khoản đang đăng nhập**, giống nhau dù mở từ trang Khách hàng hay từ Quản lý User (không còn phụ thuộc cờ `readOnly` của lối vào):
- **Cấp lại mật khẩu, Đăng xuất (chỉ khi khách đang đăng nhập), Gửi thông báo**: quản trị viên toàn quyền, hoặc quản trị viên "chỉ xem" có cờ **Quản lý User** (`S.canManageUsers`).
- **Sửa** (hồ sơ khách): chỉ toàn quyền — máy chủ vốn đã chỉ cho `super` (`update-customer-profile` nằm trong `SUPER_ONLY_TYPES`).
- **Xóa Use**: chỉ toàn quyền **và chỉ khi mở từ Quản lý User**. Máy chủ: `deactivate-customer` và `delete-customer` đã được đưa vào `SUPER_ONLY_TYPES` — nhân viên có cờ Quản lý User gọi thẳng cũng bị từ chối.
- Quản trị viên chỉ xem không có quyền Quản lý User: không có khung Thao tác. Nút Thêm/Bỏ OA ở trên hiện cho mọi tài khoản có quyền OA.

**Việc cần bạn làm**: deploy lại **`create-account`** (file MỚI NHẤT). Chưa deploy thì giao diện đã ẩn nút Xóa Use cho người không đủ quyền, chỉ là máy chủ chưa chặn gọi trực tiếp.

### 10.82. Người cùng vay: lưu theo khách, gửi Zalo OA cho 1 hoặc 2 người (BẮT BUỘC chạy SQL, rồi deploy lại CẢ 2 Edge Function) — phần lưu/gửi đã được mục 10.83 thay thế

**Người cùng vay** = cột D file số 1 (`contracts.heir_name`, mục 10.56). Tên lấy TỰ ĐỘNG từ hợp đồng và được LƯU THEO KHÁCH HÀNG (Use) cùng số điện thoại + lựa chọn nhận tin Zalo OA.

**Giao diện** (`openCustomerDetail()` — dùng chung cho Khách hàng & Hợp đồng, Quản lý User, Quản lý OA, Hỗ trợ):
- Thẻ **"Người cùng vay & Zalo OA"** (cột trái, trên Lịch sử cuộc gọi; cột phải là Hợp đồng, và Thao tác khi mở từ Quản lý User) **chỉ có khi khách có người cùng vay** (khách không có thì ẩn cả thẻ); chỉ hiện **người cùng vay** (tên, số điện thoại, nút **Gọi** — bấm gọi ghi vào Lịch sử cuộc gọi kèm nhãn "Người cùng vay" + Nhật ký), KHÔNG lặp lại thông tin người vay. Dưới có 2 ô tick **"Gửi Zalo OA tới": Người vay** (mặc định CÓ tick) và **Người cùng vay** (mặc định không); ô nhỏ gọn, chỉ có nhãn, tick là đang gửi — không có chú thích. Luôn còn ít nhất 1 người nhận. Tick/bỏ tick **cập nhật ngay trên màn hình** rồi lưu ngầm (các lần bấm nối đuôi nhau; lỗi thì tự trả lại như cũ) nên bỏ tick ô kia được liền.
- **Số điện thoại người cùng vay: đúng 10 số, bắt đầu bằng 0** (ô nhập chỉ nhận chữ số; máy chủ cũng kiểm tra lại). **Xóa hết số rồi Lưu vẫn được** — nếu người cùng vay đang là người nhận Zalo OA duy nhất thì tự về mặc định gửi người vay.
- Người cùng vay CHƯA có số mà bấm tick → hiện ô yêu cầu nhập số điện thoại; lưu xong mới tick được (Hủy/không nhập thì không tick). Số lưu cùng thông tin khách hàng, hiện ở cả chi tiết khách hàng lẫn Quản lý User.
- Tài khoản KHÔNG có quyền OA: thẻ chỉ có 1 dòng **Người cùng vay** (tên, số điện thoại, nút Gọi), không có ô tick; có quyền **Quản lý User** thì sửa được số điện thoại. Tick/chọn người nhận Zalo OA chỉ dành cho quyền **Quản lý OA** (hoặc toàn quyền).
- **Quản lý OA** (`js/views/admin/zaloOA.js`): chỉ gửi **người vay** (mặc định) thì Danh sách OA / Gửi tự động **không hiện gì thêm** như trước; chỉ khi gửi cho **người cùng vay** thì có dòng "Gửi tới" + chip vàng *Người cùng vay* (kèm họ tên + SĐT), khi gửi **cả 2** thì chỉ 1 nhãn *Gửi cả 2 người*; ô lọc theo người nhận (Tất cả / Người vay / Người cùng vay / Cả 2 người, có số đếm) chỉ hiện khi đã có khách gửi cho người cùng vay; Lịch sử gửi chỉ gắn nhãn *Người cùng vay* cho dòng gửi tới người cùng vay (so số điện thoại); thêm khách vào OA mà người cùng vay vừa đổi thì có nhãn "cần xem lại" + hộp cảnh báo.
- Khung **Thao tác** chỉ có khi mở hồ sơ từ **Quản lý User** (mở từ Khách hàng / Quản lý OA thì không có; riêng "Cấp lại mật khẩu →" từ trang Hỗ trợ vẫn mở kèm khung này). Các ô nhỏ gọn (icon nhỏ + 1 dòng chữ: Mật khẩu · Đăng xuất · Thông báo · Sửa · Xóa Use; rê chuột/giữ để xem tên đầy đủ) trên 1 hàng; **Xóa Use** là 1 ô đỏ nhạt (chỉ toàn quyền, chỉ ở Quản lý User — mục 10.81).

**Đối chiếu mỗi lần nhập file** (`reconcileCoBorrowersAfterImport()`, chạy SAU khi nhập xong, không bao giờ làm hỏng lần nhập; thiếu cột thì tự bỏ qua):
- Tên người cùng vay đã lưu **vẫn còn trong ít nhất 1 hợp đồng còn dư nợ** của khách (so khớp không phân biệt hoa/thường, khoảng trắng) → giữ nguyên số điện thoại + lựa chọn gửi OA, vẫn chọn gửi OA tiếp được.
- Chưa lưu ai → lưu tên đầu tiên trong hợp đồng. Hợp đồng không ghi người cùng vay → giữ nguyên.
- **Khác tên** → thay bằng người mới, xóa số cũ, đặt lại "chỉ gửi người vay", ghi tên cũ vào `co_prev_name`, và **bỏ khách khỏi Danh sách OA + mọi lựa chọn gửi tự động**. Hồ sơ hiện khung cảnh báo vàng; bấm "Thêm vào OA" (hoặc thêm hợp đồng vào gửi tự động) sẽ hỏi lại; thêm xong thì dấu cảnh báo tự xóa và **mặc định gửi theo người vay** (bỏ tick người cùng vay). Kết quả nhập hiện danh sách khách đổi người cùng vay. *Quay lại bản trước của lần nhập KHÔNG khôi phục việc bỏ khỏi OA/số điện thoại cũ.*

**Gửi Zalo OA**: gửi tay (`send-zalo-manual`) và gửi tự động (`send-due-reminders`) gửi tới các số đã chọn (1 hoặc 2 số), mỗi số 1 dòng trong `zalo_send_log`; hạn chờ 5 ngày tính theo hợp đồng. Người nào báo "chưa đăng ký Zalo" (-118): **tự bỏ tick gửi OA của đúng người đó** (khách vẫn ở trong Danh sách OA, tin vẫn tới người còn lại); khi **không còn người nào nhận được Zalo** (số duy nhất lỗi, cả 2 người cùng lỗi, hoặc người cuối cùng còn lại lỗi — kể cả lần gửi sau khi 1 người đã bị bỏ tick) thì **tự bỏ khách khỏi Danh sách OA** + mọi lựa chọn gửi tự động và đặt lại mặc định gửi người vay. Gửi tay trả thêm `sent`, `sentTo`, `note` để màn hình báo "đã gửi cho người vay và người cùng vay".

**Máy chủ** (`create-account`): type mới `save-co-borrower` ({ customerId, phone?, toMain?, toCo? } — nhập/sửa số: toàn quyền, Quản lý User hoặc Quản lý OA; đổi người nhận: toàn quyền hoặc Quản lý OA; nhân viên chỉ với khách trong Thôn/Xóm được gán); `log-admin-action` > `call-customer` nhận thêm `callee: 'co'`. Hàm thuần có kiểm thử: `js/lib/coBorrower.js` (`tests/coBorrower.test.mjs`); bản TypeScript trong 2 Edge Function là bản sao cùng logic.

**Việc cần bạn làm — THEO THỨ TỰ**: (1) chạy SQL dưới đây (SQL Editor, chạy lại nhiều lần được; file `supabase/migrations/20261024_co_borrower.sql`); (2) deploy lại **`create-account`** và **`send-due-reminders`** (file MỚI NHẤT). Chưa làm thì app vẫn chạy như cũ (gửi OA chỉ số chính); thẻ người cùng vay vẫn hiện tên nhưng chưa lưu được số.

```sql
-- Người cùng vay (cột D file số 1 → contracts.heir_name): tên lấy tự động từ hợp đồng, lưu theo khách hàng (Use) cùng số điện thoại
-- và lựa chọn nhận tin Zalo OA. Chạy TRƯỚC khi deploy lại create-account + send-due-reminders (docs mục 10.82). Chạy lại nhiều lần được.
alter table public.customers
  add column if not exists co_name text,                              -- họ tên người cùng vay đã lưu (đối chiếu với hợp đồng mỗi lần nhập)
  add column if not exists co_phone text,                             -- số điện thoại (có Zalo) của người cùng vay
  add column if not exists co_prev_name text,                         -- tên người cùng vay trước khi bị đổi (để cảnh báo khi thêm lại vào OA)
  add column if not exists zalo_to_main boolean not null default true, -- gửi Zalo OA cho người vay (số chính)
  add column if not exists zalo_to_co boolean not null default false;  -- gửi Zalo OA cho người cùng vay (cần có co_phone)

-- Nhãn "Người cùng vay" trong lịch sử cuộc gọi (call_log tạo ở docs mục 10.79; chưa tạo thì dòng này tự bỏ qua).
alter table if exists public.call_log add column if not exists callee text;
```

### 10.83. Gửi Zalo OA THEO TỪNG HỢP ĐỒNG: bật/tắt từng hợp đồng, người cùng vay chỉ nhận tin hợp đồng có tên mình (BẮT BUỘC chạy SQL, rồi deploy lại CẢ 2 Edge Function)

Thay cách lưu "1 người cùng vay / khách" của mục 10.82 (các cột `co_name`, `co_phone`, `zalo_to_main`, `zalo_to_co` trên `customers` không còn được dùng — để nguyên, không xóa). Lý do: khách có 2 hợp đồng, mỗi hợp đồng 1 người cùng vay khác nhau thì trước đây chỉ nhớ được 1 người và tin của hợp đồng này có thể gửi nhầm cho người của hợp đồng kia.

**Cách lưu**
- `customers.co_people` (jsonb): sổ người cùng vay của khách — `[{ "name": "TRẦN THỊ BÍCH", "phone": "0988777666" }]`. Số điện thoại nhập **1 lần** dùng cho mọi hợp đồng có tên người đó (tìm theo tên, **không phân biệt hoa/thường và khoảng trắng thừa**; dấu tiếng Việt vẫn phải đúng).
- `contracts.oa_enabled` (công tắc bật/tắt cả hợp đồng), `oa_to_main` (gửi người vay), `oa_to_co` (gửi người cùng vay **ghi trên hợp đồng này**), `oa_co_key` (tên người mà tick `oa_to_co` đang áp dụng, viết thường — hợp đồng đổi sang người khác thì tick tự mất hiệu lực).
- Dữ liệu cũ (mục 10.82) được SQL chuyển sang: người cùng vay cũ vào sổ, và lựa chọn gửi cũ được áp cho các hợp đồng ghi đúng người đó.

**Quy tắc "ai nhận tin của hợp đồng nào"** (cùng một hàm ở màn hình `contractOa()` — `js/lib/coBorrower.js` — và ở máy chủ `contractRecipients()`; có bài kiểm thử so khớp 2 bản trên hàng trăm tổ hợp):
- Hợp đồng **tắt** (`oa_enabled = false`) → không gửi tự động (thêm vào gửi tự động bị chặn kèm lý do), **ẩn khỏi Lịch sử gửi** (và khỏi số "Thành công 30 ngày"). **Gửi tay vẫn bấm được** (bấm gửi ở hợp đồng nào là chọn hợp đồng đó) nhưng chỉ tới người vay.
- **Người vay**: mặc định có; luôn còn ít nhất 1 người nhận (người cùng vay không nhận được thì người vay nhận). Người vay chưa có số điện thoại thì không tick được.
- **Người cùng vay**: CHỈ người có tên **trên hợp đồng đó**, đã có số, số không trùng số người vay, và đã được tick đúng người đó (`oa_co_key` khớp) **hoặc người vay chưa có số điện thoại** — khi đó người cùng vay có số **tự động nhận (tick sẵn)**, không bỏ tick được trừ khi tắt hợp đồng bằng công tắc (vì không còn ai nhận). Người cùng vay báo "chưa đăng ký Zalo" thì không còn được tự nhận nữa (hết người nhận → khách tự bị bỏ khỏi OA). Vì vậy khách chưa có SĐT mà người cùng vay có SĐT **vẫn thêm vào Danh sách OA được** (nút Thêm vào OA bấm được) và nhãn Danh sách OA hiện "Người cùng vay: tên · số". Quy tắc này **suy ra khi tính người nhận** (không ghi thêm gì vào hợp đồng): `contractOa()` ở màn hình + `contractRecipients()`/`planNoZaloUntick()`/`save-contract-oa` ở `create-account` + `contractRecipients()`/`planNoZaloUntick()` ở `send-due-reminders` (gửi tự động) — có kiểm thử so khớp 2 bản.
- Máy chủ tự tính lại người nhận mỗi lần gửi (gửi tay `send-zalo-manual`, gửi tự động `send-due-reminders`), không tin màn hình.

**Giao diện**
- **Chi tiết khách hàng** — thẻ "Người cùng vay & Zalo OA" có 2 kiểu, tự chọn theo dữ liệu của khách:
  - **Kiểu như cũ (đơn giản)** — khách chỉ có **1 hợp đồng đang vay và 1 người cùng vay**: thẻ người (tên, số điện thoại sửa/xóa được, nút Gọi — ghi cả tên người được gọi vào lịch sử + Nhật ký) và 2 ô tick **"Người vay" / "Người cùng vay"** của hợp đồng đó. Bỏ tick người cuối cùng thì bị chặn ("Cần giữ ít nhất 1 người nhận Zalo OA").
  - **Kiểu theo từng hợp đồng (chi tiết)** — khách có **từ 2 hợp đồng đang vay trở lên** (dù không có người cùng vay, hay cùng 1 người cùng vay), hoặc **từ 2 người cùng vay khác nhau**, hoặc có **hợp đồng đã tắt gửi OA** (để bật lại được): phần **"Gửi Zalo OA theo từng hợp đồng"** — mỗi hợp đồng 1 hàng gồm công tắc bật/tắt (tắt thì không gửi và không hiện trong lịch sử gửi), mã + gốc, ô tick Người vay và người cùng vay của hợp đồng đó (hợp đồng ghi người khác thì không có ô của họ). **Không còn ghi chú giải thích dưới các hàng.** Tick/bật/tắt cập nhật ngay trên màn hình rồi lưu ngầm (các lần bấm nối đuôi theo đúng thứ tự, lỗi thì trả lại như cũ).
  - **Người chưa có số điện thoại VẪN có ô tick** (chưa tick): tick vào thì hiện ô nhập số (đủ 10 số, bắt đầu bằng 0), lưu số xong tự tick. Người cùng vay: lưu vào sổ người cùng vay (`save-co-phone`). **Người vay chưa có số**: lưu vào hồ sơ khách (`customers.phone`) bằng type mới `save-main-phone` (máy chủ chỉ cho khi khách chưa có số, số không trùng người cùng vay, cần quyền Quản lý OA / Quản lý User, nhân viên theo Thôn/Xóm; cần deploy lại `create-account`); lưu xong mở lại hồ sơ để đầu hồ sơ hiện số + nút Gọi. Lần nhập Excel sau có số khác cho người vay thì số trong file được ưu tiên; file để trống thì giữ số đã nhập.
  - Khách chỉ 1 hợp đồng, không có người cùng vay và chưa tắt hợp đồng nào: **không hiện thẻ**. Tài khoản chỉ có quyền Quản lý User: thấy người cùng vay + sửa số, không có phần gửi OA. Xóa hết số rồi Lưu vẫn được (tick của người đó ở mọi hợp đồng tự bỏ, hợp đồng về gửi người vay).
- **Chi tiết hợp đồng** — phần gửi OA **giữ nguyên như cũ** (1 nút "Gửi tin Zalo OA ngay" + ghi chú, không có ô tick / nút bật tắt): bấm gửi thì **mặc định gửi cho người vay**; hợp đồng có cài đặt tùy chỉnh (tick người cùng vay / bỏ tick người vay ở chi tiết khách hàng) thì gửi đúng như cài đặt. Máy chủ tự quyết định người nhận (`manualRecipients()`).
- **Chi tiết hợp đồng — hợp đồng đã TẮT gửi OA** (chỉ xảy ra với khách có nhiều hợp đồng, khác người cùng vay): **ẩn luôn** nút "Gửi tin Zalo OA ngay" và ghi chú kèm theo (các nút SMS / thông báo qua ứng dụng / QR vẫn còn); ở danh sách khách hàng, dòng hợp đồng đó cũng không có nút "Gửi OA" (để ô trống giữ thẳng cột). Bật lại hợp đồng ở thẻ khách hàng thì nút hiện lại.
- **Không cho thêm vào Danh sách OA khi cả 2 người chưa có số điện thoại**: người vay chưa có SĐT **và** (không có người cùng vay, hoặc người cùng vay ghi trên các hợp đồng còn dư nợ chưa có số) → nút "Thêm vào OA" ở chi tiết khách mờ đi, bấm vào báo lý do ("Người vay và người cùng vay đều chưa có số điện thoại nên chưa thêm được vào danh sách OA."), danh sách "Thêm khách hàng vào OA" ẩn khách đó, `S.addZaloCustomer` từ chối, và máy chủ `add-zalo-customer` cũng từ chối (`customerHasOaPhone`, khớp `hasOaPhone` ở màn hình — cần deploy lại `create-account`). Chỉ cần 1 trong 2 người có số là thêm được (nhập số người cùng vay xong nút sáng lên ngay).
- **Quản lý OA**: Danh sách OA chỉ có dòng "Gửi tới" khi khác mặc định — khách mà mọi hợp đồng đang bật gửi cho **cùng những người** và có tối đa 1 người cùng vay: nhãn gọn như trước, "Gửi cả 2 người" hoặc chip "Người cùng vay: tên · số" (máy tính viết trên 1 dòng); khách có ≥2 người cùng vay khác nhau, có hợp đồng tắt, hoặc các hợp đồng gửi cho người khác nhau: mỗi hợp đồng 1 ô ("461/26 Người vay + Bích", "462/26 Người vay (Khánh chưa có số)", "463/26 không gửi"). Lịch sử gửi ghi nhãn "Người cùng vay · Bích" và **không hiện** hợp đồng đã tắt; tab Gửi tự động đánh dấu hợp đồng đã tắt.

**Đối chiếu mỗi lần nhập file** (`reconcileCoBorrowersAfterImport()`, không bao giờ làm hỏng lần nhập; thiếu cột thì tự bỏ qua): hợp đồng nào đang tick người cùng vay mà tên ghi trên hợp đồng đã đổi sang người khác (hoặc bị xóa) → bỏ tick, về gửi người vay, ghi tên cũ vào `co_prev_name`, **bỏ khách khỏi Danh sách OA + gửi tự động** và cảnh báo khi thêm lại. Số của người cũ vẫn giữ trong sổ (không còn hợp đồng nào ghi tên họ thì không hiện, không gửi).

**Người báo "chưa đăng ký Zalo" (-118)**: bỏ tick đúng người đó — người cùng vay: ở mọi hợp đồng ghi tên họ; người vay: ở mọi hợp đồng — người còn lại vẫn nhận; khi không còn hợp đồng nào có người nhận được thì bỏ khách khỏi OA như trước.

**Máy chủ** (`create-account`): type mới `save-contract-oa` ({ contractId, enabled?, toMain?, toCo? } — quyền Quản lý OA; kiểm tra Thôn/Xóm với nhân viên; bật gửi người cùng vay phải đã có số; hợp đồng đang bật phải còn ít nhất 1 người nhận) và `save-co-phone` ({ customerId, name, phone } — Quản lý OA hoặc Quản lý User; người đó phải có tên trên 1 hợp đồng còn dư nợ của khách). Type cũ `save-co-borrower` đã bỏ. `send-zalo-manual` dùng người nhận của đúng hợp đồng (mặc định người vay; theo cài đặt tùy chỉnh nếu có; hợp đồng tắt vẫn gửi tay được, chỉ tới người vay). `send-due-reminders` dùng cùng quy tắc, bỏ qua hợp đồng tắt. Nhật ký ghi `save-contract-oa` / `save-co-phone`. Thêm type `save-main-phone` ({ customerId, phone } — nhập số cho người vay chưa có số, xem phần Chi tiết khách hàng). Gửi tay / "Gửi OA" nhanh luôn gửi **đúng những người đã tick** của hợp đồng đó (mặc định người vay).

**Việc cần bạn làm — THEO THỨ TỰ**: (1) chạy SQL dưới đây (SQL Editor, chạy lại nhiều lần được, không ghi đè lựa chọn đã đổi; file `supabase/migrations/20261026_oa_per_contract.sql`); (2) deploy lại **`create-account`** và **`send-due-reminders`**. Làm xong 2 việc này thì dùng được; trước đó giao diện mới hiện thông báo "Chưa chạy SQL / cần deploy lại" khi bấm lưu, gửi OA vẫn chạy như cũ.

```sql
-- Gửi Zalo OA THEO TỪNG HỢP ĐỒNG (docs mục 10.83): mỗi hợp đồng có công tắc bật/tắt gửi OA + tick Người vay / Người cùng vay;
-- số điện thoại người cùng vay lưu trong "sổ người cùng vay" của khách (customers.co_people) — nhập 1 lần dùng cho mọi hợp đồng có tên người đó.
-- Chạy TRƯỚC khi deploy lại create-account + send-due-reminders. Chạy lại nhiều lần được (không ghi đè lựa chọn đã đổi).
alter table public.customers
  add column if not exists co_people jsonb not null default '[]'::jsonb;  -- [{ "name": "...", "phone": "09..." }] — sổ người cùng vay của khách

alter table public.contracts
  add column if not exists oa_enabled boolean not null default true,      -- false = hợp đồng này KHÔNG gửi OA tự động và ẩn khỏi lịch sử gửi (gửi tay vẫn được, chỉ tới người vay)
  add column if not exists oa_to_main boolean not null default true,      -- gửi cho người vay (số chính)
  add column if not exists oa_to_co boolean not null default false,       -- gửi cho người cùng vay GHI TRÊN HỢP ĐỒNG NÀY (cần có số trong co_people)
  add column if not exists oa_co_key text;                                -- tên người cùng vay (viết thường) mà tick oa_to_co đang áp dụng — đổi người thì tick tự mất hiệu lực

-- Chuyển dữ liệu cũ (mục 10.82: 1 người cùng vay / khách) sang cách lưu mới.
update public.customers
   set co_people = jsonb_build_array(jsonb_build_object('name', btrim(co_name), 'phone', coalesce(btrim(co_phone), '')))
 where co_people = '[]'::jsonb and coalesce(btrim(co_name), '') <> '';

update public.contracts ct
   set oa_to_main = coalesce(c.zalo_to_main, true),
       oa_to_co = true,
       oa_co_key = lower(regexp_replace(btrim(ct.heir_name), '\s+', ' ', 'g'))
  from public.customers c
 where c.id = ct.customer_id
   and coalesce(c.zalo_to_co, false) and coalesce(btrim(c.co_phone), '') <> ''
   and ct.heir_name is not null
   and lower(regexp_replace(btrim(ct.heir_name), '\s+', ' ', 'g')) = lower(regexp_replace(btrim(c.co_name), '\s+', ' ', 'g'))
   and ct.oa_co_key is null;
```


### 10.84. Người cùng vay còn được lưu lại sau khi hợp đồng tất toán — lần vay sau dùng lại số luôn (BẮT BUỘC chạy SQL, rồi deploy lại Edge Function create-account)

**Vấn đề**: nhập file (đồng bộ đầy đủ) thì hợp đồng đã tất toán / không còn trong file bị xóa; hồ sơ khách hết dư nợ **và chưa có tài khoản Use** cũng bị dọn — kéo theo sổ người cùng vay (`customers.co_people`) mất. Lần vay sau phải nhập lại số điện thoại của người cùng vay.

**Cách làm**
- Khách **có tài khoản Use**: hồ sơ không bị dọn → sổ người cùng vay (tên + số) nằm sẵn trong hồ sơ; lần vay sau hợp đồng ghi đúng tên người đó (không phân biệt hoa/thường, khoảng trắng thừa) thì dùng luôn số đã lưu, không phải nhập lại.
- Khách **chưa có tài khoản Use** bị dọn: trước khi xóa hồ sơ, máy chủ **cất** sổ người cùng vay vào bảng mới `co_people_archive` (khóa là **CCCD** của khách; gộp với bản đã cất trước đó, bản mới đè bản cũ cùng tên). Lần nhập sau, khách được tạo lại từ file (cùng CCCD) mà hợp đồng ghi đúng người cùng vay đó thì máy chủ **điền lại số** vào sổ của khách (`restoreCoPeopleFromArchive`, chạy trong `reconcileCoBorrowersAfterImport`). Không đè người đã có trong sổ (kể cả khi số đang để trống — đó là lựa chọn của bạn); số trùng số người vay thì bỏ qua.
- **Giữ trạng thái tick (người vay / người cùng vay)**: mỗi lần nhập file, TRƯỚC khi ghi/xóa bất cứ thứ gì, máy chủ ghi **lựa chọn gửi hiện tại của từng người cùng vay** vào sổ của khách (`co_people[].oa = { toMain, toCo }`, lấy từ các hợp đồng còn dư nợ đang ghi tên người đó: có hợp đồng tick người cùng vay thì lấy tick đó, không có thì mặc định "chỉ người vay"; người không còn trên hợp đồng nào thì giữ nguyên lựa chọn đã ghi). Sau khi nhập, **hợp đồng MỚI** (vừa tạo trong lần nhập đó) ghi **đúng người cùng vay** đó và người đó có số điện thoại thì được **tick lại y như trước** (`applyCoPrefToNewContracts`) — dù khác số hợp đồng / số tiền, dù hợp đồng cũ vừa tất toán cùng lần nhập hay vay lại sau cả thời gian dài (lựa chọn được cất cùng sổ trong `co_people_archive` khi hồ sơ bị dọn). **Đổi sang người cùng vay khác** thì không có lựa chọn của người mới → hợp đồng mới mặc định gửi người vay. Hợp đồng cũ (không phải mới) không bị đụng; hợp đồng bị xóa tay bằng nút Xóa hợp đồng thì lựa chọn của lần nhập gần nhất vẫn còn trong sổ. Hợp đồng tắt gửi OA (công tắc) không được thừa kế — hợp đồng mới luôn bật.
- Xóa khách bằng tay (nút xóa khách hàng) **không** cất sổ. Chưa chạy SQL thì bước cất/điền bị bỏ qua, không làm hỏng lần nhập.
- **Gửi tự động** gửi đúng người theo tùy chỉnh của **từng hợp đồng** (`contractRecipients` trong `send-due-reminders`): hợp đồng tắt không gửi, người cùng vay chỉ nhận hợp đồng có tên họ và đã tick, người báo chưa đăng ký Zalo thì tự bỏ tick — đã có kiểm thử riêng cho từng trường hợp.

**Việc cần bạn làm — THEO THỨ TỰ**: (1) chạy SQL dưới đây (SQL Editor; file `supabase/migrations/20261027_co_people_archive.sql`); (2) deploy lại Edge Function **`create-account`**. `send-due-reminders` không đổi.

```sql
-- Cất sổ người cùng vay (tên + số điện thoại) theo CCCD của khách khi hồ sơ khách bị dọn lúc nhập file (hết dư nợ, chưa có tài khoản Use) — docs mục 10.84.
-- Lần vay sau, khách được tạo lại từ file mà hợp đồng ghi đúng người cùng vay đó thì dùng lại luôn số đã lưu.
-- Chạy TRƯỚC khi deploy lại create-account. Chạy lại nhiều lần được. Bảng chỉ truy cập qua Edge Function (service role);
-- không cấp quyền gì cho anon/authenticated nên trình duyệt không đọc/ghi trực tiếp được.
create table if not exists public.co_people_archive (
  cccd text primary key,                                   -- CCCD của khách (người vay)
  people jsonb not null default '[]'::jsonb,                -- [{ "name": "TRẦN THỊ BÍCH", "phone": "0988777666" }]
  updated_at timestamptz not null default now()
);

alter table public.co_people_archive enable row level security;
revoke all on public.co_people_archive from anon, authenticated;
grant select, insert, update, delete on public.co_people_archive to service_role;
```


### 10.85. Nhập số điện thoại người cùng vay từ file Excel (CẦN deploy lại Edge Function create-account; không cần SQL mới)

**Dùng để**: điền hàng loạt số điện thoại người cùng vay (lấy từ file khách hàng của quỹ) thay vì nhập tay từng người ở chi tiết khách hàng.

**File**: bảng Excel (.xls/.xlsx), dòng tiêu đề (trong 15 dòng đầu) có cột **"Số HĐTD"** và cột **"SĐT người cùng vay"** (hoặc "SĐT người thừa kế" / "Số điện thoại người cùng vay"…; chữ hoa/thường, dấu không quan trọng). Các cột khác bỏ qua. File mẫu: `SDT_nguoi_cung_vay_day_du.xlsx` — 524 dòng (STT 1–524) theo đúng thứ tự trong ảnh danh sách hợp đồng, số điện thoại tra từ file KH.xls: cột "Người thừa kế" của danh sách là **mã khách hàng** của người cùng vay → tra `MA_KHACH_HANG` trong KH.xls → lấy `SO_DI_DONG` (mã `0` hoặc để trống = không có người cùng vay).

**Cách dùng**: Khách hàng & Hợp đồng → **Nhập từ Excel** → mục **"File số điện thoại người cùng vay"** → chọn file → **Đọc file & xem trước số điện thoại**. Màn hình hiện: sẽ lưu bao nhiêu số cho bao nhiêu khách, các dòng bỏ qua (kèm lý do), danh sách dòng cần chú ý và danh sách số sẽ lưu — **chưa ghi gì** cho đến khi bấm **Lưu N số điện thoại**. Chạy lại cùng file được (số y hệt thì bỏ qua).

**Khớp thế nào** (máy chủ, type `import-co-phones`): mỗi dòng theo **Số HĐTD** → hợp đồng còn dư nợ → khách của hợp đồng + **tên người cùng vay ghi trên hợp đồng đó** (cột D file số 1, `heir_name`); số điện thoại được lưu vào **sổ người cùng vay** của khách (`customers.co_people`) — y như nút "Nhập số điện thoại" ở chi tiết khách. Số trong file được chuẩn hóa: bỏ khoảng trắng/dấu chấm/gạch nối; ô số bị mất số 0 đầu (9 chữ số) thì thêm lại; `+84…`/`84…` đổi về `0…`; phải đủ **10 số, bắt đầu bằng 0**. Chỉ **thêm** số; không xóa gì, **không tick gửi OA**, không đụng hợp đồng.

**Các dòng bị bỏ qua** (có đếm + hiện lý do): ô SĐT trống · Số HĐTD không có trên web · hợp đồng đã tất toán · hợp đồng chưa ghi tên người cùng vay (hoặc ghi chính người vay) · SĐT sai định dạng · trùng số của người vay · khách ngoài Thôn/Xóm được gán (nhân viên) · **đã lưu số khác** với số trong file → **giữ nguyên số đã lưu**, trừ khi bật ô **"Ghi đè cả số đã lưu khác số trong file"** (xem trước tính lại ngay).

**Quyền**: toàn quyền, hoặc quản trị viên có cờ Quản lý User / Quản lý OA (nhân viên chỉ khách trong Thôn/Xóm được gán). Nút nằm trong cửa sổ Nhập từ Excel (chỉ quản trị viên toàn quyền thấy nút Nhập từ Excel). Quá 5000 dòng một lần thì từ chối. Lưu giữ nguyên lựa chọn gửi OA (`oa`) và các người cùng vay khác trong sổ.

**Việc cần bạn làm**: deploy lại Edge Function **`create-account`**. Không cần chạy SQL mới (dùng cột `co_people` của mục 10.83).

### 10.86. Giao diện: thanh Tìm kiếm + nút Tạo User, thứ tự mới nhất trước, ô lọc "Chưa có người nhận" (chỉ cập nhật web — KHÔNG cần SQL, KHÔNG cần deploy Edge Function)

- **Quản lý User**: ô tìm kiếm và nút **Tạo User** nằm chung 1 hàng (cùng kiểu trang Quản lý OA), phần còn lại của trang giữ nguyên như cũ.
- **Khách hàng & Hợp đồng — thứ tự mặc định**: hợp đồng mới nhất lên trước. Xếp theo **ngày vay** mới nhất; cùng ngày vay thì theo **số thứ tự HĐTD** lớn hơn.
  Số HĐTD dạng `461/26`: `461` là số thứ tự (khóa chính), `26` chỉ là năm (chỉ xét sau cùng). Khách nào có hợp đồng mới nhất thì lên đầu danh sách; trong 1 khách các
  hợp đồng cũng xếp mới → cũ (`js/lib/contractOrder.js`). Các kiểu sắp xếp khác (Gốc/Lãi, Quá hạn, Gần đến hạn) giữ nguyên.
- **Số điện thoại người cùng vay** (chi tiết khách hàng): bấm **Enter** trong ô nhập số là Lưu (số sai thì báo lỗi, giữ ô nhập); cạnh số có nút **sao chép** (chép dãy số liền, ghi Nhật ký như sao chép số người vay).
- **Quản lý OA → Danh sách OA**: không có nhóm "chưa có người nhận" — khách chưa chọn người nhận (hoặc mọi hợp đồng đang tắt) mặc định tính là **Người vay**, nên các ô lọc
  *Người vay + Người cùng vay + Cả 2 người* luôn cộng lại đúng bằng *Tất cả*.
- **Khách chưa có số điện thoại nào để gửi** (người vay chưa có số và người cùng vay cũng chưa có số) **tự ra khỏi Danh sách OA**: không hiện ở danh sách, số đếm và chi tiết khách hàng
  (hiện "chưa thêm", và không thêm lại được — cùng quy tắc chặn thêm ở mục 10.84). Dòng trong máy chủ (`zalo_customers`) **không bị xóa** — khi khách có số điện thoại trở lại thì tự hiện lại
  (`oaListable` trong `js/state.js`). Gửi tự động trên máy chủ vốn đã bỏ qua khách không có người nhận nên không gửi nhầm.

### 10.87. Lịch sử gửi tin: hiện gửi cho AI, gộp lần gửi cho 2 người thành 1 dòng (chỉ cập nhật web — KHÔNG cần SQL, KHÔNG cần deploy Edge Function)

- Quản lý OA → **Lịch sử gửi**: mỗi dòng là 1 **lần gửi** — trạng thái · khách + số hợp đồng · **Gửi tới** (từng người nhận: *Người vay* / *Người cùng vay · tên* / *Số khác*, kèm số điện thoại đã gửi) · Tự động/Gửi tay + Báo lãi/Đến hạn · giờ.
  Máy chủ vẫn ghi mỗi người nhận 1 dòng `zalo_send_log`; màn hình gộp lại (`js/lib/sendLogGroups.js`): cùng khách + hợp đồng + loại tin + cách gửi (tự động / gửi tay + người bấm), cách nhau tối đa 2 phút, gửi tới số khác nhau → 1 lần gửi.
  Gửi lại cùng 1 số (thử lại sau lỗi) vẫn là lần gửi riêng.
- Người nhận được tra bằng cách so số đã gửi với số người vay, người cùng vay ghi trên hợp đồng đó, rồi sổ người cùng vay của khách (`logRecipient` trong `js/lib/coBorrower.js`); không khớp ai → *Số khác*.
- Một lần gửi cho 2 người mà kết quả khác nhau: biểu tượng cảnh báo vàng, mỗi chip có ✓/✕, dòng lỗi ghi rõ người lỗi. "Lỗi" tính cả lần gửi có người nhận bị lỗi. Ô *Thành công* đầu trang đếm theo lần gửi.
- Bộ lọc **Trạng thái** gồm 3 nút đều nhau Tất cả / Thành công / Lỗi (kèm số đếm theo ô tìm kiếm + khoảng ngày); vừa khung điện thoại. Đã bỏ lọc theo người nhận cho đỡ rối — người nhận vẫn hiện ở từng dòng và tìm được bằng ô tìm kiếm.

### 10.88. "Đã gửi Zalo ... gần nhất" lưu mãi theo hợp đồng + ô tìm kiếm ở Lịch sử gửi (chỉ cập nhật web — KHÔNG cần SQL, KHÔNG cần deploy Edge Function)

- Dòng **"Đã gửi Zalo tự động/bằng tay gần nhất ngày …"** (chi tiết hợp đồng, kèm thời gian chờ 5 ngày giữa 2 lần gửi tay) trước đây chỉ đọc nhật ký đã tải về máy — **31 ngày gần nhất, tối đa 1.000 dòng** — nên hợp đồng gửi lần cuối cách đây lâu bị mất dòng này.
  Nay mở chi tiết hợp đồng, màn hình tra thêm **thẳng nhật ký `zalo_send_log` trên máy chủ** (lưu mãi, theo `contract_id`) lần gửi thành công mới nhất của đúng hợp đồng đó (`fetchLastSuccessfulZaloSend` trong `js/state.js`) rồi lấy ngày mới nhất giữa 2 nguồn.
  Nhật ký gắn với hợp đồng chứ không gắn với danh sách Gửi tự động, nên bỏ rồi thêm lại gửi tự động không làm mất. Hợp đồng bị xóa (tất toán) thì máy chủ vẫn giữ các dòng nhật ký nhưng bỏ liên kết hợp đồng (xem phần nhập file).
- **Danh sách OA**: khách **mới thêm vào OA hiện đầu tiên** (sắp theo `zalo_customers.added_at` giảm dần; dòng cũ không có ngày xuống cuối) — `listZaloCustomers` trong `js/state.js`.
- **Lịch sử gửi**: hàng đầu có **ô tìm kiếm** (tên khách không phân biệt dấu, số HĐTD, số điện thoại của khách hoặc người đã nhận tin — gõ có hay không có dấu cách đều được, tên người cùng vay), rồi 2 ô **Từ ngày / Đến ngày** cân đối (điện thoại: tìm kiếm 1 hàng, 2 ô ngày 1 hàng; máy tính: 1 hàng 3 ô). Các nút lọc và số đếm tính theo kết quả tìm.

### 10.89. Lịch sử gửi ghi sẵn NGƯỜI NHẬN lúc gửi — không còn bị "Số khác" khi số điện thoại sửa sau (CẦN chạy SQL, rồi deploy lại CẢ 2 Edge Function)

**Vì sao trước đây có dòng "Số khác"**: nhật ký `zalo_send_log` chỉ lưu *số điện thoại đã gửi*; trang Lịch sử gửi đoán người nhận bằng cách so số đó với số người vay / người cùng vay **hiện tại**.
Nếu sau lần gửi, số người cùng vay bị sửa hoặc xóa (VD nhập nhầm số, gửi báo "chưa đăng ký Zalo", rồi nhập lại số đúng) hoặc hồ sơ khách đổi, thì số cũ không còn khớp ai nên hiện "Số khác".

**Cách sửa**: lúc gửi, máy chủ ghi thêm 2 cột vào dòng nhật ký: `recipient_who` (`main` = người vay, `co` = người cùng vay) và `recipient_name` (tên người cùng vay trên hợp đồng). Màn hình dùng đúng 2 cột này khi có;
dòng cũ chưa có cột thì vẫn so số như trước (chỉ lần gửi MỚI mới đúng tuyệt đối). Hàm `logRecipient` trong `js/lib/coBorrower.js`.

**Việc cần bạn làm** (chưa làm thì mọi thứ vẫn chạy như cũ — máy chủ tự ghi lại không có 2 cột khi chưa có cột, nên không mất nhật ký và không hỏng việc gửi):

1. Chạy SQL trong Supabase → SQL Editor (`supabase/migrations/20261028_zalo_log_recipient.sql`):

```sql
alter table zalo_send_log add column if not exists recipient_who text check (recipient_who in ('main', 'co'));
alter table zalo_send_log add column if not exists recipient_name text;
```

2. Deploy lại 2 Edge Function: **`create-account`** và **`send-due-reminders`** (code trong `supabase/functions/`).

### 10.90. Nhập số người cùng vay: cảnh báo trùng số với ai nhưng vẫn lưu được (CẦN deploy lại Edge Function `create-account` — chỉ cho trường hợp trùng số người vay của chính khách; không cần SQL)

Ông A vay chung với bà B, ông C cũng vay chung với bà B → bà B có mặt ở nhiều khách nên số của bà trùng là chuyện bình thường. Vì vậy:

- Gõ đủ 10 số ở ô *Số điện thoại của …* (chi tiết khách hàng → Người cùng vay), màn hình hiện khung vàng **"Số này trùng với N người — vẫn lưu được"**, liệt kê tối đa 4 người: *người vay* của khách nào, *người cùng vay* của khách nào, hoặc *chính người vay của khách này* (kèm ghi chú gửi OA chỉ gửi 1 tin cho số đó). Hàm `phoneHolders` (`js/lib/coBorrower.js`).
- Bấm Lưu / Enter vẫn lưu bình thường; thông báo sau khi lưu có thêm "Lưu ý: trùng số với …".
- Trước đây số người cùng vay trùng số người vay của chính khách bị chặn ("Trùng số của người vay") ở cả màn hình lẫn máy chủ (`save-co-phone`): nay bỏ chặn. Khi trùng số người vay của chính khách, người cùng vay không tick riêng được (gửi OA chỉ 1 tin), như cũ.
- Trùng với khách khác thì máy chủ trước giờ không chặn nên không cần deploy; chỉ trường hợp trùng số người vay của chính khách mới cần deploy lại `create-account`.
- Ô nhập số cho **người vay** (khi chưa có số) và nhập từ file Excel (bỏ qua dòng trùng số người vay) giữ nguyên như cũ.

### 10.91. Khách hàng & Hợp đồng: bấm ô tìm kiếm đỡ khựng (chỉ cập nhật web)

- Mỗi lần dữ liệu tải xong (mở trang, quay lại ứng dụng...) màn hình trước đây **vẽ lại cả danh sách** dù không có gì đổi — vừa vào trang là bị vẽ 2 lần, bấm ô tìm kiếm đúng lúc đó thì bàn phím phải chờ. Nay `draw()` dựng sẵn mã HTML từng khách rồi so với lần vẽ trước (`customer-ledger-wrap.__sig`): **giống hệt thì không đụng tới màn hình**; có đổi (số dư, hợp đồng, từ khóa tìm...) thì vẽ lại như cũ.
- Danh sách dài nạp dần theo đợt nhỏ hơn (30 khách/đợt thay vì 80) và **nhường chỗ cho thao tác đang chờ** (`navigator.scheduling.isInputPending`) — chạm vào ô tìm kiếm không phải chờ hết đợt nạp.
- Ô tìm kiếm dùng chung (`searchBoxHtml`) tắt gợi ý tự điền / tự sửa / kiểm tra chính tả và đặt phím Enter là "Tìm" cho bàn phím hiện nhanh, không gạch chân tên người.

### 10.92. Ghi chú & nhắc việc theo khách hàng (BẮT BUỘC chạy SQL; không cần deploy Edge Function)

Mỗi khách có thẻ **Ghi chú & nhắc việc** trong hồ sơ (cột trái, trên cùng): thu gọn mặc định, chỉ hiện số việc; nút vàng **＋ Ghi chú** để thêm; bấm vào thẻ mới mở danh sách (tab *Cần làm / Ghi chú / Đã xong*), bấm từng dòng mới hiện chi tiết + nút xử lý.

- **Kiểu nhắc** (cột `kind`): `none` (ghi chú thường), `after` (hẹn sau N ngày, 1–365), `date` (ngày cụ thể), `monthly` (hàng tháng vào ngày D, chỉ cho **1–30** vì ngày 31 ít tháng có; tháng ngắn hơn như tháng 2 lấy ngày cuối tháng). **Kỳ nhắc đầu tiên**: ngày D **gần nhất kể từ hôm nay (kể cả hôm nay)** — ví dụ hôm nay 09/12, chọn ngày 10 → nhắc 10/12; chọn ngày 8 (đã qua) → 08/01. (Trước bản 1.0.66 có quy tắc "còn dưới 10 ngày thì sang tháng sau"; đã bỏ theo chủ quỹ, xem mục 10.159.) Ngày nhắc kế tiếp lưu ở `remind_on`. Mẫu nhanh: *Trả gốc hàng tháng*, *Hẹn trả sau … ngày*, *Hẹn gọi lại*, *Ghi chú thường*. Có thể kèm số tiền (`amount`) và gắn với 1 hợp đồng (`contract_id`).
- **Đến hạn** = ngày nhắc ≤ hôm nay (giờ máy). Việc đến hạn hiện ở **Tổng quan → Cần chú ý → "Nhắc việc đến hạn"** (dòng đầu, chỉ hiện khi có việc; đỏ nếu có việc trễ). Bấm vào mở danh sách theo từng khách, ghi chú đổ ra sẵn với nút **Đã thu/Đã xử lý · Hoãn (1/3/7 ngày) · Sửa**, mỗi khách có **Gọi** và **Mở hồ sơ**.
- **Đã thu / Đã xử lý**: việc một lần → `status='done'` (ghi `done_by`, `done_at`); việc hàng tháng → ngày nhắc nhảy sang kỳ kế tiếp (nút **Hoãn** hiện ô tự nhập số ngày 1–365, kèm dòng "Nhắc lại vào …"; Enter = Hoãn) (sau cả hôm nay lẫn ngày đang nhắc), vẫn mở. Mỗi lần *hoàn thành / hoãn* ghi 1 dòng vào `customer_note_log` (tab *Đã xong* đọc từ đây). Nút này chỉ đánh dấu nhắc việc, KHÔNG đụng vào dư nợ/lãi của hợp đồng.
- Ghi chú gắn hợp đồng đã tất toán thì tự ngừng nhắc (hiện như ghi chú thường).
- **Ai thấy**: `visibility='all'` — mọi quản trị viên thấy khách đó (nhân viên chỉ thấy khách thuộc địa bàn mình, nhờ RLS bảng `customers`); `visibility='me'` — chỉ người tạo. Mọi quản trị viên/nhân viên thêm, sửa, hoàn thành, hoãn được; xóa: người tạo hoặc quản trị toàn quyền. Thao tác ghi vào Nhật ký (`ui-note-add/edit/done/snooze/delete`, không ghi nội dung ghi chú).
- **Chấm đỏ có số**: khi có việc đến hạn (trễ hoặc hôm nay) hiện số đỏ như tin nhắn ở 3 chỗ — ngay khung **Nhắc việc đến hạn** ở Cần chú ý (menu Tổng quan cũng có số đỏ nổi cùng số việc, tự mất khi xử lý hết), góc ảnh đại diện khách trong **Khách hàng & Hợp đồng** (điện thoại: ngay cạnh tên), số cạnh tiêu đề thẻ Ghi chú (đỏ khi có việc đến hạn, xanh đậm khi chỉ có ghi chú/việc sắp tới), và dòng **Nhắc việc đến hạn** ở Cần chú ý. App tải danh sách việc đang mở (`loadOpenNotes`, tối đa 8 giây/lần, các màn hình dùng chung 1 lần tải) mỗi khi vẽ lại màn hình.
- Thẻ trong hồ sơ: máy tính (≥ 760px) nằm cột phải dưới khung Hợp đồng, điện thoại ở trên cùng; nút **＋ Ghi chú** đứng riêng (không phải vùng bấm mở/đóng cả dòng); form: *Mẫu nhanh* 4 ô đều nhau (2×2 trên điện thoại), *Hẹn sau* nhập thẳng số ngày (có nút − / +), *Ngày cụ thể* nhập dd/mm/yyyy hoặc bấm lịch.
- Lõi tính ngày ở `js/lib/customerNotes.js` (kiểm thử `tests/customerNotes.test.mjs`); dữ liệu ở `js/state.js` (`loadNotesForCustomer`, `loadOpenNotes` — tải lại tối đa 8 giây/lần ở Tổng quan, `saveNote`, `completeNote`, `snoozeNote`, `deleteNote`, `listDueNotes`); giao diện ở `js/views/admin/customerNotes.js`.

**Việc cần bạn làm**: chạy đoạn SQL sau trong Supabase Dashboard → SQL Editor (chạy lại nhiều lần được). Chưa chạy thì app vẫn dùng bình thường; bấm lưu ghi chú sẽ báo "Chưa tạo bảng ghi chú trên máy chủ".

```sql
-- Ghi chú & nhắc việc theo khách hàng (docs mục 10.92). An toàn chạy lại nhiều lần.
create table if not exists customer_notes (
  id text primary key,
  customer_id text not null references customers(id) on delete cascade,
  contract_id text references contracts(id) on delete set null,
  body text not null check (char_length(body) between 1 and 300),
  kind text not null default 'none' check (kind in ('none', 'after', 'date', 'monthly')),
  after_days int check (after_days between 1 and 365),
  monthly_day int check (monthly_day between 1 and 30),
  remind_on date,
  amount bigint check (amount >= 0),
  visibility text not null default 'all' check (visibility in ('all', 'me')),
  status text not null default 'open' check (status in ('open', 'done')),
  created_by text references admins(id) on delete set null,
  created_by_name text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  done_by text references admins(id) on delete set null,
  done_by_name text,
  done_at timestamptz
);
create index if not exists customer_notes_customer_idx on customer_notes (customer_id, status);
create index if not exists customer_notes_due_idx on customer_notes (status, remind_on);

create table if not exists customer_note_log (
  id text primary key,
  note_id text not null references customer_notes(id) on delete cascade,
  customer_id text not null references customers(id) on delete cascade,
  contract_id text,
  action text not null check (action in ('done', 'snooze')),
  body text not null default '',
  due_on date,
  amount bigint,
  by_id text references admins(id) on delete set null,
  by_name text not null default '',
  created_at timestamptz not null default now()
);
create index if not exists customer_note_log_customer_idx on customer_note_log (customer_id, created_at desc);

alter table customer_notes enable row level security;
alter table customer_note_log enable row level security;
grant select, insert, update, delete on customer_notes to anon, authenticated, service_role;
grant select, insert on customer_note_log to anon, authenticated, service_role;

drop policy if exists "admins read notes" on customer_notes;
create policy "admins read notes" on customer_notes
  for select using (
    (auth.jwt() ->> 'app_role') = 'admin'
    and (visibility = 'all' or created_by = (auth.jwt() ->> 'row_id'))
    and exists (select 1 from customers c where c.id = customer_notes.customer_id)
  );

drop policy if exists "admins add notes" on customer_notes;
create policy "admins add notes" on customer_notes
  for insert with check (
    (auth.jwt() ->> 'app_role') = 'admin'
    and created_by = (auth.jwt() ->> 'row_id')
    and exists (select 1 from customers c where c.id = customer_notes.customer_id)
  );

drop policy if exists "admins update notes" on customer_notes;
create policy "admins update notes" on customer_notes
  for update using (
    (auth.jwt() ->> 'app_role') = 'admin'
    and (visibility = 'all' or created_by = (auth.jwt() ->> 'row_id'))
    and exists (select 1 from customers c where c.id = customer_notes.customer_id)
  ) with check (
    (auth.jwt() ->> 'app_role') = 'admin'
    and (visibility = 'all' or created_by = (auth.jwt() ->> 'row_id'))
    and exists (select 1 from customers c where c.id = customer_notes.customer_id)
  );

drop policy if exists "owner or super delete notes" on customer_notes;
create policy "owner or super delete notes" on customer_notes
  for delete using (
    (auth.jwt() ->> 'app_role') = 'admin'
    and exists (select 1 from customers c where c.id = customer_notes.customer_id)
    and (
      created_by = (auth.jwt() ->> 'row_id')
      or exists (select 1 from admins a where a.id = (auth.jwt() ->> 'row_id') and a.role = 'super')
    )
  );

drop policy if exists "admins read note log" on customer_note_log;
create policy "admins read note log" on customer_note_log
  for select using (
    (auth.jwt() ->> 'app_role') = 'admin'
    and exists (select 1 from customer_notes n where n.id = customer_note_log.note_id)
  );

drop policy if exists "admins add note log" on customer_note_log;
create policy "admins add note log" on customer_note_log
  for insert with check (
    (auth.jwt() ->> 'app_role') = 'admin'
    and by_id = (auth.jwt() ->> 'row_id')
    and exists (select 1 from customer_notes n where n.id = customer_note_log.note_id)
  );
```

- **Báo trước 3 ngày**: ghi chú hẹn trong 3 ngày tới cũng được đưa vào "Nhắc việc đến hạn" (số đỏ ở menu Tổng quan, khung Cần chú ý ghi "N sắp đến hạn", danh sách đến hạn nhãn "Còn N ngày"). Ghi chú vừa tạo / vừa sửa / vừa Hoãn hôm nay mà hẹn trong 3 ngày tới thì chưa báo trước (đến ngày mới hiện), để Hoãn không bị hiện lại ngay. Không cần SQL.

### 10.93 Chi tiết hợp đồng — giao diện mới (không cần SQL)

- Cửa sổ chi tiết hợp đồng (`openContractView` trong `js/views/admin/customers.js`, kiểu `.cv-*` ở cuối `css/styles.css`) đổi giao diện cùng phong cách "Chi tiết khách hàng": đầu trang xanh ngọc viền vàng một dòng (số hợp đồng, nhãn tình trạng, tên khách, thanh tiến độ ngày vay → đến hạn), bốn khung số liệu nổi (Dư nợ hiện tại, Gốc đã trả, Lãi cộng dồn + ô ngày, Số ngày lãi) và dòng "Cách tính lãi" nằm trọn một hàng (chữ tự thu nhỏ vừa hàng).
- Nút **Gọi** ở đầu trang thay cho số điện thoại: người vay và người cùng vay (tên cùng một hàng, mỗi người một nút). Số người cùng vay lấy từ sổ người cùng vay của khách. Ai chưa có số thì tự ẩn nút Gọi của người đó. Bấm Gọi (và bấm số ở dòng SĐT) ghi lượt gọi vào lịch sử cuộc gọi như nút "Gọi ngay" ở chi tiết khách hàng, phân biệt người vay / người cùng vay.
- Nhãn tình trạng chỉ hiện khi hợp đồng sắp đến hạn hoặc quá hạn (đúng điều kiện cũ của dòng cảnh báo); khung "Liên hệ và gửi thông báo" ẩn khi hợp đồng đã tất toán. Trên điện thoại ẩn dòng nhãn "Cách tính lãi" và nút In giấy báo; nút gửi thông báo nhỏ hơn máy tính.
- Giữ nguyên mọi chức năng và mã phần tử (`#ct-asof`, `#ct-days`, `#qr-*`, `#btn-*-ct`, `#del-contract`…); không đổi công thức tính lãi.

### 10.94 Gửi Zalo OA gọn hơn + chọn người nhận ở chi tiết hợp đồng (không cần SQL)

- Chi tiết khách hàng (khách nhiều hợp đồng), điện thoại: mỗi hợp đồng trong "Gửi Zalo OA theo từng hợp đồng" gọn thành 1 hàng (công tắc, số hợp đồng + Gốc, hai ô tick người nhận); máy tính giữ nguyên.
- Chi tiết hợp đồng, khung "Liên hệ và gửi thông báo": thêm khối "Gửi Zalo OA tới" (2 ô tick Người vay / Người cùng vay, không ghi lại tên hay số hợp đồng) cho riêng hợp đồng đang xem, lưu bằng `save-contract-oa` như bên chi tiết khách hàng (không cho bỏ hết người nhận). Chỉ hiện khi tài khoản quản lý OA, hợp đồng còn hiệu lực, đang bật gửi OA và có người cùng vay; ô chưa có số điện thoại bấm sẽ nhắc nhập số ở chi tiết khách hàng. Công tắc bật/tắt hợp đồng vẫn nằm ở chi tiết khách hàng.
- Người cùng vay chưa có số: bấm ô "Người cùng vay" trong khối "Gửi Zalo OA tới" hiện khung nhập số ngay tại chi tiết hợp đồng (Enter = Lưu, cảnh báo trùng số như chi tiết khách). Lưu xong số được ghi vào hồ sơ khách (`save-co-phone`), bật gửi OA cho hợp đồng này, chi tiết hợp đồng mở lại và chi tiết khách phía sau tự cập nhật. Người vay chưa có số vẫn nhắc nhập ở chi tiết khách.
- Chi tiết hợp đồng trên máy tính: "Tài sản bảo đảm" nằm dưới "Thông tin hợp đồng" (cột trái); "Liên hệ và gửi thông báo" lên đầu cột phải, "Gửi mã QR" ngay dưới (điện thoại giữ thứ tự cũ). Khung gọn hơn: giãn dòng và lề giảm, ô SMS / Thông báo / Zalo thấp còn khoảng 63px, dòng tài sản chữ nhỏ (nhãn "GIÁ TRỊ" nhỏ phía trên số tiền). Dòng "Đã thêm vào gửi tự động N tháng" in đậm xanh đậm. Đầu trang: khách chỉ 1 người thì tên nằm sát trái và nút Gọi ngay sau tên (như khi có người cùng vay).
- Khung "Thông tin hợp đồng": dưới dòng SĐT thêm dòng "SĐT người cùng vay" (nút sao chép + số bấm để gọi, ghi lượt gọi người cùng vay), chỉ hiện khi người cùng vay có số.

### 10.95 Giao diện khách hàng mới (Mẫu 3) — không cần SQL

- Khách đăng nhập (điện thoại và máy tính): **Trang chủ**, **Chi tiết hợp đồng** và cửa sổ **Thanh toán** đổi sang giao diện cùng theme quản trị (`js/views/dashboard.js`, `js/views/contractDetail.js`, `js/components/customerHero.js`; CSS khối `.cw-*` cuối `css/styles.css`). Chữ nội dung, mã phần tử (`#btn-thanh-toan`, `#qr-img`, `#btn-download-qr`, `#btn-share-qr`, `#principal-input`…) và logic thanh toán / QR giữ nguyên.
- Trang chủ máy tính: các ô nằm vắt qua đáy đầu trang; bố cục đã được cân đối lại ở mục 10.97.
- Đầu trang cũ (`#app-header`) bị ẩn ở 2 trang này bằng lớp `cw-off`, trang Tài khoản và Yêu cầu tư vấn giữ giao diện cũ. Nút mũi tên quay lại nằm trong đầu trang mới.

### 10.96 Lịch sử gửi tin: số lần thành công / lỗi theo từng ngày (không cần SQL)

- Tab "Lịch sử gửi tin" (`js/views/admin/zaloOA.js`): tiêu đề mỗi ngày ghi thêm "N lần · X thành công · Y lỗi" (xanh = thành công, đỏ = lỗi, xám khi bằng 0). Tính theo từng lần gửi như 3 nút trạng thái; lần gửi được cho một người nhưng lỗi với người còn lại tính là lỗi. Số theo đúng các dòng đang hiện (đang lọc "Lỗi" thì ngày chỉ còn số lỗi).

### 10.97 Cân đối lại khung giao diện khách hàng + font khung "Thông tin hợp đồng" (không cần SQL)

- Máy tính: nội dung khách tối đa 980px và căn giữa (`.cw-wrap`), đầu trang gọn hơn. Trang chủ dùng lưới `.cw-main` (hai kiểu `.one` / `.multi`), điện thoại xếp dọc như cũ.
- Khách có đúng **1 hợp đồng** (`.cw-main.one`): thẻ hợp đồng (`.cw-feat`) nổi lên đầu trang thay cho ô Tổng dư nợ và bỏ tiêu đề "Hợp đồng vay của bạn"; máy tính: bên phải là ô "Yêu cầu vay mới" và khung Liên hệ hỗ trợ (ô Hotline riêng ẩn vì khung hỗ trợ đã có số + nút Gọi).
- Khách **nhiều hợp đồng** (`.cw-main.multi`): ô Tổng dư nợ bên trái, "Yêu cầu vay mới" + "Hotline" thành 2 ô thấp xếp chồng bên phải; thẻ hợp đồng 2 cột; Liên hệ hỗ trợ thành 1 hàng (màn rộng từ 1180px) hoặc 2 hàng. Khách có nhiều hợp đồng nhưng chỉ 1 đang vay (còn lại đã tất toán) vẫn không hiện ô Tổng dư nợ (`.nd`), 2 ô nhỏ nằm cạnh nhau.
- Chi tiết hợp đồng (máy tính): 2 cột cân nhau. Cột trái: bảng thông tin + nút "Liên hệ tư vấn"; cột phải: "Lãi đến nay" + "Thanh toán" + ghi chú đỏ. Điện thoại giữ thứ tự cũ (nhờ `order`, hai cột `.cw-c1` / `.cw-c2` là `display: contents`).
- Cửa sổ Thanh toán (máy tính): rộng 800px, 2 cột (nhập tiền / nút tải + chia sẻ ở trái, ảnh QR ở phải, lớp `.pay-qr`); điện thoại giữ 1 cột. Logic thanh toán / QR không đổi.
- Hotline để trống thì ẩn dòng Hotline trong khung hỗ trợ, ô "Yêu cầu vay mới" chiếm cả hàng.
- Bảng thông tin ở chi tiết hợp đồng (khách): bỏ dòng chấm nối giữa nhãn và số liệu, nhãn nằm trái, số liệu nằm phải.
- Chi tiết hợp đồng (admin): khung "Thông tin hợp đồng" (`.cv-c-info`) dùng chữ có chân của theme (`--font-serif`, đậm vừa 16px) cho số liệu và số điện thoại; nhãn giữ Inter xám.
- Chi tiết hợp đồng (admin), 4 ô số liệu (`.cv-cells`): các số tiền cùng hàng nằm trên một đường chân chữ (số "Gốc đã trả" nhỏ hơn và màu nhạt hơn số "Dư nợ hiện tại" nhưng vẫn thẳng hàng, nhờ `padding-top` bù theo cỡ chữ ở `.cv-val`), dòng ghi chú / ô ngày ("Đến [ngày]", "Từ [ngày]") cũng cùng một hàng — hai biến `--cv-vh` (hàng số liệu) và `--cv-nh` (hàng ghi chú) dùng chung cho mọi ô, cả điện thoại (2x2) lẫn máy tính (4 ô). Khi số quá dài phải thu nhỏ, các số lớn cùng hàng thu nhỏ như nhau và số "Gốc đã trả" thu nhỏ theo (`fitMoneyRow` trong `js/views/admin/customers.js`). Nhãn "Gốc" / "Lãi" trong khung "Gửi mã QR để thanh toán" đậm hơn (800).

- Chi tiết hợp đồng (admin), khung "Liên hệ và gửi thông báo" (`.cv-c-contact`): giãn dòng hơn (ô SMS / Thông báo / Zalo cao hơn, các hàng cách xa hơn, khối "Gửi Zalo OA tới" có ô chọn cao hơn) và có một đường kẻ mảnh phía trên "Gửi Zalo OA tới" (viền trên của `.cv-oa`, chỉ hiện khi khối này hiện, tức là khi có người cùng vay).

### 10.98 Chi tiết hợp đồng: dòng trạng thái gửi tự động hiện ngay (chỉ cập nhật web — KHÔNG cần SQL, KHÔNG cần deploy)

- Trước đây mỗi lần mở chi tiết hợp đồng, dòng "Đang kiểm tra trạng thái gửi tự động..." luôn phải chờ Edge Function `create-account` (action `get-zalo-auto-send-status`: kiểm tra phiên rồi đọc `admins`, `contracts`, `customers`, `zalo_auto_send_list` nối tiếp, chưa kể lúc hàm khởi động lạnh) nên có khi chờ rất lâu, và mở lại đúng hợp đồng đó vẫn hỏi lại từ đầu.
- Nay `peekZaloAutoSendStatus()` (`js/state.js`) suy ra ngay từ dữ liệu app đã tải, không chờ mạng: hợp đồng có dòng trong `zaloAutoSendList` (quản trị toàn quyền đọc được dòng của mọi người nhờ RLS) thì hiện luôn "Đã thêm vào gửi tự động hàng tháng / N tháng"; quản trị toàn quyền mà hợp đồng chưa có dòng nào thì hiện luôn "Muốn gửi tự động hàng tháng thì vào mục Quản lý OA." và KHÔNG gọi máy chủ.
- Nhân viên có quyền quản lý OA và đã có danh sách tổng (`zaloAutoOverview`, nạp khi vào Quản lý OA) cũng biết ngay đã thêm hay chưa; chu kỳ (danh sách tổng không có) và việc xác nhận lại được lấy ngầm từ máy chủ, chữ chỉ đổi khi khác, máy chủ lỗi thì giữ nguyên chữ tạm. Nhân viên thường chưa biết gì thì vẫn hiện "Đang kiểm tra..." đến khi máy chủ trả lời.
- `getZaloAutoSendStatus()` nhớ kết quả từng hợp đồng 5 phút (mở lại hợp đồng là hiện ngay), gộp các lượt hỏi trùng nhau và không nhớ lỗi. Bộ nhớ đệm tự xóa khi bỏ một lựa chọn gửi tự động, bỏ khách khỏi Danh sách OA hoặc đăng xuất. Edge Function không đổi.

### 10.99 Gửi Zalo OA tay theo "ngày tính lãi đến" đã chỉnh (BẮT BUỘC deploy lại Edge Function `create-account`; KHÔNG cần SQL)

- Ở chi tiết hợp đồng (admin), khi sửa "Lãi đến ngày" (gõ ngày, chọn lịch hoặc nhập số ngày) thành một ngày khác hôm nay rồi bấm "Gửi tin Zalo OA ngay": tin ghi **lãi tính đến đúng ngày đó** (`LAI_PHAI_TRA`, và `SO_TIEN_CHUYEN_KHOAN` = gốc + lãi đó) và **hạn thanh toán = ngày đó**. Dòng "Hạn thanh toán" của mẫu OA chính là tham số `NGAY_KE_HOACH` (bình thường = ngày gửi, hôm nay) nên khi chỉnh ngày thì `NGAY_KE_HOACH` = ngày đó; `NGAY_DAO_HAN` (ngày đáo hạn hợp đồng / kỳ trả nợ) giữ nguyên. Chọn mẫu Báo lãi / Đến hạn và số gốc phải trả vẫn tính theo hôm nay như cũ. Không sửa ngày (hoặc sửa lại về hôm nay) thì gửi y như trước; các nút gửi OA khác (danh sách khách) không đổi.
- Dưới 3 ô SMS / Thông báo / Zalo có dòng nhắc "Tin Zalo OA sẽ ghi lãi tính đến …: … đ, hạn thanh toán …" — chỉ hiện khi đã chỉnh ngày, số tiền khớp ô "Lãi đến nay".
- Máy chủ: action mới `send-zalo-manual-asof` (kèm `asOf` dạng `YYYY-MM-DD`) dùng chung toàn bộ luồng của `send-zalo-manual` (quyền, 5 ngày/lần, người nhận, nhật ký gửi). `asOf` phải là ngày có thật, từ ngày đã trả lãi đến cho tới 3650 ngày sau (khoảng giống ô nhập ở giao diện), sai thì từ chối và KHÔNG gửi tin nào. Nhật ký hoạt động ghi thêm "tính lãi đến dd/mm/yyyy".
- Dùng action riêng để máy chủ CŨ (chưa deploy lại) từ chối ("Thiếu hoặc sai type") thay vì lặng lẽ gửi theo ngày hôm nay; khi đó giao diện báo "Máy chủ chưa cập nhật … chưa gửi tin nào". Gửi OA không chỉnh ngày vẫn chạy bình thường với máy chủ cũ.
- Ghi chú sau khi deploy: dòng "Hạn thanh toán" của mẫu OA là tham số `NGAY_KE_HOACH` (không phải `NGAY_DAO_HAN`), nên bản chạy thật chỉ đổi `NGAY_KE_HOACH` + lãi theo ngày chỉnh; `NGAY_DAO_HAN` (ngày đáo hạn hợp đồng / kỳ trả nợ) giữ nguyên cho cả 2 mẫu.

### 10.100 Chi tiết hợp đồng: nút "Thêm OA" / "Bỏ OA" ngay sau "Hợp đồng tín dụng" (chỉ cập nhật web — KHÔNG cần SQL, KHÔNG cần deploy)

- Đầu chi tiết hợp đồng (admin), cùng hàng và ngay sau chữ "HỢP ĐỒNG TÍN DỤNG", có nút nhỏ (máy tính 22px, điện thoại 24px): khách CHƯA trong Danh sách OA → nút vàng "＋ Thêm OA"; khách ĐÃ trong Danh sách OA → nút kính mờ "－ Bỏ OA" (hỏi xác nhận như ở chi tiết khách hàng vì bỏ khỏi OA cũng bỏ mọi lựa chọn gửi tự động của khách). Chỉ hiện với tài khoản có quyền quản lý OA. Khách thiếu số điện thoại: nút mờ, bấm chỉ báo lý do. Cùng logic với nút ở chi tiết khách hàng (hàm dùng chung `addCustomerToOa` / `removeCustomerFromOa` trong `js/views/admin/customers.js`, gồm cả hộp xác nhận "Người cùng vay đã thay đổi").
- Bấm xong cập nhật ngay tại chỗ (không mở lại cửa sổ): đổi nút, câu gợi ý trong khung "Liên hệ và gửi thông báo", bật/khóa nút "Gửi tin Zalo OA ngay" và dòng trạng thái gửi tự động.
- Câu gợi ý khi khách chưa có trong Danh sách OA đổi thành: "Khách chưa có trong Danh sách OA — Kiểm tra SĐT đã có đăng ký Zalo, sau đó thêm vào Danh sách OA để gửi tin."
- Nút OA và nhãn đến hạn ("Còn 8 ngày" / "Quá hạn N ngày", `.cv-state`) làm nhỏ gọn: nút OA cao 18px, nhãn cao 18px (điện thoại) / 19px (máy tính), chữ 10,5–11px; phần đầu chi tiết hợp đồng trên máy tính thấp hơn bản trước khoảng 5px, điện thoại không đổi chiều cao.
- Đầu chi tiết hợp đồng trên MÁY TÍNH gộp thành một hàng: "HỢP ĐỒNG TÍN DỤNG  SỐ 461/26  [tình trạng đến hạn]  [Thêm OA / Bỏ OA]" (`.cv-block` thành flex, `.cv-eyerow` / `.cv-main` là `display: contents` rồi xếp bằng `order`), số hợp đồng 19px, các dòng cách nhau rộng hơn (hàng đầu cao bằng hàng nút Sao chép / In giấy báo / Đóng). Điện thoại giữ cách xếp cũ, số hợp đồng nhỏ lại còn 16px.

### 10.101 Chuyển nhanh giữa "Chi tiết hợp đồng" và "Hồ sơ khách hàng" (chỉ cập nhật web — KHÔNG cần SQL, KHÔNG cần deploy)

- ĐIỆN THOẠI (màn ≤ 639px): ở hai màn "Chi tiết hợp đồng" và "Hồ sơ khách hàng", vuốt ngang trái hoặc phải để chuyển sang màn kia; chỉ có 2 trang nên chạy vòng tròn (hợp đồng → khách → đúng hợp đồng vừa xem → …). Ở mép trên có 2 chấm trang (`.pg-dots`) cho biết đang ở trang nào, chạm vào chấm cũng chuyển được. Các màn khác không có tính năng này.
- Hai khung được làm BẰNG NHAU để vuốt qua lại không bị nhảy: cùng mép trên, cùng chiều cao (94% màn hình, class `pg-pair` do `mountPagePair` thêm vào), cùng vị trí và cỡ nút đóng (X) 28px, chấm trang cùng chỗ, và luôn đúng 1 lớp mờ nền phía sau (lớp mờ chỉ bỏ đi khi đã có một cửa sổ khác nằm bên dưới — class `pg-over`). Phần băng xanh đầu trang cao thấp theo nội dung nên có thể khác nhau.
- Cử chỉ chỉ được nhận khi: một ngón, vuốt ngang ≥ 64px, nhanh hơn 700ms, ngang gấp ≥ 1,7 lần dọc (để không cản cuộn trang), không bắt đầu sát mép trái/phải 28px (cử chỉ "quay lại" của điện thoại), không bắt đầu trên ô nhập / vùng cuộn ngang. Khách chưa có hợp đồng nào thì không có chấm trang và không vuốt được.
- Cách hoạt động trong `js/views/admin/customers.js`: `pagePair` nhớ khách + hợp đồng đang xem; `switchPage()` đóng hợp đồng rồi mở hồ sơ khách (hoặc ngược lại, mở ĐÚNG hợp đồng vừa xem, không có thì hợp đồng đang hiệu lực mới nhất) với hiệu ứng trượt; nếu hồ sơ khách đã nằm sẵn bên dưới (mở từ danh sách khách) thì chỉ lộ ra, không mở nhân đôi. Chuyển trang dùng `reopen: true` nên KHÔNG ghi thêm nhật ký "xem hợp đồng / xem khách".
- MÁY TÍNH (màn ≥ 640px): ở đầu chi tiết hợp đồng có nút "Hồ sơ khách" (đứng đầu cụm nút, trước Sao chép / In giấy báo / Đóng; cửa sổ hẹp 640–899px chỉ còn biểu tượng) hoặc bấm phím K. Hồ sơ khách mở CHỒNG lên hợp đồng nên đóng hồ sơ là quay về đúng hợp đồng đang xem; nếu hồ sơ khách đã nằm bên dưới thì chỉ đóng hợp đồng để lộ ra. Phím K bị bỏ qua khi đang gõ trong ô nhập, khi giữ Ctrl/Alt/Shift/Cmd, khi có cửa sổ khác nằm trên hợp đồng, và được gỡ khi đóng hợp đồng. Điện thoại không hiện nút này (đã có vuốt).

### 10.102 Danh sách "Khách hàng & Hợp đồng" nhớ vị trí cuộn khi qua menu khác (chỉ cập nhật web — KHÔNG cần SQL, KHÔNG cần deploy)

- Cuộn xuống đến một khách, sang menu khác (ví dụ "Quản lý OA", "Tính lãi vay"…) rồi mở lại "Khách hàng & Hợp đồng" (bấm menu hoặc nút Back) thì danh sách nằm đúng chỗ cũ — cả điện thoại và máy tính. Ô tìm kiếm, bộ lọc Thôn/Xóm, lọc quá hạn / gần đến hạn, sắp xếp, lọc số tiền vốn đã được giữ từ trước nên vẫn như cũ.
- Cách làm (`js/app.js`): `KEEP_SCROLL_PATHS` (Khách hàng & Hợp đồng, Quản trị) + `scrollMemo` lưu `scrollY` lúc rời trang và trả lại lúc quay về; trang khác vẫn bắt đầu từ đầu. Danh sách khách vốn vẽ dần (30 khách đầu rồi vẽ tiếp) nên khi quay về `prepareRestore(y)` trong `js/views/admin/customers.js` cho vẽ đủ ngay để trang đủ cao. Đăng nhập/đăng xuất (đổi phiên) thì xóa bộ nhớ này.

### 10.103 Điện thoại: vuốt ngang để chuyển giữa các menu (chỉ cập nhật web — KHÔNG cần SQL, KHÔNG cần deploy)

- Màn có thanh menu dưới đáy (≤ 899px): ở các trang menu, vuốt TRÁI sang menu kế, vuốt PHẢI về menu trước, theo đúng thứ tự thanh menu của chính tài khoản đó (`getNavPaths()` trong `js/components/shell.js`: tài khoản toàn quyền có tới 9 menu, nhân viên chỉ thấy menu của mình). Chạy vòng tròn: menu cuối vuốt tiếp thì về menu đầu. Trang mới trượt vào (220ms); chuyển menu bằng vuốt cũng ghi nhật ký "mở trang" và có lịch sử trình duyệt như bấm menu (nút Back quay về menu trước đó).
- Bộ lắng nghe `bindMenuSwipe()` trong `js/app.js`. Chỉ nhận cử chỉ: một ngón, ngang ≥ 72px, ngang gấp ≥ 2 lần dọc (để còn cuộn trang), nhanh hơn 600ms, bắt đầu cách mép trái/phải ≥ 28px (tránh cử chỉ "quay lại" của điện thoại), không bắt đầu trên ô nhập / vùng cuộn ngang được / phần tử có `data-no-swipe`, không khi đang chọn chữ, không khi đang mở cửa sổ (hợp đồng, hồ sơ khách, menu "Thêm"… — hai màn Hợp đồng ↔ Khách vẫn dùng cách vuốt riêng ở 10.101), và chỉ khi đang ở một trang thuộc menu (Đổi mật khẩu… không vuốt được). Máy tính (có thanh menu bên trái) không đổi.
- Kết hợp với 10.102: vuốt sang menu khác rồi vuốt lại thì danh sách khách vẫn về đúng chỗ đã cuộn.
- Làm mượt (sửa lỗi "thanh menu dưới cứ ẩn rồi hiện, giật" khi vuốt, nhất là vuốt phải): (1) CSS `touch-action: pan-y pinch-zoom` cho `.main-col` (≤ 899px) và `.modal-sheet.pg-pair .modal-body` (≤ 639px) — ngón tay đi ngang thì trình duyệt KHÔNG cuộn dọc theo nên trang không rung và thanh menu không ẩn/hiện liên tục; các vùng cuộn ngang riêng (bảng, hàng lọc) vẫn cuộn bình thường; thêm `overscroll-behavior-x: none` để vuốt ngang không kích hoạt "tiến/lùi" của trình duyệt. (2) `lockNavAutoHide()` (`js/components/shell.js`): khi đang vuốt ngang, vừa đổi menu hoặc vừa khôi phục vị trí cuộn thì bỏ qua các lần cuộn lắt nhắt, không đổi trạng thái ẩn/hiện của thanh menu. (3) Quay lại danh sách khách giữa chừng chỉ vẽ ngay phần cần để trang đủ cao tới chỗ cũ (dư một màn rưỡi), phần còn lại vẽ dần phía dưới — trước đây vẽ đủ cả danh sách trong một lần nên đứng hình gần nửa giây trên máy yếu. (4) Hiệu ứng trượt ngắn lại (24px, 200ms). (5) Vuốt kiểu ngón cái (cung: đoạn đầu lệch lên/xuống rồi mới đi ngang) làm trình duyệt cuộn trang vài chục px trước khi nhận ra là vuốt ngang → thanh menu dưới ẩn rồi hiện lại khi đổi menu: nay khi còn ngón tay chạm màn hình thì việc ẨN thanh menu được hoãn tới lúc nhấc tay (trừ khi đã cuộn thật ≥ 160px), và nếu cử chỉ đó là vuốt đổi menu thì không ẩn. Bài thử `ct_menuswipe` mục 7 dùng cảm ứng thật (CDP) để kiểm tra. (6) Thanh menu dưới LUÔN hiện khi vuốt đổi menu: đang ẩn (vì đã cuộn xuống) mà vuốt ngang thì menu hiện lên NGAY lúc ngón tay còn đang vuốt (`showBottomNav()` trong `js/components/shell.js`, kích hoạt khi ngón tay đi ngang ≥ 16px và ngang ≥ dọc), trước khi trang mới vẽ — trước đây menu chỉ bật lên SAU khi trang mới vẽ xong (đúng lúc máy bận nên giật, lại bị hiểu là "ẩn rồi hiện"). Menu chỉ ẨN khi kéo trang xuống (cuộn xuống đọc tiếp) và HIỆN lại khi cuộn ngược lên; mục 8 của `ct_menuswipe` kiểm tra cả hai. (7) Khung "Cài ứng dụng" trượt theo thanh menu bằng `transform` (không còn animate `bottom` gây dựng lại bố cục từng khung hình); `.bottom-nav` có `will-change: transform`. (8) Sau khi đổi menu, việc tải lại dữ liệu nền (`refreshSessionData`, `loadOpenNotes`) lùi ~0,35–0,45 giây để không tranh việc với hiệu ứng trượt; `loadOpenNotes` chỉ báo "có thay đổi" (để vẽ lại danh sách khách) khi ghi chú đang mở thật sự khác. (9) Cử chỉ vuốt chuyển menu nới nhẹ cho kiểu ngón cái: ngang ≥ 64px, ngang ≥ 1,6 lần dọc, ≤ 0,9 giây. (10) Trên điện thoại việc ẨN/HIỆN thanh menu dưới do NGÓN TAY quyết định chứ không dựa vào sự kiện cuộn của trang (`bindBottomNavAutoHide()` trong `js/components/shell.js`): thanh menu chỉ ẨN khi một lần chạm là cú kéo dọc THẬT — ngón đi lên ≥ 48px, dọc rõ (lệch ngang ≤ 0,6 lần chiều dọc), trang thật sự cuộn ≥ 24px và đang cách đầu trang > 80px — và việc ẩn xảy ra lúc NHẤC TAY (kéo rất dài và rất thẳng ≥ 140px thì ẩn ngay khi đang kéo). Ngón đi xuống ≥ 14px, hoặc trang ở gần đầu, thì HIỆN. Ngón đi ngang ≥ 16px (và ngang ≥ dọc) thì HIỆN ngay và khóa không cho ẩn tới hết cử chỉ + 1,5 giây; chốt ẩn nằm trong một hàm duy nhất (`hideBottomNav`) nên không đường nào khác ẩn được khi đang khóa. Cách này bảo đảm mọi kiểu vuốt đổi menu (tay trái/tay phải, đoạn đầu lên/xuống/dốc) KHÔNG ẨN thanh menu lần nào: kể cả khi đoạn đầu lên thẳng 70px làm trang cuộn theo, cú vuốt kết thúc là cú vuốt ngang nên không thỏa điều kiện ẩn. Cuộn do chương trình (khôi phục vị trí danh sách, nút "xuống cuối trang"), thanh địa chỉ trình duyệt co giãn, đà cuộn sau khi nhấc tay... không làm menu ẩn; cảm ứng trong cửa sổ (hợp đồng, hồ sơ khách…) cũng không ảnh hưởng. Máy tính (chuột) vẫn ẩn/hiện theo sự kiện cuộn như cũ (chỉ khi không có cảm ứng trong 3 giây gần nhất, để máy có cả chuột lẫn cảm ứng không bị lẫn). (11) Khi vuốt đổi menu mà đang gõ ở ô nhập (bàn phím đang che thanh menu) thì ô nhập được bỏ chọn ngay lúc đổi menu để bàn phím đóng sớm. (12) NGUYÊN NHÂN GỐC của "thanh menu dưới tụt xuống rồi hiện lại, trang giật" (tìm ra bằng cách đo vị trí thanh menu ở TỪNG khung hình khi vuốt TRÁI = sang menu kế): hiệu ứng trượt vào đẩy nội dung trang mới ra ngoài mép phải 24px → trang bị tràn ngang trong ~0,2 giây → trình duyệt điện thoại co cả trang lại cho vừa (`innerHeight` 780 → 828, trang nhỏ đi ~6%) → thanh menu cố định tụt ~48px rồi bật lại khi hiệu ứng xong — nhìn y như menu "ẩn rồi hiện". Vuốt hướng ngược lại (nội dung lệch sang trái) không bị vì phần lệch trái không tính là tràn. Các lần sửa trước về ẩn/hiện bằng class `nav-hidden` không chạm tới nguyên nhân này. Cách sửa (`renderApp` trong `js/app.js` + CSS): lúc đang trượt `.main-col` có class `menu-sliding` (`overflow-x: clip` — cắt phần lệch ra ngoài, không tạo vùng cuộn nên thanh dính/sticky vẫn chạy); trình duyệt không hỗ trợ `overflow: clip` thì bỏ hiệu ứng trượt; thêm `minimum-scale=1` vào thẻ viewport ở `index.html` để trang không bao giờ bị co lại vì có thứ tràn ngang (kể cả trang khác về sau). Bài thử `ct_menuswipe` mục 13 quét MỌI menu × 2 hướng, đo từng khung hình: thanh menu, `innerHeight` và độ rộng trang phải đứng yên. Nếu có trang menu nào về sau rộng quá màn hình điện thoại thì `pan-y` sẽ khóa kéo ngang trang đó — bài thử `ct_menuswipe` kiểm tra mọi trang menu đều không tràn ngang.

### 10.104 Lịch sử gửi OA: gọn hơn trên điện thoại + tên người gửi (chỉ cập nhật web — KHÔNG cần SQL, KHÔNG cần deploy)

- Điện thoại (≤ 759px): dòng đầu = trạng thái + tên khách + số HĐTD + giờ; các dòng dưới (Gửi tới + khung người nhận, loại tin, báo lỗi) bắt đầu CÙNG MỘT LỀ TRÁI với tên khách (cột trạng thái 30px chỉ ở bên trái) và kéo dài xuống dưới cả cột giờ để đủ chỗ. `GỬI TỚI` và khung người nhận NẰM CÙNG MỘT HÀNG; tên và SĐT trong khung cũng cùng một hàng (ví dụ `Người cùng vay · Bích 0988 777 666`); gửi cho 2 người thì khung thứ hai nằm ngay dưới khung thứ nhất, bắt đầu thẳng nhau, cùng sau chữ "Gửi tới" (cả điện thoại lẫn máy tính). Chỉ có 1 người nhận thì "Gửi tới" và khung người nhận LUÔN nằm cùng một hàng ở mọi cỡ điện thoại từ 320px (không còn xếp chồng); khi gửi 2 người cùng lúc khung thứ hai mới xuống hàng. Để vừa một hàng: thẻ lề 12px, biểu tượng nhỏ trong khung ẩn, chữ khung 11,5px (≤ 480px); màn ≤ 379px (hay gặp 360px) thu thêm: thẻ lề 10px, cột trạng thái 28px, chữ khung 11px, lề khung 5px. Tên người cùng vay dài (6 chữ trở lên) chỉ bị cắt "…" khi màn ≤ 359px, hoặc khi vừa có dấu ✓/✕ lỗi một phần (tên đầy đủ vẫn ở dòng báo lỗi bên dưới).
- Tên người gửi: lần "Gửi tay" có chữ cuối của tên admin đứng ngay trước khung "Gửi tay" (Nguyễn Văn A → "A", Trần Thị Bình → "Bình"; rê chuột/giữ lâu hiện tên đầy đủ). Lấy từ `triggered_by_admin_id` của log + danh sách admin (`logSenderHtml` trong `js/views/admin/zaloOA.js`); không cần SQL. Lần gửi tự động không có người gửi nên không hiện tên; admin đã bị xóa khỏi danh sách thì cũng không hiện. Máy tính (từ 760px): cửa sổ từ 1340px trở lên chia 3 cột — tên khách + số HĐTD (cố định 284px, nên "Gửi tới" luôn cách đầu tên 300px ở mọi cỡ cửa sổ, không nhích xa), "Gửi tới" + khung người nhận (phần còn lại, tối thiểu 376px), người gửi + loại tin (196px, canh phải). Cửa sổ hẹp hơn (760–1339px) xếp 2 hàng cho khỏi tràn ngang: hàng 1 = tên + số HĐTD (bên trái) và người gửi + loại tin (bên phải), hàng 2 = "Gửi tới" + khung người nhận, thẳng lề trái với tên. Họ tên tới ~26 chữ in hoa nằm trọn 1 dòng cạnh số HĐTD; dài hơn nữa thì tên tự xuống 2 dòng trong chính ô tên, số HĐTD vẫn ở dòng đầu (`.lg-who` không xuống dòng nên số HĐTD không bao giờ rớt thành dòng riêng).
- Bài thử `lg_desk` (máy tính, họ tên dài 28 chữ, 11 cỡ cửa sổ 760–1920px): tên + số HĐTD cùng 1 dòng, cột "Gửi tới" thẳng cột, không tràn ngang, 2 hàng khi hẹp.
- Bài thử `lg_layout` kiểm tra ở 320 / 340 / 360 / 375 / 390 / 412px và máy tính: 1 người nhận luôn cùng hàng với "Gửi tới", thẳng lề trái, 2 khung thẳng nhau, không cắt chữ (từ 360px), không tràn, tên người gửi đúng.

### 10.105 Tự cập nhật + hiện số phiên bản (chỉ cập nhật web — KHÔNG cần SQL, KHÔNG cần deploy)

- Vì sao: GitHub Pages cho trình duyệt giữ tệp tới 10 phút, và app mở ở nền (điện thoại) không tự tải lại, nên sau mỗi lần cập nhật máy vẫn chạy bản cũ ("đẩy rồi mà chưa thấy").
- Cách làm: `npm run stamp` (`tools/stamp-version.mjs`) ghi `js/version.js` (`APP_VERSION` = số phiên bản dạng `1.0.N`, không còn dùng ngày giờ) và `version.json` (`v` = số phiên bản, `h` = mã băm nội dung `index.html` + `css/` + `js/`, `files` = danh sách tệp). Hai số đầu (`1.0`) lấy từ `version` trong `package.json` — muốn lên bản lớn/nhỏ (ví dụ `1.1`, `2.0`) thì sửa ở đó rồi chạy `npm run stamp`, số cuối quay về 1. Số cuối `N` tự tăng thêm 1 mỗi khi nội dung đổi so với bản đã commit gần nhất (stamp nhiều lần trước khi commit vẫn chỉ tăng 1; nội dung không đổi thì giữ nguyên số). BẮT BUỘC chạy `npm run stamp` sau khi sửa `index.html`, `css/` hoặc `js/` và trước khi commit — `tests/version.test.mjs` báo lỗi nếu quên.
- `js/lib/update.js`: tải `version.json?t=…` (không dùng bộ nhớ đệm) lúc mở app (sau 2,5 giây), khi mở lại từ nền sau hơn 15 giây (tự tải lại nếu lệch), và mỗi 5 phút (chỉ hiện thanh báo). Khi lệch phiên bản: làm mới từng tệp trong `files` bằng `fetch(…, { cache: 'reload' })` rồi `location.reload()` (giữ nguyên trang đang xem). Chỉ tự tải lại khi KHÔNG đang mở cửa sổ và KHÔNG đang gõ trong ô nhập; mỗi lần mở app chỉ thử 1 lần cho mỗi phiên bản (tránh tải lại vô hạn) — nếu không tự được thì hiện thanh "Có bản cập nhật mới [Tải lại]". Lỗi mạng khi kiểm tra thì im lặng.
- Nhãn "Phiên bản 1.0.N" ở thanh bên (máy tính) và cuối cửa sổ "Thêm" (điện thoại, kèm "Kiểm tra cập nhật"); bấm vào = kiểm tra và cập nhật ngay. Dùng nhãn này để biết máy đang chạy bản nào.
- Lần đầu sau khi có tính năng này, máy vẫn đang chạy bản cũ chưa có bộ kiểm tra nên cần đóng hẳn rồi mở lại app một lần; từ đó về sau tự cập nhật.
- Bài thử `ct_update` (6 tình huống: cùng phiên bản, có bản mới lúc mở, đang mở cửa sổ, mở lại từ nền, ẩn/hiện nhanh, lỗi mạng).

### 10.106 Bảng "Chẩn đoán" (ẩn) để dò lỗi trên máy thật (chỉ cập nhật web — KHÔNG cần SQL, KHÔNG cần deploy)

- Dùng khi một lỗi chỉ xảy ra trên điện thoại thật mà máy thử không tái hiện được (ví dụ thanh menu dưới ẩn khi vuốt). Cách mở: BẤM GIỮ (~1 giây) dòng "Phiên bản 1.0.N" (cuối cửa sổ "Thêm" trên điện thoại, hoặc cuối thanh bên trên máy tính); bấm nhanh vẫn là kiểm tra cập nhật như cũ. Bảng hiện phiên bản, loại máy/trình duyệt, cỡ màn hình, có mở như ứng dụng đã cài (standalone) hay không, có chuột hay không, rồi nhật ký ~160 sự kiện gần nhất tính từ lúc mở app: chạm, ngón đi ngang, nhấc tay (độ dời, thời gian, trang cuộn bao nhiêu), thanh menu ẨN/HIỆN kèm lý do, vuốt đổi menu, đổi trang, khung nhìn đổi chiều cao (thanh địa chỉ trình duyệt co/giãn). Nút "Sao chép" chép toàn bộ chữ để dán gửi lại.
- Chỉ giữ trong bộ nhớ của trang, KHÔNG gửi đi đâu, mất khi tải lại. Mã: `js/lib/diag.js` (`diagLog`, `diagReport`, `bindDiagLog`), mở bảng bằng `openDiag()` trong `js/components/shell.js`. Bài thử `ct_menuswipe` mục 12.

### 10.107 Nhập file: người vay không có SĐT trong file mới thì xóa SĐT đang lưu (BẮT BUỘC deploy lại Edge Function `create-account`; KHÔNG cần SQL)

- Trước đây: khách đã có trong hệ thống, file nhập mới để trống ô SĐT thì SĐT cũ được GIỮ NGUYÊN. Giờ: file mới để trống số thì SĐT của người vay bị XÓA (hồ sơ về "chưa có SĐT"), đúng với dữ liệu của file mới.
- Cách tính theo từng CCCD, trong `supabase/functions/create-account/index.ts` (khối `import`, dùng chung cho `import-preview`): trước vòng lặp chính gom `filePhoneByCccd` = SĐT cuối cùng khác trống trong các dòng còn dư nợ của khách đó. Khách có nhiều hợp đồng chỉ mất số khi KHÔNG dòng nào của họ có số; có số ở dòng nào thì lấy số đó (cùng kết quả như cách ghi tuần tự trước đây).
- Chỉ áp dụng khi dòng có trường `phone` (nhập từ file/bảng dán luôn gửi trường này; dòng dán thiếu hẳn cột SĐT thì không động tới số) và chỉ với các dòng hợp lệ như vòng lặp xử lý (CCCD đúng 9–12 số, dư nợ > 0). Khách không có mặt trong file, hoặc chỉ có hợp đồng đã tất toán trong file, không bị đổi. Khách mới tạo: như cũ. Người cùng vay (lưu trong `co_people`) không bị ảnh hưởng.
- An toàn: bước "Xem trước" (mục "Khách hàng đổi thông tin") liệt kê rõ từng khách bị đổi `SĐT: <số cũ> → —` trước khi xác nhận; sau khi nhập vẫn hoàn tác được bằng "Lịch sử nhập" (ảnh chụp `updatedCustomers` đã lưu cột `phone`, nên hoàn tác trả lại số cũ).
- Việc cần bạn làm: deploy lại Edge Function `create-account` (sửa web không tự áp dụng phần này). Chưa deploy thì máy chủ vẫn chạy cách cũ (giữ số cũ khi file trống).

### 10.108 Nhật ký: mở lại từ menu khác là tự lấy dòng mới ngay (chỉ cập nhật web — KHÔNG cần SQL, KHÔNG cần deploy)

- Lỗi: đang ở menu khác rồi sang "Nhật ký" thì chỉ thấy danh sách cũ đã nhớ sẵn; dòng mới chỉ hiện sau vòng tự làm mới 5 giây, và nếu lúc vắng mặt có hơn 20 dòng mới thì phần vượt 20 dòng không bao giờ hiện (vòng làm mới chỉ lấy 20 dòng mới nhất rồi gắn vào đầu danh sách, để lại khoảng trống).
- Sửa trong `js/views/admin/logs.js`: mỗi lần mở trang Nhật ký, vẽ ngay danh sách đã nhớ rồi lấy ngay 20 dòng mới nhất (`refreshLatest`), và lấy thêm một lần nữa sau 1,5 giây vì dòng nhật ký do Edge Function `log-admin-action` ghi chậm hơn thao tác vài trăm mili giây; sau đó vẫn 5 giây/lần như cũ. Nếu cả 20 dòng lấy về đều mới (có thể còn dòng nằm giữa) thì tải lại trang đầu 100 dòng thay vì gắn thêm, để không thủng và không trùng.
- Giữ nguyên: đang gõ ô tìm kiếm thì không làm mới; đang bấm "Tải thêm" thì không làm mới; rời trang thì dừng hẳn (không gọi máy chủ ở menu khác); đổi tài khoản thì bỏ kết quả đang chờ (biến `epoch`).
- Thêm `export function refresh` cho trang: mỗi lần dữ liệu chung đổi (`notify`) app vẽ lại trang đang xem bằng `refresh` chứ không gọi lại `render`, nên các thông báo dữ liệu không kéo theo lần gọi máy chủ nào.
- Bài thử `logs_refresh` (6 tình huống: dòng mới hiện ngay khi mở lại; dòng ghi trễ hiện sau ~1,5 giây; 25 dòng dồn; thông báo dữ liệu không gọi máy chủ; đang gõ tìm kiếm; rời trang). Bản cũ không đạt 3 tình huống đầu (dòng mới mất ~4 giây mới hiện, 25 dòng dồn chỉ hiện 20), bản mới đạt cả 6.

### 10.109 Quản trị — "Cân đối rút gọn": mục có mục con bấm xả xuống (chỉ cập nhật web — KHÔNG cần SQL, KHÔNG cần deploy)

- Mặc định chỉ hiện các mục chính. Mục có mục con có nút tròn ⌄ ngay sau tên (bấm để xả xuống / gập lại; bàn phím Enter hoặc Space cũng được): Tiền gửi tại các TCTD (không kỳ hạn / có kỳ hạn), Dư nợ cho vay (dự phòng chung / cụ thể), Phải thu nội bộ, Lãi và phí phải thu, Nợ phải trả khác, Vốn chủ sở hữu (vốn điều lệ và các quỹ). Lợi nhuận lũy kế giữ nguyên: bấm tên mở khung Doanh thu – Chi phí.
- Phải thu nội bộ và Nợ phải trả khác không còn mở khung nổi nữa: các tài khoản (mã TK, tên, số dư, tăng/giảm, từ đầu năm) hiện ngay trong bảng (`accountLinesHtml` / `accountLineRow` trong `js/views/admin/balanceSheet.js`). Đã xóa hàm `showAccountDetails` và CSS `bs-account-*` của khung nổi (chỉ còn `bs-account-period` dùng ở cửa sổ kiểm tra khi nạp file).
- Lãi và phí phải thu tách 2 dòng theo TK 394 và TK 391 của file A01, tên lấy theo tên tài khoản trong file. `js/lib/balanceSheet.js` thêm `accountDetails.accruedReceivables` (thứ tự 394 rồi 391, bỏ dòng số dư 0, tổng hai dòng = `accruedReceivables`); có bài thử trong `tests/balanceSheet.test.mjs`. Các kỳ đã nạp trước đây chưa lưu trường này (và chưa có `accountDetails` / `equityParts`): kỳ nào chưa có dữ liệu chi tiết thì mục đó là dòng thường, không có nút ⌄ và không có lời nhắc nào (từ bản 1.0.8; trước đó hiện lời nhắc nạp lại file A01). Muốn có mục con của kỳ cũ thì nạp lại file A01 của tháng đó; cột "Từ đầu năm" cần nạp lại cả file tháng 01 của năm. Kỳ nạp từ nay về sau tự có.
- Trạng thái mở nằm trong bộ nhớ trang (`openRows`): giữ khi đổi kỳ báo cáo, mất khi tải lại trang hoặc đổi tài khoản. Khung con xả xuống bằng lưới `grid-template-rows` 0fr → 1fr (cùng kiểu ô xả xuống của Tính lãi vay), ẩn khỏi bàn phím và trình đọc màn hình khi gập, tắt hiệu ứng khi máy bật giảm chuyển động. Dòng con dùng mũi tên ↳ tách riêng nên tên dài xuống hàng vẫn thẳng lề.
- Máy tính (từ 900px): cột tên rộng hơn (`minmax(190px, 3fr)` cộng 3 cột số `minmax(132px, 1fr)`) để tên tài khoản dài nằm trọn 1 hàng khi khung 900px; điện thoại giữ bố cục 3 dòng cho mỗi mục.

### 10.110 Quản trị — "Trích lập dự phòng": một dòng nhắc trích / hoàn nhập theo dòng Tổng dự phòng, chỉ đến hết ngày 07 (chỉ cập nhật web — KHÔNG cần SQL, KHÔNG cần deploy)

- Một dòng nhắc duy nhất, lấy số tiền ở dòng "Tổng dự phòng" (số trên Bảng cân đối trừ số Phải trích, cộng chung và cụ thể lại): thiếu thì "Tháng 10/2026: Tổng dự phòng thiếu … so với mức phải trích; cần trích bổ sung chậm nhất ngày 07/11/2026", dư thì "… dư …; cần hoàn nhập chậm nhất ngày 07/11/2026". Không còn tách 2 dòng dự phòng chung / cụ thể và không lặp tháng. Số tiền khớp cột "Chênh lệch" của dòng Tổng dự phòng trong bảng bên dưới (làm tròn đồng; lệch dưới 0,5 đồng hoặc bù trừ bằng 0 thì không nhắc).
- Chỉ hiện từ ngày 01 đến hết ngày 07 của tháng hiện tại (giờ máy), nhắc cho tháng liền trước, khi đang xem báo cáo của tháng liền trước hoặc của tháng hiện tại (app mở sẵn tháng mới nhất nên sau khi nạp file tháng mới vẫn thấy). Sang ngày 08 là hết nhắc ở cả hai; các tháng cũ hơn không còn cảnh báo, chỉ còn bảng so sánh. Giữa tháng thì nhắc tháng trước chỉ trong 07 ngày đầu; cần có báo cáo tháng liền trước và số "Phải trích" đã chốt của tháng đó, chưa có thì không hiện.
- Mã: `provisionAlertTarget(reports, viewedMonth, today)` chọn báo cáo cần nhắc và `provisionAdjustment(report, required)` tính chênh lệch tổng + hạn (`nextProvisionDeadline`) trong `js/lib/balanceSheetMetrics.js`; `provisionComparison` trong `js/views/admin/balanceSheet.js` chỉ dựng câu chữ. Bài thử trong `tests/balanceSheetMetrics.test.mjs` (các ngày 01, 04, 07, 08 của tháng, giữa tháng, qua năm).
- Lịch sử: bản 1.0.9 từng hiện 2 dòng (chung, cụ thể) suốt tháng hiện tại; đã đổi theo yêu cầu thành 1 dòng và chỉ đến ngày 07.
- **Đã đổi ở mục 10.127** (bản 1.0.30): thời hạn hiện cảnh báo không còn "chỉ đến hết ngày 07" — tháng nào luôn hiện ở chính tháng đó, sang tháng sau nhắc đến hết ngày 10. Hàm `provisionAlertTarget` thành `provisionAlertTargets`.

### 10.111 Tổng quan — "Tổng hợp tăng giảm" → "Xem chi tiết": 3 tab cùng một kích thước (chỉ cập nhật web — KHÔNG cần SQL, KHÔNG cần deploy)

- Lỗi: ở cửa sổ "Chi tiết theo từng tháng", tab "Dư nợ" có hàng thấp hơn hai tab "Nợ xấu" và "Lãi phải thu" (hai tab sau có thêm dòng tỷ lệ "x% dư nợ" dưới số dư), nên mỗi lần đổi tab bảng co giãn: máy tính khung cửa sổ đổi cao 750 ↔ 792 px và nhích lên xuống, điện thoại độ dài phải cuộn đổi từ 690 sang 822 px.
- Sửa: `monthlyDetailPanelHtml` trong `js/views/admin/overview.js` chừa sẵn một dòng trống (`&nbsp;`, `aria-hidden`) cùng cỡ chữ với dòng tỷ lệ ở tab "Dư nợ", nên cả 3 tab có cùng chiều cao từng hàng và cùng kích thước bảng. Không đặt chiều cao cố định nên đúng với mọi phông chữ; số dư ở tab "Dư nợ" nằm đúng vị trí như hai tab kia.
- Đã đo bằng trình duyệt giả lập khung 1280×900, 390×844 và 360×700 (ngày giả 05/11/2026, có dòng "Th11/26 đang cập nhật"): chiều cao khung và bảng bằng nhau ở cả 3 tab.

### 10.112 Tổng quan — khung "Cần chú ý" nổi rõ hơn nhưng vẫn nhẹ (chỉ cập nhật web — KHÔNG cần SQL, KHÔNG cần deploy)

- Vấn đề: khung "Cần chú ý" trông giống mọi khung khác (tiêu đề chữ thường, vạch mảnh), dễ bị bỏ qua dù là nơi cần xem đầu tiên. Bản đầu làm nổi quá nên đã giảm xuống mức "Mẫu 1 — nhẹ vừa" được duyệt.
- Giao diện: thanh màu mảnh 3 px trên đầu khung (cùng kiểu thanh vàng của khung Tổng dư nợ); đầu khung có chuông trong vòng tròn nhạt, tiêu đề "Cần chú ý", dòng gợi ý "Bấm từng dòng để xem chi tiết" và nhãn tổng số việc (ví dụ "13 việc" = quá hạn + gần đến hạn + nhắc việc); nền chuyển nhạt từ màu cảnh báo sang trắng; mỗi dòng có nút tròn › cùng màu mức độ. Dòng không có việc (0) chuyển xám để không gây nhiễu.
- Màu theo tình hình (thuộc tính `data-tone` của `#attention-slot`, do `toneOfStats` quyết định): đỏ khi có hợp đồng quá hạn hoặc nhắc việc đã trễ; vàng khi chỉ còn việc sắp đến hạn; xanh kèm dấu tích và dòng "Chưa có việc cần xử lý" khi không có gì; xám khi tháng đang xem chưa lưu đủ chi tiết hợp đồng/ngày đến hạn (không khẳng định "không có việc" khi chưa có dữ liệu). Đổi tháng ở ô chọn kỳ, hoặc đóng cửa sổ Nhắc việc, đều vẽ lại màu qua `paintAttention`.
- Mã: `attentionStats`, `toneOfStats`, `attnHeadHtml`, `paintAttention` trong `js/views/admin/overview.js`; CSS `.lux-c-attn`, `.lux-attn-head` ở cuối `css/styles.css`. Bỏ tiêu đề rời `<h3 class="lux-c-attn-h">` (điện thoại) và `.lux-attn-title` (máy tính) vì tiêu đề nay nằm trong khung ở cả hai cỡ màn hình.
- Đã đối chiếu từng điểm ảnh với bản xem trước đã duyệt (1280×900 và 390×844, 3 trạng thái đỏ / vàng / xanh): giống hệt; kiểm tra đổi qua 12 tháng không lỗi, tháng cũ chưa lưu chi tiết hiện màu xám.

### 10.113. Người cùng vay đã lưu không còn "biến mất" khi khách tất toán (CẦN deploy lại Edge Function create-account; không cần SQL mới)

**Nguyên nhân**: sổ người cùng vay (`customers.co_people`, mục 10.83/10.84) vẫn nằm trong hồ sơ khách có tài khoản Use sau khi tất toán, nhưng thẻ "Người cùng vay & Zalo OA" ở chi tiết khách chỉ liệt kê người **đang ghi trên hợp đồng còn dư nợ** (`listCoPeople`). Hết hợp đồng thì thẻ ẩn hẳn — nhìn như bị xóa, không xem/sửa/gọi được và cũng không biết số còn lưu.

**Màn hình** (chi tiết khách / Quản lý User, `js/views/admin/customers.js`, `S.listSavedCoPeople`, `savedCoPeopleOf` trong `js/lib/coBorrower.js`):
- Người còn trong sổ nhưng **không còn hợp đồng đang vay nào ghi tên** hiện ở mục **"Đã lưu — tự dùng lại khi vay lại"** (khách hết hợp đồng thì thẻ có tên "Người cùng vay đã lưu"): tên, số điện thoại, nút sao chép, nút Gọi, bút sửa số (hoặc "Nhập số điện thoại" nếu chưa có) và nút thùng rác **Xóa khỏi sổ** (có hỏi lại; chỉ người không còn hợp đồng nào ghi tên mới xóa được).
- Lần vay sau, hợp đồng ghi **đúng tên người đó** (không phân biệt hoa/thường, khoảng trắng thừa; dấu tiếng Việt vẫn phải đúng) thì số **tự điền**, lựa chọn gửi Zalo OA cũng được dùng lại — như cũ, không phải nhập lại. Người đó chuyển từ mục "Đã lưu" lên mục người cùng vay của hợp đồng.

**Máy chủ** (`create-account`, CẦN deploy lại):
- `save-co-phone` nay cũng nhận người **đã có trong sổ** dù chưa có hợp đồng nào ghi tên (trước đó báo "Hợp đồng của khách này không ghi người cùng vay…").
- Type mới `remove-co-person` ({ customerId, name } — quyền Quản lý OA hoặc Quản lý User, nhân viên theo Thôn/Xóm): xóa người khỏi sổ; từ chối nếu còn hợp đồng đang vay ghi tên người đó; Nhật ký ghi `remove-co-person`.
- **Không bao giờ dọn hồ sơ khách khi chưa cất được sổ người cùng vay**: lúc nhập file, hồ sơ hết dư nợ chưa có Use mà sổ không cất được vào `co_people_archive` (chưa chạy SQL mục 10.84, lỗi bảng…) thì **giữ lại hồ sơ** (kết quả nhập báo "Giữ lại N hồ sơ…"); trước đây vẫn xóa và mất sổ. `delete-customer` cũng từ chối khi chưa cất được sổ, và cất sổ trước khi xóa.

**Chưa deploy lại `create-account`**: màn hình vẫn hiện danh sách "Đã lưu" (đọc từ dữ liệu có sẵn) nhưng sửa số / xóa người đã lưu sẽ báo cần deploy; mọi thứ khác chạy như cũ. Không cần SQL mới (dùng `co_people` và `co_people_archive` của mục 10.83 / 10.84).

### 10.114 Người cùng vay đã lưu — bỏ câu ghi chú dưới mục "Đã lưu" (chỉ cập nhật web — KHÔNG cần SQL, KHÔNG cần deploy)

- Theo yêu cầu: bỏ dòng "Số điện thoại được giữ lại. Khi người này lại được ghi trên hợp đồng mới, số tự điền — không cần nhập lại." đặt dưới danh sách người đã lưu ở thẻ người cùng vay (chi tiết khách / Quản lý User). Tiêu đề nhỏ "Đã lưu — tự dùng lại khi vay lại" giữ nguyên; cách hoạt động (giữ số, tự điền khi vay lại) không đổi.
- Mã: bỏ thẻ `<p class="cd-pp-saved-n">` trong `coCardHtml` (`js/views/admin/customers.js`) và quy tắc CSS `.cd-pp-saved-n` (`css/styles.css`).

### 10.115 Gửi tự động không bỏ sót: bắt lỗi từng hợp đồng, gửi song song, đọc đủ dữ liệu, GỬI BÙ sau 15 phút (CẦN deploy lại `send-due-reminders` + chạy 1 câu SQL thêm Cron Job; KHÔNG đổi web)

> **Đã được mục 10.116 thay thế một phần**: lượt bù cố định 8h15 (điểm 7 và câu SQL bên dưới) chuyển thành chạy lặp MỖI PHÚT trong khung 8h00–8h15, mỗi lượt gửi lại phần chưa gửi. Các điểm 1–6 giữ nguyên.

**Vì sao làm**: có hợp đồng đã thêm vào "Báo lãi tự động" nhưng đúng ngày không thấy tin trong Lịch sử gửi, trong khi các hợp đồng khác vẫn gửi được. Đọc lại `send-due-reminders` thì thấy hàm cũ có những chỗ bỏ sót mà KHÔNG để lại dòng nào, và mỗi hợp đồng chỉ được xét đúng 1 ngày nên lỡ là chờ kỳ sau:
- Các hợp đồng được gửi lần lượt từng cái (không song song), mỗi cái khoảng 1–2 giây, lời gọi Zalo không có thời gian chờ tối đa. Supabase cắt mỗi lượt ở 150 giây (gói miễn phí) / 400 giây (gói trả phí) và cắt là mọi hợp đồng xếp sau bị bỏ qua, không ghi gì.
- Một hợp đồng báo lỗi khi xử lý làm dừng cả lượt (vòng lặp không bắt lỗi riêng từng hợp đồng).
- Danh sách hợp đồng / khách / gửi tự động chỉ đọc một lần, Supabase mặc định trả tối đa 1.000 dòng một lần đọc: vượt 1.000 thì phần sau dòng 1.000 không bao giờ được gửi (phần chốt số liệu tháng thì đã phân trang từ trước).
- Không lấy được mã truy cập Zalo OA thì bỏ cả lượt, không ghi vào lịch sử.
- Không gửi bù: lỡ ngày thì thôi.

**Đã sửa** (`supabase/functions/send-due-reminders/index.ts`, các hằng số ở đầu file):
1. **Bắt lỗi riêng từng hợp đồng**: hợp đồng lỗi ghi `console.error` rồi làm tiếp các hợp đồng khác (`loiHeThong` trong kết quả).
2. **Gửi song song 5 khách một lúc** (`CONCURRENCY`); các hợp đồng của CÙNG một khách vẫn làm lần lượt (để quy tắc "khách chưa đăng ký Zalo" chạy đúng). Mỗi lần gọi Zalo chờ tối đa 15 giây (`ZALO_FETCH_TIMEOUT_MS`), quá giờ thì ghi "Zalo không phản hồi sau 15 giây — tin có thể chưa gửi được".
3. **Ngân sách thời gian 100 giây** (`RUN_BUDGET_MS`): hết giờ thì ngừng nhận hợp đồng mới (không bị Supabase cắt giữa lúc đang gửi, tránh tin đã đi mà chưa kịp ghi). Phần còn lại để lượt bù làm tiếp; số hợp đồng còn lại ghi ở `chuaXuLy` và `console.error`.
4. **Đọc dữ liệu có phân trang** (`readAllRows`) cho hợp đồng, khách, danh sách gửi tự động — không còn giới hạn 1.000 dòng. Không đọc được danh sách khách / hợp đồng thì hàm báo lỗi 500 có lý do (lượt bù thử lại) thay vì chạy với dữ liệu thiếu; không đọc được danh sách gửi tự động thì vẫn gửi thông báo đẩy, bỏ qua Zalo và ghi cảnh báo.
5. **Không lấy được mã truy cập Zalo OA**: mỗi hợp đồng đến lượt có 1 dòng "Thất bại — Chưa lấy được mã truy cập Zalo OA nên chưa gửi được" trong **Lịch sử gửi** (dòng này KHÔNG tính là đã thử nên lượt bù vẫn gửi lại được).
6. **Chạy nền**: nếu có `EdgeRuntime.waitUntil` (Supabase có sẵn) thì hàm trả lời ngay `202 {"ok":true,"started":true}` rồi làm việc trong nền, nên việc cron/`pg_net` chờ phản hồi quá lâu rồi ngắt kết nối không còn ảnh hưởng. Không có `waitUntil` thì chạy ngay trong lần gọi như trước. Thêm `?wait=1` vào địa chỉ để chạy ngay và nhận bảng số liệu (dùng khi thử tay). Lượt `purpose=monthly-close` luôn chạy ngay như cũ.
7. **Gửi bù**: hàm chạy lại bao nhiêu lần trong ngày cũng KHÔNG gửi trùng, vì hợp đồng nào hôm nay đã có tin thành công, hoặc đã thử (kể cả thất bại do Zalo báo lỗi), hoặc mới gửi tay trong 5 ngày, thì bị bỏ qua. Nhờ vậy lượt chạy thứ hai, 15 phút sau lượt 8h sáng, chỉ làm đúng những hợp đồng lượt đầu chưa kịp làm (hết giờ, lỗi, chưa có mã Zalo, cron lỡ, mới thêm vào danh sách trong 15 phút đó). Lần gửi mà Zalo đã báo lỗi thì KHÔNG bị gửi lại (để khỏi có 2 dòng thất bại / 2 tin).

**Việc cần bạn làm**:
1. Deploy lại Edge Function **`send-due-reminders`**: Supabase → Edge Functions → `send-due-reminders` → dán đè toàn bộ `supabase/functions/send-due-reminders/index.ts` → Deploy.
2. Thêm Cron Job gửi bù (SQL Editor). Câu lệnh sao chép đúng địa chỉ và mã bí mật của Cron Job hằng ngày đang có (không cần gõ lại), đặt chạy sau 15 phút (1h15 UTC = 8h15 giờ Việt Nam):

```sql
select cron.schedule(
  'send-due-reminders-catchup',
  '15 1 * * *',
  command
)
from cron.job
where command like '%functions/v1/send-due-reminders%'
  and command not like '%monthly-close%'
  and coalesce(jobname, '') <> 'send-due-reminders-catchup'
order by jobid
limit 1;
```

Kiểm tra: `select jobid, jobname, schedule, active, left(command, 80) as lenh from cron.job order by jobid;` phải thấy thêm dòng `send-due-reminders-catchup` với lịch `15 1 * * *` (cùng 2 Cron Job cũ: hằng ngày `0 1 * * *` và chốt tháng `0 17 * * *`). Nếu Cron Job hằng ngày của bạn đặt giờ khác 1h UTC thì đổi `15 1` thành "phút + 15" của giờ đó. Muốn bỏ lượt bù: `select cron.unschedule('send-due-reminders-catchup');`.

**Cách xem kết quả**: **Quản lý OA → Lịch sử gửi** (các tin của lượt 8h00 và lượt bù 8h15); **Edge Functions → `send-due-reminders` → Logs** có dòng `send-due-reminders daily-reminders {"laiHangThang":…,"zaloBaoLai":…,"loiHeThong":0,"chuaXuLy":0}` cho mỗi lượt. `loiHeThong` > 0 là có hợp đồng bị lỗi (xem dòng `Lỗi xử lý hợp đồng` ngay phía trên); `chuaXuLy` > 0 là lượt đó hết giờ.

**Không đổi**: ngày gửi của từng hợp đồng (mốc ngày vay hoặc ngày lãi đã trả đến, định kỳ 1–4 tháng, ngày cụ thể), mẫu tin, người nhận, quy tắc 5 ngày sau gửi tay, thông báo đẩy cho khách. Hợp đồng thêm vào danh sách SAU lượt bù (15 phút) thì vẫn phải chờ kỳ sau.

**Kiểm thử**: `tests/sendDueReminders.test.mjs` (số kịch bản hiện tại: xem mục 10.116) chạy THẬT file `send-due-reminders/index.ts` trong môi trường giả lập (`tests/helpers/reminderSim.mjs`: giả Supabase có giới hạn 1.000 dòng, giả Zalo, giả đồng hồ), cần Node 22.13 trở lên. Đặt `REMINDER_SRC=<file .ts>` để chạy cùng các kịch bản trên một bản khác.

### 10.116 Gửi tự động chỉ kiểm tra trong khung 8h00–8h15, chạy lặp MỖI PHÚT và gửi lại phần chưa gửi (CẦN deploy lại `send-due-reminders` + chạy SQL đổi lịch Cron Job; KHÔNG đổi web)

**Vì sao đổi**: lượt bù cố định 8h15 (mục 10.115) vẫn bỏ sót được nếu cả hai lượt cùng gặp sự cố (Zalo chưa cấp mã, cơ sở dữ liệu chập chờn, hết giờ, cron lỡ…). Theo yêu cầu: chỉ kiểm tra gửi tự động trong khung **8h00–8h15 giờ Việt Nam**; trong 15 phút đó hàm chạy lặp mỗi phút, mỗi lượt gửi lại hợp đồng nào CHƯA có tin; hết 8h15 thì dừng đến sáng hôm sau. (Bản trước của mục này, chạy mỗi 5 phút từ 8h đến 20h, được thay bằng bản này; ai đã lỡ chạy câu SQL của bản đó thì câu SQL bên dưới ghi đè lại.)

**Cách chạy** (`supabase/functions/send-due-reminders/index.ts`, các hằng số ở đầu file):
- Cron Job hằng ngày đổi thành `0-15 1 * * *` (UTC) = **mỗi phút từ 8h00 đến 8h15 giờ Việt Nam** (16 lần/ngày). Hàm cũng tự kiểm tra giờ (`SEND_WINDOW_FROM_MIN_VN`, `SEND_WINDOW_TO_MIN_VN`): ngoài 8h00–8h15 thì trả `boQua` ngay, không đụng tới cơ sở dữ liệu, nên cron cấu hình rộng hơn hay có người gọi nhầm cũng không gửi tin ngoài giờ.
- **Mỗi lượt chỉ gửi phần chưa gửi**: hợp đồng hôm nay đã có tin thành công, hoặc đã thử mà Zalo báo lỗi, hoặc mới gửi tay trong 5 ngày thì bị bỏ qua. Nhờ vậy chạy bao nhiêu lượt cũng không bao giờ gửi trùng, và lượt sau chỉ làm đúng những hợp đồng lượt trước chưa làm được (hết giờ, lỗi thoáng qua, Zalo chưa cấp mã, mới thêm vào danh sách trong lúc đang trong khung…).
- **Hôm nay đã xong thì chỉ kiểm tra nhẹ**: cuối lượt, nếu không còn việc cần thử lại (`canThuLai = 0`) thì ghi dấu "hôm nay đã xong" — một dòng `notification_log` (`owner_id = 'system'`, `kind = 'zalo_run_done'`, `contract_id` trống; không cần thêm bảng hay SQL). Các lượt sau thấy dấu này, và không có hợp đồng nào được thêm vào danh sách gửi tự động sau dấu đó, thì thoát ngay sau 2 truy vấn nhỏ (`daXong: true`), không đọc lại hợp đồng/khách. Dấu và khóa cũ được dọn cùng `activity_log` (dấu quá 60 ngày, khóa quá 1 ngày).
- **Chống hai lượt chạy chồng nhau**: lượt nào làm việc cũng đặt một dòng khóa `zalo_run_lock` trong `notification_log`; lượt khác thấy khóa còn hạn (trong 150 giây, `RUN_LOCK_TTL_MS`) thì bỏ qua (`boQua: 'đang có lượt khác chạy'`), xong thì xóa khóa. Lượt bị chết giữa chừng thì khóa tự hết hạn sau 150 giây. Không đặt được khóa (cơ sở dữ liệu lỗi) thì vẫn chạy, và vẫn không gửi trùng nhờ lịch sử gửi.
- **Lượt cuối (8h14, kèm 8h15) không chờ nữa**: việc nào còn dở vì lý do tạm thời thì ghi rõ vào **Lịch sử gửi** một dòng "Thất bại — lý do" cho hợp đồng đó, để không hợp đồng nào bị bỏ qua mà im lặng. Các lượt trước đó chưa ghi dòng lỗi (để 15 phút không đầy dòng lỗi lặp lại), chỉ cố gửi lại.
- Giữ nguyên từ mục 10.115: bắt lỗi riêng từng hợp đồng, gửi song song 5 khách một lúc, mỗi lần gọi Zalo chờ tối đa 15 giây, ngân sách 100 giây mỗi lượt, đọc dữ liệu có phân trang, chạy nền (trả `202` ngay), `purpose=monthly-close` chạy ngay như cũ.

**Cái gì được thử lại, cái gì không**:
- **Thử lại mỗi phút (đến lượt cuối)**: hết giờ lượt (`chuaXuLy`), lỗi đọc cơ sở dữ liệu thoáng qua, không đọc được danh sách gửi tự động, không lấy được mã truy cập Zalo OA, lỗi kết nối tới Zalo mà tin chưa đi. Nếu đến lượt cuối vẫn không được thì ghi 1 dòng mỗi hợp đồng: "Thất bại — Chưa lấy được mã truy cập Zalo OA nên chưa gửi được" hoặc "Thất bại — Lỗi kết nối Zalo: …". Hai trường hợp hiếm KHÔNG có dòng trong Lịch sử gửi, chỉ có trong Edge Functions → Logs: lỗi đọc cơ sở dữ liệu kéo dài hết 8h15 (dòng "Sẽ thử lại hợp đồng …") và lượt nào cũng hết giờ 100 giây đến hết 8h15 (dòng "Hết thời gian của lượt chạy: còn N hợp đồng chưa xử lý").
- **KHÔNG thử lại**: Zalo không phản hồi sau 15 giây (tin có thể đã đi, tránh gửi trùng); Zalo báo lỗi rõ ràng (số chưa đăng ký Zalo, mẫu bị từ chối, hết hạn mức…) — hiện "Thất bại" kèm lý do, gửi lại cũng cho kết quả y hệt; chưa chọn mẫu tin Zalo trong Cài đặt (ghi 1 dòng "Thất bại — Chưa chọn mẫu tin Zalo "Báo lãi" / "Đến hạn" trong Cài đặt nên chưa gửi được" mỗi hợp đồng mỗi ngày); lỗi dữ liệu cố định của một hợp đồng (ghi log, bỏ qua hợp đồng đó, không cản dấu "đã xong"); hợp đồng nhiều người nhận mà có người đã nhận được tin còn người kia lỗi kết nối (dòng lỗi của người kia ghi ngay, không gửi lại để người đã nhận không nhận trùng).
- **Hợp đồng thêm vào "Gửi tin tự động" lúc 8h00–8h15** mà hôm nay đúng là ngày đến lượt: được gửi ở lượt kế tiếp (trong 1 phút). Thêm SAU 8h15 thì phải chờ kỳ sau (hoặc bấm "Gửi tin Zalo OA ngay").

**Việc cần bạn làm**:
1. Deploy lại Edge Function **`send-due-reminders`**: Supabase → Edge Functions → `send-due-reminders` → dán đè toàn bộ `supabase/functions/send-due-reminders/index.ts` → Deploy.
2. Đổi lịch Cron Job và bỏ lượt bù cố định 8h15 (SQL Editor, chạy một lần; chạy lại không hại gì):

```sql
select cron.alter_job(job_id := jobid, schedule := '0-15 1 * * *')
from cron.job
where command like '%functions/v1/send-due-reminders%'
  and command not like '%monthly-close%'
  and coalesce(jobname, '') <> 'send-due-reminders-catchup';

select cron.unschedule(jobid) from cron.job where jobname = 'send-due-reminders-catchup';
```

Kiểm tra: `select jobid, jobname, schedule, active, left(command, 80) as lenh from cron.job order by jobid;` phải còn 2 dòng: Cron Job hằng ngày với lịch `0-15 1 * * *` và Cron Job chốt tháng `0 17 * * *`; không còn `send-due-reminders-catchup`. Chưa làm bước 2 thì hàm vẫn chạy đúng (lịch cũ chạy lúc 8h00 và 8h15, lượt 8h15 là lượt cuối, không gửi trùng) — chỉ là ít lượt thử lại hơn.

**Cách xem**: **Quản lý OA → Lịch sử gửi**; **Edge Functions → `send-due-reminders` → Logs** có một dòng `send-due-reminders daily-reminders {…,"loiHeThong":0,"chuaXuLy":0,"canThuLai":0,"daXong":true}` cho mỗi lượt chạy đủ (lượt chỉ kiểm tra nhẹ hoặc bị bỏ qua không ghi dòng nào). `canThuLai` > 0 là lượt đó còn việc, phút sau sẽ làm tiếp.

**Chi phí và thử tay**: tối đa 16 lần gọi mỗi ngày, hầu hết chỉ 2 truy vấn nhỏ sau khi đã xong. Thử ngoài khung giờ hoặc khi đã xong: thêm `?force=1` vào địa chỉ (chạy ngay, bỏ qua khung giờ và dấu "đã xong", vẫn tôn trọng khóa chống chạy chồng; lượt này tính là lượt cuối nên ghi luôn dòng lỗi nếu có); muốn nhận ngay bảng số liệu thay vì chạy nền: thêm `?wait=1`.

**Chưa kiểm chứng trên Supabase thật**: hành vi `EdgeRuntime.waitUntil` (hàm trả 202 rồi làm tiếp trong nền) và việc `pg_net` ngắt kết nối có làm hàm dừng hay không; hai điều này chỉ thấy được khi chạy thật (xem Logs của lượt 8h00 sau khi deploy). Thiết kế không phụ thuộc vào đó: nếu hàm bị dừng giữa chừng thì lượt kế tiếp 1 phút sau làm tiếp phần còn lại.

**Kiểm thử**: `tests/sendDueReminders.test.mjs` có 31 kịch bản chạy THẬT file `index.ts` (xem mục 10.115) — gồm khung giờ 8h00–8h15 (7h59 và 8h16 bị bỏ qua, ép buộc thì chạy), lặp mỗi phút khi Zalo chưa cấp mã rồi cấp lại giữa khung (không có dòng lỗi thừa), Zalo không cấp mã suốt khung (đến 8h14 ghi 1 dòng lỗi mỗi hợp đồng), lỗi kết nối thoáng qua / kéo dài, hết giờ lượt rồi làm tiếp, dấu "đã xong" (các lượt sau chỉ kiểm tra nhẹ), hợp đồng thêm trong khung / sau khung, hai lượt cron chồng nhau (chỉ một lượt làm việc), khóa còn hạn / khóa cũ, không ghi được nhật ký thông báo mà vẫn không gửi trùng. Đã chạy đạt ở múi giờ UTC, Asia/Ho_Chi_Minh và America/Los_Angeles.

### 10.117 Quản trị — "III. Dư nợ cho vay" xả xuống có thêm dư nợ ngắn hạn / trung hạn / dài hạn (chỉ cập nhật web — KHÔNG cần SQL, KHÔNG cần deploy; kỳ cũ cần nạp lại file)

- Theo yêu cầu: ở **Cân đối rút gọn → Tài sản**, bấm nút ⌄ của mục **Dư nợ cho vay** thấy thêm các dòng **Ngắn hạn**, **Trung hạn**, **Dài hạn** (đứng trên 2 dòng Dự phòng chung / Dự phòng cụ thể). **Loại nào không có số dư thì ẩn, khi nào có mới hiện** (từ bản 1.0.17): ẩn khi số đầu kỳ và cuối kỳ đều bằng 0; loại còn số đầu kỳ nhưng cuối kỳ về 0 (tất toán hết trong kỳ) vẫn hiện để thấy mức giảm. Các dòng hiện ra cộng lại bằng số Dư nợ cho vay của kỳ; nếu file còn tài khoản cho vay ngoài 3 loại này thì hiện thêm dòng **Khác** (cũng chỉ khi số đầu hoặc cuối kỳ khác 0). Mỗi dòng có đủ 3 cột Cuối kỳ, Tăng/giảm, Từ đầu năm như các dòng con khác.
- Nguồn số liệu là file cân đối A01 đã nạp, phân loại theo **3 số đầu của mã tài khoản**: **211 = cho vay ngắn hạn, 212 = trung hạn, 213 = dài hạn**. Các số phía sau chỉ là nhóm nợ / chi tiết (ví dụ **21122** = ngắn hạn, nhóm 2) nên mọi tài khoản con được cộng vào đúng 3 số đầu của nó; file có dòng tổng 211 / 212 / 213 thì lấy dòng đó, không có thì cộng các tài khoản con (không cộng trùng cha và con). `js/lib/balanceSheet.js` (`LOAN_TERM_ACCOUNTS`) lưu thêm `loanTermShort`, `loanTermMedium`, `loanTermLong`, `loanTermOther` (= Dư nợ cho vay trừ ba loại trên, tức các tài khoản cho vay khác như 214…) vào số đầu kỳ và cuối kỳ khi file có ít nhất một trong ba tài khoản; file không có thì không lưu gì. Số nằm trong JSON `figures` của bảng `balance_sheet_reports` nên không cần đổi SQL.
- **Sửa lỗi bản 1.0.15**: bản đầu đọc nhầm TK 2111 / 2112 / 2113 là ngắn / trung / dài hạn (thực tế 4 số đầu là nhóm nợ). Bản 1.0.16 đọc đúng 211 / 212 / 213 và đổi tên trường lưu (`loanTerm…` thay cho `loan…Term`) nên số sai do bản 1.0.15 (nếu đã nạp file trong thời gian đó) tự bị bỏ qua; nạp lại file là có số đúng.
- **Kỳ đã nạp từ trước chưa có các số này** (file Excel gốc không được giữ lại): kỳ đó mục Dư nợ cho vay vẫn xả xuống được nhưng chỉ có 2 dòng dự phòng, không có lời nhắc (cùng cách với mục 10.109). Muốn thấy ngắn / trung / dài hạn của kỳ cũ thì nạp lại file cân đối của tháng đó (Quản trị → Nạp cân đối, chọn được nhiều file một lúc). Cột "Từ đầu năm" của 3 dòng này cần nạp lại cả file tháng 01 của năm, chưa có thì hiện "—".
- Cửa sổ kiểm tra khi nạp file hiện thêm các dòng **Dư nợ ngắn hạn / trung hạn / dài hạn** (kể cả khi bằng 0 ₫, để đối chiếu; và **Dư nợ khác** nếu có) trước khi bấm Lưu số liệu. File không có TK 211 / 212 / 213 thì hiện 1 dòng "File không có tài khoản 211 / 212 / 213 nên chưa tách được dư nợ theo kỳ hạn."
- Tiện sửa: nút tròn **Nạp cân đối** không còn bị đổi thành chữ "Nạp cân đối" sau khi kiểm tra file hoặc bấm Hủy (`previewImport` trước đây ghi đè biểu tượng bằng chữ; nay khôi phục đúng biểu tượng).
- Mã: `js/lib/balanceSheet.js`, `js/lib/balanceSheetMetrics.js` (`loanTermChildren`; tham số `showZero` giữ cả loại bằng 0, dùng cho cửa sổ kiểm tra), `js/views/admin/balanceSheet.js` (`assetItems`, `loanTermImportRows`); bài thử 5 bài trong `tests/balanceSheet.test.mjs` (gồm bài kiểm tra 2111 / 2112 / 2113 không bị đọc thành kỳ hạn) và 1 bài trong `tests/balanceSheetMetrics.test.mjs` (loại bằng 0 thì ẩn). Phiên bản 1.0.17.

### 10.118 Biểu tượng ứng dụng: bỏ khung trắng quanh ô xanh trên màn hình chính điện thoại (chỉ cập nhật web — KHÔNG cần SQL, KHÔNG cần deploy)

- **Hiện tượng**: trên một số điện thoại (ví dụ Samsung), icon "QTD Bình Nguyên" hiện ô xanh nằm giữa một khung trắng bo góc (trông như ảnh dán trong khung).
- **Nguyên nhân**: icon `purpose: any` (`icons/icon-192.png`, `icons/icon-512.png`, mẫu B từ 21/10, mục "Icon app mới") chừa viền trong suốt khoảng 7% quanh ô xanh (chỗ đổ bóng). Khi điện thoại hoặc trình duyệt không dùng bản tràn viền `maskable` mà đặt icon `any` lên nền trắng của màn hình chính thì viền trong suốt đó hiện thành khung trắng.
- **Đã sửa**: `icon-192.png` và `icon-512.png` được cắt sát mép ô xanh (viền vàng sát mép khung, bốn góc vẫn bo trong suốt cho máy tính) nên ô xanh phủ kín khung trắng của điện thoại; không còn đổ bóng ngoài ô. Icon `maskable` và `apple-touch-icon` không đổi. Đường dẫn icon trong `manifest.json`, `index.html` (icon tab) và `js/components/installBtn.js` (ảnh trong thẻ mời cài) đổi `?v=2` → `?v=3` để trình duyệt tải icon mới. Phiên bản 1.0.18.
- **Máy đã cài**: ứng dụng cài bằng Chrome (WebAPK) tự cập nhật icon khi trình duyệt kiểm tra lại (thường 1–3 ngày sau khi mở app); lối tắt tạo bằng trình duyệt khác (Samsung Internet, Cốc Cốc, Firefox…) thì xóa icon cũ rồi cài lại. Máy tính: icon đổi ở lần mở app tiếp theo.
- **Bo góc sẵn trong ảnh, không dựa vào điện thoại tự bo** (theo yêu cầu: máy không tự bo vẫn không được hiện ô vuông): ngoài bản `any`, `icons/icon-maskable-192.png` và `icon-maskable-512.png` (bản tràn viền cho máy tự bo) cũng được bo góc nhẹ (bán kính khoảng 16% cạnh, bốn góc trong suốt) nên máy dùng bản này mà không tự bo vẫn thấy ô xanh bo góc; máy tự bo (hình tròn, kiểu Samsung, bo góc) cắt bỏ phần góc nên không đổi gì. Đường dẫn hai file maskable đổi `?v=3` → `?v=4`. `apple-touch-icon.png` (iPhone) giữ ô vuông đặc vì iPhone tự bo và tô đen phần trong suốt.
- **Nếu GitHub Pages báo lỗi khi đưa lên** (log ghi `Failed to create deployment (status: 504)`; bước build vẫn thành công): đó là lỗi tạm thời phía GitHub, nội dung web không sai. Vào Actions → lượt "pages build and deployment" vừa lỗi → "Re-run failed jobs"; nếu lượt chạy lại bị kẹt hàng đợi thì đẩy một commit mới lên `main` để GitHub tạo lượt đưa lên mới.
- **Quay lại logo PCF nền trắng như trước ngày 21/10**: file cũ còn trong git (`git show 288969e~1:icons/icon-192.png` và `icon-512.png`); `icons/logo-pcf.png` vẫn là logo gốc.

### 10.119 Giấy báo in ra bị "rỗ" (như nhiều chấm ghép lại): chữ và đường kẻ đen thuần, chữ nhỏ đậm hơn (chỉ cập nhật web — KHÔNG cần SQL, KHÔNG cần deploy)

- **Hiện tượng** (cả hai giấy báo **THÔNG BÁO NỘP LÃI** và **GIẤY BÁO HỢP ĐỒNG ĐẾN HẠN**, vì dùng chung `buildNoticeHtml` trong `js/lib/printNotices.js`): khi in ra giấy, dòng địa chỉ + Hotline dưới tên Quỹ, dòng "Số: ……", bốn nhãn **Số HĐTD / Dư nợ hiện tại / Ngày đến hạn HĐ / Lãi suất** bị rỗ như các chấm nhỏ ghép lại; chữ đen (tên Quỹ, tiêu đề, nội dung) vẫn liền nét.
- **Nguyên nhân**: đúng các dòng đó đang tô **màu xám** (`#5a5a5a`), chữ nhỏ 8,8–9pt, nét mảnh. Máy in không in được "xám đặc" mà phải chia chấm (halftone): xám `#5a5a5a` chỉ phủ mực khoảng 65% diện tích nên nét chữ nhỏ vỡ thành chấm, đường kẻ nhạt thành đường chấm chấm. Cùng lý do với dòng "Hợp đồng tín dụng số …" (`#333`), "(Ký, ghi rõ họ tên)", và các đường kẻ mảnh `#9a9a9a` / `#cfcfcf`. Chữ đen thuần luôn đủ mực nên liền nét.
- **Đã sửa** (phiên bản 1.0.19, chỉnh nhãn ở 1.0.20, chỉnh dòng địa chỉ ở 1.0.21): mọi chữ và đường kẻ của giấy báo đều **đen thuần** `#000` (bỏ `--mut`, `--rule`, `#161616`, `#333`, `#cfcfcf`, `#9a9a9a`); dòng liên hệ (địa chỉ + Hotline) dưới tên Quỹ cỡ 9,5pt màu đen nhưng **in thường, không đậm** (theo yêu cầu cho đẹp; bản 1.0.19 từng làm đậm vừa, 1.0.21 đưa về in thường); bốn nhãn **Số HĐTD / Dư nợ hiện tại / Ngày đến hạn HĐ / Lãi suất** cỡ 9pt màu đen nhưng **in thường, không đậm** (theo yêu cầu, để các số chính bên dưới nổi bật; bản 1.0.19 từng làm đậm, 1.0.20 đưa về in thường); đường kẻ giữ nguyên độ dày (Chrome vốn làm tròn nét mảnh lên 1 điểm ảnh, đã đo trên PDF: cùng 4 điểm ảnh ở 300 dpi) chỉ đổi từ xám sang đen. Bố cục, kiểu chữ, cỡ chữ phần thân và logo không đổi; hai giấy báo vẫn vừa 1 trang A4.
- **Kiểm chứng**: dựng hai giấy báo thành PDF bằng Chrome → ảnh 300 dpi → mô phỏng máy laser đen trắng (chia chấm kiểu `h8x8a` của ImageMagick). Bản cũ lộ đúng các chỗ trên (kèm các đường kẻ thành chấm), bản mới liền nét hết. Bài thử mới trong `tests/printNotices.test.mjs` ("chỉ dùng chữ và đường kẻ đen thuần") khóa việc phần giấy chỉ dùng `#000` / trắng, sau này không ai vô tình đưa màu xám lại; bài thử "bốn nhãn … in thường" khóa việc bốn nhãn không bị đặt đậm hay đổi màu (các số bên dưới vẫn đậm 700); bài thử "dòng địa chỉ và Hotline dưới tên Quỹ in thường" khóa việc dòng này không bị đặt đậm hay đổi màu.
- **Nếu in ra vẫn còn rỗ**: xem hộp thoại in của máy in, tắt "Tiết kiệm mực" (Toner Save / EcoPrint / Draft) và chọn chất lượng cao (Best / 600 dpi) — chế độ tiết kiệm mực làm mọi chữ rỗng ruột, kể cả chữ đen. Riêng logo PCF màu đỏ / xanh khi in trên máy đen trắng sẽ thành xám chấm, đó là đặc điểm của ảnh màu, không phải lỗi giấy báo.

### 10.120 Bảng phân kỳ trả nợ: cột Ngày căn giữa, mọi dòng nằm 1 hàng, cảnh báo chuyển lên đầu bảng (chỉ cập nhật web — KHÔNG cần SQL, KHÔNG cần deploy)

- **Theo yêu cầu**: "nhích cột Ngày qua bên phải cho cân đối và đẹp mắt hơn; để các dòng nằm 1 hàng, không xuống hàng". Áp dụng cho cửa sổ **Kế hoạch trả nợ — HĐ …** (`openInstallmentPlanModal` trong `js/components/ui.js`, dùng chung cho khách và quản trị) và ô **Kỳ** trong Chi tiết hợp đồng (`installmentNextBoxHtml`).
- **Trước đó**: bảng tự chia cột theo nội dung nên cột Ngày lúc sát chữ "Kỳ 1 (kỳ tới)" (tâm cột nằm 35–45% bề ngang tùy nội dung), tiêu đề "KỲ HẠN TRẢ NỢ" gãy 2 dòng trên điện thoại, và nhãn "Quá hạn 20 ngày" / "Còn 11 ngày" chen xuống dưới số tiền làm dòng cao gấp đôi (đo được 50px thay vì 30px ở màn 320 / 360 / 390px).
- **Đã sửa** (`css/styles.css`, bản 1.0.22): bảng cố định cột (`table-layout: fixed`) chia 33% / 26% / 41%; cột Ngày căn giữa nên tâm luôn ở khoảng 46% bề ngang, nằm giữa chữ Kỳ và số tiền; cột số tiền căn phải; ô và tiêu đề `white-space: nowrap`, cỡ chữ co theo bề ngang màn hình (`clamp`) nên vừa cả màn 320px. Nhãn trạng thái trong từng dòng được bỏ: thay bằng 1 dòng cảnh báo phía trên bảng cho **kỳ tới** ("Kỳ 1 đã quá hạn 20 ngày" màu đỏ, hoặc "Kỳ 1 còn 11 ngày nữa đến hạn" màu vàng); số tiền của kỳ trễ vẫn tô đỏ / vàng; dòng ghi chú "(kỳ ghi …, đã trừ phần trả dư từ trước)" giữ nguyên. Ô Kỳ: cột Ngày chiếm khoảng giữa và căn giữa, các cột không xuống hàng.
- **Kiểm chứng**: dựng lại bằng Chrome với khách giả (4 hợp đồng: trong hạn, gần hạn có trả trước một phần, quá hạn, 5 kỳ) ở bề ngang 320 / 360 / 390 / 1366px và đo từng dòng, từng tiêu đề: bản cũ 10/16 trường hợp có dòng hoặc tiêu đề gãy, bản mới 0/16 (dòng cao 29–30px, tiêu đề 20–23px, không ô nào tràn).
- **Khách có nhiều hợp đồng**: mỗi hợp đồng có ô Kỳ và bảng riêng trong trang Chi tiết của nó (tiêu đề bảng ghi số HĐ); trang chủ hiện mỗi hợp đồng một thẻ với nhãn trạng thái riêng. Chưa có bảng gộp các kỳ của nhiều hợp đồng.

### 10.121 Địa chỉ trong danh sách: bỏ lặp "thôn, thôn", chỉ hiện xóm – thôn (thêm xã nếu ngoài Bình Sơn), ẩn tỉnh; bộ lọc Xóm chỉ còn xóm thật (chỉ cập nhật web — KHÔNG cần SQL; deploy lại `create-account` là TÙY CHỌN)

- **Hiện tượng** (anh/chị báo): khách không có xóm ("thôn Đông Bình, xã Bình Sơn, tỉnh Quảng Ngãi") hiện ở danh sách thành "thôn Đông Bình, thôn Đông Bình, tỉnh Quảng Ngãi"; khách "Xóm 05, thôn Bình Bắc, xã Bình Sơn, tỉnh Quảng Ngãi" hiện thiếu xã, không khớp mục thông tin khách hàng; bộ lọc Xóm có thêm mục "thôn Đông Bình".
- **Nguyên nhân**: hàm tách địa chỉ `parseAddress` (web `js/state.js` và Edge Function `create-account`) khi địa chỉ không có chữ "xóm" thì lấy **phần đầu địa chỉ làm xóm** (chính là thôn) rồi lưu vào cột `customers.xom`. Danh sách lại ghép `[xóm, thôn, tỉnh]` (không có xã) nên lặp thôn và mất xã; bộ lọc Xóm lấy thẳng cột `xom` nên có cả "thôn Đông Bình".
- **Quy tắc hiển thị mới ở mọi danh sách** (`shortAddress` trong `js/lib/addressText.js`): lấy địa chỉ đã nạp, bỏ phần ghi chú trong ngoặc "(trước đây là: …)", chỉ lấy từ đầu đến tỉnh; **ẩn tỉnh Quảng Ngãi**; **ẩn xã Bình Sơn** (viết "xã Bình Sơn", "Bình Sơn", "huyện Bình Sơn", không dấu… đều ẩn); khách **ngoài xã Bình Sơn thì hiện luôn xã**, ngoài tỉnh Quảng Ngãi thì hiện luôn tỉnh. Ví dụ: "Xóm 05, thôn Bình Bắc, xã Bình Sơn, tỉnh Quảng Ngãi" → "Xóm 05, thôn Bình Bắc"; "thôn Đông Bình, xã Bình Sơn, tỉnh Quảng Ngãi" → "thôn Đông Bình"; "Xóm 11, thôn Bình Nguyên, xã Bình Sơn, tỉnh Quảng Ngãi (trước đây là: …)" → "Xóm 11, thôn Bình Nguyên"; "Xóm 3, thôn An Hòa, xã Bình Thạnh, tỉnh Quảng Ngãi" → "Xóm 3, thôn An Hòa, xã Bình Thạnh". Áp dụng cho: danh sách Khách hàng & Hợp đồng, các danh sách trong Tổng quan (danh sách của bản chốt cũ thì tra khách theo số HĐ, không thấy thì làm sạch chuỗi đã lưu), các danh sách ở Quản lý OA (danh sách OA, gửi tự động, cửa sổ thêm) và danh sách việc đến hạn của Ghi chú (`S.customerAreaText`, `S.snapshotAreaText`).
- **Không đổi**: trang **chi tiết khách hàng**, trang tài khoản của khách và **giấy báo in** vẫn hiện địa chỉ đúng như đã nạp lên.
- **Bộ lọc**: danh sách Xóm (lọc ở Khách hàng, Quản lý OA, chọn địa bàn khi phân quyền nhân viên) chỉ lấy giá trị bắt đầu bằng "xóm" (`isXomName`), khách không có xóm chỉ thuộc Thôn. Cột `xom` đã lưu trong DB giữ nguyên nên phân quyền theo xóm đã cấp cho nhân viên không bị ảnh hưởng.
- **Sửa gốc**: `parseAddress` (web và `supabase/functions/create-account/index.ts`) không còn lấy phần đầu địa chỉ làm xóm khi phần đó đã là thôn / xã / tỉnh (địa chỉ không có từ khóa nào vẫn đoán như cũ). Web đúng ngay khi cập nhật; **deploy lại `create-account` là tùy chọn**, chỉ để các lần nhập file sau không lưu "xóm = thôn" nữa (dữ liệu cũ không cần sửa vì web đã tự bỏ qua giá trị không phải xóm).
- **Kiểm chứng**: dựng lại app với dữ liệu mẫu đúng như báo lỗi (cột `xom` lưu sẵn "thôn Đông Bình"): trước khi sửa hiện đúng các lỗi trên; sau khi sửa hiện "thôn Đông Bình", "Xóm 05, thôn Bình Bắc", "Xóm 11, thôn Bình Nguyên", "Xóm 3, thôn An Hòa, xã Bình Thạnh", bộ lọc Xóm chỉ còn Xóm 3 / 05 / 11, chi tiết khách giữ nguyên địa chỉ đã nạp. Bài thử `tests/addressText.test.mjs` (11 bài); `parseAddress` của web và của Edge Function cho kết quả giống nhau trên 10 địa chỉ mẫu.

### 10.122 Nhật ký: ghi lại mọi thao tác trong từng chức năng của Quản lý OA và các màn hình còn thiếu (chỉ cập nhật web — KHÔNG cần SQL, KHÔNG cần deploy)

- **Theo yêu cầu**: "bổ sung mọi thao tác đều có ghi lịch sử; hiện tại vào Quản lý OA thì có nhưng vào từng chức năng trong OA không có ghi lịch sử".
- **Trước đó**: Nhật ký chỉ có dòng "Vào trang Quản lý OA" (`nav-page`) cùng các việc máy chủ tự ghi (thêm/bỏ khách vào OA, thêm/bỏ/sửa gửi tự động, gửi tay, lưu người nhận…). Mọi bước đi lại bên trong (đổi tab, tìm kiếm, lọc, mở cửa sổ) không để lại dấu nào.
- **Cách ghi**: đi theo đường `ui-action` đã có của `create-account` (loại thao tác dạng `a-z`, `0-9`, gạch nối, tối đa 40 ký tự; mô tả tối đa 200 ký tự; máy chủ lưu thành `ui-<loại>`), nên **không cần deploy lại Edge Function và không cần SQL** — mở web bản mới là có hiệu lực. Hàm ghi chung nằm ở `js/state.js`: `logUiAction`, `logUiActionLater` (ghi trễ 1,5 giây, thay đổi liên tục chỉ ghi lần cuối), `logSearchAction` (tìm kiếm, gõ nhiều lần chỉ ghi chữ cuối khi ngừng gõ). Nhãn dựng ở `js/lib/activityLabels.js` (`describeThonXom`, `describeDateRange`, `describeSearch`, `trailText`, `clipLabel`): luôn cắt trong 200 ký tự, bỏ dấu `*` người dùng gõ vào, không để lại dấu `**` lẻ làm hỏng chữ đậm.
- **Quản lý OA — ghi những gì** (mỗi dòng mở đầu "Quản lý OA › <mục>: …"):
  - đổi tab (Danh sách OA / Gửi tự động / Lịch sử gửi / Cấu hình; bấm lại đúng tab đang mở thì không ghi), nút "Cấu hình" trong lời nhắc chưa nhập mẫu tin, ô "Báo lãi tự động" (xem theo từng người);
  - **Danh sách OA**: tìm kiếm, lọc Thôn/Xóm (ghi giá trị đã chọn hoặc "bỏ lọc"), lọc theo người nhận, mở "Thêm khách hàng vào OA", bấm số điện thoại trên dòng khách (ghi như mọi nút Gọi khác và vào "Lịch sử cuộc gọi" của khách), bấm vào khách (đã có dòng "Xem chi tiết khách hàng");
  - **cửa sổ Thêm khách hàng vào OA**: tìm kiếm, lọc Thôn/Xóm;
  - **Gửi tự động**: mở "Thêm hợp đồng vào …", "Xem tất cả hợp đồng …", mở "Sửa ngày gửi hàng tháng" (kèm số hợp đồng), tìm kiếm và lọc Thôn/Xóm trong từng cửa sổ, "Xem thêm";
  - **Lịch sử gửi**: tìm kiếm, lọc Từ ngày / Đến ngày, lọc trạng thái (Tất cả / Thành công / Lỗi), "Xem thêm lịch sử cũ hơn";
  - **Cấu hình**: "Lưu cấu hình" đã có dòng "Sửa cài đặt: …" từ trước.
  - **Không ghi lần hai** những việc máy chủ đã tự ghi (thêm/bỏ khách vào OA, thêm/bỏ/sửa gửi tự động, gửi tay…).
- **Các màn hình khác — bổ sung**:
  - **Khách hàng & Hợp đồng**: tìm kiếm; mở "Nhập dữ liệu từ Excel", "Lịch sử nhập file", "Chi tiết lần nhập", "Xem trước khi nhập dữ liệu"; trong chi tiết hợp đồng, đổi ngày / số ngày tính lãi ("Tính lãi hợp đồng … đến ngày …"); chuyển từ Hợp đồng sang Hồ sơ khách (chấm tròn, vuốt, nút "Hồ sơ khách" / phím K) giờ cũng ghi "Xem chi tiết khách hàng" / "Xem chi tiết hợp đồng" — chỉ ghi lần đầu, lật qua lại trong 10 phút không ghi lặp.
  - **Tổng quan**: ô Hợp đồng quá hạn / Gần đến hạn, Nhóm nợ 1–5, Dự phòng chung / cụ thể, tỷ trọng dư nợ (đổi tab, theo dư nợ / theo số món vay, từng nhóm), Chi tiết theo từng tháng (kèm tab chỉ tiêu), Nạp dữ liệu cũ, đổi kỳ báo cáo, Nhắc việc đến hạn.
  - **Quản trị**: đổi tháng xem, mở / thu gọn từng mục, Doanh thu – Chi phí, Làm mới, Nạp file bảng cân đối, và **Lưu số liệu bảng cân đối** — việc này trước đây KHÔNG có dòng nào vì trình duyệt ghi thẳng vào cơ sở dữ liệu, không qua máy chủ.
  - **Hỗ trợ**: đổi tab, lọc trạng thái, tìm kiếm, mở hội thoại tư vấn với khách.
  - **Quản lý User**: tìm kiếm, lọc loại tài khoản, xem tài khoản quản trị, mở Tạo User, xem danh sách "Use đã đăng nhập / đã bật thông báo".
- **Đã có từ trước, giữ nguyên**: vào trang, xem khách / hợp đồng, bấm gọi, bộ lọc ở danh sách khách, in giấy báo, QR, SMS, sao chép, Tính lãi vay, ghi chú nhắc việc, cài đặt, đổi mật khẩu, đăng xuất, và mọi thao tác làm thay đổi dữ liệu qua máy chủ (nhập file, tạo / sửa / xóa khách và tài khoản, đặt lại mật khẩu, gửi thông báo, gửi Zalo…).
- **Chủ ý không ghi**: tick chọn từng khách trong danh sách (chỉ ghi khi bấm "Thêm đã chọn", mỗi khách một dòng do máy chủ ghi), từng ký tự đang gõ (chỉ ghi sau khi ngừng gõ 1,5 giây), mở hộp chọn Thôn / Xóm khi chưa đổi gì, bấm Hủy, và chính trang Nhật ký (để không tự sinh thêm dòng mỗi lần mở xem).
- **Kiểm chứng**: dựng app bằng Chrome với dữ liệu mẫu, bắt từng lời gọi `log-admin-action` khi bấm thử toàn bộ chức năng trên: mỗi thao tác ra đúng 1 dòng, gõ ba lần liên tiếp chỉ ra 1 dòng, bấm lại tab đang mở không ra dòng, không có lỗi trang. Bộ kiểm thử mới `tests/activityTrail.test.mjs` canh giữ: loại thao tác luôn đúng quy định của máy chủ, các chức năng Quản lý OA và việc lưu bảng cân đối luôn còn dòng ghi.
- **Lưu ý**: Nhật ký tự xóa dòng cũ hơn 60 ngày (mục 10.34) nên nhiều dòng hơn cũng không làm phình bảng; chỉ tài khoản toàn quyền xem được Nhật ký.

### 10.123 Tổng quan: nhãn thay đổi dư nợ có số tiền tăng / giảm, bỏ chữ "so với tháng trước" (chỉ cập nhật web — KHÔNG cần SQL, KHÔNG cần deploy)

- **Theo yêu cầu**: dòng "▲ 1,0% so với tháng trước · lãi phải thu 387,81 triệu đ" ở khung "Tổng dư nợ" đầu trang Tổng quan — thêm số tiền tăng / giảm để nhìn vào biết ngay, thiết kế đẹp mắt chuyên nghiệp. Sau khi xem ảnh: "Bỏ so với tháng trước, Lãi phải thu giữ như cũ" và "Không đổi thì ẩn đi".
- **Đã làm** (hàm `heroInnerHtml` trong `js/views/admin/overview.js`, kiểu dáng `.lux-chg*` trong `css/styles.css`): dòng chữ nhỏ được thay bằng một nhãn bo tròn gồm mũi tên trong vòng tròn, **số tiền tăng / giảm** (rút gọn tỷ / triệu / đồng, có dấu + hoặc −) và tỷ lệ %, ví dụ **▲ +55 triệu đ | 1,0%**. Xanh là dư nợ tăng, đỏ là giảm; có mũi tên và dấu nên không chỉ dựa vào màu. Không còn chữ "so với tháng trước" hiển thị (ý đó vẫn nằm trong nhãn đọc màn hình `aria-label`). "lãi phải thu …" giữ nguyên chữ và kiểu như cũ: điện thoại nằm dưới nhãn, máy tính nằm cùng hàng sau dấu "·" (nhãn to hơn một chút cho cân với con số 60px).
- **Ẩn khi không có gì để so**: dư nợ bằng đúng tháng trước thì ẩn hẳn nhãn (bản cũ hiện "▲ 0,0%" màu xanh dễ hiểu nhầm là tăng); kỳ đầu chưa có tháng trước (hoặc tháng trước dư nợ 0) cũng không hiện nhãn — chỉ còn dòng lãi phải thu.
- **Cách tính**: `js/lib/moneyChange.js` (`moneyChange(hiện tại, tháng trước)`) cho ra hướng thay đổi, số tiền rút gọn bằng `compactParts` (cùng cách làm tròn với ô số lớn) và phần trăm; tháng trước là bản chốt của tháng liền trước (`prevMonthOf`), kỳ đang cập nhật so với bản chốt tháng trước.
- **Kiểm chứng**: dựng app bằng Chrome với dữ liệu mẫu (tái hiện đúng dòng "▲ 1,0% … 387,81 triệu đ") ở điện thoại 390px và máy tính 1366px: trường hợp tăng, giảm, không đổi, kỳ đầu — không lỗi trang. Bài thử mới `tests/moneyChange.test.mjs`.

### 10.124 Tổng quan: thu nhỏ nhãn thay đổi dư nợ cho gọn, đẹp mắt hơn (chỉ cập nhật web — KHÔNG cần SQL, KHÔNG cần deploy)

- **Theo yêu cầu**: "+431,41 triệu đ | 1,0% — khung này nhỏ lại đẹp mắt hơn". Với số thật (dư nợ 43,13 tỷ đ, tăng 431,41 triệu đ) nhãn ở mục 10.123 cao 32px (máy tính 38px), rộng 192px (219px) — nặng hơn hẳn dòng "lãi phải thu" nằm dưới.
- **Đã làm** (khối `.lux-sub` / `.lux-chg*` trong `css/styles.css`, hàm `heroChangeHtml` trong `js/views/admin/overview.js`): bỏ vòng tròn đặc chứa mũi tên (bỏ luôn thẻ `.lux-chg-ic`), thay bằng tam giác nhỏ cùng màu chữ; nền xanh / đỏ nhạt có viền mảnh; số tiền 13px đậm (máy tính 15px), đơn vị 10,5px (11,5px), tỷ lệ % 11,5px (12,5px); đơn vị cách số 3px (bản cũ dính sát nên chép ra thành "431,41triệu đ"). Nhãn cao 24px trên điện thoại (trước 32px) và 28px trên máy tính (trước 38px); với số thật rộng 159px / 180px (trước 192px / 219px). Màu, dấu +/−, quy tắc ẩn khi không đổi / kỳ đầu và dòng "lãi phải thu" giữ nguyên.
- **Kiểm chứng**: dựng app bằng Chrome với dữ liệu mẫu theo quy mô thật (dư nợ 43,13 tỷ) ở điện thoại 320 / 360 / 390px và máy tính 1366px, kể cả số dài nhất (−999,99 triệu đ | 12,5%): nhãn luôn nằm 1 hàng, không tràn khung, không lỗi trang. Thêm 1 bài thử vào `tests/moneyChange.test.mjs` canh kích thước nhãn và việc không còn vòng tròn lớn.

### 10.125 Việt hóa lỗi Zalo "OA does not have permission to use this feature" (chỉ cập nhật web — KHÔNG cần SQL, KHÔNG cần deploy)

- **Theo yêu cầu**: "OA does not have permission to use this feature — hãy sửa lại thành tiếng Việt". Đây là câu lỗi Zalo trả về bằng tiếng Anh khi Zalo OA không được phép dùng tính năng đang gọi. Trước đây app chỉ dịch riêng lỗi "account not exist", các lỗi khác hiện nguyên văn của Zalo.
- **Đã làm**: `js/lib/zaloErrors.js` (`translateZaloError`) gom các bản dịch lỗi Zalo: "OA does not have permission to use this feature" → **"OA không có quyền sử dụng tính năng này"**; "account not exist" → "Số điện thoại này chưa đăng ký Zalo" (như cũ). Áp dụng ở cả hai chỗ hiện lỗi Zalo: (1) **Lịch sử gửi** (gửi tự động lẫn gửi tay — `mapZaloSendLogRow` trong `js/state.js`, nên dòng cũ đã lưu bằng tiếng Anh cũng hiện tiếng Việt), (2) **thông báo hiện ra ngay khi bấm gửi tay** ("Gửi tin Zalo OA ngay", nút Gửi OA — `sendZaloManual`). Lỗi Zalo khác chưa có trong bảng vẫn hiện nguyên văn; khi gặp câu mới chỉ cần thêm một dòng vào bảng dịch.
- **Không đổi dữ liệu**: cột `error_message` của `zalo_send_log` vẫn lưu nguyên văn Zalo để tra cứu, chỉ khi hiển thị mới dịch — nên không cần deploy lại `create-account` / `send-due-reminders`.
- **Kiểm chứng**: dựng app bằng Chrome với dữ liệu mẫu: Lịch sử gửi hiện "OA không có quyền sử dụng tính năng này" cho dòng lỗi tiếng Anh, dòng "Account not exist" vẫn là "Số điện thoại này chưa đăng ký Zalo", lỗi chưa biết giữ nguyên; bấm "Gửi tin Zalo OA ngay" khi máy chủ báo lỗi này thì thông báo cũng bằng tiếng Việt; không lỗi trang. Bài thử mới `tests/zaloErrors.test.mjs`.

### 10.126 Nhật ký: ô tìm kiếm chỉ ghi khi bấm Enter, không ghi từng chữ đang gõ (chỉ cập nhật web — KHÔNG cần SQL, KHÔNG cần deploy)

- **Theo yêu cầu**: Nhật ký đang ra nhiều dòng liên tiếp "Danh sách khách hàng: tìm P / PH / PHAN THỊ / PHAN THỊ PHƯỢ / PHAN THỊ PHƯỢNG" — "tìm nhập từng chữ thì không cần thể hiện, khi nhập xong bấm Enter hãy ghi lịch sử".
- **Nguyên nhân**: mục 10.122 ghi lần tìm kiếm sau khi ngừng gõ 1,5 giây, nên gõ chậm hoặc ngập ngừng giữa chừng là ra thêm dòng.
- **Đã làm**: `bindSearchBox` (`js/components/ui.js`) có thêm tùy chọn `onEnter`; ô tìm kiếm chỉ ghi Nhật ký khi bấm **Enter** (phím tìm kiếm trên bàn phím điện thoại cũng là Enter), ghi 1 dòng đủ chữ đã gõ ("… : tìm **PHAN THỊ PHƯỢNG**"). Danh sách vẫn lọc ngay theo chữ đang gõ như cũ. Áp dụng cho mọi ô tìm kiếm có ghi Nhật ký: Danh sách khách hàng, Quản lý User, Hỗ trợ › Tư vấn, Quản lý OA (Danh sách OA, Thêm khách hàng vào OA, Gửi tự động, Lịch sử gửi). Không ghi khi ô trống, khi giữ phím Enter (lặp phím) hoặc khi đang gõ dấu tiếng Việt chưa chốt chữ. Gõ xong mà không bấm Enter thì không ghi dòng nào (đúng như yêu cầu). Các dòng ghi trễ 1,5 giây khác (đổi ngày tính lãi, chọn kỳ báo cáo / tháng bảng cân đối) giữ nguyên.
- **Kiểm chứng**: dựng app bằng Chrome với dữ liệu mẫu, bắt từng lời gọi `log-admin-action` ở 5 ô (Khách hàng, Danh sách OA, Lịch sử gửi, Quản lý User, Hỗ trợ): gõ từng chữ chậm rồi dừng 2,6 giây → 0 dòng; bấm Enter → đúng 1 dòng đủ chữ; gõ thêm rồi dừng → không ghi thêm; giữ Enter → 1 dòng; ô trống hoặc đang gõ dấu → 0 dòng; không lỗi trang. Bài thử canh giữ mới trong `tests/activityTrail.test.mjs` bảo đảm mọi ô tìm kiếm có ghi Nhật ký đều đi qua `onEnter` (kể cả các cửa sổ Thêm khách hàng vào OA và Gửi tự động).

### 10.127 Quản trị — cảnh báo trích / hoàn nhập dự phòng: tháng nào luôn hiện ở tháng đó, sang tháng sau nhắc đến hết ngày 10 (chỉ cập nhật web — KHÔNG cần SQL, KHÔNG cần deploy)

- **Theo yêu cầu**: "Dòng cảnh báo trích dự phòng của tháng nào thì tháng đó luôn hiển thị cảnh báo (không bị mất theo thời gian). Còn qua tháng sau thì cảnh báo đến ngày 10 thì ẩn đi." Trước đó (mục 10.110) cảnh báo chỉ hiện từ ngày 01 đến hết ngày 07 của tháng hiện tại nên xem lại tháng cũ sau ngày 07 là mất.
- **Quy tắc mới** (`provisionAlertTargets(reports, viewedMonth, today)` trong `js/lib/balanceSheetMetrics.js`):
  1. **Chính tháng đó**: xem báo cáo tháng nào thì luôn hiện cảnh báo của tháng đó (nếu có chênh lệch ở dòng Tổng dự phòng), bất kể hôm nay là ngày nào — xem lại Tháng 10/2026 vào tháng 3/2027 vẫn thấy.
  2. **Sang tháng sau**: khi đang xem tháng hiện tại, vẫn nhắc thêm cảnh báo của tháng liền trước từ ngày 01 đến **hết ngày 10**; từ ngày 11 thì ẩn dòng nhắc này ở tháng hiện tại (cảnh báo ấy vẫn còn nguyên khi mở lại tháng trước theo mục 1). Hằng số `PROVISION_REMINDER_LAST_DAY = 10`.
  - Xem tháng hiện tại có cả hai thì hiện tháng cũ trước, tháng hiện tại sau; mỗi dòng ghi rõ "Tháng MM/YYYY:". Cần có báo cáo và số "Phải trích" đã chốt của tháng đó, chưa có thì không hiện.
- **Không đổi**: câu chữ cảnh báo và hạn ghi trong câu ("chậm nhất ngày 07 của tháng sau", `nextProvisionDeadline`), cách tính chênh lệch (`provisionAdjustment`), kiểu dáng khung đỏ.
- **Kiểm chứng**: dựng app bằng Chrome với đồng hồ giả: xem Tháng 10/2026 vào ngày 04/11, 20/11 và 15/03/2027 đều hiện cảnh báo; Tháng 09/2026 (dư → hoàn nhập) vẫn hiện; xem tháng 11 vào ngày 09 và hết ngày 10/11 còn nhắc tháng 10, ngày 11/11 và 25/11 thì ẩn; mở lại tháng 10 ngày 25/11 vẫn hiện; không lỗi trang. Bài thử trong `tests/balanceSheetMetrics.test.mjs` (mọi ngày, ngày 1/4/7/8/10/11/15/30, qua năm, thiếu báo cáo tháng trước).

### 10.128 Lịch sử gửi OA: bấm vào dòng để xem chi tiết hợp đồng (chỉ cập nhật web — KHÔNG cần SQL, KHÔNG cần deploy)

- **Theo yêu cầu**: "Trong lịch sử gửi OA khi click vào có thể xem chi tiết hợp đồng luôn."
- **Đã làm** (`logRowHtml`, `drawLogTab` trong `js/views/admin/zaloOA.js`; `.lg-row.is-link` trong `css/styles.css`): mỗi dòng ở Quản lý OA › Lịch sử gửi bấm được và mở **chi tiết hợp đồng** của lần gửi đó (`openContractView`, chế độ chỉ xem như các danh sách Gửi tự động) ngay trên trang lịch sử; đóng lại là quay về danh sách đang xem. Hợp đồng đã bị xóa nhưng còn khách thì mở **hồ sơ khách hàng**; dòng không còn cả hai thì không bấm được. Bàn phím: Tab tới dòng rồi Enter hoặc phím cách (có viền khi chọn bằng bàn phím). Đang bôi đen chữ để sao chép thì bấm không mở (tránh mở nhầm). Sự kiện bấm gắn một lần cho cả danh sách nên lọc / tìm / xem thêm vẽ lại vẫn đúng và không mở 2 lần.
- **Giao diện**: không thêm phần tử, không đổi bố cục dòng. Bản 1.0.31 có con trỏ tay, tên khách đổi màu + gạch chân khi rê chuột và khung viền khi chọn; **theo góp ý ("không cần đóng khung khi click vào, chỉ chuyển màu khung đó khi di chuyển đến dòng đó") bản 1.0.32 đổi thành**: tuyệt đối không có khung viền ở mọi trạng thái (`outline: none`), không gạch chân, không tô khi nhấn; chỉ **nền cả dòng đổi sang xanh nhạt `#eef6f2`** khi rê chuột tới (cùng màu rê chuột của các nút trong Quản lý OA), nền tô nhô ra hai bên 8px cho thoáng. Hiệu ứng rê chuột chỉ áp cho thiết bị có chuột (`@media (hover: hover)`) nên trên điện thoại bấm xong không bị kẹt màu; chọn bằng bàn phím (Tab) thì dòng được tô cùng màu đó thay cho khung.
- **Nhật ký**: mở hợp đồng ghi "xem hợp đồng" như mọi nơi khác (mục 10.122).
- **Kiểm chứng**: dựng app bằng Chrome với dữ liệu mẫu ở điện thoại 390px và máy tính 1366px: bấm dòng → đúng hợp đồng; Enter và phím cách; hợp đồng đã xóa → hồ sơ khách; dòng không còn gì thì không bấm được; bôi đen chữ không mở; lọc "Lỗi" rồi bấm vẫn đúng và chỉ mở 1 cửa sổ; Nhật ký ghi xem hợp đồng; không tràn ngang, không lỗi trang. Bài thử mới `tests/zaloLogLink.test.mjs`.

### 10.129 Tin Zalo mẫu "Đến hạn": nội dung chuyển khoản đổi từ "TRA HDTD …" thành "TAT TOAN HDTD …" (CẦN deploy lại `create-account` và `send-due-reminders`; KHÔNG cần SQL, KHÔNG đổi web)

- **Theo yêu cầu**: sau khi kiểm tra thấy tin Zalo mẫu Đến hạn đang ghi "TRA HDTD <số HĐ> <TÊN KHÔNG DẤU>" → đổi thành "TAT TOAN HDTD …".
- **Đã làm**: biến `NOI_DUNG_CHUYEN_KHOAN` truyền vào mẫu Zalo nay là — mẫu **Đến hạn** (`den_han`): `TAT TOAN HDTD <số HĐ> <TÊN KHÔNG DẤU>`, ví dụ HĐ 455/26 của PHẠM THỊ TÀI → `TAT TOAN HDTD 455 26 PHAM THI TAI`; mẫu **Báo lãi** (`lai_hang_thang`) giữ nguyên `TRA LAI HDTD …`. Áp dụng cả gửi tay (`create-account`, nút "Gửi tin Zalo OA ngay") lẫn gửi tự động (`send-due-reminders`, `buildZaloTemplateData`). Không đổi: mã QR trong chi tiết hợp đồng (vẫn TRA LAI / TRA GOC / TRA GOC LAI / TAT TOAN theo lựa chọn), số tiền chuyển khoản (`SO_TIEN_CHUYEN_KHOAN` = gốc phải trả + lãi) và lời văn mẫu trên Zalo.
- **Lưu ý**: mẫu Đến hạn dùng chung cho cả hợp đồng có phân kỳ trả nợ — tin của kỳ tới cũng ghi "TAT TOAN" dù số tiền chỉ là gốc kỳ đó + lãi.
- **Việc cần làm**: deploy lại **cả hai** Edge Function `create-account` và `send-due-reminders` (dán code mới, bấm Deploy). Chưa deploy thì tin vẫn ghi "TRA HDTD" như cũ. Bản `create-account` mới cũng mang theo bản sửa tách địa chỉ ở mục 10.121 (trước đó là tùy chọn).
- **Kiểm chứng**: chạy thật hàm gửi tự động trong môi trường giả lập (`tests/sendDueReminders.test.mjs`): hợp đồng 455/26 còn 6 ngày đến hạn → `TAT TOAN HDTD 455 26 PHAM THI TAI`; hợp đồng xa hạn → `TRA LAI HDTD 2 26 LE QUANG NINH`; bài thử này báo lỗi khi chạy trên bản cũ (ghi "TRA HDTD") nên thật sự canh giữ thay đổi; thêm bài thử canh cả hai file; cú pháp hai hàm hợp lệ.


### 10.130 Quản trị › Lợi nhuận: chọn một tháng chỉ tô khung tháng đó, giữ nguyên màu cột (chỉ cập nhật web — KHÔNG cần SQL, KHÔNG cần deploy)

- **Theo yêu cầu**: "Lợi nhuận trong Quản trị khi chọn cột biểu đồ nào đó thì chỉ tô màu khung tháng đó là đủ, còn màu cột biểu đồ hãy giữ nguyên. Ví dụ xanh thì vẫn để xanh cho dễ nhận biết."
- **Trước đây** (`profitSvg` trong `js/views/admin/balanceSheet.js`): tháng đang chọn đổi cột lợi nhuận sang vàng, số trên cột sang vàng sẫm, chấm trên đường lũy kế sang vàng và to hơn, số lũy kế sang vàng sẫm — nên cột dương bị lẫn với màu vàng, khó nhận ra là lãi hay lỗ.
- **Đã làm** (bản 1.0.33): cột luôn đúng màu của nó — dương xanh `#4f9d86`, âm đỏ `#b4372d` — kể cả tháng đang chọn; số trên cột, chấm và số trên đường lũy kế cũng giữ màu thường (chấm không to lên). Dấu hiệu của tháng đang chọn chỉ còn là **khung vàng nhạt** chạy suốt chiều cao hai biểu đồ (độ mờ 10%, như cũ) và nhãn tháng ở trục dưới đậm hơn. Câu chú thích đổi thành "Khung tháng đang chọn tô vàng. Bấm vào một tháng để xem số liệu tháng đó."
- **Kiểm chứng**: dựng trang Quản trị bằng Chrome với 10 tháng dữ liệu (tháng 8 lỗ −8 triệu) ở máy tính 1280px và điện thoại 390px, chọn tháng 5 và tháng 8: mọi cột đúng màu, trong biểu đồ chỉ còn đúng 1 phần tử tô vàng là khung tháng; cùng bài thử trên bản cũ còn 3–5 phần tử vàng (cột, chấm, các số). `tests/profitChartSelection.test.mjs` giữ các điều này.


### 10.131 Khách hàng & Hợp đồng › Sắp xếp: khung chọn Gốc / Lãi thiết kế lại (chỉ cập nhật web — KHÔNG cần SQL, KHÔNG cần deploy)

- **Theo yêu cầu**: "Thiết kế lại khung sắp xếp gốc lãi cao thấp thấp cao trên điện thoại và máy tính nhìn chuyên nghiệp và trực quan hơn", rồi "khi chọn thì đã ok, thiết kế lại khi chưa chọn vẫn trực quan tách biệt hơn". Đã gửi ảnh mẫu 2 lần, được duyệt ("triển khai").
- **Trước đây** (`openSortDialog` trong `js/views/admin/customers.js`): hộp "Sắp xếp & lọc" ở máy tính là lưới 5 ô chữ (Mặc định + 4 ô "Gốc: Thấp → Cao" …); điện thoại là danh sách chữ trong `openPicker` ("Sắp xếp theo").
- **Đã làm** (bản 1.0.34): một khung chọn dùng chung `sortControlHtml()` gồm dòng **Mặc định** ("Hợp đồng vay mới nhất lên đầu"), rồi hai thẻ **Gốc** ("Dư nợ gốc") và **Lãi** ("Lãi phải thu"); mỗi thẻ có hai nút **Thấp → Cao** / **Cao → Thấp** kèm hình cột tăng / giảm (biểu tượng mới `sortAsc`, `sortDesc`, `percent` trong `js/icons.js`). Khi chưa chọn, mỗi nút là một nút trắng có viền và bóng nhẹ, hai nút cách nhau 8px, hai thẻ cách nhau; rê chuột (thiết bị có chuột) thì viền chuyển xanh. Nút đang chọn tô xanh đậm (chữ trắng, hình cột vàng nhạt); Mặc định đang chọn cũng xanh đậm kèm dấu tick vàng. Máy tính: mỗi thẻ là một hàng (nhãn bên trái, hai nút bên phải). Điện thoại: nhãn ở trên, hai nút ở dưới, cao 44px.
- **Hành vi**: máy tính vẫn mở hộp "Sắp xếp & lọc" (giữ phần "Lọc theo khoảng" và nút Xong; chọn xong hộp vẫn mở). Điện thoại: dòng "Sắp xếp" trong khung Bộ lọc mở khung "Sắp xếp theo" mới (thay danh sách chữ); bản 1.0.34 tự đóng sau 0,16 giây khi chọn, từ bản 1.0.35 không tự đóng nữa mà có nút Xong (mục 10.132). Cả hai gọi chung `applySort()` (đặt kiểu sắp xếp, vẽ lại nhãn lọc, ghi Nhật ký "Sắp xếp: …", vẽ lại danh sách). Nhãn "Sắp xếp: Gốc: Cao → Thấp" trên thanh lọc và trong Nhật ký không đổi (vẫn lấy từ `SORT_OPTIONS`).
- **Kiểm chứng**: dựng trang bằng Chrome với 24 khách mẫu ở 1366px, 390px và 320px: cả 4 kiểu xếp đúng thứ tự tăng / giảm cho cả 24 dòng, Mặc định về lại đúng thứ tự ban đầu, nút cao từ 40px, chữ nằm gọn trong nút, không tràn ngang, không lỗi trang. `tests/sortControl.test.mjs` giữ cấu trúc và kiểu chính (bản cũ không qua bài thử này).


### 10.132 Điện thoại: khung "Sắp xếp theo" không tự đóng khi chọn, đóng bằng nút Xong (chỉ cập nhật web — KHÔNG cần SQL, KHÔNG cần deploy)

- **Theo yêu cầu**: "trong điện thoại khi sắp xếp xong hãy bấm nút xong rồi hãy lọc chứ đừng click vào lọc là khung tự ẩn đi liền gây khó chịu".
- **Trước đây** (bản 1.0.34, `openSortSheet` trong `js/views/admin/customers.js`): chọn một kiểu sắp xếp thì khung tự đóng sau 0,16 giây, không kịp đổi ý hay xem lại.
- **Đã làm** (bản 1.0.35): bỏ tự đóng. Chọn kiểu nào thì nút đó sáng xanh đậm và khung vẫn mở — bấm đổi sang kiểu khác bao nhiêu lần cũng được; muốn thoát bấm **Xong** ở chân khung (giống hộp "Sắp xếp & lọc" ở máy tính) hoặc nút X. Danh sách phía sau vẫn xếp ngay khi chọn như hộp ở máy tính, nên đóng bằng Xong hay X đều giữ kiểu đã chọn. Máy tính và điện thoại dùng chung một hàm bắt sự kiện bấm (`bindSortControl`).
- **Kiểm chứng**: dựng trang bằng Chrome ở 390×844 và 320×568 (điện thoại nhỏ nhất): chọn xong chờ gần 1 giây khung vẫn mở, đổi ý bấm nhiều lần chỉ nút cuối sáng, nút Xong nằm trọn trong màn hình, bấm Xong thì quay lại Bộ lọc với dòng "Sắp xếp" đúng và danh sách đã xếp đúng; máy tính 1366px không đổi. `tests/sortControl.test.mjs` giữ điều này (không còn `setTimeout` đóng khung, có nút Xong).

### 10.133 Số đỏ "Nhắc việc đến hạn" trên máy tính: luôn có vòng tỏa như điện thoại; vòng tỏa trên menu xanh đậm rõ hơn (chỉ cập nhật web — KHÔNG cần SQL, KHÔNG cần deploy)

- **Theo yêu cầu**: "Hãy làm Nhắc việc đến hạn số màu đỏ trên máy tính có hiệu ứng tỏa ra như trên điện thoại để đẹp hơn."
- **Nguyên nhân** (`css/styles.css`): số đỏ trong khung "Cần chú ý" (`.lux-bubble`) và số đỏ trên menu (`.nav-badge.is-due`, `.bottom-nav-badge.is-due`) đều có hiệu ứng vòng tỏa, nhưng kèm luật `@media (prefers-reduced-motion: reduce) { animation: none }`. Máy nào tắt hiệu ứng động của hệ điều hành (Windows: Settings › Accessibility › Visual effects › Animation effects) thì trình duyệt báo cho web "giảm chuyển động" và số đỏ đứng im; điện thoại không tắt nên vẫn tỏa. Đo bằng Chrome ở 1280–2560px: bình thường có 1 hiệu ứng đang chạy trên số đỏ, giả lập "giảm chuyển động" thì 0 — đúng triệu chứng "trên máy tính không tỏa".
- **Đã làm** (bản 1.0.36): (1) bỏ hai luật tắt hiệu ứng ở trên — vòng tỏa chỉ là một quầng mờ 9px nở ra rồi tan trong 2,4 giây, số không di chuyển hay phóng to, nên số đỏ nhắc việc luôn tỏa trên cả máy tính và điện thoại; (2) trên menu xanh đậm (thanh bên trái ở máy tính, thanh dưới ở điện thoại) vòng đỏ cũ chỉ 45% nên chìm thành màu nâu xỉn, nay dùng keyframes riêng `luxBubbleDark`: vòng đỏ san hô sáng hơn (`rgba(255, 112, 102, .75)`) và nở rộng hơn (10px). Số đỏ trong "Cần chú ý" (nền trắng) vẫn dùng `luxBubble` như cũ.
- **Không đổi**: chấm đỏ ở góc ảnh đại diện trong danh sách khách (`.cl-due`) và số đỏ ở đầu thẻ "Ghi chú & nhắc việc" trong trang khách vốn không có vòng tỏa nên giữ nguyên.
- **Kiểm chứng**: dựng trang Quản trị bằng Chrome với 3 ghi chú đến hạn, máy tính 1280 / 1536 / 1920 / 2560px và điện thoại 390px: số đỏ trong "Cần chú ý" và trên menu đều có đúng 1 hiệu ứng đang chạy kể cả khi giả lập "giảm chuyển động" (trước đây là 0). Chụp khung hình ở 0 / 250 / 500 / 1000 ms: trên nền trắng giống hệt trước; trên menu xanh đậm vòng tỏa thấy rõ ở cả máy tính lẫn điện thoại và không bị cắt (thanh bên cách mép 12px, vòng 10px). `tests/dueBadgePulse.test.mjs` giữ điều này: vòng tỏa chạy mãi, không có luật `prefers-reduced-motion` nào tắt nó, vòng trên menu sáng và đậm hơn vòng trên nền trắng.

### 10.134 Tổng quan: sau Khách hàng, Hợp đồng, Nợ xấu có tam giác tăng/giảm so với tháng trước (chỉ cập nhật web — KHÔNG cần SQL, KHÔNG cần deploy)

- **Theo yêu cầu**: "Khách hàng, Hợp đồng, Nợ xấu — phía sau những dòng này có hình tam giác tăng hoặc giảm so với tháng trước để nhìn vô biết ngay."
- **Đã làm** (bản 1.0.37; `heroInnerHtml` trong `js/views/admin/overview.js`, hàm so sánh `countChange` ở `js/lib/countChange.js`, kiểu `.lux-tm` trong `css/styles.css`): ba số ở chân khung **Tổng dư nợ** có thêm tam giác ngay sau số, so với tháng liền trước của kỳ đang xem (đổi kỳ ở ô chọn tháng thì tam giác đổi theo): ▲ tăng, ▼ giảm, gạch xám là không đổi. **Màu**: Khách hàng và Hợp đồng tăng là xanh (tốt), giảm là đỏ; **Nợ xấu ngược lại** — tăng là đỏ, giảm là xanh. Hai màu này (`#0f7a5c`, `#b4372d`) trùng với ô thay đổi dư nợ ngay phía trên. Rê chuột vào tam giác (hoặc đọc bằng trình đọc màn hình) thấy chữ, ví dụ "Tăng 2 khách so với tháng trước, Th10/26".
- **Cách so**: Nợ xấu so theo số % đang hiển thị (1 số lẻ) — 0,04% và 0,03% cùng hiện "0,0%" nên tính là không đổi, tam giác không bao giờ trái với con số nhìn thấy. Khách hàng và Hợp đồng đếm từ chi tiết hợp đồng đã chốt của tháng trước theo đúng cách đếm của kỳ đã chốt (hợp đồng còn dư nợ; khách là các cặp tên + địa chỉ khác nhau).
- **Khi nào không hiện tam giác**: tháng đầu tiên (chưa có tháng trước); tháng trước chưa lưu chi tiết hợp đồng (chỉ mất tam giác Khách hàng và Hợp đồng — Nợ xấu vẫn so được); tài khoản nhân viên ở tháng hiện tại (số của nhân viên chỉ gồm khách được giao, không so được với số chốt toàn quỹ nên bỏ để khỏi báo giảm sai).
- **Kiểm chứng**: dựng trang Quản trị bằng Chrome với 6 tháng chốt và tháng 11 đang cập nhật, máy tính 1366px, điện thoại 390px và 320px, đi lần lượt qua các tháng: đủ cả ▲ xanh, ▼ đỏ, gạch xám, Nợ xấu ▲ đỏ / ▼ xanh, tháng trước chưa có chi tiết (mất hai tam giác đầu), tháng đầu (không có tam giác nào); nhân viên ở tháng hiện tại không có tam giác đếm. Trường hợp xấu nhất "12,5% ▲" ở 320px vẫn nằm gọn trong khung. `tests/countChange.test.mjs` giữ cách so và các luật trên.

### 10.135 Nhắc việc đến hạn: bấm thẳng vào thông tin khách là mở hồ sơ, cả máy tính lẫn điện thoại (chỉ cập nhật web — KHÔNG cần SQL, KHÔNG cần deploy)

- **Theo yêu cầu**: "Trong nhắc việc đến hạn chỉ cần click vào thông tin khách hàng là ra hồ sơ được. Hiện tại trên máy tính phải bấm vào Mở hồ sơ, còn trên điện thoại không click vào khách hàng để xem thông tin được."
- **Trước đây** (`dueBodyHtml` trong `js/views/admin/customerNotes.js`): chỉ nút chữ "Mở hồ sơ ›" ở góc phải mới mở hồ sơ; ảnh đại diện, tên và địa chỉ khách chỉ là chữ. Trên điện thoại (màn ≤640px) nút "Mở hồ sơ ›" bị ẩn (`.nz-open { display: none }`) nên không có cách nào mở hồ sơ từ danh sách này. Đã tái hiện bằng Chrome trước khi sửa: bấm tên / ảnh / địa chỉ không có phản ứng, điện thoại bấm kiểu nào cũng không mở.
- **Đã làm** (bản 1.0.38): ảnh đại diện + tên + địa chỉ của mỗi khách nay nằm trong một nút `.nz-who` (cùng `data-nt-open` như nút cũ, nên dùng chung đoạn code đóng hộp và mở hồ sơ). Bấm vào đâu trong cụm này cũng đóng hộp và mở hồ sơ đúng khách đó, kể cả điện thoại; dùng bàn phím (Tab rồi Enter) cũng được. Máy tính rê chuột vào thì cụm đổi nền nhạt và tên chuyển màu vàng như chữ "Mở hồ sơ ›" để biết bấm được. Nút **Gọi** nằm ngoài cụm này nên bấm Gọi vẫn chỉ gọi, không mở hồ sơ. Nút "Mở hồ sơ ›" ở máy tính được giữ nguyên. Bố cục không đổi (chiều cao khung khách giữ nguyên ở 1366px, 390px; địa chỉ dài vẫn bị cắt bằng "…").
- **Kiểm chứng**: dựng trang bằng Chrome với 3 khách có nhắc việc, máy tính 1366px, điện thoại 390px và 320px: bấm tên, ảnh đại diện, địa chỉ đều mở đúng hồ sơ của khách đó; bàn phím Enter mở được; bấm Gọi không mở hồ sơ; nút "Mở hồ sơ ›" ở máy tính vẫn mở; không có thanh cuộn ngang. `tests/dueNotesOpen.test.mjs` giữ điều này (cụm một nút hợp lệ, Gọi nằm ngoài, kiểu nút, điện thoại không bị ẩn).

### 10.136 Lịch sử gửi OA: tin gửi tự động dùng mẫu "Đến hạn" không còn bị ghi nhãn "Báo lãi" (cập nhật web — KHÔNG cần SQL; nên deploy lại `send-due-reminders` nhưng chưa deploy web vẫn hiện đúng)

- **Báo lỗi**: "Tại sao khách hàng còn 2 ngày đến hạn nhưng gửi OA tự động vẫn gửi theo mẫu Báo lãi (gửi cho người cùng vay, hình thức gửi tự động)? Hãy kiểm tra lại công thức vì đã đặt trong 15 ngày nữa đến hạn thì sẽ chuyển sang mẫu đến hạn. Gửi tay thì gửi đúng mẫu gần đến hạn."
- **Kết luận kiểm tra công thức**: công thức **đúng và dùng chung** cho gửi tay (`isNearOrPastDueZalo` trong `create-account`) và gửi tự động (`pickZaloTemplate` trong `send-due-reminders`): còn ≤ `orgs.zalo_near_due_days` ngày (mặc định 15; tính cả ngày đáo hạn hợp đồng lẫn kỳ trả nợ gần nhất) hoặc đã quá hạn → mẫu "Đến hạn", ngược lại → "Báo lãi". Chạy thật hàm gửi tự động trong môi trường giả lập với hợp đồng còn 2 ngày, có người cùng vay được tích: **cả người vay lẫn người cùng vay đều nhận mẫu Đến hạn** (`template_id` là mã mẫu Đến hạn, nội dung chuyển khoản "TAT TOAN HDTD …"); hợp đồng xa hạn nhận mẫu Báo lãi. Tin gửi đi không sai — chỉ **nhãn hiển thị** sai.
- **Nguyên nhân** (`js/views/admin/zaloOA.js`): dòng Lịch sử gửi dán nhãn theo cột `kind` của `zalo_send_log` (`den_han` → "Đến hạn", mọi giá trị khác → "Báo lãi"). Gửi tay ghi `kind` theo mẫu đã dùng (`den_han` / `lai_hang_thang`) nên hiện đúng; gửi tự động lại ghi `kind` là *cách kích hoạt* (`lai_hang_thang_auto` / `lai_hang_thang_custom_day`) bất kể dùng mẫu nào, nên **mọi tin tự động đều hiện "Báo lãi"**, kể cả khi thật ra đã dùng mẫu Đến hạn.
- **Đã làm** (bản 1.0.39): (1) **Web** — hàm `logTemplateKind` (`js/lib/zaloLogTemplate.js`) quyết nhãn: dòng có `kind` theo mẫu thì tin `kind`; dòng gửi tự động cũ (`kind` là cách kích hoạt) thì so **mã mẫu đã dùng** (`template_id`) với mã mẫu "Đến hạn" trong Cài đặt — nhờ vậy **cả các dòng đã ghi từ trước cũng hiện đúng**; không đoán được (mã lạ/trống) thì vẫn "Báo lãi" như cũ. (2) **Edge Function `send-due-reminders`** — từ nay tin tự động cũng ghi `kind` theo mẫu đã dùng như gửi tay (`den_han` / `lai_hang_thang`), kể cả dòng báo lỗi "Chưa chọn mẫu tin Zalo …", để nhật ký tự mô tả đúng và không phụ thuộc chuyện sau này đổi mã mẫu trong Cài đặt. Cách chọn mẫu và nội dung tin gửi đi **không đổi**.
- **Việc cần làm**: deploy lại Edge Function `send-due-reminders` (dán code mới, bấm Deploy). **Không bắt buộc ngay**: chưa deploy thì web vẫn hiện đúng nhờ so mã mẫu. KHÔNG cần SQL.
- **Phụ (chỉ để dán code dễ)**: hai dòng có ký tự đặc biệt trong `send-due-reminders` — bảng chữ số in đậm `BOLD_DIGITS` và dải dấu `[̀-ͯ]` dùng khi bỏ dấu tiếng Việt — nay viết bằng mã `\u…` thay vì ký tự thật, để sao chép/dán code vào Supabase không làm hỏng ký tự. Hành vi y hệt (đã đối chiếu giá trị và chạy lại bộ test mô phỏng).
- **Kiểm chứng**: (a) chạy thật hàm gửi tự động trong môi trường giả lập (`tests/sendDueReminders.test.mjs`): còn 2 ngày + người cùng vay → 2 tin mẫu Đến hạn, 2 dòng nhật ký `den_han`; xa hạn → `lai_hang_thang`; mục "Gửi theo ngày cụ thể" và dòng báo lỗi chưa nhập mẫu cũng đúng; 3 bài mới **đỏ** trên bản hàm cũ, xanh trên bản mới. (b) dựng trang Quản lý OA › Lịch sử gửi bằng Chrome (máy tính 1366px, điện thoại 390px) với 5 dòng mẫu: trước khi sửa dòng "tự động, gửi người cùng vay, mẫu Đến hạn" hiện "Báo lãi"; sau khi sửa hiện "Đến hạn"; gửi tay và các dòng khác giữ nguyên. `tests/zaloLogTemplate.test.mjs` giữ cách quyết nhãn.

### 10.137 Bảng lãi suất + tự điều chỉnh lãi suất hợp đồng theo kỳ (CẦN chạy SQL và deploy lại `create-account` + `send-due-reminders`; web tự cập nhật)

- **Theo yêu cầu**: "Trong Cài đặt của tài khoản admin có chức năng nhập bảng lãi suất, để khi hết thời hạn cố định đến đúng thời gian đó thì lãi suất tự động cập nhật lãi suất mới và tính lãi luôn mặc dù file chưa thay đổi. Trong thông tin hợp đồng cũng có thay đổi lãi suất sau VD 6 tháng." Chốt thêm: có hai loại lãi (Có / Không tài sản bảo đảm), **sổ tiết kiệm giữ nguyên không điều chỉnh**, mặc định 6 tháng và lặp lại, khi nhập file lãi khác bảng thì **lấy theo file nhưng cảnh báo**, chỉ admin Toàn quyền sửa được, ô điều chỉnh chỉ mở khi bấm vào dòng "Lãi suất" (không mũi tên), bảng nhập gọn và không có ghi chú phân loại.
- **Phân loại lãi** (`rateClassOf`): TSBĐ mã **01, 02** (quyền sử dụng đất) → cột **Có TSBĐ**; mã **04** (xe) và hợp đồng không tài sản → cột **Không TSBĐ**; mã **06** (sổ tiết kiệm) → **giữ nguyên** lãi trong file, không bao giờ điều chỉnh.
- **Mốc điều chỉnh**: ngày vay + N tháng, rồi + 2N, 3N… (N = số tháng của hợp đồng, bỏ trống thì theo mặc định ở Bảng lãi suất, ban đầu 6). Ngày 31 thì lùi về cuối tháng (31/08 + 6 tháng = 28/02). Chỉ tính các mốc **không quá ngày đến hạn** hợp đồng. Mức mới = dòng Bảng lãi suất có ngày áp dụng gần nhất **không sau ngày mốc**, đúng cột theo loại lãi; mốc nào chưa có dòng bảng bao phủ thì không điều chỉnh.
- **Tính lãi nhiều giai đoạn**: đến hết ngày mốc tính lãi cũ, **từ hôm sau** tính lãi mới. Tổng tiền = dư nợ × (ngày₁ × lãi₁ + ngày₂ × lãi₂ + …) ÷ 365, **làm tròn đến nghìn MỘT lần** (không cộng từng đoạn đã làm tròn). Không có mốc nào trong kỳ thì y hệt cách tính cũ (đã đối chiếu 300 trường hợp ngẫu nhiên). Ví dụ đã trả lãi đến 01/11/2026, đổi lãi ngày 22/11/2026 từ 12,5% lên 13%, tính đến 30/11/2026: `100.000.000 ₫ × (21 ngày × 12.5% + 8 ngày × 13%) ÷ 365 ngày = 1.004.000 ₫`. **Ví dụ của chủ quỹ** — vay 22/05/2026 lãi 6,6%, sau 6 tháng (22/11/2026) lên 10,34%, file tải đến 28/11/2026 vẫn ghi 6,6%, dư nợ 100 triệu, đã trả lãi đến 22/10/2026: `100.000.000 ₫ × (31 ngày × 6.6% + 6 ngày × 10.34%) ÷ 365 ngày = 731.000 ₫` — hệ thống tự áp dụng 10,34% từ 23/11/2026 dù file chưa đổi.
- **Nhập file** (`create-account`, loại `import` và `import-preview`): so lãi trong file với lãi file cũ của hợp đồng. (1) **Không đổi** (file chưa cập nhật) → không làm gì, hệ thống vẫn tự điều chỉnh theo bảng. (2) **Đổi và đúng bằng mức hệ thống dự kiến** (theo bảng) → chỉ ghi nhớ lãi đầu (`rate_initial`) để các ngày trước mốc vẫn tính lãi cũ; không cảnh báo. (3) **Đổi và khác mức hệ thống dự kiến** → **lấy theo file**: ghi đè `rate_overrides` từ **đầu khung hiện tại** = mốc điều chỉnh gần nhất đã qua (bản 1.0.40–1.0.41 từng gắn vào ngày nhập khi mốc vừa qua chưa có dòng bảng — đã sửa ở mục 10.139) và **cảnh báo** ở màn xem trước lẫn kết quả nhập (mục "Cảnh báo lãi suất", chip riêng, ghi trong Lịch sử nhập); các mốc sau đó vẫn theo bảng. Không cảnh báo với sổ tiết kiệm, hợp đồng đã tắt điều chỉnh, khi chưa có bảng hoặc đã tắt tự điều chỉnh, và hợp đồng mới. Quay lại một lần nhập (rollback) khôi phục cả các cột lãi này.
- **Quyền**: chỉ tài khoản **Toàn quyền** (`role = 'super'`, trang Cài đặt vốn đã chỉ cho Toàn quyền) lưu được bảng và kỳ điều chỉnh từng hợp đồng — kiểm ở máy chủ (`save-rate-table`, `save-contract-rate`, có ghi Nhật ký hoạt động). Nhân viên vẫn thấy nhãn lãi nhưng không mở được ô điều chỉnh. Khách đăng nhập cũng đọc được bảng (cần để cổng khách tính lãi đúng) nhưng không sửa được. Bản 1.0.40 từng khóa mức đã qua / mức đang áp dụng; từ bản 1.0.41 **không còn khóa**: Toàn quyền thêm / sửa / xóa được mọi mức (mục 10.138).
- **Giao diện** (bản 1.0.40): (1) **Cài đặt › Bảng lãi suất** (`js/views/admin/rateTable.js`): bảng gọn kẻ ngang, mức mới nhất ở trên, dòng đang áp dụng tô nhạt, ô nhập chỉ hiện khi bấm ✎ hoặc "+ Thêm mức lãi suất", công tắc "Tự động điều chỉnh", ô "Mặc định điều chỉnh mỗi [6] tháng", dòng "N hợp đồng sẽ điều chỉnh trong 30 ngày tới" + danh sách. (2) **Chi tiết hợp đồng** (`js/views/admin/contractRate.js`): cạnh "Lãi suất" chỉ có một nhãn nhỏ — vàng "Điều chỉnh dd/mm/yyyy" (mốc tới), xanh "Đã điều chỉnh dd/mm/yyyy" (30 ngày sau mốc), xám "Cố định" (sổ tiết kiệm), xám "Tắt điều chỉnh"; lãi suất vẫn thẳng hàng với các dòng khác (không mũi tên); bấm vào dòng (chỉ Toàn quyền) mới mở ô: lần tới / mức mới, chọn 3 · 6 · 12 · 24 · Khác tháng, công tắc bật/tắt riêng hợp đồng, Hủy/Lưu. Dấu ◇ trên thanh thời hạn là mốc tới. Công thức "Cách tính lãi" tự chia giai đoạn. (3) Lãi suất hiện hành (theo bảng) dùng ở cổng khách, giấy báo in, tin sao chép khoản vay; tiền lãi trong tin Zalo/thông báo đẩy và chốt tháng cũng tính theo bảng.
- **Việc cần làm (theo thứ tự)**: **(1)** chạy SQL `supabase/migrations/20261130_interest_rate_adjustment.sql` trong SQL Editor (tạo bảng `interest_rate_table`, thêm cột `orgs.rate_auto_adjust`, `orgs.rate_default_months`, `contracts.rate_initial`, `rate_overrides`, `rate_adjust_months`, `rate_adjust_off`; chạy lại được). **(2)** Deploy lại Edge Function `create-account`. **(3)** Deploy lại Edge Function `send-due-reminders`. **(4)** Vào Cài đặt › Bảng lãi suất nhập mức đang áp dụng — **ngày áp dụng của mức đầu tiên phải không sau ngày mốc đầu tiên cần điều chỉnh** (VD hợp đồng đổi lãi ngày 22/11/2026 thì nhập mức có ngày áp dụng từ 22/11/2026 trở về trước), vì mốc chỉ lấy dòng có ngày áp dụng không sau ngày mốc.
- **Chưa làm đủ các bước thì sao**: chưa chạy SQL → web và hai hàm chạy y như cũ (không điều chỉnh gì, nhập file không ghi cột lãi mới, lưu bảng báo "Chưa chạy SQL"); đã chạy SQL nhưng chưa deploy hàm → bảng và hợp đồng hiển thị đúng trên web, nhưng tin Zalo/chốt tháng/nhập file chưa theo bảng cho đến khi deploy.
- **Lưu ý**: Edge Function chạy giờ UTC nên ngày "hôm nay" trong hàm có thể chậm 1 ngày so với giờ Việt Nam trong 7 giờ cuối ngày (tin Zalo gửi 8h sáng không bị ảnh hưởng). Sửa lãi của mức **đang áp dụng** sẽ đổi luôn lãi của các hợp đồng đã điều chỉnh theo mức đó (tính lại từ bảng, không lưu riêng từng hợp đồng) — chỉ nên dùng để sửa nhập nhầm; muốn đổi lãi từ ngày mới thì thêm dòng mới.
- **Kiểm chứng**: 21 bài lõi tính lãi (`tests/rateAdjust.test.mjs`: loại lãi, mốc, hai giai đoạn, ví dụ chủ quỹ, làm tròn một lần, ghi đè từ file, đối chiếu cách tính cũ); `tests/rateTable.test.mjs` (đọc ô nhập, trạng thái dòng, lời nhắc khi xóa); `tests/rateCoreParity.test.mjs` (khối tính lãi trong 2 Edge Function **giống hệt** `js/lib/rateAdjust.js` sau khi bỏ kiểu TypeScript — sửa một nơi phải sửa cả ba); chạy THẬT `create-account` trong môi trường giả lập (`tests/rateAccount.test.mjs`: lưu bảng, xóa/sửa/thêm mọi mức, quyền Toàn quyền, nhập file đủ các trường hợp, cảnh báo ở xem trước và khi nhập, chưa chạy SQL) và `send-due-reminders` (lãi trong tin Zalo theo bảng / tắt / sổ tiết kiệm). Dựng trang bằng Chrome (máy tính 1366px, điện thoại 390px): bảng và ô điều chỉnh khớp bản mẫu đã duyệt, công thức hai giai đoạn ra đúng 1.004.000 ₫, nhân viên không mở được ô, cảnh báo nhập file hiện đúng.

### 10.138 Bảng lãi suất: xóa / sửa được mọi dòng, kể cả mức đang áp dụng và mức đã qua (CẦN deploy lại `create-account`; web tự cập nhật; KHÔNG cần SQL, KHÔNG đụng `send-due-reminders`)

- **Theo yêu cầu**: "Trong nhập lãi suất có thêm chức năng xóa dòng lãi suất đó."
- **Trước đây (bản 1.0.40)**: chỉ mức "sắp tới" có nút xóa. Mức "đang áp dụng" chỉ sửa được lãi (không xóa, không đổi ngày), mức "đã qua" không có cả nút sửa; máy chủ cũng chặn (409) và chặn thêm mức có ngày trước mức đang áp dụng. Hậu quả: nhập nhầm một dòng ngày đã tới thì không gỡ được và không nhập bù được dòng cũ.
- **Bây giờ (bản 1.0.41)**: (1) **Mọi dòng đều có ✎** (cả "Đã qua"). Mở ra có ô ngày (sửa được, có lịch), hai ô lãi, nút đỏ **"Xóa mức này"**, Lưu / Hủy — máy tính lẫn điện thoại (`js/views/admin/rateTable.js`). (2) Bấm "Xóa mức này" → hộp xác nhận (`rateDeleteNote` trong `js/lib/rateTable.js`). Mức **sắp tới**: "Hợp đồng tới kỳ điều chỉnh sau ngày đó sẽ lấy mức trước đó (không còn mức nào thì giữ nguyên lãi suất hiện có của hợp đồng)". Mức **đang áp dụng / đã qua**: nói thêm "Mức này đã tới ngày áp dụng: hợp đồng đã điều chỉnh theo mức này sẽ được tính lại theo mức trước đó (…), nên tiền lãi chưa thanh toán sẽ đổi theo". Bấm Hủy thì không gọi máy chủ. (3) **Thêm mức có ngày cũ** (trước mức đang áp dụng) được, nên xóa nhầm thì nhập lại được. (4) Máy chủ (`save-rate-table`) **bỏ hết các khóa**; chỉ còn kiểm tra ngày hợp lệ, hai mức lãi trong (0; 100), không trùng ngày, tối đa 60 dòng, và vẫn **chỉ Toàn quyền** (nhân viên nhận 403). Xóa hết các dòng cũng được: bảng trống = hợp đồng không tự điều chỉnh (giữ lãi hiện có).
- **Nhật ký hoạt động ghi rõ thay đổi**: ví dụ "Cập nhật Bảng lãi suất: xóa mức **01/09/2026** (11% / 13%) — còn **2 mức**, tự động điều chỉnh **bật**, mặc định mỗi **6 tháng**"; tương tự "sửa mức **…** (10.5% / 12.5% → 10.6% / 12.5%)" và "thêm mức **…** (…)"; không đổi mức nào (chỉ đổi cài đặt) thì ghi "không đổi mức nào".
- **Ảnh hưởng khi xóa / sửa mức đã áp dụng**: lãi của hợp đồng không lưu riêng từng kỳ mà tính lại từ bảng, nên hợp đồng đã điều chỉnh theo mức đó sẽ đổi lãi (và tiền lãi chưa thanh toán tính từ ngày trả lãi gần nhất) ngay trên web, tin Zalo/thông báo đẩy, giấy báo in. Tin đã gửi và số liệu đã chốt tháng trước đó không đổi. Muốn đổi lãi **từ ngày mới** thì thêm dòng mới, đừng sửa dòng cũ.
- **Việc cần làm**: deploy lại Edge Function `create-account` (dán code mới, không cần SQL). Chưa deploy thì web 1.0.41 vẫn hiện nút xóa cho mọi dòng nhưng máy chủ cũ còn chặn xóa / sửa mức đã tới ngày áp dụng và báo "Không xóa được mức đang áp dụng." hoặc "Mức đã qua (…) không xóa được."; xóa mức sắp tới vẫn chạy bình thường.
- **Kiểm chứng**: `tests/rateTable.test.mjs` (thêm lại mức ngày cũ, xóa mức đang áp dụng / đã qua / mức cuối, lời nhắc khi xóa); `tests/rateAccount.test.mjs` chạy THẬT `create-account` (xóa / sửa / thêm / đổi ngày mọi mức, xóa hết, không đổi gì, nhân viên bị chặn, Nhật ký ghi đúng). Dựng trang bằng Chrome (máy tính 1366px, điện thoại 390px): ✎ ở cả 3 dòng, ô ngày sửa được, nút "Xóa mức này" có ở mức đang áp dụng và đã qua, hộp xác nhận đủ 3 kiểu lời nhắc, Hủy không gọi máy chủ, xóa gửi đúng bảng mới, thêm lại mức 01/08/2026 được, xóa hết còn bảng trống không lỗi.

### 10.139 Lãi suất đổi theo file chỉ tính từ ĐẦU KHUNG (mốc điều chỉnh gần nhất), không bao giờ từ ngày nhập file (CẦN deploy lại `create-account` + `send-due-reminders`; web tự cập nhật; KHÔNG cần SQL)

- **Theo phản ánh**: hai hợp đồng cùng điều kiện (vay 22/12/2025, dư nợ 400 triệu, khung 6 tháng, file ghi 6.69%) nhưng một hợp đồng hiện nhãn "Đã điều chỉnh 01/12/2026" (10.34% → 6.69%) và tính 21 ngày × **10.34%** = 2.380.000 ₫, trong khi hợp đồng kia tính 21 ngày × **6.69%** = 1.540.000 ₫. Quy tắc của chủ quỹ: "Điều kiện là 6 tháng thì đúng 22/12/2026 mới được phép đổi."
- **Nguyên nhân** (bản 1.0.40–1.0.41, `ratePlanImport`): khi file đổi lãi khác mức hệ thống dự kiến, mức "lấy theo file" được gắn vào mốc điều chỉnh vừa qua **mà Bảng lãi suất có phủ**. Nếu không có mốc như vậy (mốc vừa qua chưa có dòng bảng nào, hợp đồng còn trong khung đầu, hoặc hợp đồng đã có một mức ghi đè từ lần nhập trước) thì mức này bị gắn vào **ngày nhập file** — một ngày không phải mốc của hợp đồng. Ví dụ hợp đồng từng được nhập file với lãi 10.34% rồi nhập lại với 6.69% → lưu mức ghi đè "từ 01/12/2026" và các ngày trước đó bị tính 10.34%.
- **Quy tắc mới (bản 1.0.42)**, đúng quy tắc khung: (1) mọi mức "lấy theo file" luôn tính từ **đầu khung hiện tại** = mốc điều chỉnh gần nhất không sau ngày nhập, bất kể Bảng lãi suất có phủ mốc đó hay không (`rateFrameStart` trong khối rate-core dùng chung); (2) hợp đồng còn trong **khung đầu** (chưa tới mốc nào, ví dụ chưa đủ 6 tháng kể từ ngày vay): lãi trong file là lãi của cả khung — không ghi đè, không lưu lãi đầu cũ, **có cảnh báo** nếu khác mức app đang hiện (bản 1.0.43; trước đó không cảnh báo); (3) nhập nhiều lần trong cùng một khung: mức của khung đó được **thay**, không chồng thêm; sang khung mới thì thêm mức cho khung đó; (4) **dữ liệu đã lưu sai ngày** (ngày giữa khung như 01/12/2026) được **ép về đầu khung ngay khi tính** (`rateEvents`) nên hợp đồng đang sai tự đúng, không cần sửa dữ liệu hay chạy SQL.
- **Hệ quả cần biết**: lãi do file đổi áp dụng cho cả khung hiện tại, kể cả các ngày chưa trả lãi trước ngày nhập (file là "sự thật" của khung đó); các mốc sau vẫn theo Bảng lãi suất như cũ. Hợp đồng không bị file đổi lãi thì không thay đổi gì.
- **Việc cần làm**: deploy lại Edge Function `create-account` và `send-due-reminders` (khối rate-core đổi ở cả hai; không cần SQL). Web tự cập nhật nên màn hình hợp đồng đúng ngay. Chưa deploy hai hàm: xem trước / nhập file và tin Zalo, thông báo đẩy, chốt tháng vẫn tính theo cách cũ cho tới khi deploy.
- **Kiểm chứng**: `tests/rateAdjust.test.mjs` (`rateFrameStart`; dữ liệu cũ lưu ngày giữa khung tự đúng; nhiều lần nhập cùng khung; mốc vừa qua chưa có dòng bảng; khung đầu; thử bỏ bản sửa thì các bài mới đều báo lỗi), `tests/rateAccount.test.mjs` (chạy THẬT `create-account`: ghi đè từ đầu khung, nhập lại thì thay, khung đầu không ghi đè), `tests/sendDueReminders.test.mjs` (tin Zalo tính 30 ngày × 7% + 31 ngày × 6,6% = 568.000 thay vì 650.000), `tests/rateCoreParity.test.mjs` (3 bản của khối tính lãi giống hệt). Dựng đúng hai hợp đồng của chủ quỹ trên Chrome: hợp đồng sạch và hợp đồng đang lưu mức ghi đè 01/12/2026 hiện **giống hệt nhau** — 6.69%/năm, nhãn "Điều chỉnh 22/12/2026", công thức 400.000.000 ₫ × 21 ngày × 6.69% ÷ 365 ngày = 1.540.000 ₫.

### 10.140 Lãi suất lấy ĐÚNG như file cho đến "ngày bắt đầu điều chỉnh"; mặc định 6 tháng cho mọi hợp đồng, chỉ các mốc SAU ngày đó mới đổi theo bảng (CẦN chạy SQL `20261201_interest_rate_apply_from.sql` + deploy lại `create-account` và `send-due-reminders`; web tự cập nhật)

- **Theo phản ánh**: file có rất nhiều hợp đồng lãi 6.69% nhưng app hiện 10.34% hoặc 10.95%; có hợp đồng "22/12 mới đổi" mà 01/12 đã thấy đổi. Nguyên nhân: các bản 1.0.40–1.0.42 áp dụng **cả những mốc 6 tháng đã qua từ trước** (hợp đồng vay 25/02/2026 có mốc 25/08/2026 đã qua nên đổi sang lãi bảng từ 26/08/2026) và lịch sử "lãi đầu / mức ghi đè" cũ từ các lần nhập thử còn sót. Yêu cầu của chủ quỹ: **lấy lãi suất đúng như file; mặc định 6 tháng cho tất cả hợp đồng (đổi riêng từng hợp đồng nếu cần); đến mốc đổi lãi sắp tới thì cập nhật lãi mới theo bảng (kể cả khi file chưa đổi) và tự tính lãi; khách đã trả qua ngày điều chỉnh thì chỉ tính lãi mới từ ngày đã trả trở đi.**
- **Cách làm** (ô nhập ngày này đã bỏ khỏi Cài đặt ở bản 1.0.75, giá trị đã lưu vẫn dùng như cũ — mục 10.165): thêm cột `orgs.rate_apply_from` ("ngày bắt đầu điều chỉnh"). Mốc điều chỉnh có ngày **≤ ngày này bị bỏ qua** (coi như đã nằm trong file → giữ đúng lãi trong file); chỉ mốc **sau** ngày này mới đổi theo Bảng lãi suất. Lõi dùng chung (`cfg.applyFrom` trong khối rate-core, giống hệt ở 3 nơi, có test đối chiếu) áp dụng cho `rateEvents` (tính lãi, nhãn, công thức) và `rateNext` (mốc tới, danh sách sắp điều chỉnh, dấu ◇). SQL mới đặt ngày này là **01/12/2026** và **xóa `rate_initial` / `rate_overrides` của mọi hợp đồng** (chỉ làm một lần, lúc tạo cột; chạy lại không sao) để lấy đúng lãi trong file. Chủ quỹ sửa ngày ở **Cài đặt › Bảng lãi suất › "Chỉ điều chỉnh các mốc từ ngày"** (để trống = áp dụng cả mốc đã qua như bản cũ); lưu qua `save-rate-table` (có ghi Nhật ký hoạt động).
- **Ví dụ chủ quỹ**: vay 22/06/2026, 6 tháng → mốc 22/12/2026. Đến 22/12 vẫn lãi trong file (6.69%). Nếu 25/12 file vẫn ghi lãi cũ nhưng Bảng lãi suất đã có lãi mới (VD 10.34%) thì từ 23/12 tính lãi mới: đã trả lãi đến 22/11 → `100.000.000 ₫ × (30 ngày × 6.69% + 3 ngày × 10.34%) ÷ 365 ngày`. Khách đã trả lãi đến 30/12 thì tính đến 05/01/2027: `100.000.000 ₫ × 6 ngày × 10.34% ÷ 365 ngày` (chỉ lãi mới từ ngày đã trả). Chưa trả lãi qua 6 tháng kế tiếp (22/06/2027) mà bảng có lãi mới hơn → tiếp tục đổi theo bảng, file chưa đổi cũng vậy.
- **Nhập file** (`ratePlanImport`): **file đổi lãi mà khác mức app đang hiện thì vẫn lấy theo file và CẢNH BÁO** (cả xem trước lẫn kết quả nhập), rồi tiếp tục tính lãi theo lãi file, nhưng **vẫn tính từng mốc**: đến mốc kế tiếp lại đổi theo bảng dù file chưa đổi. Hợp đồng có **khung hiện tại bắt đầu trước ngày bắt đầu điều chỉnh** (hoặc còn trong khung đầu) → lãi trong file là lãi gốc cho cả khung: không lưu lãi đầu, không ghi đè, nhưng có cảnh báo (nếu khác mức app đang hiện; chữ cảnh báo nói "đổi từ A sang B" khi app chưa tự đổi theo bảng). Hợp đồng **không còn hiệu lực điều chỉnh** (công tắc tổng tắt, tắt riêng, sổ tiết kiệm) → dọn lãi đầu và mức ghi đè cũ. Khung bắt đầu sau ngày cắt: như mục 10.139 (lấy theo file + cảnh báo khi khác bảng, tính từ đầu khung).
- **Hợp đồng** (`contractRate.js`): khi bấm Lưu mà kỳ chọn làm **đổi ngay lãi hiện tại** thì ô hiện **cảnh báo vàng** "Bấm Lưu sẽ đổi ngay lãi suất hợp đồng này từ A% sang B%…" trước khi lưu; hợp đồng không còn mốc nào hiện nhãn xám "Hết kỳ điều chỉnh" (vẫn bấm được để đổi số tháng). Số tháng luôn lưu đúng số đã chọn (bỏ `monthsToStore` cũ lưu trống khi bằng mặc định). `save-contract-rate` dọn lịch sử lãi cũ khi **bật ⇄ tắt** điều chỉnh của hợp đồng; đổi số tháng khi vẫn bật thì giữ lịch sử.
- **Chưa chạy SQL**: web và hai hàm dùng ngày mặc định **01/12/2026** (hằng `RATE_APPLY_FROM_FALLBACK`) nên vẫn không áp các mốc đã qua; nhưng lịch sử cũ chưa được dọn, ô ngày trong Cài đặt vẫn sửa được ở web nhưng máy chủ chưa lưu (bỏ qua êm, không báo lỗi).
- **Việc cần làm (theo thứ tự)**: **(1)** chạy SQL `supabase/migrations/20261201_interest_rate_apply_from.sql` (sau SQL mục 10.137); **(2)** deploy lại `create-account`; **(3)** deploy lại `send-due-reminders`; web tự cập nhật (bản 1.0.43). Nếu đã tắt công tắc tổng "Tự động điều chỉnh" để dừng thì bật lại sau khi xong 3 bước. Bản chốt tháng đã lưu từ trước không tự đổi.
- **Kiểm chứng**: `tests/rateAdjust.test.mjs` (ngày bắt đầu điều chỉnh, ví dụ 22/06→22/12, nhiều mốc, khách đã trả qua mốc, nhập file trước/sau ngày cắt, hợp đồng không còn hiệu lực; thử bỏ bản sửa thì bài mới báo lỗi), `tests/rateAccount.test.mjs` (chạy THẬT `create-account`: lưu ngày bắt đầu, kiểm tra ngày, quyền, nhật ký, thiếu cột; bật/tắt dọn lịch sử; nhập file), `tests/sendDueReminders.test.mjs` (tin Zalo theo ngày bắt đầu và khi thiếu cột), `tests/rateCoreParity.test.mjs`. Chrome (1366px): hợp đồng vay 25/02/2026 hiện 6.69% "Điều chỉnh 25/02/2027"; vay 22/06/2026 hiện 6.69% "Điều chỉnh 22/12/2026"; hợp đồng đang lưu dữ liệu cũ sai hiện giống hệt hợp đồng sạch; ô "Chỉ điều chỉnh các mốc từ ngày" lưu và từ chối ngày sai.

### 10.141 Kỳ cố định lãi ưu đãi từng hợp đồng; "mặc định N tháng" chỉ áp cho hợp đồng nhập MỚI; mốc đã qua mà khách chưa trả lãi tới mốc thì tính 2 đoạn (CẦN chạy SQL `20261202_interest_rate_fixed_months.sql` + deploy lại `create-account` và `send-due-reminders`; web tự cập nhật)

- **Theo yêu cầu của chủ quỹ (3 ý)**: **(1)** mặc định "điều chỉnh mỗi N tháng" (6) là **cố định với mọi hợp đồng đã tải lên**; sau này chọn lại mặc định 3 tháng thì **không đổi hợp đồng cũ, chỉ hợp đồng mới**. **(2)** trong chi tiết hợp đồng thêm 1 dòng **"Cố định lãi suất trong bao nhiêu tháng đầu"** (lãi ưu đãi, VD 12): đúng 12 tháng sau ngày vay thì đổi lãi, rồi cứ mỗi 3/6/… tháng như dòng kỳ định kỳ hiện có (giữ nguyên, vẫn là mặc định); dòng mới mặc định **"Không"**, chỉ hợp đồng nào cần mới bấm chọn. **(3)** hợp đồng 243/26 (vay 29/05/2026, mốc 29/11/2026, khách mới trả lãi đến 12/10/2026): lãi **đến hết 29/11 tính mức trước, từ 30/11 tính mức mới**, ghi chú ở dưới hiện đủ; nếu bảng không đổi lãi thì để nguyên.
- **(1) Mặc định chỉ áp cho hợp đồng mới**: `save-rate-table` — khi **đổi số tháng mặc định**, trước khi lưu số mới máy chủ **ghi sẵn số tháng cũ vào mọi hợp đồng đang để trống (đang theo mặc định)**; hợp đồng đã có kỳ riêng giữ nguyên; nếu ghi sẵn lỗi thì **không đổi** mặc định. Khi **nhập file**, hợp đồng **mới** được ghi sẵn số tháng mặc định hiện tại, hợp đồng đã có giữ kỳ (và kỳ cố định) của nó. SQL mới ghi sẵn kỳ đang dùng cho mọi hợp đồng còn trống (chỉ làm một lần lúc tạo cột; chạy lại không sao) — **không đổi cách tính hiện tại**. Cài đặt › Bảng lãi suất có dòng ghi chú "Mặc định chỉ áp dụng cho hợp đồng nhập mới sau này…"; Nhật ký ghi "đổi mặc định từ 6 sang 3 tháng (…hợp đồng đã có giữ nguyên 6 tháng)".
- **(2) Kỳ cố định**: cột mới `contracts.rate_fixed_months` (1–120, trống = không dùng). Lõi dùng chung (khối rate-core, giống hệt ở 3 nơi, có test đối chiếu): `rateFixedOf`, `rateMarkMonths` — **mốc thứ k = ngày vay + (F + (k−1) × N) tháng** (F = kỳ cố định, N = kỳ định kỳ của hợp đồng; không đặt F thì như cũ k × N). Ví dụ vay 15/01/2026, F = 12, N = 6 → mốc 15/01/2027, 15/07/2027, 15/01/2028… Lãi ưu đãi giữ đến hết ngày mốc, từ ngày sau tính theo bảng; `rateNext` trả thêm `fixed` (mốc đầu là hết kỳ cố định). Ô **"Cố định lãi suất trong bao nhiêu tháng đầu"** trong `contractRate.js`: Không / 6 / 12 / 24 / Khác; chọn là thấy ngay "Lần tới … hết kỳ cố định 12 tháng"; dòng kỳ định kỳ đổi tên "Sau đó, mỗi bao nhiêu tháng". `save-contract-rate` nhận `fixedMonths` (1–120, `null` xóa, không gửi thì giữ); đổi kỳ cố định **không** xóa lịch sử lãi; chưa chạy SQL mà đòi đặt kỳ cố định thì báo rõ, không đặt thì vẫn lưu kỳ như cũ. Nhập file giữ nguyên kỳ cố định của hợp đồng đã có. Chốt tháng, tin Zalo, thông báo đẩy đều dùng chung lõi nên theo kỳ cố định.
- **(3) Mốc đã qua, khách chưa trả lãi tới mốc**: nguyên nhân trước đây — bản 10.140 coi mọi mốc ≤ ngày bắt đầu điều chỉnh (01/12/2026) là "đã nằm trong file" và **xóa lãi cũ** nên hợp đồng như 243/26 (file đã đổi sang 10.34% sau mốc 29/11) bị tính cả 50 ngày ở 10.34%. Sửa: **(a) nhập file** (`ratePlanImport`): hợp đồng có khung bắt đầu ≤ ngày bắt đầu điều chỉnh mà file đổi lãi → **ghi nhớ lãi cũ + mức mới từ đầu khung (ngày mốc)** thay vì xóa; cảnh báo chỉ khi file khác dòng Bảng lãi suất tại mốc đó (file đúng mức bảng thì không cảnh báo). Mốc trước ngày bắt đầu điều chỉnh vẫn **không tự đổi theo bảng** (giữ lãi file đúng ý 10.140); chỉ khi file thật sự đổi lãi mới tách đoạn. **(b) Hợp đồng đã mất lãi cũ** (do SQL 10.140 xóa lịch sử): dòng **"Lãi các ngày trước mốc dd/mm"** (Không đổi / Nhập mức cũ), **dùng khi cần** — xem mục 10.142 (bản 1.0.46 từng bỏ, bản 1.0.47 để lại theo yêu cầu chủ quỹ). Nhập mức cũ (VD 6.69) → `save-contract-rate` nhận `prevRate` → hàm lõi `ratePlanPrev` ghi `rate_initial` = mức cũ và mức file từ đầu khung, lãi hiện tại **vẫn là lãi trong file**; chọn lại "Không đổi" thì dọn; từ chối nếu hợp đồng chưa qua mốc nào. **(c)** nhãn cạnh Lãi suất giữ **"Đã điều chỉnh dd/mm"** (không chỉ 30 ngày) cho đến khi khách trả lãi qua mốc, panel hiện "Lần vừa rồi … mức cũ → mức mới" và ghi chú "Lãi đến hết 29/11/2026 tính 6.69%; từ 30/11/2026 tính 10.34%."; công thức ở đầu hợp đồng thành `100.000.000 ₫ × (48 ngày × 6.69% + 2 ngày × 10.34%) ÷ 365 ngày`.
- **Chưa chạy SQL**: web và hai hàm vẫn chạy như bản 10.140 (không có kỳ cố định; mặc định N tháng vẫn do hàm tự ghi sẵn khi đổi mặc định nên **không cần SQL để bảo vệ hợp đồng cũ khi đổi mặc định**; nhập file không ghi cột mới); đặt kỳ cố định báo "Chưa chạy SQL kỳ cố định…". Nếu **đổi mặc định khi hàm `create-account` còn bản cũ** (chưa ghi sẵn kỳ cho hợp đồng cũ) thì web báo lỗi đỏ "máy chủ chưa phải bản mới nên hợp đồng đã có có thể cũng đổi theo…" (bản 1.0.45) — vì vậy **deploy `create-account` trước khi đổi mặc định**.
- **Việc cần làm (theo thứ tự)**: **(1)** chạy SQL `supabase/migrations/20261202_interest_rate_fixed_months.sql` (sau SQL mục 10.137); **(2)** deploy lại `create-account`; **(3)** deploy lại `send-due-reminders`; web tự cập nhật (bản 1.0.44). Hợp đồng đã mất lãi cũ (như 243/26) giữ lãi trong file; muốn tách đoạn thì dùng dòng "Lãi các ngày trước mốc" khi cần (mục 10.142).
- **Kiểm chứng**: `tests/rateAdjust.test.mjs` (kỳ cố định: lịch mốc, lãi qua mốc, `rateNext`, giá trị sai, kết hợp ngày bắt đầu điều chỉnh; ví dụ 243/26 → `[48 ngày 6.69%, 2 ngày 10.34%]`; `ratePlanPrev`; nhãn giữ "đã điều chỉnh" khi chưa trả qua mốc), `tests/rateAccount.test.mjs` (chạy THẬT `create-account`: `fixedMonths`, `prevRate`, ghi sẵn kỳ cũ khi đổi mặc định + lỗi thì không đổi, hợp đồng nhập mới mang mặc định, thiếu cột, nhập file qua mốc trước ngày bắt đầu), `tests/sendDueReminders.test.mjs` (tin Zalo theo kỳ cố định), `tests/rateCoreParity.test.mjs`; thử bỏ từng bản sửa thì bài mới báo lỗi. Chrome (1366px và 390px): chọn cố định 12 → "Lần tới … hết kỳ cố định 12 tháng"; ô nhập Enter không còn lỗi trang.

### 10.142 (dòng nhập tay này đã bỏ ở bản 1.0.76, mục 10.166) Giữ lại dòng "Lãi các ngày trước mốc" (dùng khi cần); ghi chú hiện mốc đã qua; không khôi phục lãi cũ tự động (chỉ web 1.0.47, KHÔNG cần SQL; cần `create-account` bản 1.0.44 trở lên để lưu được dòng này)

- **Ý chủ quỹ**: cách tính đúng là **lãi theo file tải lên; đến ngày thay đổi thì tự điều chỉnh theo Bảng lãi suất; không thay đổi gì thì lãi giữ nguyên** (file có lúc tải chậm, hoặc đã tính theo lãi mới cho cả kỳ chứ không theo từng mốc — nên mới cần app tự tính từng mốc). **Không cần khôi phục lãi cũ tự động** ("cứ tính từ đây tới"): em đã thử viết SQL khôi phục từ Lịch sử nhập nhưng **bỏ, không đưa lên**. Riêng dòng nhập tay "Lãi các ngày trước mốc": bản 1.0.46 từng bỏ, sau đó chủ quỹ **chốt giữ lại để dùng khi cần** (bản 1.0.47).
- **Dòng "Lãi các ngày trước mốc dd/mm" — "chỉ khi cần"**: mặc định **"Không đổi"** (lãi giữ nguyên, không ghi gì); chỉ hiện khi hợp đồng đã qua ít nhất một mốc và khách chưa trả lãi tới mốc gần nhất (hoặc đã có lãi cũ được lưu). Chọn **"Nhập mức cũ"** rồi nhập (VD 6.69) thì các ngày đến hết ngày mốc tính mức này, từ ngày sau tính lãi trong file; xem trước ngay trong panel; chọn lại "Không đổi" rồi Lưu thì dọn. Máy chủ: `save-contract-rate` `prevRate` → hàm lõi `ratePlanPrev` (có từ 1.0.44, giữ nguyên, không cần deploy lại nếu đã deploy 1.0.44+); web báo rõ nếu máy chủ còn bản cũ.
- **Ghi chú mốc đã qua** (1.0.46): khi khách chưa trả lãi tới mốc đã qua mà hợp đồng chưa có lần đổi lãi nào được ghi nhớ, panel thêm một dòng cho đủ ý: "Mốc dd/mm đã qua, khách mới trả lãi đến dd/mm: lãi không đổi (X%) nên các ngày chưa trả tính cùng một mức", hoặc nếu Bảng lãi suất tại mốc khác lãi file: "…đang tính theo lãi trong file X% (Bảng lãi suất tại mốc là Y%)". Chỉ là chữ, **không đổi số tiền lãi**; ẩn khi đang nhập mức cũ.
- **Tự động từ nay** (đã có từ 1.0.44): file đổi lãi ở mốc đã qua → nhập file tự ghi nhớ lãi cũ + mức mới từ ngày mốc, nên các ngày chưa trả đến hết mốc tính mức trước, từ ngày sau tính mức mới; không cần nhập gì.
- **Việc cần làm**: không có SQL; web tự cập nhật (bản 1.0.47).

### 10.143 Mốc điều chỉnh trùng ngày đến hạn thì bỏ hẳn (CẦN deploy lại `create-account` và `send-due-reminders` để Zalo/chốt tháng khớp web; web tự cập nhật; không có SQL mới)

- **Theo yêu cầu của chủ quỹ**: hợp đồng có kỳ điều chỉnh rơi **đúng ngày đến hạn** (VD vay 25/02/2026, đến hạn 25/02/2027, kỳ 6 tháng → mốc thứ hai 25/02/2027; hoặc vay 6 tháng thì mốc duy nhất trùng ngày đến hạn) thì **bỏ luôn mốc đó**.
- **Lõi** (khối rate-core, giống hệt ở 3 nơi, có test đối chiếu): `rateScheduleDates` chỉ lấy mốc **trước** ngày đến hạn (mốc ≥ ngày đến hạn bị bỏ); `rateNext` trả `null` khi mốc ≥ ngày đến hạn. Hệ quả: không còn nhãn "Điều chỉnh <ngày đến hạn>", dấu mốc trên thanh thời hạn và không tính vào "N hợp đồng sắp điều chỉnh"; **không đổi lãi tại/sau ngày đến hạn** (lãi quá hạn giữ mức trước, không nhảy sang mức bảng); khi nhập file, đầu khung là mốc trước đó; kỳ cố định bằng đúng kỳ hạn vay thì không có mốc nào. Mốc trước ngày đến hạn dù chỉ 1 ngày vẫn giữ. Mức ghi đè cũ (nếu có) lưu đúng ngày mốc trùng đến hạn sẽ gắn vào mốc trước đó.
- **Nhãn xám "Hết kỳ điều chỉnh"** (`contractRate.js`): **vẫn hiện và bấm mở được** ở mọi hợp đồng đang bật điều chỉnh mà không còn mốc nào (kể cả hợp đồng vay ngắn chỉ có mốc trùng ngày đến hạn đã bỏ). Bản 1.0.48 từng ẩn nhãn này; chủ quỹ yêu cầu **không được ẩn hẳn** vì còn hợp đồng còn hạn 4 tháng mà vẫn cần mở ra tùy chỉnh (VD đổi kỳ sang 2 tháng thì lại có mốc) — bản 1.0.49 trả lại như 1.0.43–1.0.47.
- **Việc cần làm**: deploy lại `create-account` và `send-due-reminders` (lõi đổi). Chưa deploy thì web bỏ mốc ngay; Zalo/chốt tháng chỉ khác web ở hợp đồng **quá hạn** (lãi sau ngày đến hạn).
- **Kiểm chứng**: `tests/rateAdjust.test.mjs` (lịch mốc, `rateNext`, nhãn, lãi tại/sau ngày đến hạn, kỳ cố định = kỳ hạn, đầu khung khi nhập file, các bài cũ có ngày đến hạn trùng mốc được đổi sang ngày đến hạn sau; thử đảo từng quy tắc thì bài mới báo lỗi), `tests/rateCoreParity.test.mjs`. Chrome: vay 25/02/2026 đến hạn 25/02/2027 → "Hết kỳ điều chỉnh", không còn dấu mốc ở ngày đến hạn; hợp đồng vay 6 tháng mở ra, đổi kỳ sang 2 tháng → "Lần tới 01/01/2027", lưu gửi months = 2.

### 10.144 Mã QR thanh toán nhỏ gọn ở góc trái dưới "Thông báo nộp lãi" và "Giấy báo hợp đồng đến hạn" (chỉ cập nhật web — KHÔNG cần SQL, KHÔNG cần deploy)

- **Theo yêu cầu của chủ quỹ**: thêm mã QR thanh toán vào giấy báo nợ lãi và giấy báo nợ đến hạn, nhỏ gọn ở góc trái dưới, nhìn chuyên nghiệp.
- **Hình thức bản 1.0.50 — đã thay bằng chân trang ở mục 10.145** (`js/lib/printNotices.js`, `js/lib/vietQrLocal.js`): khung chữ nhật bo góc nhẹ, nét đen mảnh, nằm sát lề trái (cùng lề với chữ) ở đáy trang A4, dưới khối chữ ký. Bên trái là mã QR (ô vuông 0,5 mm → mã cạnh khoảng 24,5 mm; tên khách dài làm chuỗi dài hơn thì mã to hơn một chút, khoảng 26,5 mm), bên phải là tiêu đề chữ thưa **QUÉT MÃ ĐỂ THANH TOÁN** rồi các dòng Ngân hàng / Chủ TK / Số TK / Số tiền / Nội dung (nhãn in nghiêng; số tài khoản, số tiền, nội dung in đậm). Khung cao khoảng 32 mm, rộng khoảng 105 mm. **Chỉ đen và trắng**, giống phần còn lại của giấy báo nên không bị rỗ khi in laser đen trắng (xem mục 10.119).
- **Nội dung mã**: chuỗi VietQR chuẩn do cùng hàm `buildVietQrPayload` mà QR thanh toán trong chi tiết hợp đồng đang dùng, **vẽ ngay trên máy bằng SVG (vector)** nên không cần mạng và không mờ khi in. **Thông báo nộp lãi**: số tiền = lãi tạm tính ghi trên giấy, nội dung `TRA LAI HDTD <số hợp đồng> <tên khách>`. **Giấy báo hợp đồng đến hạn**: số tiền = tổng gốc và lãi tạm tính ghi trên giấy, nội dung `TAT TOAN HDTD <số hợp đồng> <tên khách>`. Nội dung bỏ dấu, tối đa 50 ký tự (dòng in và mã được cắt giống nhau). Tài khoản lấy từ thông tin ngân hàng của quỹ (cùng nguồn với QR thanh toán trong hợp đồng).
- **Khi nào hiện**: có mã ngân hàng + số tài khoản và số tiền > 0; nếu không thì giấy báo in như cũ (không có khung rỗng).
- **Bố cục**: tờ giấy chuyển thành cột dọc, phần nội dung cũ gói trong `.page` (khoảng cách giữ nguyên), khung QR có `margin-top:auto` nên luôn nằm sát đáy trang; nếu nội dung dài thì khung đi liền sau chữ ký chứ không đè lên. Đã đo trên PDF A4: thông báo nộp lãi, giấy đến hạn, và cả mẫu tên + địa chỉ dài đều **một trang**, cách chữ ký tối thiểu 4 mm.
- **Lưu ý số tiền**: mã mang đúng số tiền in trên giấy (tạm tính đến ngày in). Nếu khách quét mã vài ngày sau, lãi phát sinh thêm do quỹ đối chiếu khi nhận tiền như mọi khoản chuyển khoản theo giấy báo.
- **Việc cần làm**: không có; web tự cập nhật (bản 1.0.50). Nên in thử một tờ và quét bằng app ngân hàng để chắc (môi trường thử nghiệm không có điện thoại thật).
- **Kiểm chứng**: `tests/printNotices.test.mjs` (6 bài mới: khung có ở cả hai giấy với đúng số tiền và nội dung từng loại; ma trận ô của SVG đúng bằng mã VietQR của khoản phải trả; thiếu ngân hàng hoặc số tiền 0 thì không có khung; cắt 50 ký tự giống nhau; mỗi ô vuông ≥ 0,5 mm; mã hóa HTML; thử đảo từng quy tắc thì bài mới báo lỗi). Chrome: dựng PDF A4 → ảnh 600 / 300 / 200 / 150 dpi → lấy mẫu từng ô QR → khớp 100% và đọc ngược đúng chuỗi VietQR ở cả mẫu lãi, mẫu đến hạn và mẫu tên dài.

### 10.145 QR thanh toán đổi thành chân trang riêng: một đường kẻ ngắn, mỗi thông tin một dòng, QR nhỏ hơn (chỉ cập nhật web — KHÔNG cần SQL, KHÔNG cần deploy)

- **Theo yêu cầu của chủ quỹ** (xem mẫu qua nhiều lần trước khi đưa lên): bỏ khung viền của bản 1.0.50; QR nằm ở **chân trang riêng như chú thích cuối trang**, **chỉ một đường kẻ ngắn**, thông tin **mỗi thứ một dòng** như bản đầu, **QR nhỏ lại**, nhãn **viết đủ "Chủ tài khoản", "Số tài khoản"**, cột giá trị đưa ra xa nhãn cho thoáng, gạch ngang dài hơn. Nội dung mã, số tiền, điều kiện hiện giữ nguyên như mục 10.144.
- **Hình thức** (`js/lib/printNotices.js`): chân trang sát đáy trang A4 (`margin-top:auto`) và sát lề trái (cùng lề với chữ), cao khoảng 32 mm, rộng khoảng 102 mm. Lưới 5 cột: QR | 5 mm | nhãn | 7 mm | giá trị. **Một đường kẻ đen 0,75pt** ở trên cùng, trải 4 cột đầu nên dài khoảng 49 mm và **kết thúc đúng chỗ cột giá trị bắt đầu** (thẳng hàng với mép chữ, không phụ thuộc phông). Dưới đường kẻ: QR bên trái; bên phải là tiêu đề chữ thưa **QUÉT MÃ ĐỂ THANH TOÁN** rồi 5 dòng, nhãn in nghiêng viết đủ: **Ngân hàng** (tên đầy đủ), **Chủ tài khoản**, **Số tài khoản**, **Số tiền**, **Nội dung**; số tài khoản, số tiền, nội dung in đậm. Không còn khung viền, vạch đôi, gạch dưới tiêu đề. Chỉ đen và trắng (mục 10.119). Hàng nào thiếu dữ liệu (không có tên ngân hàng / chủ tài khoản) thì bỏ dòng đó.
- **Cỡ QR**: ô vuông **0,43 mm** (trước 0,5 mm) → cạnh khoảng 21 mm (tên khách dài làm chuỗi dài hơn thì khoảng 23 mm); hàm `vietQrSvg(payload, { moduleMm })`. Đã dựng PDF A4 → ảnh 200 / 300 / 600 dpi → lấy mẫu từng ô → khớp 100% và đọc ngược đúng chuỗi VietQR (mẫu lãi, mẫu đến hạn, tên khách dài); ở 150 dpi (máy in rất kém) mẫu thử đọc sai vài ô nên **không nên nhỏ hơn nữa**; nếu cần nhỏ hơn thì phải in thử và quét bằng điện thoại thật.
- **Các kiểu đã xem rồi bỏ**: (1) khung viền bo góc (bản 1.0.50); (2) chân trang rộng hết bề ngang với vạch đôi và hai hàng ô; (3) toàn bộ thông tin trên **một hàng ngang** (ngân hàng rút gọn "Co-op Bank", tên chủ tài khoản đặt cạnh tiêu đề) — chủ quỹ chọn kiểu một đường kẻ + mỗi thông tin một dòng.
- **Bố cục**: tờ giấy vẫn là cột dọc (`.page` + chân trang); chân trang là lưới CSS, `.info` và `dl` đặt `display:contents` để nhãn/giá trị nằm thẳng cột với QR và đường kẻ. Đã đo trên PDF A4: thông báo nộp lãi, giấy đến hạn, và cả mẫu tên + địa chỉ dài đều **một trang**, chân trang cách khối chữ ký tối thiểu 4 mm (tên khách dài thì dòng Nội dung kéo dài ra, không xuống dòng).
- **Việc cần làm**: không có; web tự cập nhật (bản 1.0.51).
- **Kiểm chứng**: `tests/printNotices.test.mjs` (17 bài; mới/đổi: đủ 5 nhãn đúng thứ tự, mỗi ô vuông 0,43 mm và cạnh ≤ 24 mm, chỉ một đường kẻ trải 4 cột đầu và không có khung viền hay vạch nào khác, lưới 5 cột; thử đảo từng quy tắc thì bài báo lỗi). Chrome: dựng PDF A4 → ảnh 600 / 300 / 200 dpi → lấy mẫu từng ô QR → khớp 100% ở cả ba mẫu.

### 10.146 "Hợp đồng sắp điều chỉnh lãi suất" chỉ hiện hợp đồng có lãi suất thật sự đổi (chỉ cập nhật web — KHÔNG cần SQL, KHÔNG cần deploy)

- **Theo yêu cầu của chủ quỹ**: Cài đặt › Bảng lãi suất đang báo "43 hợp đồng sẽ điều chỉnh lãi suất trong 30 ngày tới"; chủ quỹ muốn **chỉ hiện hợp đồng có thay đổi lãi suất** (VD 6 → 10), còn lãi suất giữ nguyên thì không hiện.
- **Nguyên nhân**: danh sách lấy mọi hợp đồng có mốc điều chỉnh trong 30 ngày tới và có mức trong Bảng lãi suất, chưa so với lãi suất đang tính — nên hợp đồng mà mức mới bằng mức hiện tại (VD 10% → 10%) cũng bị đếm.
- **Đã sửa** (`js/lib/rateAdjust.js` hàm mới `rateChangeAhead`, `js/state.js` `listUpcomingRateChanges`): chỉ giữ hợp đồng có mức mới tại mốc **khác** lãi suất đang áp dụng (tăng hay giảm đều hiện; so từng số bằng `rateSame`). Thẻ và danh sách "Xem danh sách" dùng chung một hàm nên **số đếm và danh sách luôn khớp nhau**. Hợp đồng có hai mốc trong 30 ngày (kỳ điều chỉnh 1 tháng): mốc đầu giữ nguyên thì xét tiếp mốc sau, ngày còn lại tính từ hôm nay. Hợp đồng không tự điều chỉnh (sổ tiết kiệm, tắt điều chỉnh, công tắc tổng tắt, mốc trùng ngày đến hạn, bảng chưa có mức tại mốc) vẫn không hiện như trước.
- **Chữ trên màn hình** (`js/views/admin/rateTable.js`): lời dẫn danh sách ghi rõ chỉ gồm hợp đồng có lãi suất thay đổi, hợp đồng giữ nguyên không hiện; khi không có hợp đồng nào: "Chưa có hợp đồng nào đổi lãi suất trong 30 ngày tới" (thẻ) và "Không có hợp đồng nào đổi lãi suất trong thời gian này" (danh sách).
- **Không đổi**: nhãn "Điều chỉnh dd/mm" trong dòng Lãi suất của từng hợp đồng vẫn hiện mốc điều chỉnh sắp tới của hợp đồng đó, kể cả khi mức mới bằng mức hiện tại; cách tính lãi, nhập file, Zalo, Edge Function không đổi.
- **Việc cần làm**: không có; web tự cập nhật (bản 1.0.52).
- **Kiểm chứng**: `tests/rateAdjust.test.mjs` (3 bài mới: 6 → 10 và giảm đều hiện, 10 → 10 không hiện, có TSBĐ dùng cột Có TSBĐ, ngoài 30 ngày không hiện; mốc đầu không đổi nhưng mốc sau đổi; các trường hợp không tự điều chỉnh; thử bỏ từng quy tắc thì bài báo lỗi). Chrome (1366px và 390px, 6 hợp đồng mẫu): thẻ báo "3 hợp đồng", danh sách đúng 3 dòng 6% → 10%, 12% → 10%, 7% → 9%; hợp đồng 10% → 10%, 9% → 9% (có TSBĐ) và hợp đồng có mốc ngoài 30 ngày không hiện; không lỗi trang.

### 10.147 Dự phòng: sang tháng sau so cân đối tháng này với mức phải trích tháng trước — đủ thì báo "đã trích đủ", hiện đến hết ngày 15 (chỉ cập nhật web — KHÔNG cần SQL, KHÔNG cần deploy)

- **Theo yêu cầu của chủ quỹ**: tháng 11 báo "Tháng 11/2026: Tổng dự phòng thiếu 4.531.157 ₫ so với mức phải trích; cần trích bổ sung chậm nhất ngày 07/12/2026" là đúng. Nhưng sang tháng 12 dòng nhắc tháng 11 vẫn hiện nguyên như vậy dù quỹ đã trích bổ sung. Chủ quỹ muốn **so cân đối tháng 12 với mức phải trích tháng 11**: đủ thì **không hiện cảnh báo mà báo đã trích đủ**, chưa đủ thì báo chưa; và dòng nhắc **hiện đến hết ngày 15**.
- **Cách hoạt động** (`js/lib/balanceSheetMetrics.js` hàm mới `provisionFollowUp`, `js/views/admin/balanceSheet.js`): ở mục "Trích lập dự phòng" của báo cáo **tháng hiện tại** (vd xem Tháng 12/2026 khi đang ở tháng 12) có dòng nhắc tháng liền trước, chỉ khi tháng trước từng lệch so với mức phải trích. Nay đối chiếu **Tổng dự phòng trong cân đối tháng này** với **mức Phải trích đã chốt của tháng trước**:
  - **Tháng trước thiếu**: tổng dự phòng tháng này **≥** mức phải trích tháng trước (bằng đúng cũng là đủ) → ô **xanh** "Tháng 11/2026: Đã trích đủ dự phòng — Tổng dự phòng tháng 12/2026 là X, đạt mức phải trích tháng 11/2026 là Y", không còn ô đỏ. Chưa đủ → ô **đỏ** "Tháng 11/2026: Chưa trích đủ dự phòng — Tổng dự phòng thiếu Z so với mức phải trích (theo cân đối tháng 12/2026); cần trích bổ sung chậm nhất ngày 07/12/2026", Z là số **còn thiếu** (đã trừ phần quỹ trích rồi).
  - **Tháng trước dư (cần hoàn nhập)**: tổng dự phòng tháng này không còn vượt mức phải trích tháng trước → "Đã hoàn nhập đủ dự phòng dư"; còn vượt → "Chưa hoàn nhập đủ dự phòng dư — … dư Z …".
  - **Chưa có số liệu để đối chiếu** (cân đối tháng này không có dòng tổng dự phòng) → giữ nguyên dòng cảnh báo cũ.
- **Thời gian hiện**: dòng nhắc tháng trước hiện ở báo cáo tháng hiện tại **đến hết ngày 15** (trước đây đến hết ngày 10; hằng số `PROVISION_REMINDER_LAST_DAY`); từ ngày 16 ẩn cả ô xanh lẫn ô đỏ. Hạn trích bổ sung vẫn ghi ngày 07 của tháng sau.
- **Không đổi**: dòng của chính tháng đang xem (xem báo cáo Tháng 11/2026 thì vẫn luôn có dòng "Tháng 11/2026: Tổng dự phòng thiếu 4.531.157 ₫ … chậm nhất ngày 07/12/2026" như số liệu của tháng đó); bảng Khoản mục / Bảng cân đối / Phải trích / Chênh lệch; cách tính Phải trích.
- **Việc cần làm**: không có; web tự cập nhật (bản 1.0.53).
- **Kiểm chứng**: `tests/balanceSheetMetrics.test.mjs` (4 bài mới: thiếu được bù đủ / bằng đúng mức / còn thiếu bao nhiêu / dư đã hoàn nhập / không lệch hoặc thiếu số liệu; 3 bài mốc nhắc đổi từ ngày 10 sang ngày 15; thử đảo từng quy tắc thì bài báo lỗi). Chrome (số liệu mẫu giống ví dụ: tháng 11 thiếu 4.531.157 ₫): cân đối tháng 12 = 577.000.000 ₫ → ô xanh "Đã trích đủ"; = 574.000.000 ₫ → ô đỏ "Chưa trích đủ … thiếu 2.531.157 ₫"; ngày 15 còn hiện, ngày 16 ẩn; không lỗi trang.

### 10.148 Chênh lệch dự phòng từ 1.000 ₫ trở xuống không cảnh báo, chỉ lệch trên 1.000 ₫ mới báo (chỉ cập nhật web — KHÔNG cần SQL, KHÔNG cần deploy)

- **Theo yêu cầu của chủ quỹ**: sau bản 1.0.53 (mục 10.147), dòng "Tháng 11/2026: Chưa trích đủ dự phòng — Tổng dự phòng thiếu 4 ₫ so với mức phải trích (theo cân đối tháng 12/2026)…" vẫn hiện dù chỉ thiếu 4 đồng (lệch làm tròn giữa số kế toán và số tính của app). Chủ quỹ: **thiếu 4 đồng không cần cảnh báo; chỉ thiếu trên 1.000 ₫ mới phải cảnh báo**.
- **Đã sửa** (`js/lib/balanceSheetMetrics.js`, hằng `PROVISION_TOLERANCE = 1000`; `js/views/admin/balanceSheet.js`): **(1)** dòng của chính tháng đang xem (`provisionAdjustment`): lệch từ 1.000 ₫ trở xuống (thiếu hoặc dư) không có dòng nào, từ 1.001 ₫ mới có. **(2)** dòng nhắc tháng trước (`provisionFollowUp`): đối chiếu cân đối tháng này xong mà còn thiếu từ 1.000 ₫ trở xuống vẫn tính là **đã trích đủ** (ô xanh), còn thiếu từ 1.001 ₫ thì ô đỏ kèm số còn thiếu; tháng trước vốn chỉ lệch từ 1.000 ₫ trở xuống thì không có dòng nào. Dự phòng **dư** dùng cùng ngưỡng. **(3)** bảng Khoản mục / Bảng cân đối / Phải trích / Chênh lệch: cột Chênh lệch vẫn hiện đúng số (VD −4 ₫) nhưng **không còn tô đỏ/vàng** khi lệch từ 1.000 ₫ trở xuống (tô như "khớp").
- **Chữ ô xanh**: bỏ chữ "đạt" / "không còn vượt" (vì có thể còn lệch vài đồng): "Tháng 11/2026: Đã trích đủ dự phòng — Tổng dự phòng tháng 12/2026 là X, mức phải trích tháng 11/2026 là Y."
- **Việc cần làm**: không có; web tự cập nhật (bản 1.0.54).
- **Kiểm chứng**: `tests/balanceSheetMetrics.test.mjs` (2 bài mới: ngưỡng cho dòng của tháng đang xem — lệch 4, 999, 1.000 không báo, 1.001 báo, cả thiếu lẫn dư; ngưỡng cho đối chiếu tháng sau — còn thiếu 4 và 1.000 là đủ, 1.001 vẫn báo, dư tương tự; thử đảo từng quy tắc thì bài báo lỗi; bài cũ dùng số quá nhỏ (lệch 2 đồng) đã đổi sang số triệu). Chrome (trang cân đối, số liệu mẫu giống ví dụ): còn thiếu 4 ₫ và 1.000 ₫ → ô xanh "Đã trích đủ"; còn thiếu 1.001 ₫ → ô đỏ "Chưa trích đủ … thiếu 1.001 ₫"; bảng chênh lệch −4 ₫ không tô đỏ, −1.001 ₫ tô đỏ; không lỗi trang.

### 10.149 Zalo OA: ba mẫu Báo lãi / Gần đến hạn (ngưỡng tự ghi) / Quá hạn; thêm Lãi suất, Kỳ tính lãi và số khế ước vào tin (CẦN chạy SQL `20261203_zalo_templates_near_overdue.sql` + deploy lại `create-account` và `send-due-reminders`; web tự cập nhật)

- **Theo yêu cầu của chủ quỹ** (đã xem mẫu nhiều lần rồi tự tạo mẫu "Báo lãi" trên Zalo): bổ sung cấu hình trong Quản lý OA gồm **Mẫu Báo lãi, Mẫu Gần đến hạn (ngưỡng do chủ quỹ ghi) và Mẫu Quá hạn**; tin báo lãi có thêm **Lãi suất** và **Kỳ tính lãi** (đổi lãi trong kỳ thì ghi ngay trong ô Kỳ tính lãi, không có dòng riêng); mỗi tin báo **cho một khế ước** (một dòng hợp đồng) và **khế ước khác số hợp đồng thì ghi thêm số khế ước**.
- **Cấu hình** (Quản lý OA › Cấu hình, `js/views/admin/zaloOA.js`): mục 1 có 3 ô Template ID **Báo lãi**, **Gần đến hạn**, **Quá hạn** và ô **Ngưỡng "Gần đến hạn"** (1–90 ngày, `orgs.zalo_near_due_days`) nằm giữa hai mẫu Gần đến hạn và Quá hạn; mục 2 là ô **mẫu cũ "Đến hạn/Quá hạn"** (`zalo_template_due_id`), nhãn "Đang dùng tạm" khi còn thay cho một mẫu mới chưa nhập; mục 3 là **số ký tự tối đa của ô số hợp đồng** (`orgs.zalo_hdtd_max_len`, mặc định 30) và danh sách tên các ô dữ liệu để chép khi tạo mẫu. Thanh nhắc phía trên liệt kê đúng các mẫu còn thiếu (mẫu cũ thay được Gần đến hạn và Quá hạn). Ba cột mới ở bảng `orgs`: `zalo_template_near_due_id`, `zalo_template_overdue_id`, `zalo_hdtd_max_len`. Chỉ gửi các cột mới khi anh/chị đổi chúng, nên **chưa chạy SQL vẫn lưu được phần cũ**; nhập mã mẫu mới mà chưa chạy SQL thì báo "Chưa chạy SQL thêm cột cho mẫu Zalo mới".
- **Cách chọn mẫu** (cả gửi tay `send-zalo-manual` lẫn gửi tự động `send-due-reminders`, dùng chung khối `// <zalo-core>` — `zaloPickTemplate`): lấy số ngày còn lại tới hạn **gần nhất** giữa ngày đáo hạn hợp đồng gốc và kỳ hạn trả nợ kế tiếp (nếu có). Xa hạn → **Báo lãi**. Còn **đúng ngưỡng trở xuống, kể cả đúng ngày đến hạn** → **Gần đến hạn**. **Qua hạn** → **Quá hạn**. Mẫu Gần đến hạn / Quá hạn nào **chưa nhập thì dùng tạm mẫu cũ "Đến hạn/Quá hạn"**, nhật ký ghi `den_han` như trước. Chưa có cả mẫu mới lẫn mẫu cũ thì không gửi và ghi lý do "Chưa chọn mẫu tin Zalo "Quá hạn" trong Cài đặt…" vào lịch sử. Lịch gửi tự động không đổi (vẫn theo mục "Báo lãi tự động hàng tháng" / "Gửi theo ngày cụ thể"); mẫu chỉ đổi theo tình trạng hợp đồng tại ngày gửi.
- **Nhật ký và Lịch sử gửi**: `zalo_send_log.kind` ghi `lai_hang_thang`, `gan_den_han`, `qua_han` (hoặc `den_han` khi dùng mẫu cũ). Lịch sử hiện nhãn **Báo lãi** (xanh), **Đến hạn** và **Gần đến hạn** (vàng), **Quá hạn** (đỏ); dòng gửi tự động cũ vẫn nhận ra mẫu nhờ mã mẫu đã dùng (`js/lib/zaloLogTemplate.js`).
- **Dữ liệu gửi cho Zalo** (`template_data`, hệ thống gửi mọi ô, mẫu nào không dùng ô nào thì Zalo bỏ qua như trước): `TEN_KHACH_HANG`, `SO_HDTD`, `SO_KHE_UOC`, `SO_DU`, `GOC_PHAI_TRA`, `LAI_PHAI_TRA`, `SO_TIEN_CHUYEN_KHOAN`, `NOI_DUNG_CHUYEN_KHOAN`, `NGAY_DAO_HAN`, `NGAY_KE_HOACH` như cũ, thêm:
  - **`SO_HDTD`** = số hợp đồng; nếu `contracts.agreement_code` (số khế ước, so sau khi bỏ khoảng trắng, không phân biệt hoa thường) **khác** số hợp đồng thì thành `243/26 (khế ước số 1045/26)`. Dài hơn số ký tự tối đa đã cài thì chỉ ghi số hợp đồng để Zalo không từ chối tin. **`SO_KHE_UOC`** là số khế ước thật (chưa có thì lấy số hợp đồng; trước đây luôn bằng số hợp đồng).
  - **`LAI_SUAT`**: một mức → `10.34%/năm`; đổi lãi trong kỳ tính lãi → ghi các mức theo thứ tự: `6.69% → 10.34%/năm`.
  - **`KY_TINH_LAI`**: `12/10/2026 – 07/12/2026 (56 ngày)`; đổi lãi trong kỳ thì nối ngay trong ô: `12/10/2026 – 07/12/2026 (56 ngày): 48 ngày × 6.69% + 8 ngày × 10.34%` (cùng cách ghi như công thức ở chi tiết hợp đồng; dài hơn 100 ký tự thì chỉ giữ phần đầu). Kỳ lãi đầu tính cả ngày giải ngân thì ngày đầu là ngày giải ngân. **Không dùng ký tự xuống dòng** (chưa xác nhận được Zalo có nhận xuống dòng trong một ô không): cách tính nối cùng dòng, Zalo tự ngắt theo độ rộng.
  - **`SO_NGAY`** (chỉ mẫu Gần đến hạn / Quá hạn): số ngày còn lại hoặc đã quá hạn, đã kèm chữ "ngày", VD `6 ngày`, `12 ngày`; đúng ngày đến hạn là `0 ngày`.
  - Số tiền Lãi phải trả vẫn tính theo từng mức lãi suất như trước; Lãi suất / Kỳ tính lãi chỉ thêm cách hiển thị (hợp đồng quá hạn có thêm lãi quá hạn: xem mục 10.150).
- **Mẫu Báo lãi chủ quỹ đã tạo**: Số dư nợ gốc, Lãi suất, Kỳ tính lãi, Lãi phải trả (đã bỏ Hạn nộp lãi và Ngày đến hạn), khung chuyển khoản có QR của Zalo, nút "Thanh toán ngay" và "Quan tâm OA" — dùng `TEN_KHACH_HANG`, `SO_HDTD`, `SO_DU`, `LAI_SUAT`, `KY_TINH_LAI`, `LAI_PHAI_TRA`, `SO_TIEN_CHUYEN_KHOAN`, `NOI_DUNG_CHUYEN_KHOAN`.
- **Khi tạo mẫu trên Zalo**: ô `<SO_HDTD>` cần loại cho phép tới số ký tự đã cài ở mục 3 (có số khế ước thì khoảng 30–50 ký tự); ô `<KY_TINH_LAI>` cần loại cho phép khoảng 100 ký tự (theo hướng dẫn của Zalo Cloud, loại "Tên sản phẩm / Thương hiệu" tối đa 100, "Nhãn tùy chỉnh" tối đa 30 — chỗ chắc nhất là ô "Cài đặt kỹ thuật" của từng loại). Nếu Zalo không nhận một ký hiệu trong giá trị (→, –, ×), đổi sang chữ "sang", dấu "-" và chữ "x" ở khối `zalo-core`. **Ô trong mẫu của chủ quỹ ngắn hơn 100 ký tự thì không cần đổi mẫu**: Zalo báo `KY_TINH_LAI data breaks max length` thì hệ thống tự rút gọn rồi gửi lại (mục 10.154).
- **SQL (chạy trước khi deploy)**: `supabase/migrations/20261203_zalo_templates_near_overdue.sql` — 3 dòng `alter table public.orgs add column if not exists …`, chạy lại không sao. Hai Edge Function đọc `orgs` bằng `select('*')` nên **deploy trước khi chạy SQL cũng không hỏng** (chỉ chưa dùng được mẫu mới).
- **Việc cần làm**: (1) chạy SQL; (2) deploy lại **cả hai** Edge Function `create-account` và `send-due-reminders` (khối `zalo-core` phải giống nhau ở cả hai); (3) vào Quản lý OA › Cấu hình, dán Template ID khi Zalo duyệt từng mẫu, ghi ngưỡng, đặt số ký tự tối đa của ô số hợp đồng theo ô đã tạo trên Zalo; (4) gửi thử một tin: hợp đồng có khế ước khác số hợp đồng và hợp đồng đổi lãi trong kỳ.
- **Kiểm chứng**: `tests/zaloTemplateData.test.mjs` (20 bài: khối `zalo-core` trong 2 Edge Function giống hệt `js/lib/zaloTemplateData.js`; số hợp đồng kèm khế ước và giới hạn ký tự; Lãi suất, Kỳ tính lãi, `SO_NGAY`; chọn mẫu theo ngưỡng — 16, 15, 1, 0, −1 ngày, ngưỡng tự ghi, mặc định 15; mẫu cũ thay thế; chạy THẬT `send-due-reminders` và `create-account` (gửi tay) với dữ liệu giả: mẫu đúng, nhật ký đúng, bảng `orgs` chưa có cột mới vẫn chạy), `tests/zaloTemplates.test.mjs` (14 bài cùng `tests/zaloLogTemplate.test.mjs`: trạng thái mẫu, thanh nhắc, màn hình Cấu hình, lưu chỉ gửi cột mới khi đổi, SQL), cập nhật 2 bài cũ trong `tests/sendDueReminders.test.mjs` theo tên mẫu mới. Chrome (1366px và 390px): thanh nhắc liệt kê đủ 3 mẫu thiếu, điền 3 mã + ngưỡng 12 + 60 ký tự → lưu → chip "Đã nhập đủ" và thanh nhắc biến mất; không tràn ngang, không lỗi trang.

### 10.150 Zalo OA: mẫu Quá hạn có lãi quá hạn bằng 1,5 lần lãi trong hạn, tính từ ngày sau ngày đến hạn (CHỈ deploy lại `create-account` và `send-due-reminders` — KHÔNG cần SQL; web tự cập nhật)

- **Theo yêu cầu của chủ quỹ**: "thiết kế lại mẫu quá hạn, có thêm lãi quá hạn từ ngày đến hạn trở đi, lãi quá hạn bằng 1,5 lần lãi trong hạn". Chủ quỹ đã tạo mẫu Quá hạn trên Zalo: Ngày đến hạn, Số ngày quá hạn, Dư nợ gốc, Gốc phải trả, Kỳ tính lãi, Lãi trong hạn, Lãi quá hạn, Tổng cần thanh toán, kèm lời cảnh báo "Khoản vay đã chuyển sang NỢ QUÁ HẠN. Quý khách phải chịu lãi suất quá hạn (bằng 150% lãi suất trong hạn), các khoản phí phạt phát sinh…". Mẫu dùng `TEN_KHACH_HANG`, `SO_HDTD`, `NGAY_DAO_HAN`, `SO_NGAY`, `SO_DU`, `GOC_PHAI_TRA`, `KY_TINH_LAI`, `LAI_TRONG_HAN`, `LAI_QUA_HAN`, `SO_TIEN_CHUYEN_KHOAN`.
- **Quy tắc**: **ngày đến hạn vẫn tính lãi trong hạn**; từ **ngày hôm sau** đến ngày gửi tính lãi quá hạn bằng **1,5 lần** mức lãi trong hạn của đúng ngày đó, trên **gốc quá hạn** (`GOC_PHAI_TRA`: hợp đồng trả một lần = dư nợ; trả gốc theo kỳ = gốc của kỳ quá hạn gần nhất). Số ngày quá hạn chính là `SO_NGAY`.
- **Cách tính** (`zaloInterestParts` trong khối `// <zalo-core>`, dùng `rateInterest` của khối `rate-core`, làm tròn 1.000 ₫, năm 365 ngày): lấy các ngày quá hạn từ **cuối** kỳ tính lãi (không vượt số ngày của kỳ — lãi đã trả qua ngày đến hạn thì cả kỳ là quá hạn); mỗi ngày quá hạn tính 1,5 lần mức lãi của ngày đó (6.69 → 10.035, 10.34 → 15.51). `LAI_TRONG_HAN` = lãi dư nợ các ngày trong hạn + lãi phần gốc chưa quá hạn trong các ngày quá hạn (hợp đồng trả một lần thì phần này bằng 0); `LAI_QUA_HAN` = gốc quá hạn × 1,5 lần lãi suất × số ngày quá hạn; `LAI_PHAI_TRA` = hai khoản cộng lại; `SO_TIEN_CHUYEN_KHOAN` = `GOC_PHAI_TRA` + `LAI_PHAI_TRA`. Chưa quá hạn (kể cả đúng ngày đến hạn) thì không có lãi quá hạn và số tiền **y hệt trước**.
- **Ví dụ** (dư nợ 80.000.000 ₫, 10,34%/năm, lãi trả đến 12/10/2026, đến hạn 25/11/2026, gửi 07/12/2026): 44 ngày trong hạn → 997.000 ₫; 12 ngày quá hạn × 15,51% → 408.000 ₫; tổng lãi 1.405.000 ₫; tổng cần thanh toán 81.405.000 ₫ (cách cũ: 56 ngày × 10,34% = 1.269.000 ₫).
- **Dữ liệu gửi cho Zalo**: `LAI_TRONG_HAN`, `LAI_QUA_HAN` (chỉ chữ số) gửi ở **mọi** mẫu — chưa quá hạn thì `LAI_QUA_HAN` = `0`, `LAI_TRONG_HAN` = `LAI_PHAI_TRA`. `KY_TINH_LAI` và `LAI_SUAT` ghi cả hai giai đoạn: `12/10/2026 – 07/12/2026 (56 ngày): 44 ngày × 10.34% + 12 ngày × 15.51%` và `10.34% → 15.51%/năm`. Cả hai Edge Function (gửi tự động và gửi tay, kể cả gửi tay có chọn ngày tính lãi — số ngày quá hạn tính đến đúng ngày đó) dùng chung `zaloInterestParts`.
- **Khi nào bật** (theo dặn của chủ quỹ "hiện tại cứ gửi như cũ" trong lúc chờ Zalo duyệt mẫu): lãi quá hạn **chỉ được tính khi đã nhập Template ID mẫu Quá hạn mới** ở Quản lý OA › Cấu hình (`orgs.zalo_template_overdue_id`; cờ `lateInterest` của `zaloPickTemplate`). **Chưa nhập thì mọi tin gửi y như trước**: mẫu cũ "Đến hạn/Quá hạn", số tiền cũ (`LAI_QUA_HAN` = `0`, `LAI_TRONG_HAN` = `LAI_PHAI_TRA`, Kỳ tính lãi một mức như cũ). Nhập ID là tự bật, cả gửi tự động lẫn gửi tay.
- **Phạm vi** (khi đã bật): **mọi tin Zalo có ngày quá hạn** nhận `LAI_PHAI_TRA` và `SO_TIEN_CHUYEN_KHOAN` đã gồm lãi quá hạn. **Chưa đồng bộ** màn hình web (chi tiết hợp đồng, giấy báo in, số liệu quản trị) và thông báo đẩy cho khách: các nơi đó vẫn tính lãi suất trong hạn cho cả kỳ — làm riêng nếu chủ quỹ muốn. Hợp đồng trả gốc theo kỳ: lãi quá hạn chỉ tính trên gốc của kỳ quá hạn gần nhất (đúng số `GOC_PHAI_TRA` trong tin), các kỳ quá hạn sau đó chưa tính riêng.
- **Việc cần làm**: (1) deploy lại **cả hai** Edge Function `create-account` và `send-due-reminders` (khối `zalo-core` phải giống nhau ở cả hai); không cần chạy SQL; (2) nhập Template ID mẫu Quá hạn ở Quản lý OA › Cấu hình khi Zalo duyệt — dán ID là bắt đầu tính lãi quá hạn, chưa dán thì tin quá hạn vẫn gửi như cũ; (3) gửi thử một tin cho hợp đồng quá hạn, đối chiếu Lãi trong hạn, Lãi quá hạn, Tổng cần thanh toán và Kỳ tính lãi.
- **Kiểm chứng**: `tests/zaloTemplateData.test.mjs` (37 bài, thêm 17 bài: chưa nhập mẫu Quá hạn mới thì gửi y như cũ (cả gửi tự động và gửi tay); lãi suất quá hạn 1,5 lần và làm tròn; ví dụ 80 triệu — 997.000 + 408.000 = 1.405.000; chưa quá hạn / số ngày âm / không hợp lệ giữ nguyên số cũ; đổi lãi rồi quá hạn, ngày quá hạn trải qua hai mức lãi; cả kỳ quá hạn; trả gốc theo kỳ; số liệu bất thường; chạy THẬT `send-due-reminders` với dữ liệu giả — hợp đồng một lần, mẫu cũ, đúng ngày đến hạn / hôm sau / còn hạn, mẫu Báo lãi, trả gốc theo kỳ — và `create-account` gửi tay, gồm chọn ngày tính lãi). Số liệu từng bài đối chiếu với công thức tính tay độc lập (không dùng chính hàm đang kiểm tra).

### 10.151 Lãi suất nhiều mốc: tính đủ từng mốc; mốc trước ngày bắt đầu điều chỉnh vẫn tin file (chủ quỹ chọn "giữ nguyên"; chỉ kiểm chứng, KHÔNG đổi chương trình, KHÔNG cần SQL hay deploy)

- **Theo yêu cầu của chủ quỹ**: ví dụ vay 01/01/2026 lãi 6%, kỳ 6 tháng (mốc 01/07), bảng lãi suất lúc đó 10%: khách trả lãi lần đầu thì tính 2 mức; đã trả lãi qua mốc (VD đến 01/08) và file ghi 10% (đúng bảng) thì từ ngày đã trả chỉ tính 10%. Hỏi thêm: file vẫn ghi 6% trong khi bảng 10% (mốc trước ngày bắt đầu điều chỉnh 01/12/2026) thì chủ quỹ **chọn A: giữ nguyên, tin file**. Dặn thêm: **có nhiều mốc thì tính đủ từng mốc**, VD vay 3 năm, điều chỉnh 6 tháng, 2 năm mới đóng lãi một lần thì tính đủ các kỳ.
- **Kết quả đã kiểm bằng lõi dùng chung** (dư nợ 100 triệu): vay 01/01/2026, mốc 01/07/2026, bảng 10% — trả lần đầu đến 01/08: `181 ngày × 6% + 31 ngày × 10%` = **3.825.000 ₫**; đã trả đến 01/08, file 10%: đến 01/09 `31 ngày × 10%` = **849.000 ₫**, đến 08/12 `129 ngày × 10%` = **3.534.000 ₫**. Vay 3 năm từ 01/07/2026, bảng 6% → 10% → 11% → 12% → 13% (01/2027, 07/2027, 01/2028, 07/2028), chưa đóng lãi đến 01/07/2028: `184 × 6% + 181 × 10% + 184 × 11% + 182 × 12%` (731 ngày) = **19.512.000 ₫** (bằng tính tay); thêm 14 ngày sau mốc 01/07/2028 thì thêm `14 × 13%` = 20.011.000 ₫; đã đóng đến 01/01/2028 thì chỉ còn `182 × 12%` = 5.984.000 ₫. Ví dụ trộn (vay 01/01/2026, file 10% đúng bảng, các mốc sau theo bảng 11% → 12% → 13%), đến 15/01/2028: 5 mức = 20.019.000 ₫. Công thức ở hợp đồng, chốt tháng, tin Zalo và giấy báo dùng chung lõi nên đều theo đủ các kỳ.
- **Mốc trước ngày bắt đầu điều chỉnh** (01/12/2026): file lãi **khác** bảng thì tin file (file 6% giữ 6% cả kỳ: ví dụ trên ra 3.485.000 ₫ thay vì 3.825.000 ₫). **Giới hạn đã biết**: với các mốc cũ hơn mốc gần nhất, hệ thống chỉ biết lãi lúc vay và lãi trong file hiện tại nên chỉ tách ở mốc gần nhất — VD vay 01/01/2025, chưa đóng lãi, 3 mốc cũ, file 10%: `546 ngày × 6% + 160 ngày × 10%` = 13.359.000 ₫, trong khi nếu cả 3 mốc theo bảng (8% → 9% → 10%) là 15.855.000 ₫. Đã xử lý ở mục 10.153 (ghi nhớ mức bảng của các mốc cũ khi nhập file đổi lãi). Từ mục 10.156, hợp đồng có lãi trong file khớp Bảng lãi suất còn tự lấy mức bảng cho các mốc cũ mà không cần nhập file.
- **Tin Zalo**: ô `KY_TINH_LAI` giới hạn 100 ký tự nên từ khoảng 4–5 mức lãi trở lên chỉ ghi ngày đầu – ngày cuối và số ngày; số tiền vẫn tính đủ.
- **Kiểm chứng**: 3 bài mới trong `tests/rateAdjust.test.mjs` (vay 3 năm đóng lãi một lần 2 năm; mốc đầu trước ngày bắt đầu điều chỉnh rồi các mốc sau theo bảng; lựa chọn "giữ nguyên" và ví dụ 6% → 10% đã trả đến 01/08).

### 10.152 Lịch sử OA: bấm vào dòng để xem lại nội dung tin đã gửi (CẦN chạy SQL `20261208_zalo_send_log_template_data.sql` + deploy lại `create-account` và `send-due-reminders`; web tự cập nhật)

- **Theo yêu cầu của chủ quỹ**: "Trong lịch sử OA khi click vào từng dòng tin đã gửi tôi muốn xem lại tin gửi đã gửi nội dung như thế nào". Chủ quỹ đã xem ảnh mẫu và duyệt ("ok làm đi").
- **Lưu nội dung**: cột mới `zalo_send_log.template_data` (jsonb) lưu **đúng các ô dữ liệu đã gửi cho Zalo** (`TEN_KHACH_HANG`, `SO_HDTD`, `SO_DU`, … `SO_TIEN_CHUYEN_KHOAN`, `NOI_DUNG_CHUYEN_KHOAN`), cả tin thành công lẫn tin lỗi (tin lỗi vẫn xem được nội dung định gửi). Hai hàm ghi cùng lúc với dòng nhật ký: `send-due-reminders` (gửi tự động) và `create-account` (gửi tay). **Chưa chạy SQL** (thiếu cột): hàm tự bỏ cột này và vẫn ghi dòng nhật ký như cũ — kể cả khi thiếu thêm cột người nhận (`recipient_who`, `recipient_name`) — nên không mất lịch sử; deploy hàm trước SQL cũng không hỏng.
- **Giao diện** (`js/views/admin/zaloOA.js`, `js/lib/zaloMessageView.js`, `css/styles.css`): mỗi dòng Lịch sử gửi có mũi tên ›; bấm vào mở cửa sổ **"Nội dung tin đã gửi"**: giờ gửi, trạng thái (thành công / lỗi / gửi được n/m người), gửi tới ai (người vay, người cùng vay, số điện thoại), gửi tự động hay gửi tay (kèm người gửi), mẫu (Báo lãi / Gần đến hạn / Quá hạn / Đến hạn cũ), lý do lỗi, và khung tin dựng theo các ô dữ liệu đã gửi: **Khách hàng**, **Hợp đồng**, rồi các dòng theo từng mẫu (Báo lãi: Số dư nợ gốc, Lãi suất, Kỳ tính lãi, Lãi phải trả; Gần đến hạn: Ngày đến hạn, Thời gian còn lại, Số dư nợ gốc, Gốc phải trả, Kỳ tính lãi, Số tiền lãi, Tổng cần thanh toán; Quá hạn: Ngày đến hạn, Số ngày quá hạn, Số dư nợ gốc, Gốc phải trả, Kỳ tính lãi, Lãi trong hạn, Lãi quá hạn, Tổng cần thanh toán; mẫu cũ: bộ dòng chung), kèm khung **Số tiền chuyển khoản** và **Nội dung chuyển khoản**. Trước đây bấm dòng là mở hợp đồng; nay nút **Xem hợp đồng** (hoặc **Xem hồ sơ khách** khi không có hợp đồng) nằm trong cửa sổ. Nhật ký thao tác ghi "mở Nội dung tin đã gửi".
- **Giới hạn**: tin gửi **trước** khi chạy SQL và deploy không có nội dung để dựng lại (hiện "Tin này gửi trước khi hệ thống lưu nội dung nên chưa xem lại được"); dòng ghi chú "chưa chọn mẫu tin Zalo" (không có mã mẫu) hiện "Hệ thống chưa soạn và gửi tin này"; lời chào, lời nhắc và nút bấm do mẫu trên Zalo quy định nên **không lưu**; hình hiện theo ô dữ liệu, không phải ảnh chụp thật của Zalo.
- **Việc cần làm (theo thứ tự)**: **(1)** chạy SQL `supabase/migrations/20261208_zalo_send_log_template_data.sql` (một dòng `alter table … add column if not exists`); **(2)** deploy lại **cả hai** Edge Function `create-account` và `send-due-reminders`; web tự cập nhật (bản 1.0.58). Tin gửi từ lúc deploy trở đi xem lại được.
- **Kiểm chứng**: `tests/zaloMessageView.test.mjs` (9 bài: định dạng tiền, bộ dòng theo từng mẫu, dữ liệu sai kiểu, nối dây giao diện / SQL / đọc cột; chạy THẬT hai Edge Function với dữ liệu giả: nhật ký lưu đúng nội dung khi gửi tự động, gửi lỗi, gửi tay; dòng ghi chú không có nội dung; thiếu cột `template_data` hoặc thiếu cả cột người nhận theo cả hai thứ tự báo lỗi vẫn ghi được dòng nhật ký; thử bỏ phần ghi nội dung hoặc phần xử lý thiếu cột thì bài báo lỗi), cập nhật 2 bài cũ trong `tests/zaloLogLink.test.mjs` theo cách bấm dòng mới. Chrome (390px và 1366px, dữ liệu mẫu): dòng có mũi tên, bấm mở cửa sổ, 5 trường hợp (tin Quá hạn gửi 2 người nhận, Báo lãi, gửi lỗi, tin cũ, không có mẫu); không lỗi trang.

### 10.153 Lãi nhiều mốc: nhập file đổi lãi thì nhớ luôn mức Bảng lãi suất của các mốc cũ trước 01/12/2026 (CHỈ deploy lại `create-account` — KHÔNG cần SQL; `send-due-reminders` giữ nguyên chức năng; web tự cập nhật)

- **Theo dặn của chủ quỹ**: "các mốc lãi suất này sẽ lưu lại để tính từng kỳ (VD vay 01/01/2026, 3 năm, lãi 6%, chưa đóng lãi lần nào; file hiện đã cập nhật lãi mới VD 15% nhưng trước đó có rất nhiều điều chỉnh thì vẫn ghi nhớ và tính từng mốc lãi suất đúng kỳ điều chỉnh cho đầy đủ)". Đi cùng câu hỏi trước: khách đã trả lãi đến 01/08/2027, bảng 07/2027 là 12%, file hiện ghi mốc cuối 13% thì từ 02/08/2027 vẫn tính 12% rồi mới sang 13% từ mốc 01/01/2028.
- **Đã kiểm bằng luồng nhập file THẬT** (`create-account`, đồng hồ giả 2026 → 2028, bảng 6% → 10% → 11% → 12% → 13% → 14% từ 01/01/2026, 01/07/2026, 01/01/2027, 01/07/2027, 01/01/2028, 01/07/2028; ngày bắt đầu điều chỉnh 01/12/2026; dư nợ 100 triệu):
  - **Nhập file đều đặn qua từng mốc** (08/12/2026 file 10%, 01/02/2027 file 11%, 02/08/2027 file 12%, 01/02/2028 file 13%, 01/08/2028 file 15% khác bảng 14%): mỗi lần nhập nhớ mức của khung đó; tính đến 15/08/2028 là `181 × 6% + 184 × 10% + 181 × 11% + 184 × 12% + 182 × 13% + 45 × 15%` = **27.852.000 ₫** (bằng tính tay; file 15% khác bảng nên có cảnh báo, mức 15% chỉ tính từ đầu khung 01/07/2028, không tính ngược cả kỳ).
  - **Khách đã trả đến 01/08/2027, file ghi 13% (mốc cuối)**: từ 02/08/2027 tính `153 × 12% + 31 × 13%` (đến 01/02/2028) = **6.134.000 ₫** — đã chạy cả khi nhập đều đặn lẫn khi nhập lần đầu muộn, và khi bảng chưa có dòng 01/2028 (13% của file chỉ tính từ đầu khung 01/01/2028, có cảnh báo). Không áp 13% cho cả kỳ. Chương trình vốn đã làm đúng, chỉ thêm bài kiểm thử khóa lại.
  - **Chỗ hở đã sửa**: hợp đồng NHẬP FILE MỘT LẦN muộn (chưa nhập giữa chừng, đã qua nhiều mốc) thì mốc trước ngày bắt đầu điều chỉnh (VD 01/07/2026) hệ thống chưa từng thấy mức nào nên bỏ qua: ví dụ trên chỉ ra `365 × 6% + 181 × 11% + …` = 25.712.000 ₫ (thiếu 10% của 01/07/2026) thay vì **27.729.000 ₫**. Mục 10.151 đã ghi giới hạn này (VD 13.359.000 ₫ so với 15.855.000 ₫).
- **Quy tắc mới** (lõi tính lãi `rateRemember` trong `ratePlanImport`, 3 bản giống hệt: `js/lib/rateAdjust.js`, `create-account`, `send-due-reminders`): khi **nhập file mà lãi trong file KHÁC lãi app đang lưu**, hệ thống ghi nhớ thêm mức Bảng lãi suất cho các **mốc cũ chưa có mức ghi sẵn** thỏa đủ: nằm **trước** khung gần nhất, **từ ngày bắt đầu điều chỉnh (01/12/2026) trở về trước** (các mốc sau đó vốn đã tự theo bảng), **sau khung đang tính lãi của ngày đã trả** (khung đó giữ mức app đang lưu), Bảng lãi suất có dòng phủ mốc đó. Các mức ghi nhớ nằm trong `rate_overrides` (không cần cột mới), xếp theo ngày, giữ tối đa 24 mốc gần nhất (trước đây 12). Mức của khung gần nhất vẫn theo file như cũ (cảnh báo nếu khác bảng).
- **Không thay đổi** (chủ quỹ đã chọn A): lãi trong file **không đổi** so với app thì giữ nguyên, tin file, không ghi nhớ gì thêm; mốc đã có mức ghi sẵn từ file không bị đè bằng bảng; khách đã trả gần đây không có mốc cũ nào cần nhớ; không đặt ngày bắt đầu điều chỉnh thì mọi mốc đã theo bảng; bảng chưa có dòng phủ mốc thì không đoán; sổ tiết kiệm / tắt điều chỉnh vẫn lấy theo file.
- **Ví dụ cũ ở 10.151 nay tính đủ**: vay 01/01/2025, chưa đóng lãi, 3 mốc cũ (8% → 9% → 10%), file 10% đúng bảng: `181 × 6% + 184 × 8% + 181 × 9% + 160 × 10%` (đến 08/12/2026) = **15.855.000 ₫** (trước đó 13.359.000 ₫).
- **Việc cần làm**: chỉ **deploy lại `create-account`** (hàm nhập file); web tự cập nhật (bản 1.0.59). Hợp đồng đã nhập file trước đây chưa được nhớ lại mốc cũ; mốc cũ chỉ được ghi nhớ ở lần nhập file kế tiếp mà lãi của hợp đồng đó đổi so với app.
- **Kiểm chứng**: `tests/rateAdjust.test.mjs` (5 bài mới: nhập đều đặn qua từng mốc = 27.852.000 ₫; nhập một lần muộn file đúng bảng = 27.729.000 ₫ và file 15% khác bảng = 27.852.000 ₫; các giới hạn không ghi đè; ví dụ 3 mốc cũ = 15.855.000 ₫; hợp đồng rất cũ chỉ nhớ 24 mốc gần nhất) và `tests/rateAccount.test.mjs` (3 bài chạy THẬT `create-account` với đồng hồ giả: nhập qua từng mốc, nhập một lần muộn, khách đã trả đến 01/08/2027 file 13%). Số liệu đối chiếu với công thức tính tay độc lập; thử làm hỏng (trả về hàm cũ) thì các bài "nhập một lần muộn" báo lỗi.

### 10.154 Zalo báo "KY_TINH_LAI data breaks max length": hệ thống tự rút gọn ô rồi gửi lại (deploy lại CẢ HAI `create-account` và `send-due-reminders` — KHÔNG cần SQL; web tự cập nhật)

- **Lỗi chủ quỹ gặp** khi gửi tay tới người cùng vay: `Người cùng vay: KY_TINH_LAI data breaks max length`. Nguyên nhân: mỗi ô trong mẫu Zalo có **giới hạn ký tự riêng** (theo loại ô chọn khi tạo mẫu), còn hệ thống mặc định cho ô Kỳ tính lãi dài tới 100 ký tự (khi hợp đồng đổi lãi hoặc quá hạn có thêm phần cách tính `44 ngày × 10.34% + 12 ngày × 15.51%`, chuỗi dài khoảng 70 ký tự). Ô trong mẫu của chủ quỹ ngắn hơn nên Zalo từ chối cả tin (người vay và người cùng vay nhận cùng một nội dung nên đều bị từ chối).
- **Cách xử lý** (khối `zalo-core`, 3 bản giống hệt: `js/lib/zaloTemplateData.js`, `create-account`, `send-due-reminders`): khi Zalo trả lỗi có chữ `max length` kèm tên ô mà hệ thống tự ghép, hệ thống **rút gọn một bậc rồi gửi lại** (tối đa 6 lần gửi lại cho mỗi tin, không đụng tới các lỗi khác):
  - `KY_TINH_LAI`: bậc 1 bỏ phần cách tính → `12/10/2026 – 07/12/2026 (56 ngày)` (33 ký tự); bậc 2 năm hai chữ số → `12/10/26 – 07/12/26 (56 ngày)` (29 ký tự); bậc 3 chỉ còn `56 ngày`.
  - `SO_HDTD`: bỏ phần `(khế ước số …)`, chỉ giữ số hợp đồng. `LAI_SUAT`: chỉ ghi mức đang tính (`10.34%/năm` thay cho `6.69% → 10.34%/năm`).
  - Các ô khác (tên khách, số tiền, nội dung chuyển khoản…) không tự rút gọn: lỗi vượt độ dài ở các ô đó vẫn báo nguyên văn như cũ.
- **Học trong cả lần chạy**: bậc rút gọn đã biết được dùng luôn cho các tin sau trong cùng lần chạy gửi tự động (và cho cả hai người nhận của một lần gửi tay), nên chỉ tin đầu tiên tốn thêm lần gửi lại. Sang lần chạy khác hệ thống học lại từ đầu (để khi chủ quỹ sửa mẫu cho phép dài hơn thì không bị cắt thừa).
- **Nhật ký** ghi đúng nội dung **đã gửi được** (cột `template_data`), nên bấm vào dòng trong Lịch sử OA là thấy bản rút gọn; hết bậc mà Zalo vẫn từ chối thì ghi lỗi nguyên văn của Zalo và nội dung của bậc ngắn nhất đã thử. Số tiền (`LAI_PHAI_TRA`, `SO_TIEN_CHUYEN_KHOAN`…) không bị ảnh hưởng.
- **Nếu muốn ô hiện đủ cách tính lãi**: tạo lại mẫu với ô Kỳ tính lãi có loại cho phép dài hơn (chỗ chắc nhất là ô "Cài đặt kỹ thuật" của từng loại trên Zalo); không bắt buộc.
- **Việc cần làm**: deploy lại **cả hai** `create-account` (gửi tay) và `send-due-reminders` (gửi tự động); không cần SQL. Tin đã bị từ chối trước đó gửi lại bằng "Gửi tay".
- **Đã xác nhận bằng tin thật (HĐ 77/26 gửi 09/12/2026, chủ quỹ chụp)**: tin hiện `Kỳ tính lãi: 12/02/26 – 09/12/26 (300 ngày)` không có cách tính. Chạy lại đúng hợp đồng qua hàm gửi thật với Zalo giả giới hạn 30 ký tự ra đúng chuỗi đó (gửi lần 1 bản đủ `… : 181 ngày × 10.83% + 119 ngày × 10.95%` 73 ký tự bị từ chối, lần 2 bỏ cách tính 34 ký tự bị từ chối, lần 3 năm hai chữ số 30 ký tự được nhận) ⇒ **ô Kỳ tính lãi trong mẫu Báo lãi của chủ quỹ chứa 30 ký tự**, hệ thống đúng thiết kế; muốn hiện cách tính phải tạo lại mẫu với ô loại 100 ký tự. Cùng tin đó ô **Số dư nợ gốc** hiện `3000000 đ` (không chấm nghìn) còn ô Lãi phải trả hiện `268.000 đ`: hệ thống gửi cả hai cùng dạng chữ số thuần (`3000000`, `268000`), nên Zalo chỉ tự chấm nghìn ở ô có loại tiền; hai ô đang chọn khác loại. Chủ quỹ hỏi có gửi sẵn `3.000.000` được không: mục 10.164 làm việc đó (gửi dạng chấm trước, Zalo từ chối thì tự gửi lại chữ số thuần); nếu Zalo từ chối thì cách sửa dứt điểm vẫn là tạo lại mẫu với ô Số dư nợ gốc cùng loại với ô Lãi phải trả (bài kiểm thử "HĐ 77/26 đổi lãi" trong `tests/zaloTemplateData.test.mjs`).
- **Kiểm chứng**: `tests/zaloTemplateData.test.mjs` (7 bài mới: các bậc rút gọn và độ dài 70 → 33 → 29 → 7; nhận đúng lỗi vượt độ dài, bỏ qua lỗi khác; chạy THẬT gửi tự động với Zalo giả có giới hạn ký tự — người vay + người cùng vay, giới hạn 50 / 30 / 10 / 3 ký tự, học bậc cho tin sau, Số HĐTD và Lãi suất, lỗi khác không gửi lại; chạy THẬT gửi tay — thành công sau khi rút gọn, hết bậc thì báo đúng lỗi). Thử làm hỏng (trả về hai hàm cũ) thì các bài gửi báo lỗi.

### 10.155 Đối chiếu HĐTD 525/25 với phần mềm quỹ: lệch 3.000 ₫ vì hệ thống chưa có lãi cũ trước mốc đổi lãi; ghi chú trong bảng "Lãi suất" nói rõ điều đó (chỉ web 1.0.61 — KHÔNG cần SQL, KHÔNG cần deploy)

- **Chủ quỹ dán bảng tính lãi của phần mềm** (hợp đồng có kỳ lãi thay đổi): `03/04/2026 – 20/05/2026: 22.000.000 × 48 × 10,830% / 365 = 313.328`; `21/05/2026 – 20/11/2026: 22.000.000 × 184 × 10,950% / 365 = 1.214.400`; quá hạn `21/11 – 30/11: 22.000.000 × 10 × 16,425% / 365 = 99.000` và `01/12 – 09/12: × 9 = 89.100`; tổng lãi **1.716.000** (cộng thẳng 1.715.828). Tin Zalo mẫu Quá hạn gửi lúc đó ghi Lãi trong hạn 1.531.000 + Lãi quá hạn 188.000 = **1.719.000** — lệch 3.000.
- **Nguyên nhân**: hợp đồng vay 20/11/2025 (hạn 20/11/2026) đổi lãi 10,83% → 10,95% ở mốc 6 tháng 20/05/2026, **trước khi** hệ thống bắt đầu lưu lịch sử lãi; file chỉ có lãi hiện tại 10,95% nên hệ thống tính cả kỳ chưa trả (từ 02/04) cùng 10,95%, 48 ngày đầu cao hơn phần mềm. Các phần còn lại **khớp**: 184 ngày × 10,95% = 1.214.400 và lãi quá hạn 99.000 + 89.100 = 188.100 (ghi 188.000). Quy ước ngày đổi lãi cũng khớp phần mềm: lãi cũ tính đến hết ngày mốc (20/05), lãi mới từ ngày sau (21/05).
- **Cách sửa từng hợp đồng (có sẵn từ trước)**: mở hợp đồng → bấm dòng **Lãi suất** → mục **"Lãi các ngày trước mốc 20/05/2026"** → **Nhập mức cũ** `10,83` → **Lưu**. Đã chạy THẬT (tái hiện 525/25 qua `create-account`): trước khi nhập tin ra 1.531.000 + 188.000 = 1.719.000 (đúng như ảnh chủ quỹ); sau khi nhập, tin Zalo ra `48 ngày × 10.83% + 184 ngày × 10.95% + 19 ngày × 16.425%`, Lãi trong hạn **1.528.000** + Lãi quá hạn **188.000** = **1.716.000** (khớp phần mềm), cần thanh toán 23.716.000.
- **Sửa trong web 1.0.61** (`js/views/admin/contractRate.js`): khi mốc đã qua mà khách chưa trả lãi tới mốc và hợp đồng chưa có lãi cũ, ghi chú trong bảng "Lãi suất" trước đây nói "lãi không đổi (10.95%) nên các ngày chưa trả tính cùng một mức" (dễ hiểu nhầm là đã đúng). Nay nói rõ **"hệ thống chưa có lãi các ngày trước mốc nên đang tính cả kỳ chưa trả cùng mức 10.95%"**, nếu Bảng lãi suất có dòng cho thời điểm trước mốc thì ghi thêm **"Bảng lãi suất lúc trước mốc là 10.83%"**, và nhắc chọn "Nhập mức cũ". Câu khi file khác Bảng lãi suất tại mốc giữ nguyên.
- **Làm tròn**: hệ thống làm tròn Lãi trong hạn và Lãi quá hạn **từng phần** đến nghìn rồi cộng; phần mềm cộng từng dòng rồi mới làm tròn. Hai cách có thể lệch 1.000 ở một số hợp đồng (ví dụ này trùng nhau: 1.716.000).
- **Chưa làm** (chờ chủ quỹ quyết): tự lấy lãi cũ từ Bảng lãi suất cho các hợp đồng cùng tình huống (đã qua mốc đổi lãi trước 01/12/2026 mà khách chưa trả lãi tới mốc) thay cho nhập tay từng hợp đồng.
- **Kiểm chứng**: `tests/contractRatePanel.test.mjs` (2 bài chạy THẬT hàm dựng bảng của giao diện: ghi chú khi chưa có lãi cũ, gợi ý mức trong Bảng lãi suất, không gợi ý khi bảng thiếu hoặc cùng mức, câu cũ khi file khác bảng, không hiện ghi chú khi đã nhập lãi cũ; thử trả về mã cũ thì cả 2 bài báo lỗi).

### 10.156 Lãi từng kỳ: các kỳ trước mốc (kể cả mốc trước 01/12/2026) và lãi kỳ đầu tự lấy từ Bảng lãi suất khi lãi trong file khớp bảng — không bắt nhập tay (CẦN deploy lại CẢ HAI `create-account` và `send-due-reminders` — KHÔNG cần SQL; web tự cập nhật)

- **Theo yêu cầu của chủ quỹ**: HĐTD 525/25 khách mới trả lãi đến 02/04/2026, mốc 20/05/2026 đổi lãi → "bạn phải **tự áp dụng** kỳ tính lãi mới từ ngày 20/05/2026 đến kỳ điều chỉnh lãi suất và so trong Bảng lãi suất xem lãi bao nhiêu để tính từng mốc (không cần tôi phải nhập tay) … áp từng kỳ lãi suất chuẩn nhất". Trước đó (mục 10.140, 10.151, 10.155) mốc từ ngày bắt đầu điều chỉnh (01/12/2026) trở về trước bị bỏ qua và file chỉ có lãi hiện tại, nên cả kỳ chưa trả tính một mức (10,95%) và lệch phần mềm quỹ 3.000 ₫; phải nhập tay lãi cũ cho từng hợp đồng.
- **Quy tắc mới** (khối rate-core: `rateFollows`, `rateEvents`, `rateBase`, `rateAfter`, `rateSegments`; 3 bản giống hệt `js/lib/rateAdjust.js`, `create-account`, `send-due-reminders`):
  1. Hợp đồng được coi là **theo Bảng lãi suất** khi lãi hiện tại trong file **khớp** mức của Bảng lãi suất tại mốc gần nhất đã qua, hoặc tại mốc gần nhất từ ngày bắt đầu điều chỉnh trở về trước (trường hợp file chưa kịp cập nhật sau một mốc mới).
  2. Hợp đồng theo bảng: **mọi mốc** (kể cả mốc trước ngày bắt đầu điều chỉnh) đổi lãi theo bảng — lãi cũ tính đến hết ngày mốc, lãi mới từ ngày sau (đúng cách phần mềm quỹ tính); và **lãi của kỳ đầu** (từ ngày vay đến mốc đầu) lấy theo Bảng lãi suất tại ngày vay.
  3. **Giữ nguyên như trước** (tin file, lựa chọn A của chủ quỹ): lãi trong file khác bảng tại mốc (VD file 6% còn bảng 10%); Bảng lãi suất chưa có dòng phủ thời điểm đó; hợp đồng chưa qua mốc nào; tắt điều chỉnh, sổ tiết kiệm; kỳ cố định lãi ưu đãi (lãi kỳ đầu không lấy theo bảng).
  4. **Lãi ghi rõ vẫn thắng bảng**: lãi cũ đã nhập ("Lãi các ngày trước mốc", `rate_initial`) và mức ghi đè từ file (`rate_overrides`, kể cả các mốc cũ ghi nhớ khi nhập file ở mục 10.153). Lãi hiện tại luôn là lãi trong file. Nhập tay lãi cũ vẫn lưu rõ mức ghi đè như trước.
- **Ví dụ 525/25** (dư nợ 22 triệu; vay 20/11/2025, hạn 20/11/2026; trả lãi đến 02/04/2026; Bảng lãi suất có 10,83% hiệu lực từ 01/06/2025 và 10,95% từ 01/05/2026; tính đến 09/12/2026): `48 ngày × 10,83% + 203 ngày × 10,95%` = 1.653.000 ₫ (web, lãi thường). Tin Zalo mẫu Quá hạn: lãi trong hạn `48 ngày × 10,83% + 184 ngày × 10,95%` = **1.528.000**, lãi quá hạn `19 ngày × 16,425%` = **188.000**, tổng lãi **1.716.000**, cần thanh toán 23.716.000 — **khớp phần mềm quỹ** (313.328 + 1.214.400 + 99.000 + 89.100 = 1.715.828). Bảng hợp đồng hiện "Đã điều chỉnh 20/05/2026: 10.83% → 10.95%/năm; lãi đến hết 20/05/2026 tính 10.83%, từ 21/05/2026 tính 10.95%". Ví dụ cũ vay 01/01/2025 chưa đóng lãi, 3 mốc cũ 8% → 9% → 10%, file 10% đúng bảng: `181 × 6% + 184 × 8% + 181 × 9% + 160 × 10%` = **15.855.000 ₫** chỉ nhờ Bảng lãi suất, không cần nhập file giữa chừng.
- **Điều kiện để hệ thống tự tính**: Bảng lãi suất phải có dòng cho thời điểm trước mốc (VD **10,83% hiệu lực từ ngày ≤ 20/11/2025**) và dòng mức mới **có hiệu lực từ ngày ≤ ngày mốc** (VD 10,95% từ ≤ 20/05/2026; nếu đặt hiệu lực 21/05/2026 thì tại mốc bảng vẫn là 10,83% và không khớp file nên hệ thống tin file). Thiếu dòng cũ thì tính như trước, ghi chú trong bảng "Lãi suất" của hợp đồng nói rõ hệ thống chưa biết lãi cũ và chỉ cách **thêm dòng lãi cũ vào Bảng lãi suất** hoặc **Nhập mức cũ**.
- **Tác động khi deploy**: chỉ các hợp đồng **chưa trả lãi tới mốc điều chỉnh đã qua** và có lãi trong file khớp bảng sẽ đổi số lãi (web, giấy báo, tin Zalo, chốt tháng khi tính lại); hợp đồng đã trả lãi qua mốc hoặc chưa qua mốc nào **không đổi**. Nhãn "Đã điều chỉnh dd/mm/yyyy" cũng hiện cho các hợp đồng này. Thông báo cho khách đã gửi trước đó không tự đổi.
- **Giao diện** (ô và dòng mô tả này đã bỏ ở bản 1.0.75, mục 10.165): dòng mô tả ô "Chỉ điều chỉnh các mốc từ ngày" (Cài đặt → Bảng lãi suất) nói rõ: lãi hiện tại lấy như file, các ngày chưa trả trước những mốc đó vẫn tính theo từng dòng bảng nếu lãi trong file khớp bảng; ghi chú trong bảng "Lãi suất" của hợp đồng khi bảng thiếu dòng cũ (hết đoạn "lãi không đổi" dễ hiểu nhầm).
- **Việc cần làm**: deploy lại **cả hai** `create-account` và `send-due-reminders` (cùng lõi tính lãi); không cần SQL; web tự cập nhật (bản 1.0.62). Kiểm tra Bảng lãi suất có đủ dòng lãi cũ như trên.
- **Kiểm chứng**: `tests/rateAdjust.test.mjs` (7 bài mới: 525/25 tự tách 48 + 203 ngày; số tiền Quá hạn khớp phần mềm; bảng thiếu dòng / file khác bảng / bảng đặt hiệu lực sau mốc → tin file; lãi nhập tay, kỳ cố định, chưa qua mốc, tắt điều chỉnh, có TSBĐ; file chưa kịp cập nhật sau mốc mới; không đặt ngày bắt đầu điều chỉnh; nhiều mốc cũ 15.855.000 ₫; thử trả về lõi cũ thì 6/7 bài báo lỗi), `tests/zaloTemplateData.test.mjs` (chạy THẬT `create-account` gửi tay: tin Quá hạn 525/25 ra 1.528.000 + 188.000 = 1.716.000 không nhập tay; bảng thiếu dòng cũ ra 1.719.000), `tests/contractRatePanel.test.mjs` (bảng hợp đồng hiện "Đã điều chỉnh"; câu hướng dẫn khi bảng thiếu dòng cũ), `tests/rateCoreParity.test.mjs`.

### 10.157 Ứng dụng tính luôn lãi quá hạn (150% từ ngày sau ngày đến hạn) và hiện trong "Cách tính lãi" như phần mềm quỹ (web tự cập nhật; deploy lại `send-due-reminders` để thông báo đẩy cho khách khớp — KHÔNG cần SQL)

- **Theo yêu cầu của chủ quỹ**: "trên ứng dụng cũng áp dụng cách tính lãi như thế này luôn nhé. Tính luôn lãi quá hạn. Thể hiện luôn trong cách tính lãi." Trước đây chỉ tin Zalo mẫu Quá hạn cộng thêm 50%; màn hình ứng dụng, giấy báo in và thông báo đẩy vẫn tính các ngày quá hạn như lãi thường nên lệch phần mềm quỹ (525/25: ứng dụng 1.653.000, phần mềm 1.716.000).
- **Cách tính** (`js/lib/interestBreakdown.js`, số tiền lấy từ **cùng hàm** `zaloInterestParts` của tin Zalo nên ứng dụng = tin Zalo = thông báo đẩy):
  1. Số ngày quá hạn = số ngày tính từ **ngày sau ngày đến hạn** (hạn hợp đồng hoặc hạn kỳ trả gốc, lấy hạn gần nhất — đúng ngày đến hạn vẫn là trong hạn).
  2. Các ngày quá hạn là những ngày **cuối** của kỳ tính lãi, mỗi ngày tính **150% lãi suất của đúng giai đoạn đó** (VD 10,95% → 16,425%), có thể trải qua hai giai đoạn lãi.
  3. Lãi quá hạn chỉ tính trên **gốc của kỳ đã quá hạn** (hợp đồng trả gốc theo kỳ: phần gốc còn lại vẫn tính lãi trong hạn); không có trả gốc theo kỳ thì gốc quá hạn = toàn bộ dư nợ.
  4. Tổng lãi = lãi trong hạn + lãi quá hạn (mỗi phần làm tròn đến nghìn rồi cộng, như tin Zalo; phần mềm cộng hết rồi mới làm tròn nên có thể lệch 1.000 ₫).
  5. Không phụ thuộc Template ID mẫu Quá hạn của Zalo (cài đặt đó chỉ quyết định tin Zalo có dùng mẫu Quá hạn hay không).
- **Hiển thị**:
  - Màn hình hợp đồng (quản trị) → **Cách tính lãi**: hợp đồng đã quá hạn hiện 3 dòng — `Lãi trong hạn` (dư nợ × (n ngày × lãi + …) ÷ 365 ngày = …), `Lãi quá hạn (N ngày từ dd/mm/yyyy, 150% lãi suất)` (gốc quá hạn × N ngày × lãi×1,5% ÷ 365 ngày = …), `Tổng lãi = …`. Chưa quá hạn: giữ một dòng như cũ (nhiều giai đoạn nếu đổi lãi). Chọn ngày tính khác thì công thức cập nhật theo.
  - Trang hợp đồng của khách (cổng khách): cùng cách tính, mỗi phần một dòng.
  - Giấy báo in (Thông báo nộp lãi / Thông báo đến hạn): thêm dòng `Lãi trong hạn` và `Lãi quá hạn (N ngày, 150% lãi suất trong hạn)` ngay trước dòng `Lãi tạm tính đến ngày …`; hợp đồng chưa quá hạn không đổi.
  - Mọi nơi dùng `accruedInterest` (danh sách hợp đồng, tổng lãi của khách, soạn tin SMS / thông báo, sao chép thông tin khoản vay, ô lãi trong hợp đồng, nhập ngày tính lãi) tự ra số mới.
- **Thông báo đẩy cho khách** (`send-due-reminders`): `So_tien_lai` của mẫu lãi hàng tháng / gần đến hạn / quá hạn dùng `accruedInterestDue` (cùng cách tính); chưa quá hạn thì giữ nguyên số cũ. **Cần deploy lại `send-due-reminders`** để thông báo đẩy khớp ứng dụng; `create-account` không đổi so với 1.0.62.
- **Không đổi (cố ý)**: báo cáo và số cân đối (Lãi phải thu / dự thu: `debtGroupSummary` gọi `accruedInterest(…, { overdue: false })`, chốt tháng trong `send-due-reminders` / `create-account` dùng `accruedInterest`) vẫn chỉ tính lãi trong hạn để số liệu kế toán không đổi ngoài ý muốn. Nếu chủ quỹ muốn các báo cáo này cũng cộng phần tăng 50% thì đổi tham số `overdue` và hàm chốt tháng ở cả web lẫn hai Edge Function.
- **Ví dụ 525/25** (tính đến 09/12/2026, quá hạn 19 ngày): lãi trong hạn `22.000.000 ₫ × (48 ngày × 10.83% + 184 ngày × 10.95%) ÷ 365 ngày` = 1.528.000 ₫; lãi quá hạn `22.000.000 ₫ × 19 ngày × 16.425% ÷ 365 ngày` = 188.000 ₫; **tổng lãi 1.716.000 ₫** (khớp phần mềm quỹ). Điều kiện để tách 10,83% / 10,95% tự động: xem mục 10.156 (Bảng lãi suất đủ dòng).
- **Kiểm chứng**: `tests/interestBreakdown.test.mjs` (12 bài: số ngày/gốc quá hạn; tách ngày quá hạn khỏi giai đoạn lãi và 200 ca ngẫu nhiên trùng tin Zalo; 525/25 = 1.528.000 + 188.000; trả gốc theo kỳ; chưa quá hạn/đúng hạn/tất toán không đổi, báo cáo nợ nhóm 1 không đổi; nạp thật `js/state.js` và chạy mã công thức của màn hình hợp đồng; giấy báo in; nối dây cổng khách), `tests/overduePush.test.mjs` (4 bài chạy thật `send-due-reminders`: thông báo đẩy quá hạn 1.528.000 + 139.000, chưa quá hạn không đổi, trả gốc theo kỳ, tất toán không gửi). Thử trả về cách tính cũ: 2 bài thông báo đẩy và 5 bài ứng dụng báo lỗi, bỏ nhánh quá hạn của công thức thì bài công thức báo lỗi.

### 10.158 Ghi chú "Thu gốc hàng tháng": ô tích "Gửi Zalo OA kèm số gốc cần thu" = "báo lãi và gốc hàng tháng" — thay tin Báo lãi bằng mẫu Gần đến hạn với Gốc phải trả theo ghi chú, gửi tay và gửi tự động giống nhau (CẦN chạy SQL `20261209_note_oa_principal.sql` và deploy lại CẢ HAI `create-account` và `send-due-reminders`; web tự cập nhật)

- **Theo yêu cầu của chủ quỹ**: với ghi chú thu gốc hàng tháng (VD "Thu gốc hàng tháng 2 triệu", HĐ 465/26), khi gửi Zalo OA (Báo lãi tự động hàng tháng, Gửi theo ngày cụ thể và nút "Gửi tin Zalo OA ngay") mà **đã tích** ô trong ghi chú thì tin là **"báo lãi và gốc hàng tháng"**: vì có báo thêm gốc nên **thay mẫu Báo lãi bằng mẫu Gần đến hạn**, **Gốc phải trả = số cần thu trong ghi chú**; **gửi tay và gửi tự động giống nhau**. Thiết kế đã được chủ quỹ duyệt (ô tích, nhãn trên thẻ, tin Zalo); chỉnh theo ý chủ quỹ: **bỏ** câu giải thích "Khi hệ thống tự gửi…", trong ô chỉ ghi `Gốc phải trả: <số tiền> + Số tiền lãi`.
- **Ô tích** (`js/views/admin/customerNotes.js`, `noteOaEligible` ở `js/lib/customerNotes.js`): hiện ngay dưới dòng "Nhắc lần đầu" khi ghi chú là **Hàng tháng**, **gắn một hợp đồng** và có **Số tiền cần thu**; mặc định **không tích**; số tiền trong ô đổi theo ô Số tiền cần thu; đổi sang kiểu khác / bỏ gắn hợp đồng / xóa số tiền thì ô ẩn và cờ tự bỏ. Thẻ ghi chú hiện nhãn **"Zalo OA · kèm gốc"** khi đã tích (hợp đồng tất toán thì ghi chú thành thường và nhãn mất). Lưu vào cột mới `customer_notes.zalo_oa` (`boolean`, mặc định `false`).
- **Nội dung tin** (mẫu Gần đến hạn, các ô dữ liệu giữ nguyên tên): **Gốc phải trả** = số cần thu của ghi chú; **nếu dư nợ gốc còn lại ít hơn số cần thu** (VD còn 1,5 triệu, ghi chú 2 triệu) thì lấy **dư nợ gốc còn lại**. **Số tiền lãi** = lãi đến ngày gửi theo từng mức lãi (như ứng dụng; chưa quá hạn nên không có lãi quá hạn); **Tổng cần thanh toán** = gốc + lãi, nút chuyển khoản theo Tổng; **nội dung chuyển khoản `TRA GOC VA LAI HDTD …`** (mẫu Gần đến hạn thường ghi "TAT TOAN", không đúng với thu gốc hàng tháng). **Ngày đến hạn = ngày báo lãi** và **Thời gian còn lại = số ngày từ hôm nay đến ngày đó** (theo chủ quỹ; ngày nhắc của ghi chú không hiện trong tin). Tin tự động và gửi tay hôm nay: ngày đến hạn là hôm nay, còn lại **0 ngày**. Gửi tay có chỉnh ngày tính lãi (ô "Tính đến"): ngày đến hạn là **ngày đã chọn** và còn lại là số ngày từ hôm nay đến đó (VD hôm nay 09/12 chỉnh sang 12/12: hạn **12/12/2026**, còn **3 ngày**, lãi tính đến 12/12); chọn ngày đã qua thì còn lại 0 ngày (không ghi số âm).
- **Khi nào dùng ghi chú** (`zaloNotePick` / `zaloPickWithNote` trong khối zalo-core, 3 bản giống hệt: `js/lib/zaloTemplateData.js`, `create-account`, `send-due-reminders`): chỉ **thay cho mẫu Báo lãi**, tức là khi hợp đồng còn xa hạn (còn **nhiều hơn** ngưỡng "gần đến hạn" ở Cấu hình OA, mặc định 15 ngày) và có ghi chú **đang mở**, kiểu **Hàng tháng**, **đã tích**, có số tiền. Ngày nhắc của ghi chú **không còn chặn**: quá ngày mà chưa bấm "Đã thu" thì tháng này vẫn báo gốc. **Bấm "Đã thu"** thì ghi chú hàng tháng vẫn mở và nhảy sang tháng sau (cờ gửi OA giữ nguyên) nên **tháng sau và gửi tay vẫn báo gốc cần thu + lãi như thường**; **chỉ khi chủ quỹ xóa ghi chú (hoặc bỏ tích)** thì tin mới về Báo lãi như cũ (hợp đồng tất toán cũng tự dừng). Nhiều ghi chú đã tích trên một hợp đồng thì lấy ghi chú có ngày nhắc **sớm nhất** (cùng ngày thì số lớn hơn). **Hợp đồng gần đến hạn** (còn ≤ ngưỡng ngày) thì **chuyển về mẫu Gần đến hạn của hợp đồng** (gốc = toàn bộ dư nợ hoặc kỳ trả gốc, nội dung "TAT TOAN") và **quá hạn** thì **mẫu Quá hạn với tổng số tiền** như cũ — ghi chú không còn dùng, không thu từng kỳ hàng tháng nữa. **Chưa tích** / đã xong / ghi chú kiểu khác: tin Báo lãi như cũ. **Chưa có ID mẫu Gần đến hạn** (và mẫu Đến hạn cũ): giữ mẫu Báo lãi. Tin theo ghi chú ghi vào Lịch sử OA là mẫu **Gần đến hạn**; nhật ký gửi tay ghi "(mẫu **Gần đến hạn**, gốc theo ghi chú)".
- **Chỉ áp cho**: tin tự động "Báo lãi tự động hàng tháng" và "Gửi theo ngày cụ thể" của hợp đồng đó, và nút "Gửi tin Zalo OA ngay" (gửi tay). Thông báo đẩy cho khách và các luồng khác không đổi. Ô Kỳ tính lãi vẫn tự rút gọn khi Zalo báo quá dài như mục 10.154.
- **An toàn khi chưa chạy SQL**: web chỉ gửi cột `zalo_oa` khi tích hoặc khi cờ đổi nên lưu ghi chú thường vẫn bình thường; tích mà chưa có cột thì báo "Chưa thêm cột "Gửi Zalo OA kèm gốc" … docs mục 10.158". Hai hàm đọc ghi chú có xử lý lỗi: lỗi đọc (chưa có cột) chỉ ghi `console.error` và tin gửi như cũ.
- **Việc cần làm**: (1) chạy SQL `supabase/migrations/20261209_note_oa_principal.sql` (đã chạy); (2) deploy lại **cả hai** `send-due-reminders` và `create-account` cho bản 1.0.65 (đổi quy tắc ngày đến hạn / thời gian còn lại / hợp đồng gần đến hạn so với 1.0.64); cập nhật sau 1.0.65 (web vẫn bản 1.0.65, không cần cập nhật web) chỉ sửa `create-account` (gửi tay chỉnh ngày tính lãi: còn lại = số ngày từ hôm nay), `send-due-reminders` giữ nguyên; không cần SQL mới; (3) web tự cập nhật. Ghi chú cũ giữ nguyên (không tích).
- **Lịch sử bản**: 1.0.64 lần đầu làm (ngày đến hạn = ngày nhắc của ghi chú, còn lại = số ngày đến đó; ghi chú dùng cả khi hợp đồng sắp đến hạn nếu ngày nhắc sớm hơn). 1.0.65 sửa theo chủ quỹ: ngày đến hạn = ngày báo lãi, còn lại 0; hợp đồng gần đến hạn / quá hạn quay về mẫu Gần đến hạn / Quá hạn với toàn bộ dư nợ; ngày nhắc của ghi chú không còn chặn. Cập nhật sau 1.0.65 (chỉ hàm `create-account`): gửi tay chỉnh ngày tính lãi thì ngày đến hạn là ngày đã chọn và còn lại = số ngày từ hôm nay (12/12 khi hôm nay 09/12 → còn 3 ngày); xác nhận "Đã thu" giữ ghi chú hàng tháng mở.
- **Kiểm chứng**: `tests/noteOaPrincipal.test.mjs` (17 bài: lõi `zaloNotePick` / `zaloPickWithNote` / `zaloPayVerb` gồm ranh giới 15/16 ngày; chạy THẬT `send-due-reminders` — tin 465/26 ngày 09/12/2026 ra Gốc 2.000.000 + lãi 324.000 = 2.324.000, ngày đến hạn 09/12/2026, còn lại 0 ngày, nội dung `TRA GOC VA LAI`, Lịch sử OA xem lại đúng; ngày nhắc ghi chú 23/12, 09/12, 08/12, 23/11, trống đều ra cùng kết quả; số cần thu quá dư nợ; "ngày cụ thể"; không tích / đã xong / kiểu khác; hợp đồng quá hạn, còn 11 / 15 ngày thì mẫu của hợp đồng với toàn bộ dư nợ, còn 16 ngày thì kèm gốc theo ghi chú; nhiều ghi chú; thiếu ID mẫu; lỗi đọc ghi chú; rút gọn ô — và chạy THẬT `create-account` gửi tay cho ra **đúng cùng từng ô dữ liệu** với gửi tự động ở 11 tình huống, gửi tay chỉnh sang 12/12 khi hôm nay 09/12 ra hạn 12/12, còn 3 ngày; ngày đã qua ra 0 ngày; ngày nhắc đã sang tháng sau sau khi bấm Đã thu vẫn báo gốc; xóa ghi chú hoặc bỏ tích thì về Báo lãi), `tests/noteOaWeb.test.mjs` (9 bài: lưu / sửa chỉ ghi cột khi cần, Đã thu giữ cờ, báo lỗi thiếu cột, ô tích, nhãn, nối dây, kiểu dáng), `tests/customerNotes.test.mjs` (+1 bài `noteOaEligible`). Thử cho ghi chú dùng cả khi hợp đồng gần đến hạn / quá hạn, đổi lại ngày đến hạn hay thời gian còn lại, bỏ ghi chú ở tin tự động / gửi tay, bỏ giới hạn theo dư nợ, luôn ghi cột mới, bỏ điều kiện gắn hợp đồng thì các bài tương ứng báo lỗi.

### 10.159 Ghi chú hàng tháng: ngày nhắc đầu tiên là ngày D gần nhất (kể cả hôm nay), không còn tự đẩy sang tháng sau (chỉ web, bản 1.0.66 — KHÔNG cần SQL, KHÔNG cần deploy)

- **Chủ quỹ phản ánh**: tạo ghi chú "Thu gốc hàng tháng 2tr" cho HĐ 466/26, chọn ngày **10** khi hôm nay là 09/12 thì phần "Nhắc lần đầu" ra **Chủ nhật, 10/01/2027**; chủ quỹ muốn **10/12/2026**.
- **Nguyên nhân**: lõi ngày `firstMonthlyOn` (`js/lib/customerNotes.js`, mục 10.92) có quy tắc "ngày D gần nhất còn **dưới 10 ngày** thì tính từ tháng sau" (`MONTHLY_MIN_GAP = 10`), không có chữ nào giải thích trên màn hình nên rất khó hiểu.
- **Sửa**: bỏ quy tắc đó (bỏ `MONTHLY_MIN_GAP` và cờ `pushed` của `describeFirst`). Ngày nhắc đầu tiên = ngày D gần nhất **kể từ hôm nay, kể cả hôm nay**; ngày đã qua trong tháng thì sang tháng sau (hôm nay 09/12: ngày 10 → 10/12, ngày 9 → 09/12, ngày 8 → 08/01/2027). Vừa tạo ghi chú gần ngày nhắc không bị báo đỏ ngay nhờ quy tắc báo trước 3 ngày (`isDue`) đã có sẵn.
- **Ghi chú đã lưu trước đó bị đẩy sang tháng sau**: chỉ mở **Sửa** rồi bấm **Lưu ghi chú** (không cần đổi gì) là tính lại về ngày gần nhất — áp dụng cho ghi chú **hàng tháng chưa bấm Đã thu / Hoãn lần nào** (không có dòng trong `customer_note_log`) mà ngày nhắc đang **xa hơn** ngày D gần nhất. Ghi chú đã Đã thu / Hoãn (ngày tháng sau là đúng), ghi chú trễ (ngày nhắc đã qua) và đúng nhịp thì giữ nguyên; đổi ngày D vẫn tính lại như trước.
- **Không đổi**: tin Zalo OA theo ghi chú (mục 10.158) không dùng ngày nhắc của ghi chú; Đã thu vẫn nhảy sang tháng sau (`nextAfterDone`); Hoãn không đổi.
- **Kiểm chứng**: `tests/customerNotes.test.mjs` (ví dụ 09/12 → 10/12, 09/12, 08/01; các ngày cuối tháng; `describeFirst` không còn `pushed`), `tests/noteOaWeb.test.mjs` (+2 bài chạy thật `saveNote`: ghi chú mới ngày 10 ra `remind_on = 2026-12-10`; sửa ghi chú bị đẩy ra 2026-12-10, giữ nguyên khi đã Đã thu / Hoãn / trễ / đúng nhịp / ngày cụ thể, đổi ngày thì tính lại). Thử quay lại quy tắc 10 ngày, bỏ nhánh sửa ngày bị đẩy, hoặc sửa cả ghi chú đã Đã thu thì các bài tương ứng báo lỗi.

### 10.160 Quản lý OA › Gửi tự động: bấm hợp đồng mở chi tiết như danh sách hàng tháng; ô "Ngày [ x ]" sửa trực tiếp, nổi bật (chỉ web, bản 1.0.67 — KHÔNG cần SQL, KHÔNG cần deploy)

- **Yêu cầu của chủ quỹ**: ở mục "Gửi theo ngày cụ thể", bấm vào hợp đồng phải ra chi tiết hợp đồng như danh sách "Báo lãi tự động hàng tháng"; còn ngày gửi (chữ "Ngày 10" nhỏ, chìm) phải là ô "Ngày [ x ]" sửa thẳng và nổi bật.
- **Bấm hàng**: luôn mở `openContractView(..., { readOnly: true })` (cả danh sách chính lẫn "Xem thêm"). Bấm ô Ngày, ô định kỳ, số tiền (đã có đường riêng) hoặc nút xóa thì không mở hợp đồng. Hộp "Sửa ngày gửi hàng tháng" cũ (`openEditCustomDayModal`) đã bỏ.
- **Ô "Ngày [ x ]"** (`.oa-dayedit`, chỉ ở mục Gửi theo ngày cụ thể): viền vàng, nền kem, ô số trắng 42px, vòng sáng khi nhập. Chạm vào là chọn sẵn cả số. Gõ xong rời ô hoặc bấm **Enter** thì tự lưu bằng `updateZaloAutoSendSettings(id, { customDay })` và báo "Đã đổi ngày gửi sang ngày N"; **Esc** hoàn tác; ngoài 1–30, để trống hoặc số lẻ thì trả về ngày cũ kèm báo "Ngày gửi từ 1 đến 30"; ngày không đổi thì không lưu; lỗi lưu thì trả về ngày cũ và mở lại ô. Quy tắc kiểm tra nằm ở `js/lib/sendDay.js` (`sendDayDecision`). Gõ quá 30 thì ô tự chặn ở 30 như hộp Thêm.
- **Điện thoại**: tên khách + mã hợp đồng luôn hiện đủ; ô Ngày và ô định kỳ là một cụm, thiếu chỗ thì cả cụm xuống dòng dưới.
- **Báo trước 3 ngày vẫn còn** (mục 10.92, `DUE_AHEAD_DAYS = 3`): ghi chú hẹn trong 3 ngày tới hiện ở "Nhắc việc đến hạn" kèm "Còn N ngày"; ngoại lệ duy nhất là ghi chú vừa tạo / sửa / hoãn trong cửa sổ 3 ngày thì chưa hiện cho đến ngày hẹn.
- **Kiểm chứng**: `tests/autoSendDay.test.mjs` (9 bài: quy tắc ngày, ô Ngày ở đúng loại hàng, cụm xuống dòng, bấm hàng, lưu / Enter / Esc / lỗi, kiểu). Chạy thật trên trình duyệt (máy tính và điện thoại): bấm hàng mở hợp đồng, bấm ô Ngày không mở, gõ 15 + Enter lưu 1 lần, 45 bị chặn ở 30, để trống / Esc / lỗi mạng trả về ngày cũ. Bỏ `.oa-dayedit` khỏi danh sách bỏ qua khi bấm hàng, hoặc cho phép ngày 31 thì các bài tương ứng báo lỗi.

### 10.161 Ô tích "Không tính quá hạn" từng hợp đồng: tích thì mọi ngày tính lãi suất trong hạn (không nhân 150%); chỉ đổi cách tính hiển thị trên ứng dụng, tin Zalo OA vẫn tính như thường (CẦN chạy SQL `20261210_contract_no_overdue_interest.sql` và deploy lại `create-account`; web tự cập nhật, bản 1.0.68, chỉnh lại ở 1.0.69, 1.0.70 và 1.0.74)

- **Yêu cầu của chủ quỹ**: có ô tích "không tính quá hạn"; khung nhỏ gọn, đơn giản, đẹp trên máy tính và điện thoại, bấm phải nhanh. Chốt: **ô này chỉ để xem trên ứng dụng, tin Zalo OA vẫn tính bình thường** (khi cần thì chủ quỹ yêu cầu sau); chỉ hiện ở hợp đồng có lãi quá hạn; nằm ở hàng **Tổng lãi**.
- **Ý nghĩa** (chủ quỹ chỉnh lại sau khi dùng thử bản 1.0.68–1.0.69, vốn hiểu nhầm là bỏ lãi quá hạn / dừng lãi ở ngày đến hạn): tích thì **toàn bộ ngày, kể cả các ngày quá hạn, tính theo lãi suất trong hạn**. Dòng "Lãi quá hạn" **vẫn còn** (ghi "tính lãi suất trong hạn", không nhân 150%), tổng lãi = lãi trong hạn + dòng đó. Làm trong `interestBreakdown` (`noOverdue`): các ngày quá hạn lấy đúng giai đoạn lãi suất trong hạn của chúng, không đụng lõi dùng chung với tin Zalo. HĐ 525/25: 1.716.000 → **1.653.000** (bằng cách tính lãi thường); hợp đồng đã áp lãi quá hạn (mục 10.162): các ngày quá hạn tính mức trong hạn lấy từ bảng, không phải lãi trong file.
- **Dữ liệu**: cột `contracts.no_overdue_interest boolean not null default false` (SQL `supabase/migrations/20261210_contract_no_overdue_interest.sql`, chạy lại không sao). Web lưu qua `create-account` loại `save-contract-no-overdue` (`S.saveContractNoOverdue`): chỉ quản trị toàn quyền (403 với nhân viên), `noOverdue` phải đúng kiểu true/false (400), không thấy hợp đồng 404, chưa chạy SQL thì báo "Chưa chạy SQL …" (500), ghi nhật ký hoạt động. Nhập file không ghi cột này nên không đè cờ.
- **Giao diện** (`.cv-nood`; bản 1.0.74 theo chủ quỹ: khung và chữ nhỏ hơn — cao 20px, chữ 10.5px, ô tích 12px, trên điện thoại cao 22px — và dời sang phải hơn, cách số tiền 28px, điện thoại 16px; trước đó cao 24px, chữ 12px, cách 10px; **tích / bỏ tích thành công không hiện thông báo** vì màn hình đã đổi ngay và thông báo gây giật, chỉ báo khi lỗi), chữ "Không tính quá hạn": nằm **ngay sau số tiền ở hàng "Tổng lãi"**, nên chỉ hiện ở hợp đồng đang có lãi quá hạn; hợp đồng chưa quá hạn hoặc đã tất toán không có ô, công thức một dòng giữ như cũ. Khi tích: khung chuyển xanh có dấu tích, dòng lãi quá hạn đổi sang mức trong hạn, tổng lãi, mã QR, danh sách, hồ sơ khách tính lại ngay (sự kiện `ct:recalc`). Nhân viên chỉ xem thấy ô khi hợp đồng đã tích (không bấm được). Điện thoại: khung xuống dòng khi hết chỗ.
- **Tốc độ**: bấm là đổi ngay trên màn hình, không chờ máy chủ (trước đây khóa ô rồi chờ lưu nên chậm); lưu ở nền; lỗi thì trả về mức đã lưu và báo. Bấm liên tiếp thì gửi theo đúng thứ tự, bỏ lần đã bị lần bấm sau thay thế và lần không đổi so với mức đã lưu.
- **Không đổi**: tin Zalo OA gửi tay và gửi tự động, thông báo đẩy của máy chủ, báo cáo dự thu và chốt tháng (`accruedInterest(..., { overdue: false })`) vẫn như trước.
- **Kiểm chứng**: `tests/overdueRateApplied.test.mjs` (quyền, kiểm tra dữ liệu, chưa chạy SQL, nhật ký, nhập file giữ cờ; ô tích sau số tiền tổng lãi, đúng số khi tích; lưu lạc quan, trả về khi lỗi, bấm liên tiếp; tin Zalo gửi tay và tự động giống hệt khi có / không có cờ) và chạy thật trên trình duyệt: lưu giả lập chậm 800 ms mà tổng lãi đổi sau 1 ms, lỗi thì trả về.

### 10.162 Tự nhận diện hợp đồng đã áp lãi suất quá hạn (lãi trong file = 150% mức Bảng lãi suất thời điểm đó): không nhân 150% lần hai (CẦN deploy lại CẢ HAI `create-account` và `send-due-reminders` — KHÔNG cần SQL; web tự cập nhật, bản 1.0.68)

- **Hiện tượng** (chủ quỹ chụp màn hình): HĐ 429 triệu quá hạn 901 ngày từ 22/06/2024, lãi trong file 13,69%. Ứng dụng ghi lãi trong hạn 591 ngày × 13,69% = 95.094.000 và lãi quá hạn 901 ngày × **20,535%** (= 13,69% × 150%) = 217.462.000, tổng 312.556.000 ₫. Nhưng 13,69% đã là lãi quá hạn rồi (150% × 9,13%): phần mềm quỹ đã đổi lãi của hợp đồng khi quá hạn, nên ứng dụng nhân 150% **hai lần**, và tính cả các ngày trong hạn theo lãi quá hạn.
- **Nhận diện** (`rateLateFileRate` trong khối rate-core, 3 bản giống hệt): chỉ khi hợp đồng đã qua hạn (ngày tính lãi > ngày đến hạn), đang tự điều chỉnh theo Bảng lãi suất (bảng bật, có dòng, hợp đồng không tắt tự điều chỉnh, không phải lãi cố định) và lãi trong file **khác** mọi mức bảng ở mốc cuối trước hạn nhưng **bằng 150% của một mức bảng** ở mốc cuối trước hạn, mốc cuối trước ngày áp dụng, ngày đến hạn hoặc ngày giải ngân (xem mục dưới) (sai số dưới 0,0105 vì 150% × 9,13 = 13,695 mà file ghi 13,69 hoặc 13,70). Hợp đồng ngắn không có mốc điều chỉnh: so với mức bảng lúc vay và lúc đến hạn (khớp ngày đến hạn thì các ngày trong hạn theo bảng lúc vay). Bảng chưa có dòng đúng thời điểm đó thì không đoán, giữ cách tính cũ.
- **Mức bảng lúc vay** (chủ quỹ bổ sung sau khi thử HĐ 500 triệu vay 21/06/2022, hạn 21/06/2024, lãi file 13,69%: lãi file = 150% × 9,125% là mức bảng lúc vay, còn các mốc sau có thể là mức khác nên so với mốc cuối không khớp): ngoài các mốc trên, còn so lãi file với **150% mức bảng ở ngày giải ngân** (`rateChecks.loanTable`). Khớp mức nào cũng vậy: lãi file là lãi quá hạn nên **các kỳ trong hạn theo Bảng lãi suất từng mốc** (kỳ đầu theo mức lúc vay, rồi mức bảng ở mỗi mốc 6 tháng): khách chỉ trả lãi đến 08/11/2022 thì từ đó tính tiếp qua **nhiều mức** chứ không một mức (bản 1.0.70 từng tính một mức 9,125% cho cả kỳ, chủ quỹ chỉ ra là sai); các ngày quá hạn tính lãi file. Bảng ghi cùng một mức qua các mốc thì chỉ ra một mức. Ví dụ bảng giả định 9,13% (từ 2022) → 10,34% (từ 06/2023): 225 ngày × 9,13% + 366 ngày × 10,34% = 68.625.000; 901 ngày × 13,69% = 144.975.000; tổng **213.600.000 ₫** (trước 312.556.000).
- **Dòng "Lãi suất" của hợp đồng** (`S.contractRate`, `S.contractLateRate`): giữ **lãi trong file (13,69%/năm)** khi lãi đó đã là lãi quá hạn, kèm chú thích khi rê chuột "chỉ dùng cho các ngày quá hạn" (chủ quỹ: "vẫn để trên app 13.69, lãi này chỉ áp dụng cho lãi suất quá hạn"); hợp đồng thường vẫn hiện mức trong hạn. Bản 1.0.70 hiện mức trong hạn (9,125%).
- **Khi nhận diện**: (1) các kỳ trong hạn theo Bảng lãi suất từng mốc (`rateFollows` nhận thêm trường hợp này, nên `rateSegments` dùng mức bảng từng kỳ thay vì lãi quá hạn cho cả kỳ); (2) các ngày quá hạn tính đúng **lãi trong file**, không ×1,5 (`zaloInterestParts` nhận `lateRate`; hợp đồng trả gốc theo kỳ thì phần gốc còn lại vẫn tính lãi thường); (3) nhãn ghi "Lãi quá hạn (N ngày từ …, đã áp lãi suất quá hạn)" thay cho "150% lãi suất" ở màn hình hợp đồng, cổng khách và giấy báo in (`bd.lateApplied`).
- **Ví dụ** (bảng giả định 8,5% từ 01/01/2021, 8,8% từ 01/01/2022, 9,13% từ 01/01/2023; vay 21/06/2021, hạn 21/06/2024, trả lãi đến 08/11/2022): lãi trong hạn 225 ngày × 8,8% + 366 ngày × 9,13% = 62.547.000; lãi quá hạn 901 ngày × 13,69% = 144.975.000; tổng **207.522.000 ₫** (trước đây 312.556.000). Tin Zalo mẫu Quá hạn ghi Lãi suất `8.8% → 9.13% → 13.69%/năm`, Kỳ tính lãi `08/11/2022 – 09/12/2026 (1492 ngày): 225 ngày × 8.8% + 366 ngày × 9.13% + 901 ngày × 13.69%`.
- **Phạm vi**: ứng dụng, tin Zalo (gửi tay, gửi tự động, cả mẫu Đến hạn cũ khi chưa dán mẫu Quá hạn mới) và thông báo đẩy dùng chung cách tính, nên cùng số. Hợp đồng không nhận diện (lãi file là lãi trong hạn như 525/25) giữ nguyên 150%.
- **Chủ quỹ cần biết**: Bảng lãi suất phải có mức của các mốc điều chỉnh trước ngày đến hạn của hợp đồng đó; thiếu thì ứng dụng không nhận diện được và tính như cũ.
- **Kiểm chứng**: `tests/overdueRateApplied.test.mjs` (tái hiện đúng 95.094.000 / 217.462.000 / 312.556.000 của màn hình cũ và số mới; dung sai 13,68 / 13,69 / 13,70 / 13,72; không nhận diện khi lãi file bằng lãi bảng, chưa quá hạn, tắt tự điều chỉnh, lãi cố định, bảng thiếu; hợp đồng ngắn; trả gốc theo kỳ; chạy thật hai Edge Function). Bỏ nhận diện, hoặc quên truyền `lateRate` ở máy chủ, thì các bài tương ứng báo lỗi.

### 10.163 Nạp file số 2 (khế ước, phân kỳ): chỉ bổ sung số khế ước khác và phân kỳ cho hợp đồng chưa có phân kỳ; phần còn lại (như giảm số dư) không báo, không cập nhật (CẦN deploy lại `create-account` — KHÔNG cần SQL; web tự cập nhật, bản 1.0.69)

- **Yêu cầu của chủ quỹ** (nhìn bản xem trước có HĐ 452/26 Nguyễn Thị Biên "2028: 45.000.000 → 2028: 40.000.000" và HĐ 500/26 Phạm Văn Quảng "chưa có → 2027: 30tr · 2028: 30tr · 2029: 220tr"): kiểm tra HĐTD đã có; số khế ước khác thì bổ sung; phân kỳ cũng chỉ bổ sung cho người có phân kỳ trả nợ mới như Quảng; còn lại như giảm số dư thì không cần báo và cập nhật, vì file số 1 đã đầy đủ.
- **Quy tắc mới** (`import-supplement` và `import-supplement-preview`, cùng một đoạn mã nên xem trước và ghi thật giống nhau), với từng dòng của file khớp hợp đồng còn dư nợ:
  - **Số khế ước**: file có số khế ước và khác số đang có (`agreement_code`, nếu trống thì so với số HĐTD) thì ghi số mới. Trùng thì không báo (không còn dòng "Số khế ước: — → số HĐTD" cho hợp đồng chưa có khế ước riêng).
  - **Phân kỳ trả nợ**: chỉ ghi khi hợp đồng **chưa có phân kỳ** (trống hoặc `{}`) mà file có. Hợp đồng đã có phân kỳ thì **giữ nguyên**, không báo, không ghi, kể cả khi file ghi số khác (giảm số dư) và kể cả khi dòng file không có phân kỳ (trước đây xóa phân kỳ cũ).
  - Hợp đồng không có gì để bổ sung tính vào "không thay đổi gì". Không có hợp đồng / đã tất toán vẫn báo ở mục "Không cập nhật được" như cũ.
- **Ghi thật**: chỉ gửi các dòng thật sự cần bổ sung cho hàm SQL `apply_contract_supplement` (không đổi, không cần chạy SQL): khế ước trống thì giữ cũ, phân kỳ `null` thì giữ cũ. Không có dòng nào cần bổ sung thì không gọi hàm SQL. Lịch sử nhập chỉ lưu bản cũ của hợp đồng thật sự đổi nên "Quay lại bản trước" chỉ động tới các hợp đồng đó. Số "không khớp" = hợp đồng không có / đã tất toán (cộng dòng bị lệch giữa xem trước và ghi nếu có).
- **Giao diện**: chú thích dưới ô "File số 2" ghi rõ quy tắc; bỏ dòng cảnh báo "lịch cũ của những hợp đồng khớp mã đã được xóa" vì không còn xóa.
- **Kiểm chứng**: `tests/supplementImport.test.mjs` (chạy thật `create-account` với hàm SQL giả lập đúng như `20261002_import_classification_and_supplement.sql`): Biên không báo, Quảng được thêm phân kỳ, khế ước khác được ghi, khế ước trùng / trùng số HĐTD không báo, hợp đồng đã có phân kỳ giữ nguyên dù file khác hoặc file không có phân kỳ, xem trước không ghi gì, không có gì bổ sung thì không gọi SQL, lỗi SQL không ghi lịch sử. Trở về cách cũ hoặc cho ghi đè phân kỳ đã có thì các bài báo lỗi.

### 10.164 Zalo OA: ô "Số dư nợ gốc" của mẫu BÁO LÃI gửi sẵn dạng `3.000.000`; Zalo từ chối (ô loại số) thì tự gửi lại chữ số thuần (CẦN deploy lại CẢ HAI `create-account` và `send-due-reminders` — KHÔNG cần SQL; web 1.0.73 chỉ đổi lõi dùng chung và dòng mô tả tham số)

- **Chủ quỹ hỏi**: tin Báo lãi HĐ 77/26 hiện `Số dư nợ gốc: 3000000 đ` còn `Lãi phải trả: 268.000 đ`; "bạn không thể code số dư có sẵn 3.000.000 sao". Nguyên nhân (mục 10.154): hệ thống gửi mọi ô tiền dạng chữ số thuần, Zalo chỉ tự chấm nghìn ở ô loại tiền; ô Số dư nợ gốc trong mẫu Báo lãi của chủ quỹ chọn loại khác nên hiện nguyên chữ số.
- **Cách làm** (khối `zalo-core`, 3 bản giống hệt: `js/lib/zaloTemplateData.js`, `create-account`, `send-due-reminders`): chỉ ô `SO_DU` (danh sách `ZALO_DOTTED_KEYS`) của tin **Báo lãi** (`kind = lai_hang_thang`, danh sách `ZALO_DOTTED_KINDS`, hàm `zaloDottedKeys(kind)`) được gửi sẵn dạng chấm nghìn `3.000.000` (không kèm "đ": chữ "đ" là của mẫu). **Mẫu Gần đến hạn / Quá hạn / Đến hạn (kể cả tin Gần đến hạn kèm ghi chú thu gốc hàng tháng) giữ chữ số thuần như trước** theo chủ quỹ (hai mẫu đó đã hiện đúng), nên không thử dấu chấm và không tốn thêm lần gọi. Mọi ô tiền khác, nhất là `SO_TIEN_CHUYEN_KHOAN` gắn nút chuyển khoản, vẫn là chữ số thuần như mục 10.11 (Zalo từ chối dấu chấm ở các ô đó).
- **Zalo từ chối thì tự quay lại**: hàm dùng chung `zaloSendFitted` thay cho hai vòng gửi cũ trong 2 Edge Function. Khi Zalo báo lỗi mà không rút gọn được ô nào (mục 10.154), hệ thống gửi lại **đúng một lần** với `SO_DU` chữ số thuần. Bỏ qua bước này khi lỗi rõ ràng không phải do định dạng: khách không có Zalo, lỗi token/hạn mức/quyền/người dùng từ chối, hoặc Zalo chỉ kêu ô KHÁC quá dài; và khi số dư dưới 1.000 (không có dấu chấm để bỏ). Lỗi không rõ nguyên nhân (VD `Template data invalid`) thì thử thêm một lần, vẫn lỗi thì báo đúng lỗi của lần gửi sau cùng.
- **Chỉ nhớ khi gửi lại được**: gửi lại bằng chữ số thuần thành công thì mẫu đó được nhớ là "ô số dư gốc không nhận dấu chấm" trong cả lần chạy (gửi tự động: bộ nhớ **riêng từng mẫu Zalo**, xóa khi bắt đầu mỗi lượt; gửi tay: dùng chung cho hai người nhận của một lần gửi; `zaloSendFitted(post, dữ liệu, bộ nhớ, isNoAccount, ôGửiDạngChấm)` — không truyền danh sách ô thì gửi chữ số thuần), các tin sau cùng mẫu gửi thẳng chữ số thuần. Gửi lại vẫn lỗi thì không nhớ (lỗi không do dấu chấm) nên hiển thị giữa các tin trong một lần chạy không bị lệch vì một tin lỗi. Gửi tự động chạy tối đa 5 luồng song song nên vài tin đầu có thể cùng thử dấu chấm; mỗi mẫu chỉ tốn thêm vài lần gọi mỗi lượt. Bộ nhớ chỉ trong một lần chạy: lượt sau mẫu loại số lại tốn một lần thử dấu chấm đầu tiên.
- **Nhật ký** (`zalo_send_log.template_data`) ghi bản đã gửi được (dấu chấm hoặc chữ số thuần). Trang Lịch sử OA (`zaloMoneyText`) bỏ mọi ký tự không phải số trước khi định dạng nên hiển thị đúng cả hai dạng. Bấm vào dòng nhật ký: thấy `SO_DU` là `3000000` nghĩa là ô của mẫu đó không nhận dấu chấm (đã tự gửi lại).
- **Đã xác nhận với Zalo thật (chủ quỹ, sau khi deploy bản 1.0.73)**: tin Báo lãi gửi sẵn `3.000.000` hiện đúng `3.000.000 đ` ⇒ ô Số dư nợ gốc của mẫu Báo lãi là loại chữ nhận dấu chấm. Mẫu Gần đến hạn và Quá hạn của chủ quỹ là ô **loại số (number)** nên Zalo tự chấm nghìn và chỉ nhận chữ số thuần: giữ nguyên như trước, không gửi dấu chấm (chỉ mẫu Báo lãi được gửi dấu chấm, xem `ZALO_DOTTED_KINDS`). Nếu sau này một mẫu Báo lãi mới có ô loại số thì bước gửi lại chữ số thuần tự xử lý. Muốn tắt hẳn: đặt `ZALO_DOTTED_KINDS = []` trong khối `zalo-core` (3 nơi).
- **Kiểm chứng**: `tests/zaloTemplateData.test.mjs` (8 bài mới: `zaloSendFitted` chấp nhận / từ chối với thông báo có tên ô và không có tên ô; lỗi token, hạn mức, người dùng từ chối, ô khác quá dài, không có Zalo → không gửi lại; vừa rút gọn Kỳ tính lãi + số hợp đồng + lãi suất vừa bỏ dấu chấm = 7 lần gửi; `zaloDottedKeys` chỉ mẫu Báo lãi; chạy THẬT gửi tự động 10 hợp đồng với Zalo giả từ chối dấu chấm: mẫu Báo lãi gửi lại chữ số thuần, mẫu Gần đến hạn / Quá hạn không thử dấu chấm; chạy THẬT gửi tay cả bốn trường hợp). Thử tắt bước gửi lại chữ số thuần thì 5 bài báo lỗi; thử cho mọi mẫu gửi dấu chấm thì 8 bài báo lỗi.
- **Việc cần làm**: deploy lại **cả hai** `create-account` (gửi tay) và `send-due-reminders` (gửi tự động); không cần SQL; tải lại trang web để lấy bản 1.0.72.

### 10.165 Bỏ ô "Chỉ điều chỉnh các mốc từ ngày" khỏi Cài đặt › Bảng lãi suất (chỉ web, bản 1.0.75 — KHÔNG cần SQL, KHÔNG cần deploy Edge Function)

- **Yêu cầu của chủ quỹ**: "bỏ ngày này đi. Lãi hiện tại lấy và hiển thị theo file; những mốc trước áp dụng để tính từng mốc lãi thì tự động lấy trong bảng; lãi tải lên không đúng với lãi trong bảng thì hiện cảnh báo; hiện tại đã áp dụng cách tính lãi từng mốc chuẩn rồi, **chỉ bỏ mục ngày đó đi thôi**." Chủ quỹ không hiểu ô ngày có tác dụng gì (trong khi "mặc định điều chỉnh mỗi N tháng" chỉ áp cho hợp đồng nhập mới).
- **Đã làm**: bỏ hàng nhập ngày (nhãn, ô nhập, dòng chữ nhỏ, bộ che dấu "/", nhánh lưu, CSS `.rt-from`) khỏi thẻ Bảng lãi suất (`js/views/admin/rateTable.js`, `css/styles.css`).
- **Cách tính lãi KHÔNG đổi ở bản 1.0.75** (đến khi mục 10.167 bỏ luôn luật này khỏi công thức ở bản 1.0.77): cột `orgs.rate_apply_from` (SQL 20261201, giá trị `2026-12-01`) và `RATE_APPLY_FROM_FALLBACK` trong web và 2 Edge Function vẫn như cũ, nên số lãi của mọi hợp đồng giữ nguyên. Ý nghĩa vẫn như mục 10.140: mốc điều chỉnh trước hoặc đúng ngày này coi như đã nằm trong file (giữ lãi trong file; nếu lãi file khớp Bảng lãi suất thì các ngày chưa trả lãi trước mốc vẫn chia theo từng dòng bảng), mốc sau ngày này đổi theo bảng. Ngày này nay là mốc cố định, không còn sửa từ màn hình.
- **Không bỏ hẳn ngày khỏi công thức** vì để trống nghĩa là "điều chỉnh mọi mốc kể cả mốc đã qua": hợp đồng có lãi trong file khác bảng sẽ bị đổi sang lãi của bảng ở các mốc cũ (thử: lãi file 11,5%, bảng 12% từ 01/07/2026, mốc 12/08/2026 → 12% thay vì giữ 11,5%), trái với "lãi hiện tại lấy theo file".
- **Cảnh báo lãi tải lên khác bảng đã có sẵn, không đổi**: nạp file hiện "Cảnh báo lãi suất: N hợp đồng (đã lấy theo file)" ở bước xem trước (`rateWarnings`, `js/views/admin/importReview.js`), và dòng "Lãi suất" trong chi tiết hợp đồng ghi rõ khi lãi file khác bảng tại mốc.
- **Lưu các cài đặt khác không đụng tới ngày**: web chỉ gửi `applyFrom` khi được truyền (`S.saveRateTable`), máy chủ chỉ ghi `rate_apply_from` khi nhận được `applyFrom`; lưu mức lãi hay số tháng không gửi ngày nên ngày đã lưu giữ nguyên.
- **Kiểm chứng**: `tests/rateTable.test.mjs` (thẻ không còn ô ngày, CSS đã bỏ, chỉ gửi/ghi ngày khi được truyền); các bài `tests/rateAdjust.test.mjs` về ngày bắt đầu điều chỉnh giữ nguyên và đạt.
- **Việc cần làm**: tải lại trang web để lấy bản 1.0.75; không cần SQL, không cần deploy.

### 10.166 Bỏ dòng nhập tay "Lãi các ngày trước mốc"; sửa ghi chú sai "hệ thống chưa biết lãi các ngày trước mốc"; giải thích vì sao có hợp đồng không đổi lãi (chỉ web, bản 1.0.76 — KHÔNG cần SQL, KHÔNG cần deploy Edge Function)

- **Chủ quỹ phản ánh** (HĐ vay 09/06/2026, 15 triệu, lãi 10,95%, trả lãi đến 10/06/2026; mốc 09/12/2026 đã qua): bảng "Điều chỉnh lãi suất tự động" ghi "hệ thống chưa biết lãi các ngày trước mốc … Thêm dòng lãi suất cũ … hoặc chọn Nhập mức cũ" — "sao nay mà còn hệ thống chưa biết các mốc lãi trước nữa; hãy so trong bảng xem lãi suất trước đó và áp dụng vào ngày, không cần tôi phải làm thủ công; **bỏ cái dòng nhập lãi ngày trước luôn đi**; tự động dò trong bảng và áp dụng lãi suất thời điểm đó".
- **Nguyên nhân (chạy lại đúng hợp đồng)**: hệ thống **đã tự dò Bảng lãi suất** (`rateBase` lấy mức bảng tại ngày vay khi lãi file khớp bảng): với bảng 16/07/2024 = 10,83%, 24/02/2026 = 10,95%, 10/06/2026 = 10,95% thì cả kỳ chưa trả tính đúng 183 ngày × 10,95%. Chỉ có **ghi chú sai**: nhánh "chưa biết" của `passedNote` hiện cả khi bảng có dòng (chỉ so lãi bảng tại mốc với lãi file, không xem bảng có mức trước mốc không), kèm dòng "Lãi các ngày trước mốc" để nhập mức cũ.
- **Đã làm** (`js/views/admin/contractRate.js`): bỏ hẳn dòng "Lãi các ngày trước mốc … [Không đổi] [Nhập mức cũ]" (nút, ô nhập, kiểm tra, lưu `prevRate`) khỏi bảng chỉnh lãi từng hợp đồng. Ghi chú mốc đã qua (chỉ khi khách mới trả lãi tới trước mốc, chưa có lần đổi lãi) nay đúng sự thật, ba trường hợp: (a) lãi file khác bảng tại mốc → "đang tính theo lãi trong file X% (Bảng lãi suất tại mốc là Y%)"; (b) **Bảng lãi suất chưa có mức từ ngày vay/đầu kỳ trở về trước** → "Bảng lãi suất chưa có mức từ … nên đang tính cả kỳ chưa trả theo lãi trong file X%. Thêm mức đó vào Bảng lãi suất thì hệ thống tự tính" (thêm dòng vào BẢNG, không nhập từng hợp đồng; không báo cho hợp đồng cố định lãi ưu đãi); (c) bảng có mức và không đổi lãi → "Mốc … đã qua nhưng Bảng lãi suất không đổi lãi (lúc vay và lúc này đều là X%) nên lãi hợp đồng giữ nguyên X%; các ngày trước mốc hệ thống tự lấy theo Bảng lãi suất". Có lần đổi lãi thì vẫn hiện "Lãi đến hết … tính Y%; từ … tính X%" như cũ.
- **Không đổi**: cách tính lãi; lãi cũ hệ thống tự ghi nhớ khi nhập file (`rateInitial`, `rateOverrides`, mục 10.151/10.156) vẫn dùng; API `save-contract-rate` / `S.saveContractRate` vẫn nhận `prevRate` (tương thích, kiểm thử `tests/rateAccount.test.mjs`) nhưng giao diện không còn gửi.
- **Câu hỏi "vì sao cũng giống nhau mà hợp đồng này tự cập nhật lãi còn hợp đồng kia không"** (HĐ vay 12/02/2026 hiện "Đã điều chỉnh 12/08/2026: 10,83% → 10,95%", HĐ vay 09/06/2026 không có lần đổi): mức đầu của mỗi hợp đồng là **mức Bảng lãi suất tại ngày vay**. Ngày 12/02/2026 bảng còn 10,83% (dòng 24/02/2026 = 10,95% bắt đầu sau ngày vay 12 ngày) nên tới mốc 12/08/2026 hệ thống đổi sang 10,95%. Ngày 09/06/2026 bảng đã là 10,95% và đến mốc 09/12/2026 vẫn 10,95% nên **không có gì để đổi** — không phải hệ thống không cập nhật. Ghi chú (c) ở trên giải thích đúng điều này trong bảng của hợp đồng.
- **Kiểm chứng**: `tests/contractRatePanel.test.mjs` (4 bài viết lại hoặc mới: bảng thiếu mức; lãi file khác bảng; HĐ vay 09/06/2026 có hai kiểu bảng — mức 10,95% thì 183 ngày × 10,95%, bảng mức 10,83% tại ngày vay thì 183 ngày × 10,83% — không có dòng nhập tay và ghi chú (c); mã nguồn không còn nút/ô nhập mức cũ).
- **Việc cần làm**: tải lại trang web để lấy bản 1.0.76. Nếu một hợp đồng vẫn hiện ghi chú (b) thì Bảng lãi suất chưa có dòng từ ngày vay/đầu kỳ trở về trước: thêm dòng đó một lần vào Bảng lãi suất (Cài đặt), áp dụng cho mọi hợp đồng.

### 10.167 Bỏ luật "ngày bắt đầu điều chỉnh" khỏi CÔNG THỨC: mọi mốc điều chỉnh đều áp theo Bảng lãi suất (CẦN deploy lại CẢ HAI `create-account` và `send-due-reminders` — KHÔNG cần SQL; web 1.0.77)

- **Chủ quỹ hỏi và xác nhận**: HĐ vay 11/02/2026, 100 triệu, lãi file **6,69%**, trả lãi đến 12/02/2026, mốc 6 tháng 11/08/2026 đã qua nhưng ứng dụng tính cả 301 ngày × 6,69% (5.516.959 ₫) và cảnh báo "đang tính theo lãi trong file 6.69% (Bảng lãi suất tại mốc là 10.95%)". "Tại sao nó không áp dụng lãi suất mới trong bảng để tính lãi từ ngày 12/08?" → giải thích → "Đúng rồi, hãy áp dụng như thế này là chính xác, hãy sửa đi."
- **Nguyên nhân**: luật cũ của lõi (mục 10.140): mốc có ngày ≤ "ngày bắt đầu điều chỉnh" (`orgs.rate_apply_from`, mặc định 01/12/2026) bị bỏ qua, coi như đã nằm trong file, **trừ khi** lãi file khớp Bảng lãi suất (`rateFollows`). Hợp đồng lãi riêng 6,69% không khớp mức nào nên mốc 11/08 bị bỏ qua.
- **Đã làm**: ứng dụng (`js/state.js`, 3 chỗ dựng cấu hình) và 2 Edge Function (`loadRateConfig`) **không còn truyền `applyFrom`** cho `rateConfigOf`, nên lõi chạy nhánh "không có ngày bắt đầu" đã có sẵn và có kiểm thử: **mọi mốc điều chỉnh đều lấy lãi theo Bảng lãi suất**, mức đầu kỳ vẫn là lãi file (hoặc mức bảng ngày vay khi lãi file khớp bảng, hoặc lãi cũ đã nhớ khi nhập file). Mã lõi `rate-core` giữ nguyên (cơ chế ngày bắt đầu vẫn còn trong lõi và kiểm thử nhưng không ai truyền vào). Cột `orgs.rate_apply_from` và API `save-rate-table`/`applyFrom` còn nguyên cho tương thích, không còn ảnh hưởng số lãi; ô nhập đã bỏ ở mục 10.165.
- **Kết quả HĐ trên**: 181 ngày × 6,69% (đến hết mốc 11/08) + 120 ngày × 10,95% = **6.917.507 ₫** (làm tròn nghìn 6.918.000), lãi hiện tại sau mốc là 10,95% với nhãn "Đã điều chỉnh 11/08/2026: 6,69% → 10,95%".
- **Ảnh hưởng tới hợp đồng khác (chủ quỹ đã chấp nhận)**: hợp đồng có lãi file khác bảng ở mốc cũ nay đổi theo bảng từ các mốc đó (trước đây giữ lãi file đến hết 01/12/2026). Muốn giữ lãi riêng: bật "Cố định lãi suất N tháng đầu", đổi "Mỗi N tháng", hoặc "Tắt điều chỉnh" ở dòng Lãi suất của hợp đồng (mục điều chỉnh hàng loạt ở mục 10.168 làm nhanh cho nhiều hợp đồng). Khi nhập file mà lãi file đổi khác mức bảng thì vẫn lấy lãi file từ đầu khung gần nhất và cảnh báo như cũ (mục 10.142/10.151).
- **Không còn ghi nhớ lãi bảng các mốc cũ khi nhập file** (`rateRemember` trả về nguyên danh sách khi không có ngày bắt đầu): các mốc cũ nay tự lấy từ bảng ở thời điểm tính, nên sửa Bảng lãi suất sẽ tính lại cả các mốc cũ chưa trả lãi.
- **Kiểm chứng**: `tests/rateAdjust.test.mjs` (bài mới: HĐ 100 triệu lãi 6,69%: mốc 11/08 đổi theo bảng, 6.917.507 ₫, nhãn "Đã điều chỉnh"; cơ chế cũ vẫn giữ lãi file khi còn truyền ngày); 5 bài trong `tests/rateAccount.test.mjs` và 1 bài trong `tests/sendDueReminders.test.mjs` đổi theo không còn ghi đè mốc cũ / không còn luật ngày.
- **Việc cần làm**: deploy lại **cả hai** `create-account` và `send-due-reminders` (để tin Zalo, thông báo đẩy và nhập file tính giống ứng dụng); không cần SQL; tải lại trang web để lấy bản 1.0.77.

### 10.168 Điều chỉnh hàng loạt "Cố định lãi suất N tháng đầu" / "Mỗi N tháng" trong Bảng lãi suất (CẦN deploy lại `create-account` — KHÔNG cần SQL; web 1.0.78–1.0.80)

- **Yêu cầu của chủ quỹ**: thay vì vào từng hợp đồng, có mục ngay trong thẻ Bảng lãi suất để đổi hai thiết lập "Cố định lãi suất trong bao nhiêu tháng đầu" và "Mỗi bao nhiêu tháng kể từ ngày vay" cho nhiều hợp đồng cùng lúc, chọn theo **lãi suất** (ví dụ mọi hợp đồng có lãi 6,69%) hoặc theo **tài sản bảo đảm**.
- **Giao diện** (`js/views/admin/rateTable.js`, mục "Điều chỉnh hàng loạt" bấm mở, nằm dưới dòng "Mặc định điều chỉnh mỗi N tháng"): (1) **Áp cho hợp đồng có**: ô "Lãi suất trong file" (để trống = mọi mức) và chọn Tất cả / Có TSBĐ / Không TSBĐ; (2) **Đổi thành**: "Cố định lãi suất trong bao nhiêu tháng đầu" (Giữ nguyên / Không cố định / 6 / 12 / 24 / Khác) và "Mỗi bao nhiêu tháng kể từ ngày vay" (Giữ nguyên / 3 / 6 / 12 / 24 / Khác). Mặc định **Giữ nguyên** cả hai nên không đổi gì cho đến khi chủ quỹ chọn. Ngay khi lọc, dòng xem trước báo "Sẽ áp cho **N hợp đồng** (bỏ qua M hợp đồng đã tắt điều chỉnh)"; nút "Áp dụng cho N hợp đồng" chỉ bật khi N > 0 và đã chọn ít nhất một mục; bấm là hiện hộp xác nhận nêu rõ bộ lọc và các thay đổi.
- **Hợp đồng được chọn** (`rateBulkMatch`, thêm vào khối `rate-core` — 3 bản giống hệt, có kiểm thử đối chiếu): còn dư nợ, không phải sổ tiết kiệm (TSBĐ loại 06), **chưa tắt điều chỉnh** (hợp đồng đã tắt bị bỏ qua và được đếm riêng để báo), lãi trong file khớp bộ lọc (sai số 0,0001) và đúng loại TSBĐ (loại 01, 02 = Có TSBĐ; còn lại = Không TSBĐ, đúng như lõi tính lãi).
- **Máy chủ** (`create-account`, hành động mới `save-rate-bulk`, chỉ quản trị viên toàn quyền): kiểm tra dữ liệu (số tháng 1–120, lãi lọc trong (0, 100), phải chọn ít nhất một mục), tự **đếm lại** hợp đồng khớp bằng cùng hàm `rateBulkMatch` và **chỉ lưu khi số đếm trùng số hợp đồng trên màn hình** (lệch thì trả 409 "Máy chủ thấy N hợp đồng khớp … tải lại trang rồi làm lại"), đọc hết hợp đồng theo từng trang 1.000, lưu theo từng nhóm 200 (lỗi giữa chừng báo đã đổi bao nhiêu và cho làm lại — làm lại đúng lựa chọn là an toàn), ghi nhật ký hoạt động một dòng ("Điều chỉnh lãi suất hàng loạt cho **N hợp đồng** (lãi suất trong file …, …): cố định … ; điều chỉnh mỗi …"). Chỉ đổi `rate_adjust_months` và/hoặc `rate_fixed_months`; không đụng tới cờ tắt điều chỉnh, lãi gốc hay các mức đã ghi nhớ. Chưa chạy SQL kỳ cố định (mục 10.141) thì đặt cố định báo cần chạy SQL, đổi kỳ điều chỉnh vẫn được.
- **Ứng dụng** (`js/state.js`): `rateBulkPreview` (đếm xem trước) và `saveRateBulk` (gửi bộ lọc + số dự kiến, chỉ gửi mục đã chọn, cập nhật đúng các hợp đồng máy chủ trả về). Máy chủ cũ chưa deploy thì báo cần triển khai lại `create-account`.
- **Kiểm chứng**: `tests/rateBulk.test.mjs` (lọc; xem trước; gửi / nhận; chạy thật `create-account` gồm quyền, kiểm tra dữ liệu, 409, lọc theo TSBĐ và mọi mức lãi, hơn 1.000 hợp đồng, lỗi giữa chừng, chưa chạy SQL); đã chạy thử giao diện thật trên trình duyệt (máy tính và điện thoại) với máy chủ giả: chọn lãi 6,69% + cố định 12 tháng + mỗi 6 tháng → yêu cầu gửi đúng, hợp đồng trên màn hình đổi, hợp đồng lãi khác không đổi.
- **Bản 1.0.80 — xem lại danh sách hợp đồng trước khi áp dụng**: dòng "Sẽ áp cho N hợp đồng" có nút **Xem danh sách ›** (mở bảng số HĐ / khách hàng / dư nợ / lãi file / TSBĐ / kỳ hiện tại, kèm các hợp đồng bị bỏ qua vì đã tắt điều chỉnh); hộp xác nhận (`openModal`, rộng hơn) cũng có **Xem danh sách N hợp đồng** và bấm vào chính số "N hợp đồng" là xổ / thu danh sách ngay trong hộp, rồi mới bấm Áp dụng. Hàm `S.rateBulkList` (js/state.js) trả danh sách đã sắp theo số HĐ, `rateBulkListHtml` (js/lib/rateTable.js) dựng bảng (tên khách được thoát ký tự, tối đa 1.000 dòng, trên điện thoại chỉ giữ 4 cột đầu). Chỉ đổi web, không cần deploy thêm.
- **Bản 1.0.83 — lọc thêm theo NGÀY VAY (từ … đến …)**: trong "Áp cho hợp đồng có" thêm dòng **Ngày vay [từ] đến [đến]** (ô gõ dạng ngày/tháng/năm, tự thêm dấu `/`, có nút lịch). Chỉ lọc theo **ngày vay** (ngày giải ngân của hợp đồng), không có ngày đến hạn. Cả hai ô đều tùy chọn: chỉ nhập "từ" = vay từ ngày đó trở đi; chỉ nhập "đến" = vay đến hết ngày đó; để trống cả hai = mọi ngày vay (như trước). Cả hai ngày đều **tính gồm** (vay đúng ngày "từ" hoặc "đến" vẫn được chọn). Ngày không có thật hoặc "từ ngày" sau "đến ngày" thì báo lỗi ngay dưới ô và tắt nút Áp dụng. Danh sách xem trước thêm cột **Ngày vay**; hộp xác nhận và nhật ký hoạt động ghi rõ "ngày vay từ … đến …". `rateBulkMatch` (khối `rate-core`, 3 bản giống hệt) thêm điều kiện `from`/`to` so với `disbursedDate`; hợp đồng không có ngày vay thì không khớp khi đã lọc theo ngày. Máy chủ (`save-rate-bulk`) nhận `filter.from`/`filter.to` (dạng `YYYY-MM-DD`, kiểm tra hợp lệ và `from ≤ to`), đọc thêm cột `disbursed_date`, đếm lại bằng cùng hàm và vẫn chỉ lưu khi trùng số trên màn hình. Chạy thử giao diện thật (máy tính, điện thoại): lọc 01/02–28/02/2026 → chỉ còn đúng các hợp đồng vay trong tháng đó; chỉ "từ" hoặc chỉ "đến" cũng lọc đúng; "từ" sau "đến" báo lỗi và tắt nút; yêu cầu gửi đi có `filter.from`/`filter.to`. **Cần deploy lại `create-account` (và `send-due-reminders` vì khối dùng chung đổi)**; không cần SQL.
- **Bản 1.0.79**: nếu bấm Áp dụng khi máy chủ chưa deploy bản mới (máy chủ cũ trả "Thiếu hoặc sai type") thì ứng dụng báo rõ "Máy chủ chưa cập nhật chức năng điều chỉnh hàng loạt — cần triển khai lại Edge Function create-account" thay vì lỗi khó hiểu.
- **Việc cần làm**: deploy lại **`create-account`** (không cần SQL); tải lại trang web để lấy bản 1.0.79. `send-due-reminders` chỉ có thêm hàm lọc trong khối dùng chung nên nên deploy cùng lúc với bản 1.0.77 (mục 10.167).

### 10.169 Danh sách kỳ lãi suất trong ô Điều chỉnh, thanh thời hạn có lãi từng đoạn (máy tính), dòng "Lãi suất" luôn hiện lãi trong file (chỉ web, bản 1.0.78 — KHÔNG cần SQL, KHÔNG cần deploy Edge Function)

- **Dòng "Lãi suất" hiện đúng lãi trong file đã tải lên** (ví dụ 6,69%) ở: chi tiết hợp đồng (quản trị), màn hình hợp đồng của khách, giấy báo in và bản sao thông tin khoản vay — không còn hiện mức bảng đang tính (10,95%) từ sau mốc. Tiền lãi vẫn tính từng đoạn theo Bảng lãi suất như cũ ("Cách tính lãi" 181 ngày × 6,69% + 120 ngày × 10,95%); nhãn "Đã điều chỉnh 11/08/2026" và ô "Lần vừa rồi 6,69% → 10,95%" vẫn nói rõ lần đổi. Khi nhập file mới có lãi đã cập nhật thì dòng này hiện lãi mới.
- **Danh sách kỳ lãi** (`ratePeriods` trong `js/lib/rateTable.js`, hiện trong ô Điều chỉnh của hợp đồng, thay hai ghi chú dài "Mốc … đã qua nhưng Bảng lãi suất không đổi lãi …" và "Lãi đến hết … tính …; từ … tính …"): mỗi mốc điều chỉnh chia một kỳ, mỗi kỳ một dòng gạch đầu dòng **"dd/mm/yyyy – dd/mm/yyyy: lãi suất"** (kỳ đầu từ ngày vay đến hết mốc đầu; các kỳ sau từ ngày sau mốc trước đến hết mốc kế, kỳ cuối đến ngày đến hạn). Lãi là mức hệ thống đang dùng cho kỳ đó (cùng cách tính với "Cách tính lãi"). **Kỳ chưa đến mốc mà Bảng lãi suất chưa có dòng nào áp dụng trước mốc đó thì ghi dấu "?"** (đã có dòng sắp áp dụng thì ghi mức đó). **Kỳ đang chạy chỉ in đậm**, không thêm chữ ("đủ N tháng", "đang chạy", "chưa đến" đã bỏ theo yêu cầu). Danh sách đổi ngay khi chọn "Cố định N tháng đầu" hoặc "Mỗi N tháng" (chưa lưu). Các cảnh báo thật sự cần (lãi file khác bảng tại mốc; bảng thiếu mức trước mốc) vẫn giữ.
- **Thanh thời hạn trên máy tính** (`termSegmentsHtml`, chỉ từ màn hình 900px; điện thoại và máy tính bảng giữ nguyên thanh cũ): chia thanh theo từng kỳ, **lãi suất ghi phía trên từng đoạn** (đoạn đang chạy chữ trắng, đoạn chưa biết mức ghi "?"), **dấu hình thoi và ngày cụ thể ngay điểm đổi lãi**. Ví dụ vay 1 năm: mỗi 6 tháng = 2 đoạn, mỗi 3 tháng = 4 đoạn. Hợp đồng dài, kỳ ngắn (đoạn hẹp hơn 7% thanh) thì gộp các đoạn liền nhau cùng mức thành một nhãn; ngày chỉ ghi ở các mốc cách nhau từ 11% thanh (ưu tiên mốc làm đổi lãi suất). Hợp đồng chỉ có **một mức lãi suất** cho cả kỳ hạn (chưa tới mốc điều chỉnh nào, đã tắt điều chỉnh, sổ tiết kiệm) thì từ bản 1.0.82 ghi mức đó chính giữa phía trên cả thanh (lãi trong file nếu không tự điều chỉnh), không có dấu mốc và ngày; chỉ không ghi gì khi kỳ hạn không hợp lệ hoặc không có lãi suất. Bấm Lưu trong ô Điều chỉnh thì thanh vẽ lại ngay.
- **Kiểm chứng**: `tests/contractRatePanel.test.mjs` (danh sách kỳ lãi: ví dụ vay 02/06/2026 6 và 3 tháng, cố định, dòng sắp áp dụng, tắt điều chỉnh, HĐ 100 triệu lãi file 6,69%; `ratePeriods`; dòng Lãi suất theo file; thanh thời hạn: số nhãn, ngày, "?", gộp nhãn khi dày; mã nguồn giấy báo / bản sao / màn hình khách / CSS chỉ từ 900px). Đã chụp thử trên trình duyệt thật ở độ rộng máy tính (1010px) và điện thoại (390px).
- **Việc cần làm**: không cần SQL, không cần deploy; tải lại trang web để lấy bản 1.0.78.

### 10.170 Ô tích "Không tính quá hạn": mọi tài khoản quản trị (kể cả nhân viên) dùng được (CẦN deploy lại `create-account` — KHÔNG cần SQL; web 1.0.81)

- **Yêu cầu của chủ quỹ**: tất cả user đều bấm được ô tích "Không tính quá hạn" (trước đây chỉ quản trị viên toàn quyền bấm được, nhân viên chỉ thấy ô khi hợp đồng đã tích).
- **Ứng dụng**: `S.canToggleNoOverdue()` (js/state.js) = phiên đăng nhập quản trị (toàn quyền hoặc nhân viên); `noOverdueHtml` (js/views/admin/customers.js) dùng quyền này thay `canEditRates()` (quyền sửa Bảng lãi suất vẫn chỉ toàn quyền). Khách hàng không vào màn hình này nên không có ô tích.
- **Máy chủ** (`create-account`, `save-contract-no-overdue`): hành động được đặt **trước cổng "Quản lý User"** nên nhân viên không cần quyền đó. Toàn quyền: mọi hợp đồng. **Nhân viên: chỉ với khách hàng thuộc thôn / xóm được cấp quyền** (cùng cách kiểm tra phạm vi như gửi Zalo tay); ngoài phạm vi trả 403 "Không tìm thấy hợp đồng hoặc bạn không có quyền với hợp đồng này". Kiểm tra dữ liệu, kiểm tra cột SQL (mục 10.161) giữ nguyên; nhật ký hoạt động ghi đúng tài khoản đã bấm.
- **Không đổi**: ô vẫn chỉ đổi cách tính hiển thị trên ứng dụng (tin Zalo OA và thông báo đẩy vẫn tính như thường); chỉ hiện ở hợp đồng có lãi quá hạn; không cần SQL.
- **Kiểm chứng**: `tests/overdueRateApplied.test.mjs` (chạy thật `create-account`: nhân viên trong phạm vi tích và bỏ tích được, nhật ký ghi `a_staff`; nhân viên ngoài phạm vi 403 và không ghi gì; kiểm tra dữ liệu áp cho cả nhân viên; toàn quyền mọi hợp đồng; kiểm tra mã nguồn quyền mới).
- **Việc cần làm**: deploy lại **`create-account`**; tải lại trang web để lấy bản 1.0.81.
- **Cập nhật bản 1.0.83**: cờ "Không tính quá hạn" **không còn được lưu** (hành động `save-contract-no-overdue` đã bỏ khỏi `create-account`), xem mục 10.171.


### 10.171 Ô tích "Không tính quá hạn" KHÔNG lưu: thoát màn hình hợp đồng là tự bỏ tích (chỉ web, bản 1.0.83 — KHÔNG cần SQL)

- **Yêu cầu của chủ quỹ**: tích "Không tính quá hạn" chỉ để xem; **thoát ra là tự bỏ tích**, không lưu lại.
- **Ứng dụng** (`js/state.js`, `js/views/admin/customers.js`): `S.setContractNoOverdue(contractId, on)` chỉ đặt cờ tạm `contract.noOverdueInterest` **trong bộ nhớ của trang** rồi vẽ lại; **không gọi máy chủ**, không ghi cơ sở dữ liệu. `mapContractRow` luôn đặt cờ `false` khi nạp dữ liệu, nên giá trị đã lưu trước đây ở cột `no_overdue_interest` (mục 10.161) **bị bỏ qua** (cột giữ nguyên, không xóa, không dùng). `openContractView` đếm số màn hình đang mở theo từng hợp đồng (`contractViewsOpen`); khi đóng (nút X, phím Esc, bấm nền) mà không còn màn hình nào của hợp đồng đó thì tự bỏ tích (việc bỏ tích chạy sau khi đóng xong, nên mở lại / chuyển qua lại hợp đồng không làm mất tích giữa chừng). Tải lại trang cũng bỏ tích. Công thức, danh sách, giấy báo và mã QR vẫn theo cờ trong lúc màn hình còn mở (mục 10.161 / 10.170).
- **Máy chủ**: bỏ hành động `save-contract-no-overdue` khỏi `create-account` (còn lại chú thích trong mã). Nên deploy lại cùng đợt với mục 10.172; chưa deploy thì hành động cũ nằm không, ứng dụng không còn gọi tới.
- **Không đổi**: ô vẫn chỉ hiện ở hợp đồng có dòng lãi quá hạn, mọi tài khoản quản trị bấm được (mục 10.170), và vẫn chỉ đổi cách hiển thị trên ứng dụng (tin Zalo OA, thông báo đẩy vẫn tính lãi quá hạn như thường).
- **Kiểm chứng**: `tests/overdueRateApplied.test.mjs` (viết lại: tích / bỏ tích không gọi máy chủ, cờ bị bỏ qua khi nạp, đóng màn hình tự bỏ tích, mở hai màn hình cùng hợp đồng chỉ bỏ khi đóng hết, máy chủ không còn hành động cũ). Chạy thử trên trình duyệt thật: hợp đồng 525/25 chưa tích → tổng lãi 1.716.000 ₫; tích → 19 ngày quá hạn tính 10,95% và tổng lãi 1.653.000 ₫; đóng bằng nút X hoặc Esc → cờ về `false`; mở lại ô chưa tích; khi tích chỉ có yêu cầu ghi nhật ký xem hợp đồng, không có yêu cầu lưu.

### 10.172 Hợp đồng có phân kỳ trả nợ ĐẾN KỲ: gửi Zalo OA mẫu Gần đến hạn, "Gốc phải trả" = số tiền đến hạn của kỳ (CẦN deploy lại CẢ HAI `create-account` và `send-due-reminders` — KHÔNG cần SQL; web 1.0.83)

- **Yêu cầu của chủ quỹ**: "Đối với khách hàng đến kỳ trả nợ thì cũng gửi OA theo mẫu Gần đến hạn luôn. Số gốc phải trả là số tiền đến hạn."
- **Hiểu và làm** (phân kỳ trả nợ: mục 10.44, 10.163; `nextInstallmentInfo`): với hợp đồng có từ 2 dòng phân kỳ, **đúng ngày đến hạn của kỳ gốc kế tiếp chưa trả đủ** (còn 0 ngày) và còn số tiền đến hạn > 0, `send-due-reminders` (`handleContract`) gọi thêm một lần gửi tự động `autoZalo(ct, 'zalo_ky_tra_no')`. Tin dùng **mẫu Gần đến hạn** (đã tự được chọn vì còn 0 ngày ≤ ngưỡng): **Gốc phải trả** = số tiền đến hạn của kỳ (đã trả một phần thì là phần còn lại của kỳ; kỳ cuối lấy đúng dư nợ gốc còn lại), **Lãi phải trả** = lãi đến ngày gửi, **Tổng** = gốc + lãi (nút chuyển khoản theo Tổng), **Ngày đến hạn** = ngày của kỳ, **Thời gian còn lại** = 0 ngày.
- **Điều kiện gửi** (cố ý chặt, em đặt mặc định này): chỉ hợp đồng **đã nằm trong danh sách "Gửi tự động" của Zalo OA** (cùng điều kiện với Báo lãi tự động); **một hợp đồng tối đa một tin tự động mỗi ngày** — hôm nay đã gửi Báo lãi hàng tháng, Gửi theo ngày hoặc Gần đến hạn rồi thì không gửi thêm (`attemptedAutoZaloToday`), không gửi lại trong cùng ngày khi chạy lại; tin gửi tay thành công trong 5 ngày gần nhất vẫn chặn tin tự động như mọi tin tự động; thiếu mẫu Gần đến hạn thì ghi lại "Chưa chọn mẫu tin Zalo …" như các tin khác. Hợp đồng không phân kỳ không có gì mới (vẫn theo ngưỡng ngày đến hạn như trước). Kỳ sắp tới nhưng chưa đến ngày thì không có tin riêng: Báo lãi hàng tháng / Gửi theo ngày vẫn tự chuyển sang mẫu Gần đến hạn khi còn trong ngưỡng, như trước.
- **Nội dung chuyển khoản**: `zaloPayVerb` (khối `zalo-core`, 3 bản giống hệt) có thêm tham số `partial` (số gốc của tin nhỏ hơn dư nợ, tức đang trả một kỳ): ghi `TRA GOC VA LAI HDTD …` thay vì `TAT TOAN HDTD …` để khách không hiểu nhầm là tất toán. Kỳ cuối bằng toàn bộ dư nợ vẫn ghi `TAT TOAN`. Dùng chung cho gửi tự động và **gửi tay** (`create-account`), nên tin tay và tin tự động giống nhau.
- **Ghi nhận**: `notification_log` ghi `zalo_ky_tra_no` (để không gửi lặp trong ngày); Lịch sử OA hiện nhãn **Gần đến hạn** như mọi tin dùng mẫu này.
- **Kiểm chứng**: `tests/installmentOa.test.mjs` (mới, chạy thật `send-due-reminders` và `create-account` bằng mô phỏng): đến kỳ hôm nay → gửi mẫu Gần đến hạn với Gốc 40.000.000, 0 ngày, `TRA GOC VA LAI`, nhật ký `zalo_ky_tra_no`, chạy lại không gửi lặp; lệch ±1 ngày hoặc hợp đồng không trong danh sách tự động → không gửi; trùng ngày Báo lãi hàng tháng → chỉ một tin; kỳ đã trả đủ không gửi, kỳ trả thiếu gửi phần còn lại 25.000.000; kỳ cuối bằng dư nợ ghi `TAT TOAN`; hợp đồng thường không đổi; gửi tay ra đúng nội dung chuyển khoản. Kiểm tra đảo: gỡ phần kích hoạt hoặc tham số `partial` thì 5 trong 7 bài báo lỗi.
- **Việc cần làm**: deploy lại **cả hai** `create-account` và `send-due-reminders` (không cần SQL); tải lại trang để lấy bản 1.0.83. Muốn đổi cách hiểu (báo trước vài ngày, gửi cả hợp đồng chưa trong danh sách tự động, hợp đồng thường đến hạn một lần) thì báo em.


### 10.173 Danh sách "Nhắc việc đến hạn" (ngoài trang chủ) cũng hiện nhãn "Zalo OA · kèm gốc" (chỉ web, bản 1.0.84 — KHÔNG cần SQL, KHÔNG cần deploy Edge Function)

- **Yêu cầu của chủ quỹ**: ghi chú Thu gốc hàng tháng đã chọn "Gửi Zalo OA kèm số gốc cần thu" thì **ngoài** danh sách Nhắc việc đến hạn (bấm số đỏ ở Tổng quan) cũng phải thể hiện, không chỉ trong thẻ ghi chú của từng khách.
- **Cách làm** (`js/views/admin/customerNotes.js`): hàm dùng chung `oaChipHtml(note)` trả nhãn `.nt-chip.oa` "Zalo OA · kèm gốc" khi `note.oaPrincipal` và `noteOaEligible(note)` (Hàng tháng + gắn một hợp đồng + có số tiền cần thu, mục 10.158). Thẻ ghi chú (`chipsHtml`) và dòng trong danh sách Nhắc việc đến hạn (`dueRowHtml`) cùng gọi hàm này nên cùng một nhãn, cùng điều kiện (trước đây thẻ ghi chú tự kiểm tra tại chỗ). Trong danh sách, nhãn nằm sau nhãn "HĐ …" và "Hàng tháng · ngày N" (điện thoại xếp dọc như các nhãn khác); số "Cần thu" bên phải không đổi. Ghi chú chưa tích, hoặc không còn hợp lệ (đã đổi kiểu, bỏ hợp đồng, bỏ số tiền) thì không có nhãn.
- **Kiểm chứng**: `tests/noteOaWeb.test.mjs` (chạy mã thật `dueRowHtml`: đã tích → có nhãn nằm trong hàng nhãn cùng HĐ và kiểu lặp, số tiền vẫn ở bên phải; chưa tích, kiểu khác, không hợp đồng, không số tiền → không có; thẻ ghi chú và danh sách ra cùng một nhãn; kiểm tra đảo: gỡ nhãn khỏi dòng danh sách thì bài báo lỗi). Chạy thử trên trình duyệt thật (điện thoại 450 px, máy tính 1.100 px): ghi chú 466/26 đã tích hiện nhãn, ghi chú 470/26 chưa tích không có, không tràn ngang, không lỗi.
- **Việc cần làm**: chỉ cần tải lại trang web để lấy bản 1.0.84 (không SQL, không deploy).


### 10.174 Gửi tay Zalo OA lúc 0h–7h sáng giờ Việt Nam: mọi ngày tính theo NGÀY VIỆT NAM (CẦN deploy lại `create-account` — KHÔNG cần SQL; web không đổi)

- **Hiện tượng (chủ quỹ báo)**: gửi tay Báo thu gốc hàng tháng lúc **06:43 ngày 10/12/2026** nhưng tin ghi **Ngày đến hạn 09/12/2026**, Thời gian còn lại 0 ngày, Kỳ tính lãi `26/10/26 – 09/12/26 (44 ngày)`, Số tiền lãi 1.320.000 ₫ — tất cả dừng ở ngày 09 (đúng phải là ngày 10/12: 45 ngày, lãi 1.350.000 ₫ với dư nợ 100 triệu, lãi 10,95%).
- **Nguyên nhân**: Edge Function chạy theo **giờ UTC**; Việt Nam là UTC+7 nên từ **0h đến 7h sáng** giờ Việt Nam, "ngày hôm nay" của máy chủ vẫn là ngày hôm trước (06:43 ngày 10/12 giờ Việt Nam = 23:43 ngày 09/12 UTC). Hàm gửi tay (`create-account`, `send-zalo-manual` / `send-zalo-manual-asof`) lấy hôm nay từ đồng hồ máy chủ nên lùi một ngày ở **mọi** thứ: ngày tính lãi mặc định, ngày đến hạn và thời gian còn lại (tin theo ghi chú), kỳ tính lãi, số tiền lãi, số ngày đến hạn dùng để chọn mẫu (Báo lãi / Gần đến hạn / Quá hạn), kỳ phân kỳ gần nhất, ngày in trên tin, giới hạn 5 ngày giữa hai lần gửi. Gửi lúc 7h sáng trở đi không bị.
- **Gửi tự động không bị**: `send-due-reminders` chỉ chạy trong khung **8h00–8h15 giờ Việt Nam** (1h00–1h15 UTC), lúc đó ngày UTC trùng ngày Việt Nam; chỉ khi ép chạy (`force=1`) ngoài giờ mới lệch, nên không đổi.
- **Cách sửa** (`supabase/functions/create-account/index.ts`): hàm `vnToday(at)` (UTC+7, Việt Nam không đổi giờ mùa hè) trả 0h của **ngày Việt Nam** của thời điểm `at`, dạng `Date` theo giờ máy chủ để dùng chung các hàm tính ngày hiện có (không phụ thuộc múi giờ của máy chủ). Khối gửi tay đặt `const today = vnToday(now)` và dùng `today` cho mọi chỗ cần "hôm nay": ngày tính lãi (`asOfIso`), số ngày đến hạn (`zaloDaysToDue`), kỳ phân kỳ (`nextInstallmentInfoZalo`), ngày đến hạn / ngày kế hoạch của tin theo ghi chú (`toLocalISODateZalo(today)`, không còn `now.toISOString()`), thời gian còn lại; giới hạn 5 ngày so **ngày Việt Nam** của lần gửi gần nhất với hôm nay Việt Nam. `formatDateVNZalo`: chuỗi chỉ có ngày (`YYYY-MM-DD`) định dạng thẳng không qua múi giờ; chuỗi có giờ (một thời điểm, vd. giờ gửi trong thông báo "đã gửi gần nhất vào ngày …") được đổi sang ngày Việt Nam. Ngày chủ quỹ chọn khi chỉnh "ngày tính lãi" giữ nguyên.
- **Chưa đổi (cố ý)**: tính sổ — dự phòng (`get-management-provision`) và chốt tháng (`capture-monthly-snapshot`) vẫn dùng đồng hồ máy chủ; đây là số kế toán không gửi cho khách và chốt tháng chạy theo lịch riêng (mục chốt tháng dùng giờ Việt Nam rõ ràng ở `send-due-reminders`), đổi sẽ làm số liệu tự dịch nên chờ chủ quỹ yêu cầu. Web luôn tính theo ngày của máy đang dùng (giờ Việt Nam) nên không đổi.
- **Kiểm chứng**: `tests/noteOaPrincipal.test.mjs` (chạy thật `create-account` với đồng hồ giả): gửi lúc 06:43 giờ Việt Nam (23:43 UTC) ra đúng ngày đến hạn 10/12, còn 0 ngày, Kỳ tính lãi `09/11/2026 – 10/12/2026 (31 ngày)`, lãi đến 10/12 và **giống hệt** gửi lúc 8h sáng cùng ngày; ranh giới 6h59 / 0h00 giờ Việt Nam; chỉnh ngày tính lãi sang 12/12 lúc 6h43 → còn 2 ngày (trước khi sửa ra 3); hợp đồng thường (không ghi chú) đếm số ngày đến hạn đúng ngưỡng 15 ngày và chọn đúng mẫu Gần đến hạn; giới hạn 5 ngày và ngày ghi trong thông báo theo ngày Việt Nam; kiểm tra mã nguồn khối gửi tay không còn tính ngày từ đồng hồ máy chủ. Kiểm tra đảo: trả về cách cũ thì 4 bài mới báo lỗi.
- **Việc cần làm**: deploy lại **`create-account`** (không cần SQL, không cần deploy `send-due-reminders`, không cần tải lại web). Tin đã gửi lúc 06:43 ngày 10/12 giữ nguyên (thiếu 1 ngày lãi so với đúng); tin gửi từ sau khi deploy sẽ đúng ngày.


### 10.175 Mọi phép tính ngày theo GIỜ VIỆT NAM (UTC+7) — hai Edge Function và web (CẦN deploy lại CẢ HAI `create-account` và `send-due-reminders` — KHÔNG cần SQL; web 1.0.85)

- **Yêu cầu của chủ quỹ**: sau lỗi gửi tay lúc 06:43 ra ngày hôm trước (mục 10.174), "hãy lấy theo múi Việt Nam tất cả".
- **Nguyên tắc**: ngày dùng để tính (hôm nay, quá hạn, kỳ tính lãi, tháng chốt…) và mốc đầu ngày luôn là **ngày Việt Nam**, không phụ thuộc giờ UTC của máy chủ hay múi giờ của máy đang mở web. Các thời điểm ghi vào cơ sở dữ liệu (`sent_at`, `created_at`, khóa chạy…) vẫn là thời điểm thật.
- **`create-account`** (đã có `vnToday` từ mục 10.174), nay áp thêm cho: **dự phòng quản lý** (`get-management-provision`, số ngày quá hạn để chia nhóm nợ), **chốt số liệu Tổng quan** (`capture-monthly-snapshot`: tháng chốt `year_month` và `snapshot_date`; chốt lúc 3h sáng ngày 01/12 giờ Việt Nam ra tháng 2026-12, trước đây ra 2026-11), lãi theo kỳ điều chỉnh khi đặt lãi trước mốc (`rateIso(vnToday(...))`), mốc "hôm nay" khi nhập file, ngày vay mặc định khi file không có ngày.
- **`send-due-reminders`**: thêm `vnToday(at)` (0h ngày Việt Nam dạng Date) và `vnDayStart(at)` (thời điểm 0h ngày Việt Nam). `runPass` đặt `const today = vnToday(now)` và dùng cho mọi chỗ cần ngày: trạng thái hợp đồng, ngày báo lãi hàng tháng / ngày cụ thể, số ngày lãi, kỳ phân kỳ, số ngày đến hạn, chọn mẫu, ngày kế hoạch và ngày đến hạn của tin theo ghi chú. Ba mốc "đầu ngày" dùng để chống gửi trùng (`dayAlreadyDone`, `attemptedAutoZaloToday`, `logZaloNote`) là 0h ngày Việt Nam; chống gửi lặp theo nhật ký (`shouldSend`) so **ngày Việt Nam** của lần gửi trước với hôm nay. `formatDateVN`: chuỗi chỉ có ngày giữ nguyên, thời điểm đổi sang ngày Việt Nam. Khung chạy vẫn 8h00–8h15 giờ Việt Nam; lượt chốt tháng vẫn dùng `previousMonthEndInVietnam`. Thời điểm ghi nhật ký (`sent_at`), khóa chạy, mốc 5 ngày giữa gửi tay và gửi tự động giữ nguyên là thời điểm thật.
- **Web** (`js/lib/vnTime.js`): `vnNow()` trả Date có các trường địa phương (`getDate`, `getHours`…) đúng bằng giờ Việt Nam; `vnWall(thời điểm)` đổi một thời điểm sang giờ Việt Nam để hiển thị. Mọi mặc định "hôm nay" (`asOf = vnNow()` trong `state.js`, các hàm lãi `rateAdjust.js`, `interestDays.js`, `todayIso`, in giấy báo, bảng tính lãi vay…), các chỗ lấy "bây giờ" ở màn hình (Tổng quan, hợp đồng, bảng lãi suất, cân đối, dự phòng) và giờ hiển thị của thời điểm (`formatDateTime`, lịch sử cuộc gọi, lịch sử OA, nhật ký, trò chuyện, "Đã xong" của ghi chú; nhãn "Hôm nay / Hôm qua") đều theo giờ Việt Nam. Máy đang ở giờ Việt Nam thì kết quả y hệt trước; máy ở múi giờ khác (ra nước ngoài, cài sai múi giờ) cũng ra đúng ngày Việt Nam. Ngày "tạo" của ghi chú và dòng "Đã gửi Zalo … gần nhất ngày …" ở màn hình hợp đồng (từ 1.0.88 đổi lời thành "Đã gửi bằng tay ngày …", mục 10.176) cũng đổi thời điểm sang ngày Việt Nam (trước đây cắt chuỗi UTC; bản 1.0.86). Ngày vay mặc định khi tạo hợp đồng trên web không còn lấy ngày UTC (trước đây từ 0h đến 7h sáng ra ngày hôm trước). Dữ liệu chỉ có ngày (`YYYY-MM-DD`) và ngày tự dựng bằng `new Date(năm, tháng, ngày)` giữ nguyên.
- **Kiểm chứng**: `tests/vnTimezone.test.mjs` (chạy thật hai hàm với đồng hồ giả: gửi tự động ép chạy lúc 6h43 giờ Việt Nam đúng ngày 09 và giống hệt chạy lúc 8h; "đã gửi hôm nay" và khoảng cách giữa hai lần gửi theo ngày Việt Nam; chốt tháng tại 3h sáng 01/12, 17:00 UTC và 23h59 ngày 30/11; dự phòng đúng ranh giới nhóm nợ; mã nguồn không còn lấy ngày từ đồng hồ UTC; **kiểm tra đảo**: chạy trên bản hai hàm cũ thì cả 6 bài báo lỗi). Các bài cũ dùng giờ địa phương được chuyển sang giờ Việt Nam (`callHistory`, `contractRatePanel`, `zaloTemplateData`). Cả bộ 615 bài kiểm thử cũng đạt khi chạy với đồng hồ hệ thống giả 06:50 và 00:30 giờ Việt Nam, và trên trình duyệt thật đặt múi giờ Hà Nội, New York và Tokyo (đồng hồ 06:50 ngày 10/12 giờ Việt Nam) thì danh sách Nhắc việc đến hạn đều ghi "Hôm nay", ô "Tính lãi đến" mặc định 10/12/2026 và giờ hiển thị `formatDateTime` là 06:50 10/12/2026 ở cả ba. **Giới hạn còn lại**: chuỗi ngày không kèm giờ (`YYYY-MM-DD`, vd. ngày đến hạn của hợp đồng) vẫn do trình duyệt đọc theo UTC nên ở máy đặt múi giờ phía tây UTC (châu Mỹ) công thức lãi có thể lệch một ngày ở các mốc đó (thử trên New York thấy lệch); máy ở Việt Nam và mọi múi giờ từ UTC trở về phía đông (Tokyo thử đúng) không bị. Chưa xử lý vì cần rà soát toàn bộ chỗ đọc ngày trong web.
- **Việc cần làm**: deploy lại **cả hai** `create-account` và `send-due-reminders` (không cần SQL); tải lại trang web để lấy bản 1.0.85.


### 10.176 Quản trị toàn quyền gửi Zalo OA bằng tay được khi chưa đủ 5 ngày, vẫn hiện cảnh báo đỏ (CẦN deploy lại `create-account` — KHÔNG cần SQL; web 1.0.87, lời cảnh báo và nhật ký chỉnh ở 1.0.88)

- **Yêu cầu của chủ quỹ**: "bỏ giới hạn 5 ngày chỉ riêng với admin, vẫn để dòng cảnh báo đỏ như bình thường nhưng vẫn cho gửi (chỉ riêng user admin)". Hiểu "admin" là tài khoản **quản trị toàn quyền** (vai trò `super`); nhân viên (kể cả nhân viên được cấp quyền Quản lý OA) vẫn bị giới hạn như cũ.
- **Máy chủ** (`create-account`, `send-zalo-manual` và `send-zalo-manual-asof`): khi lần gửi Zalo **thành công** gần nhất của hợp đồng cách chưa đủ 5 ngày (đếm theo ngày Việt Nam, mục 10.174): **nhân viên** nhận lỗi như cũ ("đã gửi Zalo gần nhất vào ngày … — phải đợi đủ 5 ngày mới gửi lại được (còn N ngày nữa)"); **quản trị toàn quyền** vẫn gửi; nhật ký hoạt động ghi như một lần gửi thường (bản 1.0.87 từng ghi thêm "gửi lại khi chưa đủ 5 ngày …", chủ quỹ yêu cầu bỏ nên 1.0.88 không ghi thêm gì).
- **Web** (`js/state.js`, `js/views/admin/customers.js`): `S.canBypassOaCooldown()` (phiên quản trị + vai trò `super`); `manualOaState` trả thêm `blocked = cooldownDaysLeft > 0 && !canBypassOaCooldown()`. Nút "Gửi tin Zalo OA ngay" ở màn hình hợp đồng và nút OA ở danh sách hợp đồng của khách chỉ tắt khi `blocked` (cả lúc mở màn hình lẫn sau khi tải lại lần gửi gần nhất). **Dòng cảnh báo đỏ** hiện với mọi tài khoản và (từ 1.0.88) đổi lời thành "Đã gửi bằng tay ngày dd/mm/yyyy (còn N ngày gửi lại được)" (trước đó "Đã gửi Zalo … gần nhất ngày … — còn N ngày nữa mới gửi lại được (giới hạn 5 ngày/lần)"; tin tự động ghi "Đã gửi tự động ngày …"; đủ 5 ngày thì chỉ còn dòng xám "Đã gửi bằng tay ngày dd/mm/yyyy"); chỉ tooltip nút trong danh sách của quản trị đổi thành "Đã gửi gần đây (còn N ngày trong giới hạn 5 ngày), quản trị vẫn gửi được".
- **Không đổi**: gửi tự động vẫn bỏ qua hợp đồng có tin gửi tay thành công trong 5 ngày gần nhất (quy tắc của hệ thống gửi tự động, không theo tài khoản đang đăng nhập).
- **Kiểm chứng**: `tests/noteOaPrincipal.test.mjs` (chạy thật `create-account`: nhân viên bị chặn với đúng câu cũ, quản trị toàn quyền gửi được cả gửi thường và chọn ngày tính lãi, nhật ký không ghi thêm dòng nào về giới hạn; kiểm tra đảo: trên mã cũ bài báo lỗi), `tests/noteOaWeb.test.mjs` (`canBypassOaCooldown` theo vai trò; `manualOaState` chặn nhân viên, không chặn quản trị mà vẫn còn số ngày để hiện cảnh báo; mã nguồn nút và cảnh báo đỏ).
- **Việc cần làm**: deploy lại **`create-account`** (không cần SQL, không cần deploy `send-due-reminders`); tải lại trang web để lấy bản 1.0.87. Muốn mở cho cả nhân viên có quyền Quản lý OA thì báo em.

### 10.177 Lịch sử OA: nội dung tin đã gửi hiện đúng theo 3 mẫu Zalo đã duyệt (chỉ web, bản 1.0.89 — KHÔNG cần SQL, KHÔNG cần deploy)

Chủ quỹ gửi 3 ảnh mẫu đã duyệt (Gần đến hạn, Quá hạn, Báo lãi); cửa sổ "Nội dung tin đã gửi" (Quản lý OA › Lịch sử gửi) dựng lại tin đúng như mẫu, điền các ô dữ liệu đã lưu trong `template_data`.

- **Chữ cố định, thứ tự dòng, dấu câu** nằm trong bảng `TEMPLATES` của `js/lib/zaloMessageView.js`. Báo lãi: tiền ghi "… đ". Gần đến hạn: mọi dòng tiền ghi "… đ.". Quá hạn: "Dư nợ gốc … đ", các dòng tiền còn lại "… đ.". Nút: Báo lãi và Quá hạn là "Thanh toán ngay" + "Liên hệ"; Gần đến hạn là "Thanh toán ngay" + "Liên hệ OA".
- **Khung chuyển khoản**: Báo lãi có mã QR, số tiền không kèm "đ", ngân hàng in đậm. Gần đến hạn và Quá hạn là khung một dòng, số tiền kèm "đ", dòng "Tài khoản: … - …" và biểu tượng phiếu, không có QR.
- **Ngân hàng** (`ZALO_BANK`: COOPBANK, 5200000000825012, QUỸ TÍN DỤNG NHÂN DÂN BÌNH NGUYÊN) là chữ cố định của mẫu Zalo, không lấy từ Cấu hình. Mã QR của Báo lãi do web dựng lại tại máy từ ngân hàng, số tiền và nội dung chuyển khoản của tin (Zalo tự dựng QR của họ, hai mã có thể khác kiểu chấm).
- **Dữ liệu**: ô trống thì bỏ dòng; thiếu tên khách hoặc số hợp đồng ghi "—"; số tiền có hay không có dấu chấm đều hiện đúng; mọi chữ đều được escape. "Nội dung chuyển khoản" của tin hiện thành dòng chú thích dưới thẻ vì mẫu không hiện dòng này.
- **Đầu mẫu**: `icons/logo-zns-header.png` cắt từ ảnh mẫu chủ quỹ gửi nên hơi mờ; có file ảnh gốc thì thay đúng tên này là nét hơn.
- **Không đổi**: tin mẫu "Đến hạn" cũ và tin cũ chưa lưu nội dung giữ thẻ chung như trước.
- **Kiểm chứng**: `tests/zaloMessageView.test.mjs` thêm 8 bài (chữ cố định từng mẫu, dấu câu, khung và QR, escape, nối vào `zaloOA.js`; kiểm tra đảo: tắt thẻ mẫu thì bài báo lỗi), chụp thật bằng trình duyệt ở 1180px và 390px, không tràn ngang.
- **Việc cần làm**: tải lại trang web để lấy bản 1.0.89.

### 10.178 Thẻ nội dung tin trong Lịch sử OA gọn hơn (chỉ web, bản 1.0.90 — KHÔNG cần SQL, KHÔNG cần deploy)

Chủ quỹ báo thẻ ở mục 10.177 còn to. Thu nhỏ để vừa cửa sổ, vẫn đúng chữ cố định và thứ tự dòng của mẫu.

- **Thẻ**: rộng 296px (trước 340px), chữ 12px (trước 13.5px), khoảng cách dòng, khung chuyển khoản, mã QR và nút nhỏ lại. Với HĐ 466/26 mẫu: Gần đến hạn cao 594px (trước 786px), Quá hạn 664px (trước 876px), Báo lãi 502px (trước 661px).
- **Khung xám ôm sát thẻ** (`.zm-phone.is-tpl`) thay vì trải hết chiều ngang cửa sổ; cửa sổ "Nội dung tin đã gửi" hẹp lại 400px trên máy tính (trước 480px), điện thoại giữ nguyên toàn chiều ngang.
- **Hành vi giữ nguyên**: bấm một dòng trong Lịch sử gửi vẫn mở cửa sổ nội dung tin (có nút Xem hợp đồng). Chủ quỹ đã chọn không làm phần rê chuột hiện lịch sử.
- **Kiểm chứng**: chụp thật cửa sổ bằng trình duyệt ở 1366×768 và 390×844, không tràn ngang; `tests/zaloMessageView.test.mjs` kiểm tra lớp `is-tpl` và các luật CSS.
- **Việc cần làm**: tải lại trang web để lấy bản 1.0.90.

### 10.179 Mẫu Báo lãi mới (ô số cho Số dư nợ gốc, ô 200 ký tự cho Lãi suất / Kỳ tính lãi): Lãi suất ghi ngày đổi lãi (CẦN deploy lại CẢ HAI `create-account` và `send-due-reminders` — KHÔNG cần SQL, bản web 1.0.91)

Chủ quỹ đã tạo lại mẫu Báo lãi: **Số dư nợ gốc** loại số (như các mẫu khác), **Lãi suất** và **Kỳ tính lãi** loại Tên sản phẩm / Thương hiệu 200 ký tự. Khi lãi đổi trong kỳ thì Lãi suất ghi thêm ngày áp mức mới, ví dụ `10.83% → 10.95%/năm (từ 13/08/2026)`.

- **Lãi suất có ngày đổi lãi**: sau mỗi mức mới có "(từ dd/mm/yyyy)" là ngày đầu tiên áp mức đó, tức hôm sau mốc điều chỉnh (khớp danh sách kỳ lãi trong hợp đồng: mốc 12/08 thì mức mới từ 13/08). Nhiều lần đổi thì ghi từng mức kèm ngày của nó: `10.83% → 10.95% (từ 21/05/2026) → 16.425%/năm (từ 21/11/2026)` (mức quá hạn 150% tính từ hôm sau ngày đến hạn). Chỉ một mức thì không ghi ngày. Hai đoạn liền cùng mức được gộp một. Thiếu ngày hợp lệ thì ghi như cũ, không báo lỗi. Lõi chung: `zaloRateText(segments, rateNow, paidUntilIso)` trong khối zalo-core (3 bản giống hệt: 2 Edge Function và `js/lib/zaloTemplateData.js`).
- **Kỳ tính lãi mẫu Báo lãi tới 200 ký tự** (`ZALO_PERIOD_MAX_INTEREST`): đủ cách tính cho hợp đồng đổi lãi nhiều lần. Mẫu Gần đến hạn / Quá hạn (kể cả tin Gần đến hạn kèm ghi chú thu gốc) giữ 100 ký tự (`ZALO_PERIOD_MAX`), vì chủ quỹ chỉ nâng ô của mẫu Báo lãi. Quá giới hạn thì chỉ ghi ngày đầu, ngày cuối và số ngày như trước.
- **Rút gọn khi Zalo báo quá dài** (ô cũ ngắn hơn): ô Lãi suất bỏ phần "(từ …)" rồi chỉ ghi mức đang tính; ô Kỳ tính lãi như trước (bỏ cách tính, năm 2 số, chỉ số ngày). Bậc không đổi được gì thì bỏ qua, nên chuỗi không có ngày nhảy thẳng tới bậc chỉ giữ mức đang tính.
- **Số dư nợ gốc chữ số thuần cho mọi mẫu**: mẫu Báo lãi mới dùng ô số nên hệ thống không còn gửi sẵn `3.000.000` (mục 10.164): `ZALO_DOTTED_KINDS` rỗng. Cơ chế vẫn còn trong lõi (tắt), muốn bật lại thì thêm tên mẫu vào danh sách đó. Lịch sử OA vẫn hiện `3.000.000 đ` cho cả tin cũ gửi dạng chấm lẫn tin mới.
- **Gợi ý trong Cấu hình OA** (`ZALO_TEMPLATE_PARAMS`) viết lại cho 3 ô này.
- **Kiểm chứng**: `tests/zaloTemplateData.test.mjs` (bài mới: ngày đổi lãi từng trường hợp kể cả qua năm và ngày sai; giới hạn 200 so với 100 chạy thật qua gửi tự động với đổi lãi hằng tháng 6 mức; ô Lãi suất 30 ký tự rút bỏ ngày rồi gửi lại; số dư gốc chữ số thuần một lần cho cả 3 mẫu, gửi tự động và gửi tay; các bài cũ cập nhật). Kiểm tra đảo: bật lại dấu chấm, bỏ giới hạn 200, bỏ ngày đổi lãi thì 14 bài báo lỗi.
- **Việc cần làm**: deploy lại **cả hai** `create-account` và `send-due-reminders` (không cần SQL); dán Template ID mẫu Báo lãi mới vào Cấu hình OA nếu chưa dán; tải lại trang web để lấy bản 1.0.91. Tin Báo lãi đã gửi trước đó giữ nguyên.

### 10.180 Tài khoản không toàn quyền xem được danh sách các kỳ lãi suất của hợp đồng — chỉ xem (chỉ web, bản 1.0.92 — KHÔNG cần SQL, KHÔNG cần deploy)

Trước đây dòng "Lãi suất" trong chi tiết hợp đồng chỉ bấm mở được với quản trị toàn quyền (`S.canEditRates()`), nhân viên không xem được các kỳ lãi. Chủ quỹ muốn mọi tài khoản xem được (nhất là trên điện thoại, nơi thanh thời hạn có lãi từng đoạn không hiện), nhưng không đổi được.

- **Mọi tài khoản quản trị** (`S.canViewRatePeriods()`: vai trò admin, kể cả nhân viên) bấm dòng "Lãi suất" (khi có nhãn điều chỉnh) thì mở bảng **chỉ xem**: tiêu đề "Điều chỉnh lãi suất" kèm nhãn "Chỉ xem", rồi danh sách "Các kỳ lãi suất · cố định 12 tháng, sau đó mỗi 6 tháng" với từng kỳ `22/12/2025 – 22/12/2026: 6.69%`. Kỳ chưa tới mốc ghi `?` kèm một dòng giải thích dấu ?; kỳ đang chạy in đậm. Không có công tắc, nút chọn tháng, Hủy / Lưu, cũng không có ô "Lần tới / Mức mới".
- **Cùng một hàm dựng danh sách** (`periodListHtml` trong `js/views/admin/contractRate.js`) với bảng chỉnh của toàn quyền, nên hai bên luôn cùng số liệu. Hợp đồng đã tắt điều chỉnh: bảng chỉ xem ghi "Hợp đồng này giữ lãi suất trong file, không tự điều chỉnh".
- **Quyền**: giao diện chỉ xem (`draft.readOnly`: bấm hay đổi trong bảng không làm gì, không gọi lưu). Máy chủ `save-contract-rate` vẫn chỉ cho toàn quyền (403), thẻ Bảng lãi suất trong Cài đặt vẫn chỉ toàn quyền. Dữ liệu Bảng lãi suất vốn đã tải cho mọi tài khoản đăng nhập (chính sách "signed in read rate table") nên không cần SQL. Khách hàng đăng nhập bằng tài khoản khách không thấy bảng này.
- **Kiểm chứng**: `tests/contractRatePanel.test.mjs` thêm 4 bài (danh sách đúng ví dụ HĐ vay 22/12/2025 cố định 12 tháng rồi mỗi 6 tháng; không có điều khiển nào; dòng Lãi suất bấm được theo vai trò; mã nguồn và máy chủ); chạy thật mô-đun trong trình duyệt ở 390px và 900px với tài khoản nhân viên và toàn quyền (nhân viên: 0 điều khiển, bấm trong bảng không lưu; toàn quyền không đổi).
- **Việc cần làm**: tải lại trang web để lấy bản 1.0.92.

### 10.181 Rà soát bảo mật: SQL injection, XSS, mật khẩu băm, giới hạn đăng nhập, CSP (web 1.0.93 + SQL + 2 Edge Function)

Chủ quỹ nhờ kiểm tra "có bị SQL injection hay hacker đột nhập bằng cách khác không". Đã đọc toàn bộ mã web, 2 Edge Function, SQL, policy RLS, lịch sử git. **Chưa thử trên Supabase thật và chưa thuê kiểm thử xâm nhập (penetration test)**; kết luận dưới đây dựa trên đọc mã và kiểm thử mô phỏng.

**SQL injection: không có.** Không có câu SQL nối chuỗi ở web hay Edge Function: mọi truy vấn qua bộ dựng của supabase-js (tham số hóa), chỉ có `.ilike('username', escapeLike(...))`, không có `.or()`/`.filter()` ghép chuỗi từ dữ liệu nhập. Hàm RPC duy nhất `apply_contract_supplement` là `security definer`, `set search_path = ''`, không có SQL động, đã `revoke` hết và chỉ cấp cho `service_role`.

**Bí mật không nằm trong mã**: trong cây mã chỉ có khóa `anon` công khai; 375 commit không có khóa riêng, `CUSTOM_JWT_SECRET`, `ZALO_SECRET_KEY`, `VAPID_PRIVATE_KEY`, `CRON_SECRET`. Token Zalo nằm trong bảng `zalo_oa_tokens` (bật RLS, không có policy nên chỉ `service_role` đọc được).

**Các lỗi đã xác nhận và đã vá**

| Mức | Lỗi | Cách vá |
|---|---|---|
| Nghiêm trọng | Policy `admins` cho **mọi nhân viên** đọc `salt` và `hash` của **mọi** tài khoản; web `select('*')` rồi lưu cả vào localStorage | SQL `20261212_security_hardening.sql`: thêm cột `has_password`, chỉ cấp quyền đọc các cột không phải `salt`/`hash` cho `authenticated`; web chỉ chọn cột công khai (`CUSTOMER_COLUMNS`, `ADMIN_COLUMNS`), bỏ `salt`/`hash` khi lưu và dọn bản đã lưu (`migrateState`); `create-account` không trả `salt`/`hash` (`publicRow`) |
| Cao | XSS lưu trữ: khách tự ghi vào `requests` (id, ghi chú, mục đích) rồi hiện ở màn hình nhân viên bằng `innerHTML`; tên, số điện thoại, tên đăng nhập, mã hợp đồng ở nhiều màn hình chưa mã hóa ký tự | Bọc `escapeHtml` / `encodeURIComponent` ở `support`, `requestForm`, `customers`, `overview`, `zaloOA`, `staff`, `account`, `contractDetail`, `shell`, `login`, `ui`, `customerNotes`; bài kiểm thử quét mã để chặn tái phát |
| Cao | Mật khẩu băm SHA-256 một vòng, muối 8 byte | PBKDF2-SHA256 600.000 vòng, muối ngẫu nhiên 16 byte, ghi `pbkdf2$<vòng>$<băm>`; băm kiểu cũ vẫn đăng nhập được và **tự nâng cấp** ở lần đăng nhập đúng kế tiếp |
| Trung bình | Đăng nhập báo "không tìm thấy tài khoản" (dò được CCCD nào có tài khoản), mỗi lần quét cả bảng khách, không giới hạn theo IP | Mọi trường hợp lỗi báo cùng một câu và tốn thời gian như nhau; tra theo CCCD trước, chỉ quét `id, phone` khi nhập 8–12 chữ số; giới hạn 100 lần đăng nhập/10 phút và 10 lần quên mật khẩu/giờ cho mỗi IP (trả 429); khóa tài khoản 5 lần sai/15 phút giữ nguyên |
| Trung bình | `send-due-reminders` ai cũng gọi được khi chưa đặt `CRON_SECRET`, và `force=1` ép chạy ngoài khung 8h00–8h15 | So sánh `CRON_SECRET` theo thời gian không đổi; chưa đặt secret thì `force=1` bị bỏ qua (và ghi cảnh báo trong nhật ký hàm) |
| Trung bình | `save-push-subscription` nhận địa chỉ bất kỳ (hàm sẽ gọi tới đó khi gửi thông báo đẩy) | Chỉ nhận https tới tên miền công khai, không IP, không cổng, không tên nội bộ, tối đa 800 ký tự |
| Trung bình | Mật khẩu chỉ cần 6 ký tự; mật khẩu do quản trị đặt không kiểm tra | Tối thiểu 8 ký tự ở mọi đường đặt mật khẩu (web và máy chủ) |
| Trung bình | Không có CSP; mã trong cửa sổ in dùng `onclick`/`onerror` | Thẻ CSP trong `index.html` (xem dưới); nút In và ẩn logo lỗi gắn từ cửa sổ gốc (`js/lib/printPage.js`) |
| Thấp | Quyền ghi quá rộng (chat và yêu cầu cập nhật mọi cột; `push_subscriptions` cho ghi trực tiếp) | SQL thu hẹp: chỉ cập nhật `chat_messages.read_at`, `requests.status` và `requests.read_at`; bỏ quyền ghi trực tiếp vào `admins`, `customers`, `push_subscriptions` (web chỉ ghi qua Edge Function) |

**CSP** (`<meta http-equiv="Content-Security-Policy">` đầu `index.html`): `script-src 'self' https://esm.sh` và mã băm sha256 của đúng một script nội dòng là importmap; không `unsafe-inline`, không `unsafe-eval`; `object-src 'none'`; `base-uri 'self'`; `form-action 'self'`; `connect-src` chỉ gồm chính app, project Supabase (https và wss), `img.vietqr.io` (app tải ảnh mã QR bằng `fetch`) và `esm.sh`; `img-src` thêm `data:`, `blob:`, `img.vietqr.io`; `style-src` giữ `unsafe-inline` vì giao diện dùng nhiều `style="…"`. Tác dụng: dù còn sót một chỗ chèn HTML, mã script do kẻ xấu chèn (thuộc tính `onerror`, liên kết `javascript:`, thẻ script) không chạy được và dữ liệu không gửi ra máy chủ lạ được. **Đổi importmap thì phải tính lại mã băm** (`tests/security.test.mjs` kiểm); thêm địa chỉ ngoài vào mã thì phải thêm vào CSP (bài kiểm thử "mọi địa chỉ ngoài trong mã đều nằm trong CSP" báo).

**Chưa làm, quyết định của chủ quỹ hoặc cần thêm công việc**
- **Phiên đăng nhập không hết hạn**: JWT tự ký không có `exp` (quyết định 5g: giữ đăng nhập mãi). Máy bị mất vẫn dùng được cho đến khi bấm "Buộc đăng xuất" (`force_logout_at`). Khuyến nghị đặt hạn khoảng 90 ngày kèm gia hạn khi dùng; cần đổi cả web lẫn Edge Function nên chưa làm.
- **Thư viện Supabase tải từ `esm.sh` bản `@2` không ghim**: nếu esm.sh hoặc gói `@supabase/supabase-js` bị xâm phạm thì mã độc chạy trong app. CSP chỉ hạn chế đích gửi dữ liệu. Cách chắc nhất là tải bản đã ghim về lưu trong repo (vendor) rồi bỏ `esm.sh` khỏi CSP. Phiên làm việc này không truy cập được `esm.sh` và npm nên chưa chọn và thử được một phiên bản cụ thể; ghim sai phiên bản có thể làm app không mở được.
- **Khóa tài khoản theo tên**: ai biết CCCD của khách có thể cố tình nhập sai 5 lần để khóa khách đó 15 phút. Giữ nguyên vì cần để chống dò mật khẩu.
- `requests` cho **mọi** quản trị cập nhật (không theo phạm vi thôn/xóm) và `orgs` đọc công khai: hiện không có dữ liệu bí mật nên chưa sửa; **không bao giờ lưu bí mật vào `orgs`**.
- Chưa có xác thực 2 lớp (2FA) cho quản trị.

**Thứ tự triển khai (quan trọng)**
1. Web bản 1.0.93 lên GitHub Pages (tự động khi đẩy lên `main`); đợi vài phút rồi tải lại trang.
2. Deploy lại **cả hai** Edge Function `create-account` và `send-due-reminders`.
3. Chạy `supabase/migrations/20261212_security_hardening.sql` trong SQL Editor **sau khi** bước 1 xong (web cũ dùng `select *` sẽ báo thiếu quyền). Trước khi chạy SQL, web mới vẫn chạy bình thường: khi chưa có cột `has_password` nó tạm đọc `salt`/`hash` để biết ai đã có tài khoản rồi bỏ đi trước khi lưu. Hoàn tác (nếu có sự cố) nằm ở cuối file SQL.
4. Đặt secret `CRON_SECRET` trong Supabase (Edge Functions › Secrets) và để lịch `pg_cron` gọi `send-due-reminders` kèm header `x-cron-secret` đúng giá trị đó. Chưa đặt thì hàm vẫn chạy như cũ nhưng ai cũng gọi được (bị giới hạn trong khung 8h00–8h15, không ép chạy được). Hướng dẫn cài đặt ban đầu (mục 9.3) đã yêu cầu đặt secret này nên thường đã có sẵn. **Nếu đặt secret mới mà lịch `pg_cron` chưa gửi header `x-cron-secret` đúng giá trị thì hàm trả 401 và tin tự động ngừng**: sửa lịch gửi header trước (gửi header khi chưa có secret không sao), rồi mới đặt secret.
5. Tùy chọn: đặt secret `PASSWORD_PBKDF2_ITERATIONS` nếu muốn đổi số vòng băm (mặc định 600.000; tối thiểu 1.000).

Mật khẩu cũ vẫn dùng được, không ai phải đổi mật khẩu. Ghi chú cho người sửa mã sau: thêm cột mới vào `admins` hoặc `customers` mà web cần đọc thì phải `grant select (<cột>) on public.<bảng> to authenticated;`, và thêm cột đó vào `CUSTOMER_COLUMNS` / `ADMIN_COLUMNS` trong `js/state.js` (bài kiểm thử đối chiếu danh sách cột với lược đồ).

**Kiểm chứng**: `tests/security.test.mjs` (16 bài) chạy thật `create-account` và `send-due-reminders` trong môi trường giả lập, và chạy thử trên Chromium thật màn hình đăng nhập dưới CSP (không có vi phạm; chuỗi `onerror` và `javascript:` chèn vào bị chặn). Thử ngược: trả `create-account`, `send-due-reminders`, `support.js` và `index.html` về bản cũ thì 10 bài báo lỗi.

**Thử file SQL trên Postgres 16 thật** (cơ sở dữ liệu tạm, dựng lại vai trò `anon`/`authenticated`/`service_role` và đúng các policy RLS trong tài liệu này): trước khi chạy, nhân viên đọc được `salt`/`hash` của chủ quỹ; sau khi chạy thì nhân viên và khách đều bị chặn khi đọc `salt`/`hash` hay `select *` từ `admins`/`customers`, các policy có truy vấn con (nhân viên thấy khách theo Thôn/Xóm, xem đăng ký thông báo theo phạm vi) vẫn chạy, `has_password` đúng (mật khẩu rỗng tính là chưa có), cập nhật `requests` chỉ đổi được `status`/`read_at`, `chat_messages` chỉ đổi được `read_at`, ghi trực tiếp vào `admins`/`customers`/`push_subscriptions` bị chặn, `service_role` vẫn đọc được `salt`/`hash`, và chạy lại lần 2 không lỗi. **Chưa thử trên project Supabase của chủ quỹ** (policy thật có thể có thêm chi tiết); nếu sau khi chạy SQL có màn hình báo thiếu quyền, chạy khối hoàn tác cuối file SQL rồi báo lại.

### 10.182 Kiểm tra bảo mật nâng cao: thu hồi phiên, siết quyền, đổi mật khẩu (web 1.0.94 + SQL `20261213_session_revocation.sql` + deploy `create-account`)

Sau 10.181, chủ quỹ nhờ kiểm tra tiếp "hacker còn lấy được dữ liệu hay chiếm quyền được không". Đã dựng lại **toàn bộ lược đồ và 42 policy RLS** từ tài liệu và các migration trên một Postgres 16 tạm (vai trò `anon`/`authenticated`/`service_role` giả lập, hàm `auth.jwt()` đọc claim như Supabase) rồi chạy bảng phân quyền theo từng loại tài khoản. Kết quả đo được **trước khi vá**:

| Phát hiện (đã xác nhận bằng chạy thật) | Mức |
|---|---|
| "Buộc đăng xuất", "Cấp lại mật khẩu", vô hiệu hóa khách **không thu hồi mã đăng nhập đã cấp** (mã không có `exp`). Web chỉ tự đăng xuất trên máy đang mở; mã bị lấy cắp (máy mất, XSS, nhân viên đã nghỉ) vẫn dùng được với cả Edge Function lẫn gọi thẳng PostgREST | Cao |
| Tài khoản nhân viên **đã bị xóa** vẫn đọc được `admins`, `call_log`, `monthly_snapshots` và sửa được trạng thái **mọi** yêu cầu (policy chỉ kiểm tra `app_role = 'admin'`, không kiểm tra tài khoản còn tồn tại) | Trung bình |
| Khách đã **vô hiệu hóa** vẫn đọc hồ sơ của mình và tạo yêu cầu bằng mã cũ | Trung bình |
| `set-own-password` không hỏi mật khẩu hiện tại: có mã đăng nhập là đổi được mật khẩu vĩnh viễn (biến "mượn tạm" thành "chiếm hẳn"); `verify-own-password` dò mật khẩu không giới hạn | Cao |
| Khách chèn yêu cầu với `status` tùy ý và `id` tùy ý (vd. `<img onerror=…>`) qua PostgREST | Thấp |
| Service worker mở địa chỉ bất kỳ trong dữ liệu thông báo | Thấp |

**Đã vá**
- **Thu hồi phiên ở máy chủ** (`sessionRevoked()` trong `create-account`): mọi hành động có kèm mã đăng nhập đều bị từ chối (401) khi tài khoản đã xóa, khách đã vô hiệu hóa (không còn mật khẩu), hoặc `force_logout_at` muộn hơn lúc cấp mã (claim `iat`, dung sai 1 giây; mã cũ không có `iat` chỉ xét tài khoản còn tồn tại). Cấp lại mật khẩu cho khách/nhân viên và vô hiệu hóa khách đặt luôn `force_logout_at` (trừ khi nhân viên tự cấp lại cho chính mình).
- **Thu hồi phiên ở cơ sở dữ liệu** (SQL): hàm `public.session_live()` (security definer) cùng quy tắc trên, gắn **policy restrictive** "session live" vào mọi bảng mà tài khoản đăng nhập truy cập được (`orgs` vẫn đọc công khai cho màn đăng nhập, chỉ việc sửa cần phiên hợp lệ). Policy restrictive được AND với policy cũ nên không mở thêm quyền nào. Mã do Supabase Auth cấp (đăng ký tài khoản GoTrue) không có `app_role` nên cũng bị chặn.
- **Yêu cầu của khách**: khách chỉ tạo được yêu cầu `status = 'moi'`, chưa đọc, mã dạng `yc_…` do web sinh, ghi chú tối đa 4.000 ký tự. **Quyết định của chủ quỹ: ai cũng được hỗ trợ thôn khác**, nên `call_log` (đọc, ghi) và việc cập nhật trạng thái `requests` **không** giới hạn theo thôn/xóm; hai nơi này chỉ nằm sau policy "session live" (tài khoản đã xóa hoặc bị buộc đăng xuất thì không dùng được). Nhân viên xem được khách nào vẫn do danh sách thôn/xóm hoặc quyền "Quản lý User"/"Quản lý Zalo OA" của họ quyết định (policy của bảng `customers`, không đổi).
- **Cột `read_at`**: project thật của chủ quỹ **chưa có** cột `requests.read_at` (bước SQL ở mục 10.24 chưa được chạy), nên bước 4 của `20261212` đã âm thầm bỏ qua phần `requests` và lần chạy đầu của `20261213` báo `column "read_at" does not exist`. File SQL giờ tự thêm `requests.read_at` và `chat_messages.read_at` nếu thiếu (không đổi dữ liệu) rồi mới đặt quyền cập nhật theo cột; khối 3 và 4 (policy tùy chọn) nằm trong `exception when others` nên một bảng khác dự kiến chỉ gây cảnh báo chứ không làm hỏng phần thu hồi phiên. Cuối file có một bảng kết quả: `so_bang_session_live` (số bảng được bảo vệ), `chan_yeu_cau_xau = 1`, `co_cot_read_at = true`. Thử trên Postgres tạm không có cột `read_at`: bản cũ lặp lại đúng lỗi, bản mới chạy xong, chạy lần 2 không lỗi, và khi thiếu bảng `call_log` chỉ cảnh báo.
- **Tự đổi mật khẩu**: `set-own-password` phải kèm `currentPassword` đúng, trừ lần đổi bắt buộc khi tài khoản đang ở trạng thái `must_change_password` (vừa được cấp mật khẩu tạm); `verify-own-password` và `set-own-password` giới hạn 12 lần/15 phút cho mỗi tài khoản. Web gửi mật khẩu hiện tại ở màn "Đổi mật khẩu".
- **Web tự đăng xuất khi phiên bị thu hồi**: vòng kiểm tra `checkForceLogout` coi "không còn đọc được dòng của chính mình" (không phải lỗi mạng) là phiên đã bị thu hồi và đăng xuất sau hai lần liên tiếp; nếu không thì người bị buộc đăng xuất sẽ chỉ thấy màn hình trống.
- Service worker chỉ mở địa chỉ cùng nguồn khi bấm thông báo.

**Đo sau khi vá (cùng bảng phân quyền)**: mã bị buộc đăng xuất, tài khoản đã xóa, khách đã vô hiệu hóa và người đăng ký Supabase Auth đều đọc được 0 dòng ở mọi bảng; đăng nhập lại sau khi bị buộc đăng xuất đọc bình thường; mã không có `iat` và `iat` dạng số thực vẫn dùng được; quản trị toàn quyền không đổi gì.

**Thứ tự triển khai (quan trọng)**: (1) web 1.0.94 lên GitHub Pages (có sẵn khi đẩy lên `main`), tải lại trang; (2) deploy lại `create-account` (**không** cần deploy `send-due-reminders`); (3) chạy `supabase/migrations/20261213_session_revocation.sql`. Làm SQL trước web sẽ khiến người bị thu hồi chỉ thấy màn hình trống thay vì được đăng xuất; làm SQL trước khi deploy hàm thì màn "Đổi mật khẩu" bản cũ vẫn chạy nhưng mã bị lấy cắp chưa bị chặn ở Edge Function. Người đang dùng web bản cũ chưa tải lại sẽ gặp lỗi "Mật khẩu hiện tại không đúng" khi đổi mật khẩu cho đến khi tải lại trang.

**Việc nên làm trên Supabase Dashboard (không làm được bằng mã)**: tắt đăng ký tài khoản Supabase Auth (Authentication › Sign In / Providers › tắt "Allow new users to sign up", vì app không dùng) và bật xác thực 2 lớp cho tài khoản Supabase và GitHub của chủ quỹ (ai đẩy được lên `main` là sửa được mã web mọi người đang dùng, kể cả lấy cắp mã đăng nhập). Bật bảo vệ nhánh `main` của repo nếu GitHub cho phép.

**Còn lại, cần quyết định hoặc cần thêm công việc**: mã đăng nhập vẫn không có hạn dùng (`exp`), nay chỉ thu hồi được bằng "Buộc đăng xuất"/cấp lại mật khẩu/xóa tài khoản; thư viện Supabase vẫn tải từ `esm.sh` không ghim phiên bản; giới hạn tốc độ đăng nhập theo IP là bộ nhớ của từng phiên bản hàm (kẻ tấn công phân tán vẫn thử được, nhưng khóa theo tài khoản 5 lần sai/15 phút nằm trong cơ sở dữ liệu nên vẫn có tác dụng); `monthly_snapshots` (có tên khách và dư nợ từng hợp đồng của cả quỹ) mọi nhân viên còn phiên hợp lệ đọc được vì màn Tổng quan của nhân viên đang dùng; muốn giới hạn theo phạm vi cần đổi giao diện.

**Kiểm chứng**: `tests/security.test.mjs` thêm 5 bài (thu hồi phiên theo `iat`, xóa/vô hiệu hóa; cấp lại mật khẩu thu hồi phiên; mật khẩu hiện tại bắt buộc và giới hạn tốc độ; web gửi `currentPassword` và tự đăng xuất; SQL phủ đủ bảng có policy) và 1 bài cho service worker. Bảng phân quyền trên Postgres thật chạy thủ công (không nằm trong bộ kiểm thử vì cần Postgres).

### 10.183 Lịch sử OA: bỏ dòng "Có người chưa nhận được tin này" khi đã có người nhận được (chỉ web, bản 1.0.95 — KHÔNG cần SQL, KHÔNG cần deploy)
Ở cửa sổ "Nội dung tin đã gửi", khi tin gửi cho nhiều người (người vay và người cùng vay) mà chỉ một người chưa nhận được (VD số điện thoại chưa đăng ký Zalo), trước đây có thêm dòng vàng "Có người chưa nhận được tin này. Nội dung dưới đây là nội dung hệ thống đã định gửi." Chủ quỹ muốn bỏ dòng này khi **ít nhất một người đã nhận được**. Giờ dòng cảnh báo chỉ còn khi **không ai nhận được** ("Tin chưa gửi được. Nội dung dưới đây là nội dung hệ thống đã định gửi."). Vẫn giữ: tiêu đề "Gửi được 1/2 người", dấu màu ở từng người nhận (xanh đã nhận, đỏ chưa nhận), dòng lý do lỗi của người chưa nhận được và nội dung tin. Kiểm chứng: `tests/zaloLogLink.test.mjs` (dựng cửa sổ với 4 trường hợp: một người lỗi một người nhận được, không ai nhận được, tất cả nhận được, một người nhận được).

### 10.184 Nhập file: danh sách "Hợp đồng mới" ghi rõ tài sản bảo đảm (web 1.0.96 + deploy `create-account` — KHÔNG cần SQL)
Ở bản xem trước và kết quả nhập file, mỗi hợp đồng mới có thêm một dòng ngắn dưới "Dư nợ … · đến hạn …":
- **Có tài sản**: `Tài sản: Sổ tiết kiệm · 120.000.000 ₫` (tên loại theo mã file: 01 Quyền sử dụng đất chính chủ, 02 Quyền sử dụng đất bên thứ 3, 04 Xe ô tô chính chủ, 06 Sổ tiết kiệm; giá trị 0 thì ghi "chưa ghi giá trị").
- **Không có tài sản**: `Tài sản: Không có`.
- **Mọi trường hợp còn lại** (loại trống, `KCDB` = không có bảo đảm, hoặc mã hệ thống không nhận như 03): chỉ ghi `Tài sản: Không có`, không kèm chú thích gì thêm (chủ quỹ xác nhận `KCDB` là không có bảo đảm đúng; bản 1.0.96 từng ghi thêm "file ghi loại … nhưng chưa hợp lệ nên không tính", đã bỏ ở bản 1.0.98). Hợp đồng chỉ được tính là có tài sản khi loại là 01, 02, 04 hoặc 06.
Hàm `create-account` gửi thêm `hasCollateral`, `collateralType`, `collateralValue` cho từng hợp đồng mới trong `details.newContracts` (cùng dữ liệu được lưu vào hợp đồng, không đổi cách nhập). Chưa deploy hàm thì web chỉ không hiện dòng này; lịch sử nhập cũ (chưa lưu các trường này) cũng không hiện dòng này. `COLLATERAL_NAMES` thêm vào `js/lib/collateral.js` (bản thứ 3, `overview.js` và `customers.js` giữ bản riêng; bài kiểm thử đối chiếu cả 3 bản giống nhau). Kiểm chứng: `tests/importCollateralLine.test.mjs`.

### 10.185 Cân đối: dòng nhắc dự phòng tháng trước chốt theo số liệu đến hết ngày 07, không tính lại sau đó (web 1.0.97 + SQL `20261215_balance_sheet_provision_followup.sql` — KHÔNG cần deploy hàm)
- **Theo yêu cầu của chủ quỹ**: dòng "Tháng 11/2026: Chưa trích đủ dự phòng — Tổng dự phòng thiếu … (theo cân đối tháng 12/2026); cần trích bổ sung chậm nhất ngày 07/12/2026" (mục 10.147) trước đây tính lại theo bản cân đối tháng 12 **mới nhất**, nên sang ngày 15 có thể đổi (nhóm nợ đổi làm dư/thiếu dự phòng) so với lúc hạn ngày 07. Chủ quỹ muốn: **đến ngày 07 đã trích đủ hay còn thiếu thì lưu kết quả đó lại, hiện đến hết ngày 15 rồi ẩn; sau ngày 07 phát sinh thay đổi cũng không đổi thông báo, chỉ tính số liệu đến ngày 07**.
- **Cách làm**: bảng `balance_sheet_reports` giữ một dòng cho mỗi tháng (nạp bản mới là thay bản cũ) nên không còn bản "đến ngày 07" để tính lại sau. Vì vậy mỗi lần quản trị toàn quyền **nạp file cân đối của tháng hiện tại**, hàm `buildReportRows` (`js/lib/balanceSheetMetrics.js`) tính luôn kết quả đối chiếu với mức phải trích của tháng trước và lưu vào cột mới `provision_followup` (jsonb) của dòng tháng này, kèm ngày số liệu `asOf`:
  - nạp từ ngày 01 đến hết ngày 07 (giờ Việt Nam): **ghi đè** theo số liệu vừa nạp;
  - từ ngày 08: **giữ nguyên** bản đã chốt, nạp thêm cũng không đổi; nếu tháng này chưa có bản chốt nào (không nạp được đến ngày 07) thì lấy lần nạp đầu tiên rồi giữ;
  - chỉ chốt cho báo cáo của **tháng hiện tại**; tháng trước không lệch quá 1.000 ₫ (không có dòng nhắc) hoặc cân đối không có dòng tổng dự phòng thì không lưu gì.
- **Hiển thị** (`followUpForDisplay`, `provisionAlertLine` trong `js/views/admin/balanceSheet.js`): đến hết ngày 07 tính theo số liệu hiện có; từ ngày 08 đến hết ngày 15 dùng bản đã chốt và ghi rõ **"số liệu đến ngày dd/mm/yyyy"** (vd "(theo cân đối tháng 12/2026, số liệu đến ngày 07/12/2026)"); từ ngày 16 ẩn như cũ (`PROVISION_REMINDER_LAST_DAY = 15`). Bảng Khoản mục / Bảng cân đối / Phải trích / Chênh lệch và dòng của chính tháng đang xem **không đổi** (vẫn theo số liệu hiện tại).
- **Chưa chạy SQL**: web vẫn đọc và nạp file bình thường (đọc cột bằng `selectColumns`, lưu lại không kèm cột khi báo thiếu `provision_followup`), chỉ chưa chốt được: dòng nhắc vẫn tính theo số liệu mới nhất như trước.
- **Giới hạn**: **tháng 12/2026 không khôi phục được** kết quả ngày 07 vì lúc đó hệ thống chưa lưu và bản nạp cũ đã bị thay; dòng nhắc tháng 12 vẫn theo số liệu hiện tại cho đến hết ngày 15. Từ báo cáo nạp trong tháng 01/2027 trở đi mới chốt đúng. Nạp lại một file cũ để "chốt" chỉ giữ được số liệu, còn nhãn ngày sẽ là ngày nạp lại.
- **Việc cần làm**: tải lại trang web (bản 1.0.97) và chạy SQL một dòng `20261215_balance_sheet_provision_followup.sql` (thêm cột `provision_followup`, chạy lại nhiều lần được).
- **Kiểm chứng**: `tests/balanceSheetMetrics.test.mjs` (5 bài mới: cập nhật đến hết ngày 07 rồi giữ nguyên; ví dụ đã đủ ở ngày 07 thì sau đó thiếu vẫn báo đủ, còn thiếu ở ngày 07 thì sau đó trích đủ vẫn báo thiếu; chưa có bản chốt thì lấy lần nạp đầu sau ngày 07; chỉ tháng hiện tại; nạp cả tháng 11 và 12 cùng lúc; chữ "số liệu đến ngày"; đọc được khi chưa chạy SQL; thử đảo từng quy tắc thì bài báo lỗi).

### 10.186 Nhập file báo "cannot insert a non-DEFAULT value into column has_password" (deploy lại `create-account` — KHÔNG cần SQL, KHÔNG đổi web)
- **Triệu chứng**: nhập file báo "Lỗi cập nhật hồ sơ khách hàng; chưa xóa hợp đồng nào: cannot insert a non-DEFAULT value into column "has_password"" và không nhập được gì (chưa xóa, chưa ghi hợp đồng).
- **Nguyên nhân**: SQL bảo mật `20261212_security_hardening.sql` (mục 10.181) thêm cột `has_password` kiểu `GENERATED ALWAYS` (Postgres tự tính từ `salt`/`hash`, ghi giá trị vào là lỗi). Hàm nhập file đọc khách bằng `select('*')` nên dòng khách giờ có thêm `has_password`, rồi ghi nguyên dòng đó lại bằng `upsert` khi khách đã có đổi tên/địa chỉ/SĐT. Lỗi chỉ hiện với khách đã có trong hệ thống có thay đổi hồ sơ nên lần nhập toàn khách mới hoặc không đổi gì vẫn chạy.
- **Sửa**: `create-account` có hàm `withoutGenerated` (danh sách `GENERATED_COLS = ['has_password']`) bỏ cột tự sinh khỏi mọi chỗ ghi nguyên dòng: khách mới và khách đã có khi nhập file, và `upsertAll` dùng khi **quay lại lần nhập** (khôi phục khách bị dọn, hợp đồng đã xóa, ...). Bản chụp trong Lịch sử nhập lưu từ sau SQL bảo mật có thể đã chứa `has_password`; việc bỏ cột lúc ghi nên các lần quay lại cũ vẫn dùng được. Các chỗ ghi khác vào `customers`/`admins` đều dùng danh sách cột rõ ràng nên không bị. Web chỉ đọc `has_password`, không ghi. `send-due-reminders` không ghi hai bảng này.
- **Vì sao kiểm thử cũ không bắt được**: CSDL giả của bài kiểm thử (`tests/helpers/reminderSim.mjs`) không biết cột tự sinh. Nay `GENERATED_COLUMNS` mô phỏng đúng Postgres cho `customers`/`admins`: `insert`/`upsert` có `has_password` báo `cannot insert a non-DEFAULT value into column "has_password"`, `update` báo `can only be updated to DEFAULT`, và mọi lần đọc trả `has_password` tính từ `salt`/`hash` (không lưu vào bảng). Mọi bài kiểm thử khác dùng CSDL giả này cũng được kiểm tra theo luật đó.
- **Kiểm chứng**: `tests/generatedColumns.test.mjs` (6 bài): CSDL giả đúng như Postgres; nhập file cập nhật khách đã có (có và chưa có mật khẩu); khách mới cùng khách cũ trong một lần; nhập đồng bộ dọn khách rồi quay lại khôi phục được; bản chụp cũ có sẵn `has_password` vẫn khôi phục được; mã nguồn không còn chỗ ghi nguyên dòng khách/quản trị mà chưa bỏ cột tự sinh. Trả `create-account` về bản cũ thì 5 bài báo đúng câu lỗi trên.
- **Việc cần làm**: deploy lại `create-account` (dán đè toàn bộ nội dung file `supabase/functions/create-account/index.ts` mới nhất rồi Deploy). Không cần chạy SQL, không cần tải lại web.

### 10.187 Nhân viên chỉ thấy dữ liệu của Thôn/Xóm được cấp ở MỌI nơi (web 1.0.99 + SQL `20261216_staff_territory_scope.sql` + deploy `create-account`)
- **Yêu cầu của chủ quỹ**: cấp quyền xem địa bàn nào thì mọi dữ liệu (Tổng quan, Khách hàng & Hợp đồng, Quản lý OA, Hỗ trợ, Quản lý User) chỉ hiện khách ở địa bàn đó. Quyền "Quản lý User" / "Quản lý Zalo OA" / "Xem mục Quản trị" chỉ mở trang, **không còn mở rộng địa bàn**. Mục này thay cho phần nới lỏng của các mục 10.11, 10.13, 10.15 (khi đó nhân viên có cờ được xem toàn bộ khách).
- **Web (`js/state.js`)**: `scopeStateToTerritory(adminId)` lọc ngay sau khi tải dữ liệu (`loadAdminSessionData`, biết người đăng nhập qua `row_id` trong mã đăng nhập) và khi mở app với dữ liệu lưu trong máy (`migrateState`): khách, hợp đồng, yêu cầu, thiết bị bật thông báo, khách OA, gửi tự động, lịch sử gửi OA, cuộc gọi, ghi chú. `keepInMyTerritory` lọc thêm các danh sách đọc riêng: log OA cũ ("Xem thêm"), tổng hợp gửi tự động cả nhóm, danh sách hội thoại tư vấn; số tin tư vấn chưa đọc của nhân viên đếm lại chỉ trên khách trong địa bàn (`refreshScopedChatUnread`). Toàn quyền không bị lọc gì. Nhờ lọc ở web nên chưa chạy SQL thì màn hình vẫn đúng địa bàn.
- **Tổng quan**: số liệu các tháng đã chốt (`monthly_snapshots`) là của cả quỹ và có tên khách mọi thôn, không tách được theo địa bàn, nên nhân viên chỉ xem **tháng hiện tại** tính từ hợp đồng trong địa bàn của mình; các công thức tính không đổi.
- **Quản lý OA**: ô "Báo lãi tự động" bấm xem được "Gửi tự động theo từng người" cho mọi tài khoản vào được trang (toàn quyền và nhân viên có quyền Quản lý OA); với nhân viên, số liệu chỉ gồm khách trong địa bàn (hàm `list-zalo-auto-overview` lọc theo địa bàn).
- **Quản lý User**: nhân viên có quyền Quản lý User chỉ thấy Use (khách hàng) trong địa bàn; không còn danh sách, ô thống kê và nút lọc "Quản trị viên" (tài khoản quản trị chỉ toàn quyền thấy); hàng nút lọc chỉ còn "Use (khách hàng)", nút "Tất cả" chỉ hiện với toàn quyền (bản 1.0.101). Máy chủ: tạo/cấp lại tài khoản (`customer`), cấp lại mật khẩu, đăng xuất ngay khách chỉ làm được với khách có sẵn trong địa bàn (nhân viên không tạo khách mới ngoài hệ thống); các thao tác trên tài khoản quản trị vốn đã chỉ cho toàn quyền.
- **SQL `20261216_staff_territory_scope.sql`** (chạy lại được, mỗi bảng một khối riêng, lỗi bảng nào chỉ báo WARNING): đặt lại quyền ĐỌC theo địa bàn cho 9 bảng: `customers`, `contracts`, `push_subscriptions`, `zalo_customers`, `zalo_send_log`, `zalo_auto_send_list` (của chính mình và trong địa bàn), `chat_messages` (cần quyền Quản lý User), `call_log`, và `monthly_snapshots` (chỉ toàn quyền hoặc nhân viên được "Xem mục Quản trị", vì trang Quản trị cần số dự phòng đã chốt). Bỏ luôn các policy cũ trùng tên đời trước (`... in scope`, `super sees monthly snapshots`, ...) để không còn policy rộng nào cộng thêm. Quyền GHI (ghi cuộc gọi, đổi trạng thái yêu cầu, gửi tin tư vấn) giữ nguyên như chủ quỹ đã chọn ("ai cũng hỗ trợ được"); `customer_notes` đã tự theo quyền đọc `customers`. Cuối file in `so_policy_theo_dia_ban` (đúng là 9) và có khối hoàn tác.
- **Lưu ý vận hành**: nhân viên có quyền OA/Quản lý User nhưng **chưa được gán Thôn/Xóm nào** sẽ không thấy khách nào sau thay đổi này: cần vào Quản lý User gán địa bàn. Bảng `admins` vẫn cho mọi tài khoản quản trị đọc tên (dùng để hiện tên người gửi, người thêm), chỉ ẩn khỏi màn hình Quản lý User của nhân viên.
- **Kiểm chứng**: `tests/territoryScope.test.mjs` (8 bài: dữ liệu lưu trong máy, dữ liệu tải về, log cũ và hội thoại, toàn quyền không bị lọc, 4 màn hình, SQL, hàm tổng hợp gửi tự động, thao tác trên Use). Trả code về bản cũ thì 7 bài báo lỗi. SQL đã chạy thử trên Postgres 16 tạm dựng đúng policy hiện có: nhân viên Thôn 1 có đủ quyền trước đây đọc được 3/3 khách, 2/2 log OA, 2/2 tin nhắn, 2/2 cuộc gọi; sau khi chạy chỉ còn của Thôn 1; toàn quyền giữ nguyên; chạy lần 2 không lỗi.
- **Việc cần làm**: tải lại trang web (1.0.99); deploy lại `create-account`; chạy SQL `20261216_staff_territory_scope.sql` (thứ tự nào cũng được).

### 10.188 Nhân viên xem lại lịch sử các tháng trên Tổng quan, tính riêng theo địa bàn (web 1.0.100 + deploy `create-account` và `send-due-reminders`, KHÔNG cần SQL)
- **Vì sao**: sau mục 10.187, nhân viên chỉ còn thấy tháng hiện tại (số liệu đã chốt là của cả quỹ). Chủ quỹ muốn nhân viên vẫn xem được biến động hàng tháng, nhưng chỉ của địa bàn mình. Không cần nạp lại dữ liệu: lịch sử vẫn nằm nguyên trong `monthly_snapshots`.
- **Máy chủ (`create-account`, hành động `list-territory-snapshots`)**: nhân viên gọi, hàm đọc mọi tháng đã chốt bằng quyền máy chủ, giữ lại các dòng hợp đồng (`contracts_detail`) thuộc địa bàn rồi cộng lại: dư nợ, dư nợ từng nhóm, nợ xấu và tỷ lệ nợ xấu (cùng công thức cũ), danh sách hợp đồng quá hạn/gần đến hạn của tháng đó. Dự phòng để trống để web tự tính lại từ chi tiết bằng đúng hàm `provisionFromSnapshot` sẵn có. Toàn quyền nhận danh sách rỗng (đọc thẳng bảng của cả quỹ như cũ). Nhận địa bàn của từng dòng theo thứ tự: thôn/xóm lưu ngay trong dòng (các tháng chốt từ nay) → hợp đồng còn trong hệ thống (theo số HĐTD) → địa chỉ chữ đã lưu (tách theo dấu phẩy, phải khớp tên thôn, hoặc cả thôn lẫn xóm). Tháng không lưu chi tiết hợp đồng thì bỏ qua vì không tách được.
- **Lãi phải thu các tháng cũ**: trước đây chỉ lưu tổng của cả quỹ, không lưu lãi từng hợp đồng, nên với nhân viên các tháng đó hiện "—" (ô so sánh ghi "Chưa có số liệu", không hiện 0). Từ nay khi chốt tháng (cả `capture-monthly-snapshot` của `create-account` lẫn chốt tự động đầu tháng của `send-due-reminders`) mỗi dòng hợp đồng lưu thêm `thon`, `xom` và `interest` (lãi phải thu của hợp đồng nhóm 1, cộng lại đúng bằng tổng lãi phải thu như cũ), nên các tháng chốt sau này nhân viên thấy đủ lãi theo địa bàn.
- **Web**: `state.territorySnapshots` (tải nền sau khi đăng nhập, làm mới mỗi 10 phút, chỉ cho nhân viên) tách riêng khỏi `state.monthlySnapshots` (trang Quản trị của người được cấp quyền vẫn dùng số cả quỹ). Tổng quan của nhân viên dùng bản theo địa bàn; so sánh số khách/hợp đồng với tháng trước nay hiện cả với nhân viên vì hai bên cùng theo địa bàn.
- **Kiểm chứng**: `tests/territoryScope.test.mjs` thêm 3 bài (tải lịch sử theo địa bàn ở web; hàm máy chủ cộng đúng phần trong địa bàn kể cả hợp đồng đã tất toán nhận theo địa chỉ, lãi tháng cũ để trống, tháng mới cộng đúng; hai hàm chốt tháng lưu thêm thôn/xóm/lãi).
- **Việc cần làm**: tải lại trang (1.0.100); deploy lại `create-account` (để có lịch sử theo địa bàn) và `send-due-reminders` (để các tháng chốt tự động từ nay có lãi theo địa bàn).

### 10.189 Kỳ lãi chưa tới ngày điều chỉnh luôn ghi "?" (chỉ web, bản 1.0.102 — KHÔNG cần SQL, KHÔNG cần deploy)
- **Chủ quỹ yêu cầu**: nhập Bảng lãi suất mới (vd dòng 10,59% áp dụng từ 17/12/2026) thì thanh thời hạn và danh sách kỳ lãi của hợp đồng vay 14/12/2026 đã ghi sẵn 10,59% cho các kỳ 15/06/2027, 15/12/2027, 15/06/2028. Kỳ nào chưa tới ngày điều chỉnh thì chỉ ghi "?"; tới ngày điều chỉnh mới hiện mức đúng của kỳ đó.
- **Sửa**: `ratePeriods` (`js/lib/rateTable.js`) chỉ coi một kỳ là đã biết mức khi đó là kỳ đầu hoặc ngày điều chỉnh mở đầu kỳ đã tới (≤ hôm nay). Bỏ điều kiện cũ "Bảng lãi suất đã có dòng sắp áp dụng trước mốc" của mục 10.179. Áp dụng cho cả thanh thời hạn trên máy tính lẫn danh sách kỳ lãi (cả bản chỉ xem của nhân viên). Không đổi cách tính lãi; ô "Mức mới" trong bảng điều chỉnh của toàn quyền vẫn là mức dự kiến theo Bảng lãi suất như cũ.

### 10.190 Tin Zalo OA: ô Lãi suất ghi theo tháng (deploy lại `create-account` và `send-due-reminders` — KHÔNG cần SQL)
- **Chủ quỹ yêu cầu**: ô Lãi suất (`LAI_SUAT`) trong tin Zalo ghi lãi suất tháng thay cho lãi năm, quy đổi đúng như phần mềm quỹ: 10,34%/năm → 0,85%/tháng; 11,32 → 0,93; 10,59 → 0,87.
- **Công thức**: lãi tháng = lãi năm × 30 ÷ 365, làm tròn 2 số lẻ (`zaloMonthlyRate` trong khối zalo-core; khớp cả 3 ví dụ của chủ quỹ, chia 12 thì không khớp: 0,86 / 0,94 / 0,88). Luôn ghi 2 số lẻ (10,95 → 0,90). Lãi quá hạn 16,425%/năm → 1,35%/tháng.
- **Đổi lãi trong kỳ**: vẫn ghi từng mức kèm ngày áp mức mới, nay theo tháng: `0.89% → 0.90% (từ 21/05/2026) → 1.35%/tháng (từ 21/11/2026)`; hai mức năm ra cùng mức tháng thì gộp một. Rút gọn khi ô ngắn giữ nguyên (bỏ "(từ …)", rồi chỉ còn mức đang tính).
- **Không đổi**: tiền lãi vẫn tính theo lãi năm và số ngày như cũ; ô Kỳ tính lãi vẫn ghi cách tính theo lãi năm (vd `48 ngày × 10.83%`); màn hình ứng dụng, giấy báo vẫn ghi %/năm. Tin đã gửi trước đây giữ nguyên nội dung cũ trong Lịch sử OA.
- **Kiểm chứng**: `tests/zaloTemplateData.test.mjs` thêm bài theo ví dụ của chủ quỹ; các bài kiểm tra ô Lãi suất (gửi tự động, gửi tay, quá hạn) đổi sang số theo tháng.

### 10.191 Mở app không còn đứng mãi ở "Đang tải ứng dụng..." (chỉ web, bản 1.0.104 — KHÔNG cần SQL, KHÔNG cần deploy hàm)
- **Chủ quỹ báo**: mở app trên điện thoại đứng ở "Đang tải ứng dụng..." mãi, không tự tải lại để vào app.
- **Nguyên nhân**: thư viện kết nối Supabase (`@supabase/supabase-js`) tải từ CDN esm.sh qua importmap, bằng `import` tĩnh. Đây là phụ thuộc ngoài duy nhất của app. esm.sh chậm hoặc bị chặn (mạng di động, DNS) thì cả cây module đứng chờ, `app.js` không chạy, trang giữ nguyên chữ đang tải, không có gì báo lỗi.
- **Sửa** (`js/lib/supabaseClient.js`): tải thư viện bằng `import()` có dự phòng. Nguồn chính là esm.sh (importmap giữ nguyên, mã băm CSP không đổi). Sau 6 giây chưa xong, hoặc esm.sh lỗi ngay, thì tải song song nguồn dự phòng `https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm`; nguồn nào xong trước thì dùng. Quá 20 giây cả hai vẫn chưa xong thì app vẫn mở với dữ liệu lần trước, kèm thanh đỏ "Chưa kết nối được máy chủ… Tải lại". Có export `supabaseLibReady`; `getSupabaseClient` báo lỗi rõ ràng khi chưa có thư viện.
- **Canh khởi động** (`js/boot.js`, script thường nạp trước `app.js`): quá 25 giây app chưa mở thì tự tải lại trang 1 lần (cờ `qtd-boot-retry` trong sessionStorage). Lần sau vẫn chưa mở thì hiện "Chưa mở được ứng dụng" kèm nút "Tải lại". App mở xong gọi `__qtdBootDone()` để xóa cờ.
- **`app.js`**: vì thư viện tải bằng top-level await, `app.js` có thể chạy sau DOMContentLoaded, nên khởi động ngay nếu `document.readyState` không còn là `loading`. Nếu không đổi chỗ này, app sẽ không bao giờ khởi động.
- **CSP**: thêm `https://cdn.jsdelivr.net` vào `script-src` và `connect-src`.
- **Đã thử trên Chromium với trang thật**: esm.sh bình thường thì vào app ngay; esm.sh treo thì sau khoảng 6 giây vào app bằng jsDelivr; esm.sh lỗi thì vào ngay bằng jsDelivr; cả hai lỗi hoặc cả hai treo thì vào app kèm thanh đỏ Tải lại; `app.js` treo thì tự tải lại 1 lần rồi hiện màn "Chưa mở được ứng dụng".

### 10.192 Tin Zalo OA: cách tính trong ô Kỳ tính lãi cũng ghi theo lãi tháng (deploy lại `create-account` và `send-due-reminders` — KHÔNG cần SQL)
- **Chủ quỹ yêu cầu**: sau mục 10.190 (ô Lãi suất theo tháng), ô Kỳ tính lãi cũng "chuyển qua tháng luôn".
- **Đổi**: khi lãi đổi trong kỳ, phần cách tính trong `KY_TINH_LAI` ghi từng đoạn theo lãi tháng, cùng công thức `zaloMonthlyRate` (lãi năm × 30 ÷ 365, làm tròn 2 số lẻ). Ví dụ `12/10/2026 – 07/12/2026 (56 ngày): 48 ngày × 0.55% + 8 ngày × 0.85%` (trước đây là `× 6.69% + × 10.34%`). Lãi quá hạn 1,5 lần cũng quy ra tháng (15.75%/năm → 1.29%).
- **Không đổi**: tiền lãi vẫn tính theo lãi năm và số ngày; "Cách tính lãi" trên ứng dụng vẫn ghi lãi năm như phần mềm quỹ; các bậc rút gọn khi Zalo báo vượt độ dài giữ nguyên (chuỗi ngắn hơn 2 ký tự). Tin đã gửi trước đây trong Lịch sử OA vẫn hiện đúng nội dung đã gửi.
- **Dọn**: bỏ hàm `zaloRateNumber` (không còn dùng) khỏi khối zalo-core ở cả 3 bản.
- **Kiểm chứng**: các bài trong `tests/zaloTemplateData.test.mjs` (Kỳ tính lãi 200 ký tự, gửi tay Quá hạn, bậc rút gọn, gửi tự động rút gọn) đổi chuỗi mong đợi sang lãi tháng.

### 10.193 File ghi lãi mới nhưng chưa tới kỳ điều chỉnh: kỳ đang chạy vẫn tính lãi cũ (web 1.0.106 + deploy lại `create-account` và `send-due-reminders` — KHÔNG cần SQL)
- **Chủ quỹ yêu cầu** (HĐ 286/26 Huỳnh Ngọc Hoa, vay 29/06/2026, Không TSBĐ, điều chỉnh 6 tháng): phần mềm quỹ đổi lãi hiển thị theo Bảng lãi suất mới ngay khi bảng đổi, nên file xuất ra ghi lãi mới. Nhưng tiền lãi vẫn tính lãi cũ tới mốc điều chỉnh (29/12/2026), từ mốc đó mới tính lãi mới. Ứng dụng phải làm y như vậy.
- **Trước đây**: hợp đồng chưa qua mốc nào thì tính cả kỳ theo lãi trong file. Nhập file có lãi khác thì lãi file áp từ đầu kỳ đang chạy, kèm cảnh báo lệch bảng. Kết quả là lãi mới bị tính sớm.
- **Quy tắc mới** (khối rate-core, đủ 3 bản):
  - Hàm mới `rateNewer(cfg, afterIso, cls)` trả về các mức Bảng lãi suất có hiệu lực **sau** ngày đầu kỳ đang chạy (mốc gần nhất, hoặc ngày vay nếu chưa qua mốc nào).
  - `rateChecks` trả thêm `ahead`. Lãi file trùng một mức trong `ahead` thì `rateFollows` coi như theo bảng: mức gốc lấy theo bảng lúc vay, mỗi mốc lấy theo bảng tại mốc. Vì vậy kỳ đang chạy giữ mức tại đầu kỳ, mốc sau mới đổi.
  - `rateLateFileRate` không coi trường hợp này là lãi quá hạn đã áp.
- **Nhập file** (`ratePlanImport`): lãi file là mức bảng mới hơn đầu kỳ thì giữ `rate_initial` là lãi cũ (kỳ đầu) hoặc giữ nguyên các mức đã nhớ (kỳ sau mốc). Không thêm mức ghi đè từ đầu kỳ, không cảnh báo.
- **Không đổi**:
  - Lãi file khác cả bảng cũ lẫn bảng mới thì vẫn tính theo file và cảnh báo như trước.
  - Dòng "Lãi suất" vẫn hiện lãi trong file (giống phần mềm quỹ).
  - Thanh thời hạn hiện mức đang tính cho kỳ hiện tại, các kỳ chưa tới vẫn ghi "?".
- **Ví dụ 286/26**: dư nợ 47.374.000 ₫, đã trả lãi đến 10/12/2026, file ghi 11.32% (bảng mới).
  - Tính đến 18/12/2026: 8 ngày × 10.95% = 114.000 ₫.
  - Tính đến 10/01/2027: 19 ngày × 10.95% + 12 ngày × 11.32%.
- **Kiểm chứng**: `tests/rateUpcoming.test.mjs` (6 bài). Một bài giả định cũ trong `tests/rateAdjust.test.mjs` (bảng 10,95% có hiệu lực sau ngày mốc 1 ngày) nay cho cả kỳ 10,83% theo quy tắc mới.

### 10.194 Số tiền vay ban đầu không nhỏ hơn dư nợ và giữ cố định (web 1.0.107 + deploy lại `create-account` + chạy SQL `20261221_principal_at_least_balance.sql`)
- **Chủ quỹ yêu cầu**: có hợp đồng mới tải lên mà file ghi số tiền vay ban đầu (167.971.000 ₫) nhỏ hơn dư nợ hiện tại (400.000.000 ₫). Gặp trường hợp này thì lấy số tiền vay ban đầu bằng dư nợ và cố định, để sau này khách trả gốc thì biết đúng đã trả bao nhiêu.
- **Gốc đã trả** (không đổi công thức): = số tiền vay ban đầu (`principal`) − dư nợ hiện tại (`balance`), âm thì ghi 0 (`js/views/admin/customers.js`, `js/lib/loanSummary.js`). Vì vậy ví dụ trên hiện 0 ₫.
- **Nhập file** (`create-account`, type `import`; bản lưu trong máy `upsertContractCore` trong `js/state.js` làm giống hệt):
  - `principal = max(số trong file, số đã lưu, dư nợ)`. File không có cột số tiền vay thì "số trong file" là dư nợ, như cũ.
  - Hợp đồng mới có dư nợ lớn hơn số tiền vay trong file thì lấy dư nợ.
  - Các lần nhập sau không kéo số tiền vay xuống theo file, nên khi dư nợ giảm thì gốc đã trả hiện đúng.
  - File ghi số lớn hơn số đã lưu thì lấy số lớn hơn.
- **Sửa một lần hợp đồng đã nhập trước đây**: chạy `supabase/migrations/20261221_principal_at_least_balance.sql`. Câu lệnh đặt `principal = balance` cho mọi hợp đồng có dư nợ lớn hơn số tiền vay, rồi hiện danh sách vừa sửa. Chạy lại không sao: lần sau danh sách rỗng. Nên chạy trước lần nhập file kế tiếp, vì nếu khách đã trả bớt gốc thì lần nhập sau chỉ còn biết dư nợ mới.
- **Kiểm chứng**: `tests/principalFloor.test.mjs` (5 bài, chạy thật hàm nhập file trên CSDL giả). SQL đã chạy thử 2 lần trên Postgres 16 tạm: chỉ sửa đúng hợp đồng lệch, lần 2 không đổi gì.

### 10.195 File số 2: Số HĐ có nhiều khế ước được gộp thành 1 hợp đồng (chỉ web, bản 1.0.108 — KHÔNG cần SQL, KHÔNG cần deploy hàm; cách cộng phân kỳ đã được thay ở mục 10.196)
- **Chủ quỹ báo**: tải file số 2 thì báo "File số 2 có Số HĐ 578/26 bị trùng". Lý do: file số 1 chỉ có 1 dòng tổng cho mỗi HĐTD, còn file số 2 có 1 dòng cho mỗi khế ước, nên HĐTD có 2 khế ước (578/26-01, 578/26-02) có 2 dòng.
- **Yêu cầu**: khế ước cùng ngày thì không tách; giữ hợp đồng tổng như hiện tại, cộng phân kỳ các khế ước lại. Ví dụ 578/26-01 kỳ 2027 là 10 triệu, 578/26-02 kỳ 2027 là 10 triệu thì 578/26 kỳ 2027 là 20 triệu, hiển thị chung là 578/26.
- **Sửa**:
  - `parseSupplementReportRows` (`js/lib/xlsxLite.js`) không báo trùng nữa, giữ đủ các dòng.
  - `buildSupplementRows` (`js/state.js`) gộp theo Số HĐ: cộng số tiền phân kỳ từng năm. Cùng một mã khế ước lặp 2 dòng thì chỉ tính 1 lần.
  - Có từ 2 khế ước trở lên thì gửi `agreementCode = null`, nên máy chủ giữ số khế ước cũ, hoặc lấy chính số HĐTD nếu chưa có. Có 1 khế ước thì như cũ.
  - Máy chủ nhận mỗi Số HĐ đúng 1 dòng, nên `create-account` không đổi gì. Quy tắc 10.163 giữ nguyên: chỉ ghi phân kỳ cho hợp đồng chưa có phân kỳ.
  - Bản xem trước có thêm ghi chú "Gộp N hợp đồng có nhiều khế ước…", liệt kê số HĐ và các khế ước. Chú thích dưới ô "File số 2" ghi thêm quy tắc gộp.
- **Chưa làm: khế ước khác ngày.** Chủ quỹ nói khế ước khác ngày thì tách riêng. Nhưng file số 2 hiện chưa đọc cột ngày của khế ước, và file số 1 chỉ có dòng tổng của HĐTD (dư nợ tổng), nên chưa đủ dữ liệu để tách. Hiện tất cả khế ước cùng Số HĐ đều được gộp. Cần chủ quỹ cho biết tên cột ngày trong file số 2 và cách file số 1 thể hiện trường hợp này.
- **Kiểm chứng**: `tests/supplementMultiAgreement.test.mjs` chạy thật từ lúc đọc file → `state.js` → `create-account` giả lập. Đã thử đảo ngược: trả `state.js` hoặc `xlsxLite.js` về bản cũ thì bài kiểm thử báo lỗi.

### 10.196 File số 2: khế ước của cùng một HĐTD dùng chung 1 kế hoạch trả nợ, không cộng; tự sửa hợp đồng đã bị gấp đôi (bản 1.0.109 — CẦN deploy `create-account`, KHÔNG cần SQL)
- **Chủ quỹ báo**: sau bản 1.0.108, 578/26 không báo trùng nữa nhưng số phải trả cuối kỳ tăng gấp đôi. Phần mềm quỹ xuất **cùng một** kế hoạch trả nợ của cả HĐTD ở mỗi dòng khế ước. Ví dụ 578/26-01 và 578/26-02 (cùng ngày 21/12/2026, cùng lãi 10,59%) đều ghi 20.000.000 / 20.000.000 / 360.000.000, nên cộng lại thành 40tr / 40tr / 720tr là sai.
- **Yêu cầu**: khế ước trùng ngày, trùng lãi suất, chỉ khác số khế ước thì là 1 hợp đồng tín dụng, dùng chung 1 kế hoạch trả nợ.
- **Sửa (web, `js/state.js` `buildSupplementRows`)**:
  - Gộp theo Số HĐ và lấy phân kỳ của dòng đầu tiên có phân kỳ, không cộng.
  - Khế ước để chung số HĐ như mục 10.195.
  - Với hợp đồng nhiều khế ước, gửi thêm `legacySum`: tổng cộng dồn theo đúng cách bản 1.0.108 đã tính.
- **Sửa (máy chủ, `create-account`, `import-supplement`)**:
  - Quy tắc 10.163 vẫn giữ: hợp đồng đã có phân kỳ thì không ghi đè.
  - Thêm một ngoại lệ: phân kỳ đang lưu **khớp đúng** `legacySum` (tức là bản bị cộng gấp đôi ở 1.0.108) và khác kế hoạch chung. Khi đó phân kỳ được thay bằng kế hoạch chung. Bản xem trước hiện thay đổi này như mọi thay đổi khác, và có thể quay lại bằng "Quay lại bản trước".
  - Hàm phụ `cleanPlan` và `samePlan` dùng để so sánh hai phân kỳ theo năm và số tiền.
- **Bản xem trước**:
  - Ghi "Gộp N hợp đồng có nhiều khế ước thành 1 hợp đồng, dùng chung 1 kế hoạch trả nợ: …".
  - Nếu các khế ước của cùng một HĐTD ghi kế hoạch **khác nhau**, có thêm dòng "Lưu ý: … đang lấy theo khế ước đầu tiên — nên kiểm tra lại".
- **Việc cần chủ quỹ làm**:
  1. Deploy `create-account`.
  2. Tải lại trang để lấy bản 1.0.109.
  3. Nhập lại file số 2. Các hợp đồng như 578/26 sẽ trở về 20tr / 20tr / 360tr.
- **Chưa làm: khế ước khác ngày** (như mục 10.195): vẫn đang gộp.
- **Kiểm chứng**: `tests/supplementMultiAgreement.test.mjs` có 3 bài, chạy thật từ đọc file → `state.js` → `create-account` giả lập:
  - Kế hoạch chung không gấp đôi.
  - 40/40/720 được sửa về 20/20/360.
  - Phân kỳ khác bản cộng dồn thì giữ nguyên.
  - Nhập lại lần nữa thì không đổi gì.

### 10.197 Lịch sử gửi: tìm được theo số tiền trong tin OA đã gửi (chỉ web, bản 1.0.110 — KHÔNG cần SQL, KHÔNG cần deploy hàm)
- **Yêu cầu**: ô tìm kiếm ở tab "Lịch sử gửi" tìm được cả số tiền có trong nội dung tin OA đã gửi.
- **Sửa**:
  - `js/lib/zaloMessageView.js` có thêm 2 hàm:
    - `zaloAmountQuery(raw)`: nhận chuỗi chỉ gồm một số tiền. Chấp nhận các cách gõ "1.350.000", "1,350,000", "1 350 000", "1350000", có hoặc không có "đ/₫/VNĐ" ở cuối. Trả về dãy chữ số; chuỗi không phải số tiền (tên, "578/26", "1.35") thì trả ''.
    - `zaloDataHasAmount(data, digits)`: so **đúng** số tiền với mọi ô tiền của tin đã gửi (`SO_DU`, `GOC_PHAI_TRA`, `LAI_PHAI_TRA`, `LAI_TRONG_HAN`, `LAI_QUA_HAN`, `SO_TIEN_CHUYEN_KHOAN`) trong `template_data`.
  - `logMatchesQuery` (`js/views/admin/zaloOA.js`): tin có số tiền khớp thì hiện. Cách tìm cũ theo tên, số HĐTD, SĐT giữ nguyên. Chữ gợi ý trong ô đổi thành "Tìm tên khách, số HĐTD, SĐT, số tiền...".
- **Vì sao so đúng, không so một phần**: gõ 350.000 không ra tin 1.350.000 hay 13.500.000, nên kết quả không bị lẫn.
- **Giới hạn**:
  - Tin gửi trước khi hệ thống lưu nội dung (không có `template_data`) thì không tìm theo số tiền được.
  - Chỉ tìm trong khoảng ngày đang xem (mặc định 30 ngày); muốn tìm xa hơn thì chọn "Từ ngày".
- **Kiểm chứng**: `tests/zaloMessageView.test.mjs`, bài "tìm theo số tiền trong Lịch sử gửi".

### 10.198. Quản trị › Cơ cấu: thanh "Sử dụng vốn" (web)

- Dưới hai ô Cơ cấu, một thanh cho biết tổng nguồn vốn đang nằm ở đâu, theo số cuối kỳ đang chọn (`js/lib/capitalUse.js`).
- **Đã sử dụng** = cho vay sau dự phòng (dư nợ − TK 219) + lãi, phí phải thu + "Tài sản, vốn góp" (tổng tài sản trừ các khoản còn lại: TSCĐ sau hao mòn, vốn góp NHHTX, phải thu nội bộ, tài sản khác — đúng dòng gộp ở ô Cơ cấu tài sản).
- **Còn lại** = tiền gửi tại TCTD + tiền mặt. Hai phần cộng lại đúng bằng tổng nguồn vốn.
- Phần trăm chia cho tổng tài sản đã trừ dự phòng, nên khác nhẹ ô Cơ cấu tài sản (ô đó chia cho tổng chưa trừ dự phòng).
- Khoản nhỏ ghi bằng đường dẫn phía trên. `fitCapitalUse` đo bề rộng thật: đoạn lớn bị hẹp thì xếp 2–3 dòng rồi chuyển thành đường dẫn; nhãn đè nhau thì nâng bậc; sát mép trái thì quay sang phải.
- Thiếu số liệu hoặc có khoản âm thì ẩn cả khối. Chỉ thay đổi web, không cần SQL hay deploy hàm.

### 10.199. Thanh "Sử dụng vốn": lãi phải thu đứng riêng (web)

- Thay định nghĩa ở mục 10.198: **Đã sử dụng** = cho vay sau dự phòng + "Tài sản, vốn góp" (gồm cả phải thu nội bộ). Lãi, phí phải thu **không** tính vào, vì là tiền chưa thu về chứ quỹ không chi ra.
- Ba phần: đã sử dụng + lãi phải thu + còn lại = tổng nguồn vốn (đủ 100%). Đoạn lãi màu xám, nằm giữa hai ngoặc.
- Chỉ thay đổi web.

### 10.200. Thanh "Sử dụng vốn": bỏ hẳn lãi phải thu (web)

- Thay mục 10.199: lãi, phí phải thu không còn đoạn riêng trên thanh.
- Tổng trên thanh ghi "Nguồn vốn thực tế" = tổng nguồn vốn − lãi phải thu, nên đã sử dụng + còn lại đủ 100%. Số này nhỏ hơn "Tổng nguồn vốn" ở ô Cơ cấu đúng bằng lãi phải thu.
- Phân loại theo tiền có chi ra hay không: **đã sử dụng** = cho vay sau dự phòng, TSCĐ sau hao mòn, XDCB dở dang, công cụ/vật liệu, vốn góp, đầu tư, phải thu nội bộ và bên ngoài, chi phí chờ phân bổ. **Không tính**: mọi lãi, phí phải thu (TK 39). **Còn lại**: TK 10, 11, 13.
- Bộ đọc bảng cân đối lưu thêm `accruedAll` (TK 39) và `otherFunds` (TK 10 ngoài 101, TK 11). Tháng nạp trước 1.0.113 chưa có hai số này thì chỉ trừ TK 391, 394; nạp lại file là đủ.
- Chỉ thay đổi web.

### 10.201. Thanh "Sử dụng vốn": phải thu nội bộ có dòng riêng (web)

- Phải thu nội bộ (TK 36) trước gộp trong "Tài sản, vốn góp", nay tách thành đoạn riêng, vẫn thuộc **đã sử dụng**. Số dư bằng 0 thì không hiện.
- Số dưới 0,01 tỷ ghi bằng triệu, tỷ lệ dưới 0,05% ghi "<0,1%".
- Chỉ thay đổi web; số TK 36 đã được lưu từ trước nên không cần nạp lại file.

### 10.202 Giấy báo gọn một trang, tải PDF và Word (1.0.115)

- Yêu cầu: giấy báo nợ quá hạn in trong một trang và xuất được Word hoặc PDF đúng mẫu đang in. Trước đó bản in cao khoảng 316mm nên mã QR rơi sang trang 2.
- `js/lib/printNotices.js`: thu khoảng cách, chừa ô ký 26mm, giữ cỡ chữ. Khi in, chiều cao tối đa `NOTICE_MAX_MM = 272` để vừa cả A4 và Letter; tên hoặc địa chỉ quá dài thì `fitOnePage` thu nhỏ đúng phần cần thiết. Chữ và số của giấy báo gom vào `noticeModel`, dùng chung cho bản in và bản Word.
- `js/lib/noticeExport.js` (mới): **Tải PDF** vẽ lại đúng trang đang hiển thị thành một trang A4 200 DPI (chữ là ảnh, không bôi chọn được). **Tải Word** tạo file `.docx` sửa được, phông Times New Roman nên ngắt dòng có thể khác bản in đôi chút.
- Điện thoại mở bảng Chia sẻ nếu trình duyệt nhận loại file, còn lại tải xuống. Mỗi lần tải ghi vào nhật ký thao tác.
- Chỉ sửa web, không cần chạy SQL hay deploy Edge Function.
- Đã kiểm trong Chromium với phông thay thế và mở file Word bằng LibreOffice; chưa thử trên điện thoại, máy in thật và Microsoft Word.

### 10.203 Lời nhắc hợp đồng quá hạn: chờ chủ quỹ duyệt (1.0.117)

- Bản 1.0.116 đưa lời nhắc mới cho hợp đồng đã quá hạn lên trang khi chưa được duyệt. Đã gỡ; giấy báo dùng lại lời cũ, phần một trang và Tải PDF, Word (10.202) giữ nguyên.
- Bản nháp nằm ở commit `c75eeeb`, chỉ đưa lại khi chủ quỹ đồng ý.

### 10.204 Thông báo hợp đồng quá hạn (1.0.118)

- Chủ quỹ đã duyệt. Giấy đến hạn của hợp đồng đã qua ngày đến hạn đổi tiêu đề thành "THÔNG BÁO HỢP ĐỒNG QUÁ HẠN"; mục in trong menu, nhật ký thao tác và tên file tải về đổi theo.
- Lời nhắc: đề nghị trả gốc và lãi trước hạn nộp; nếu chưa trả thì chịu lãi quá hạn, phí phạt và biện pháp xử lý. Câu xử lý tài sản bảo đảm chỉ có khi hợp đồng có tài sản (`contract.hasCollateral`, loại 01, 02, 04, 06).
- Hợp đồng chưa quá hạn và Thông báo nộp lãi giữ nguyên. Chỉ sửa web.

### 10.205 Lời văn giấy báo bớt lặp "ông/bà" (1.0.119)

- Chủ quỹ đã duyệt. Trong thân giấy, "ông/bà" viết thường và chỉ còn một đến hai lần; dòng "Kính gửi: Ông/Bà" giữ nguyên.
- Giấy quá hạn: "khoản vay tiếp tục chịu lãi suất quá hạn và các khoản phí phạt phát sinh"; có tài sản thì thêm biện pháp xử lý tài sản bảo đảm. Giấy chưa quá hạn vẫn dùng "phải chịu". Chỉ sửa web.

### 10.206 Giấy báo mở bản xem trước, không tự in (1.0.120)

- Chọn mục in giấy báo chỉ mở cửa sổ xem trước; hộp thoại in chỉ hiện khi bấm "In giấy báo" (hoặc Ctrl+P). Thu vừa một trang chạy lại ngay trước khi in.
- Nhật ký thao tác ghi "In …" khi bấm nút in, "Tải PDF/Word …" khi tải; mở xem trước thì không ghi. Chỉ sửa web.

### 10.207 Tên file giấy báo có họ tên người vay (1.0.121)

- File PDF, Word tải về đặt tên `Họ tên_loại giấy_HDTD-số_ngày lập`, ví dụ `Huỳnh Văn Dũng_Thong-bao-qua-han_HDTD-601-25_20261224.pdf`. Ký tự không dùng được trong tên file bị bỏ.
- Tiêu đề cửa sổ xem trước đặt cùng tên đó, để "Lưu thành PDF" trong hộp thoại in cũng ra đúng tên. Chỉ sửa web.

### 10.208 Giấy quá hạn ghi "lãi phát sinh" (1.0.122)

- Câu đề nghị thanh toán đổi thành "gốc và lãi phát sinh". Chỉ sửa web.

### 10.209 Giấy gần đến hạn ghi mức lãi quá hạn (1.0.123)

- Câu cảnh báo đổi thành "lãi suất quá hạn bổ sung (150% lãi trong hạn)" theo yêu cầu chủ quỹ. Cách tính lãi không đổi: nợ quá hạn tính bằng 150% lãi trong hạn, không cộng thêm ngoài lãi trong hạn. Chỉ sửa web.

### 10.210 Giấy quá hạn đổi thứ tự câu cảnh báo (1.0.124)

- Nói biện pháp xử lý trước, rồi đến lãi quá hạn và phí phạt. Chỉ sửa web.

### 10.211 Giấy quá hạn ghi mức 150% (1.0.125)

- Sau "lãi suất quá hạn" thêm "(150% lãi trong hạn)". Chỉ sửa web.

### 10.212 Giấy gần đến hạn bỏ chữ "bổ sung" (1.0.126)

- Ghi "lãi suất quá hạn (150% lãi trong hạn)", thống nhất với giấy quá hạn và không gây hiểu là cộng thêm ngoài lãi trong hạn. Chỉ sửa web.

### 10.213 Lịch sử OA ghi thêm số người nhận theo ngày (1.0.127)

- Dòng ngày ghi "X lần gửi · Y người nhận". Một lần gửi cho cả người vay và người cùng vay tính 1 lần, 2 người nhận.
- Người nhận đếm theo số điện thoại gửi thành công (`countReached` trong `js/lib/sendLogGroups.js`), nên một số nhận tin của hai hợp đồng vẫn tính 1 người; khi đó ít hơn số tin Zalo đếm. Chỉ sửa web.

### 10.214 "Thành công" và "Lỗi" đếm theo từng người nhận (1.0.128)

- Dòng ngày, nút lọc trạng thái và ô "Thành công 30 ngày" trong Quản lý OA đếm mỗi người nhận một lượt, khớp cách Zalo đếm tin. "Lần gửi" vẫn đếm theo lần. Chỉ sửa web.

### 10.215 Mẫu Gần đến hạn / Quá hạn gửi sẵn Kỳ tính lãi dạng ngắn (1.0.129)

- Ngày 23/12/2026 Zalo báo 6 lỗi -1121 "Dữ liệu tham số vượt quá giới hạn ký tự", trùng với 6 tin Gần đến hạn: ô Kỳ tính lãi của mẫu chỉ chứa khoảng 30 ký tự, app gửi năm 4 số (33 ký tự) bị từ chối rồi mới gửi lại năm 2 số.
- Nay hai mẫu này gửi ngay `12/10/26 – 07/12/26 (56 ngày)`, không kèm cách tính: đúng nội dung khách vẫn nhận trước đây. Mẫu Báo lãi giữ nguyên (đủ năm và cách tính).
- Nếu sau này nới ô trên mẫu Zalo và muốn hiện đủ: sửa dòng `KY_TINH_LAI` trong `zaloExtraData` (3 bản zalo-core).
- Phải deploy lại `create-account` và `send-due-reminders`.

### 10.216 Giấy báo: "Tổng lãi tạm tính" khi có hai dòng lãi (1.0.130)

- Giấy có cả "Lãi trong hạn" và "Lãi quá hạn" thì dòng cộng ghi "Tổng lãi tạm tính đến ngày …"; chỉ một mức lãi thì vẫn ghi "Lãi tạm tính đến ngày …". Áp dụng cho bản in, Word và PDF. Chỉ sửa web.

### 10.217 Giấy báo: tách rõ gốc và lãi, bớt dòng kẻ (1.0.131)

- Phần số tiền chia hai mục "I. Nợ gốc còn phải trả" và "II. Lãi tạm tính" (hoặc "Tổng lãi…"); lãi trong hạn, quá hạn ghi dưới mục II, số tiền căn chung lề phải, chữ thường.
- Chỉ còn một dòng kẻ trước "Tổng gốc và lãi tạm tính". Giấy báo lãi không đánh số, không kẻ. Phần còn lại của giấy giữ nguyên.
- Bản in, PDF và Word giống nhau (`noticeModel().lines` có `kind`: main / sub / total). Chỉ sửa web.

### 10.218 Giấy báo lãi có lãi quá hạn: dòng tổng nằm trên "Bằng chữ" (1.0.132)

- Giấy báo lãi: "Lãi trong hạn", "Lãi quá hạn" (không thụt lề), một dòng kẻ, rồi "Tổng lãi tạm tính" ngay trên "Bằng chữ". Giấy đến hạn / quá hạn giữ nguyên mẫu 10.217. Chỉ sửa web.

### 10.219 Giấy báo lãi một dòng: số tiền đi liền sau nội dung (1.0.133)

- Chỉ có một dòng lãi: "Lãi tạm tính đến ngày …:" rồi tới số tiền ngay sau, căn trái (bản in, PDF, Word).
- Nhiều dòng (có lãi quá hạn) và giấy đến hạn: số tiền căn phải như cũ. Chỉ sửa web.

### 10.220 Kế hoạch năm trên trang Quản trị (1.0.134)

- Mục "Kế hoạch năm" nằm sau "Tổng hợp": 5 vòng tròn tỷ lệ (tổng tài sản, dư nợ cho vay, huy động tiền gửi, vốn điều lệ, lợi nhuận lũy kế).
- Tỷ lệ = số cuối kỳ trên bảng cân đối đang xem chia kế hoạch cả năm. Lợi nhuận = thu trừ chi trên bảng cân đối.
- Chỉ quản trị toàn quyền nhập kế hoạch và tích "Hiện mục" (theo từng năm). Khi ẩn, người khác không đọc được cả ở máy chủ.
- Số kế hoạch để ở bảng riêng `annual_plans`, không để ở `orgs` vì bảng đó ai cũng đọc được.
- Cần chạy SQL dưới đây một lần (file `supabase/migrations/20261224_annual_plans.sql`). Không cần deploy hàm.

```sql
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
```

### 10.221 Chỉ tiêu kế hoạch: tính theo phần tăng, đặt cuối trang (1.0.135)

- Đổi tên "Kế hoạch năm" thành "Chỉ tiêu kế hoạch năm …", chuyển xuống cuối trang Quản trị.
- Tổng tài sản, dư nợ, huy động, vốn điều lệ: tỷ lệ = (số đang xem − số cuối năm trước) ÷ (kế hoạch − số cuối năm trước). Ví dụ 50 → 55 tỷ, kế hoạch 60 tỷ là 50%.
- Lợi nhuận lũy kế: lấy toàn bộ ÷ kế hoạch cả năm.
- Số cuối năm trước = cuối kỳ tháng 12, không có thì đầu kỳ tháng 01. Không có cả hai thì để "—".
- Chỉ sửa web, không phải chạy thêm SQL.

### 10.222 Chỉ tiêu kế hoạch: số tăng kèm % (1.0.136)

- "Tăng 5,00 (10,0%) / 10,00 tỷ": % trong ngoặc = số tăng ÷ số cuối năm trước. Lợi nhuận giữ nguyên. Chỉ sửa web.

### 10.223 Chỉ tiêu kế hoạch: tam giác tăng / giảm, một hàng (1.0.137)

- "▲ 5,61 / 4,84 tỷ (14,0%)": tam giác xanh là tăng, đỏ là giảm, so với cuối năm trước; cả dòng không xuống hàng, cỡ chữ co theo bề rộng ô. Chỉ sửa web.

### 10.224 Chỉ tiêu kế hoạch: % trong ngoặc là của kế hoạch tăng (1.0.138)

- "▲ 5,61 / 4,84 tỷ (12,1%)": % = kế hoạch tăng ÷ số cuối năm trước. Tỷ lệ đạt kế hoạch vẫn là số trong vòng tròn. Chỉ sửa web.

### 10.225 Chỉ tiêu kế hoạch: thêm "tỷ" ở dòng dưới (1.0.139)

- "40,2 → 45,8 · KH 45,0 tỷ", không xuống hàng. Chỉ sửa web.

### 10.226 Chỉ tiêu kế hoạch: số tròn bỏ ",0" (1.0.140)

- "45,0 tỷ" → "45 tỷ", "5,00" → "5"; số lẻ giữ nguyên. Chỉ sửa web.

### 10.227 Chỉ tiêu kế hoạch: ba thanh so sánh (1.0.141)

- Dưới vòng tròn là ba thanh: "Cuối <năm trước>", "Hiện tại" (kèm ▲/▼ số tăng giảm), "Kế hoạch"; rồi ô "Còn thiếu …" (đỏ) hoặc "Đạt · vượt …" (xanh).
- Sau chữ "Kế hoạch" ghi (% tăng: số tiền tăng) so với cuối năm trước, ví dụ "Kế hoạch (12%: 4,84 tỷ)".
- Thay cho dòng "tăng / kế hoạch tăng (%)" của các mục trên. Lợi nhuận lũy kế không có thanh cuối năm. Chỉ sửa web.

### 10.228 Chỉ tiêu kế hoạch: sau "Kế hoạch" chỉ còn mũi tên và % (1.0.143)

- "Kế hoạch (▲24,5%)" thay cho "(24,5%: 9,84 tỷ)" ở mục 10.227, để hàng không bị thu chữ. Chỉ sửa web.

### 10.229 Bấm dòng "Đã gửi … ngày …" để xem lịch sử gửi OA (1.0.144)

- Trong cửa sổ hợp đồng, bấm dòng đó mở "Lịch sử gửi tin OA" của riêng hợp đồng (tối đa 200 lần gần nhất, cả lần lỗi); bấm từng lần để xem nội dung tin. Chỉ sửa web.

### 10.230 Lịch sử gửi OA mở từ hợp đồng: theo khách hàng (1.0.145)

- Thay mục 10.229: bấm dòng "Đã gửi … ngày …" ra mọi lần gửi cho khách hàng đó (mọi hợp đồng, cả lần lỗi, tối đa 200 lần gần nhất). Chỉ sửa web.

### 10.231 Cửa sổ lịch sử gửi của khách: rộng trên máy tính, mở không giật (1.0.146)

- Máy tính (từ 760px): cửa sổ rộng tối đa 1100px, cùng bố cục với trang Lịch sử gửi; trước đây dùng cửa sổ 400px nên chữ bị dồn và phải kéo ngang. Dòng đầu mỗi ngày có số lần gửi, người nhận, thành công, lỗi (điện thoại giữ như cũ).
- Lịch sử được tải sẵn khi mở hợp đồng (chỉ khi có dòng "Đã gửi …"), tải lại sau khi gửi tay. Chỉ sửa web.

### 10.232 Ô "Không tính quá hạn" đôi khi bấm không ăn (1.0.147)

- Nguyên nhân: app tự tải lại dữ liệu (chuyển sang app khác rồi quay lại) và tạo đối tượng hợp đồng mới, trong khi cửa sổ đang mở vẫn giữ đối tượng cũ. Cờ được đặt vào bản mới còn màn hình tính theo bản cũ.
- Sửa: khi tải lại, cập nhật vào đúng đối tượng cũ. Cùng lỗi này làm lưu kỳ điều chỉnh lãi trong cửa sổ đang mở không hiện ngay. Chỉ sửa web.

### 10.233 Nhắc việc đến hạn: mỗi khách một khung đậm (1.0.148)

- Khung viền xanh đậm, đầu khung nền xanh đậm chữ trắng, các khung cách nhau 22px; bỏ ô con quanh từng việc (nhiều việc của một khách ngăn bằng gạch đứt). Nội dung và nút giữ nguyên. Chỉ sửa giao diện.

### 10.234 Nhắc việc đến hạn: nút lên cùng hàng, người tạo chuyển vào Sửa (1.0.149)

- Danh sách bỏ dòng "người tạo"; từ 760px các nút Đã xử lý / Hoãn / Sửa nằm cùng hàng với nội dung (điện thoại: nút ở hàng dưới, rộng hết khung).
- Màn hình "Sửa ghi chú" hiện ai tạo và ngày tạo. Chỉ sửa giao diện.

### 10.235 Mở hồ sơ không mất Nhắc việc đến hạn; thanh đề danh sách sát mép trên (1.0.150)

- "Mở hồ sơ" mở đè lên cửa sổ nhắc việc; đóng hồ sơ thì danh sách còn đó và vẽ lại theo số liệu mới (`openModal` có thêm `onReveal`).
- Cửa sổ danh sách hợp đồng quá hạn / gần đến hạn: thanh đề bảng trước đây dừng cách mép trên 16px nên danh sách lọt qua khe; nay dính sát, vẫn bo góc như cũ (1.0.151: nền trắng phía sau che hai góc). Chỉ sửa web.

### 10.236 Hợp đồng đã tất toán thì không hiển thị ghi chú của hợp đồng đó nữa (1.0.152 — CẦN chạy SQL `20261231_note_hide_settled.sql`, KHÔNG cần deploy)

- Ghi chú gắn một hợp đồng đã tất toán (dư nợ 0, hoặc đã bị xóa khi nhập file) không còn hiện ở thẻ "Ghi chú & nhắc việc" (cả "Đã xong") và "Nhắc việc đến hạn". Ghi chú chung cả khách hàng vẫn như cũ. Dữ liệu ghi chú không bị xóa.
- Vì sao cần SQL: nhập file xóa hợp đồng đã tất toán, ghi chú mất liên kết (`on delete set null`) và thành ghi chú chung nên vẫn nhắc. SQL thêm cột `closed_contract_code` và 2 trigger trên `contracts`; hợp đồng có lại (hoàn tác lần nhập) thì ghi chú gắn trở lại.
- Ghi chú đã lỡ mất liên kết từ trước: SQL chỉ nhận lại được ghi chú từng bấm Đã thu / Hoãn; số còn lại phải xóa tay.

---

*Tài liệu hướng dẫn — code triển khai thật đã có trong repo này (`js/state.js`, `js/lib/`,
`supabase/functions/`), gắn với project Supabase thật của bạn. Các mục "Việc cần bạn làm" rải rác ở
trên là những bước KHÔNG tự động (SQL/secret/deploy Edge Function) bạn cần tự chạy trên Supabase
Dashboard — sửa code trong repo không tự áp dụng lên project Supabase đang chạy.*
