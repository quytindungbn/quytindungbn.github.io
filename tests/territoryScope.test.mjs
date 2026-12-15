// Nhân viên chỉ thấy dữ liệu của khách trong Thôn/Xóm được cấp, ở mọi nơi; quyền Quản lý User/OA không mở rộng địa bàn — docs mục 10.187.
import test from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { readFileSync } from 'node:fs';
import { createAccountSim, canStrip } from './helpers/accountSim.mjs';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const skip = canStrip ? false : 'Cần Node 22.13 trở lên (module.stripTypeScriptTypes)';
const b64u = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
const jwtFor = (rowId) => `${b64u({ alg: 'HS256' })}.${b64u({ app_role: 'admin', row_id: rowId, iat: 1 })}.sig`;

// Cơ sở dữ liệu giả của web: trả về MỌI dòng (như khi máy chủ chưa chạy SQL mới) để kiểm tra web tự lọc theo địa bàn.
const DB = {
  admins: [
    { id: 'a_super', username: 'chuquy', name: 'Chủ quỹ', role: 'super', allowed_thon: [], allowed_xom: [] },
    { id: 'a_staff', username: 'nv1', name: 'NV Thôn 1', role: 'staff', allowed_thon: ['Thôn 1'], allowed_xom: ['Thôn 2||Xóm 2'], can_manage_users: true, can_manage_zalo_oa: true },
  ],
  customers: [
    { id: 'c1', cccd: '001', name: 'Khách Thôn 1', thon: 'Thôn 1', xom: 'Xóm 1', has_password: true },
    { id: 'c2', cccd: '002', name: 'Khách Thôn 2 Xóm 1', thon: 'Thôn 2', xom: 'Xóm 1', has_password: true },
    { id: 'c3', cccd: '003', name: 'Khách Thôn 2 Xóm 2', thon: 'Thôn 2', xom: 'Xóm 2', has_password: true },
  ],
  contracts: ['c1', 'c2', 'c3'].map((c, i) => ({ id: `k${i + 1}`, customer_id: c, code: `${i + 1}/26`, balance: 100e6, principal: 100e6, interest_rate: 10, disbursed_date: '2026-01-01', due_date: '2027-01-01' })),
  requests: ['c1', 'c2', 'c3'].map((c, i) => ({ id: `r${i + 1}`, customer_id: c, type: 'tu_van', status: 'moi' })),
  push_subscriptions: ['c1', 'c2', 'c3'].map((c) => ({ owner_type: 'customer', owner_id: c })),
  zalo_customers: ['c1', 'c2', 'c3'].map((c) => ({ customer_id: c, added_by: 'a_super' })),
  zalo_auto_send_list: ['c1', 'c2', 'c3'].map((c, i) => ({ id: `z${i + 1}`, customer_id: c, contract_id: `k${i + 1}`, kind: 'interest', created_by: 'a_staff' })),
  zalo_send_log: ['c1', 'c2', 'c3'].map((c, i) => ({ id: `s${i + 1}`, customer_id: c, contract_id: `k${i + 1}`, kind: 'interest', status: 'success', sent_at: '2026-12-10T01:00:00Z' })),
  chat_messages: [
    { id: 'm1', customer_id: 'c1', sender_role: 'customer', message: 'a', created_at: '2026-12-10T01:00:00Z', read_at: null },
    { id: 'm2', customer_id: 'c1', sender_role: 'customer', message: 'b', created_at: '2026-12-10T02:00:00Z', read_at: null },
    { id: 'm3', customer_id: 'c2', sender_role: 'customer', message: 'c', created_at: '2026-12-10T03:00:00Z', read_at: null },
  ],
  monthly_snapshots: [], interest_rate_table: [], orgs: [],
};
const chain = (table) => new Proxy(function () {}, {
  get(_, prop) {
    if (prop === 'then') return (resolve) => resolve({ data: (DB[table] || []).map((r) => ({ ...r })), error: null, count: (DB[table] || []).length });
    if (prop === 'maybeSingle') return () => ({ then: (resolve) => resolve({ data: (DB[table] || [])[0] || null, error: null }) });
    return () => chain(table);
  },
});
globalThis.__sbFake = { from: (table) => chain(table) };
register('data:text/javascript,' + encodeURIComponent(`
export async function resolve(specifier, context, next) {
  if (specifier === '@supabase/supabase-js') return { url: 'data:text/javascript,export const createClient = () => globalThis.__sbFake', shortCircuit: true };
  return next(specifier, context);
}`));
let loginAs = 'a_staff';
globalThis.fetch = async (url, init) => {
  const body = JSON.parse(init?.body || '{}');
  return { ok: true, json: async () => (body.type === 'login' ? { ok: true, token: jwtFor(loginAs), id: loginAs } : { ok: false }) };
};
// Dữ liệu cũ còn lưu trong máy (chưa lọc) của một phiên nhân viên.
const mapped = (c) => ({ id: c.id, cccd: c.cccd, name: c.name, thon: c.thon, xom: c.xom, hasAccount: true });
globalThis.localStorage = {
  getItem: () => JSON.stringify({
    org: {}, admins: [{ id: 'a_staff', name: 'NV Thôn 1', role: 'staff', allowedThon: ['Thôn 1'], allowedXom: ['Thôn 2||Xóm 2'] }],
    customers: DB.customers.map(mapped), contracts: [], requests: [], session: { id: 'a_staff', role: 'admin', sbToken: jwtFor('a_staff') },
    zaloSendLog: DB.customers.map((c, i) => ({ id: `old${i}`, customerId: c.id })),
  }),
  setItem() {},
};
const S = await import('../js/state.js');
await S.init();
const ids = (list) => list.map((x) => x.id || x.customerId || x).sort();

test('dữ liệu cũ lưu trong máy của nhân viên được lọc theo địa bàn ngay khi mở app', () => {
  assert.deepEqual(ids(S.getState().customers), ['c1', 'c3']);
  assert.deepEqual(S.getState().zaloSendLog.map((l) => l.customerId).sort(), ['c1', 'c3']);
});

test('nhân viên có quyền Quản lý User + OA: mọi dữ liệu tải về chỉ còn khách Thôn 1 và Thôn 2 – Xóm 2', async () => {
  loginAs = 'a_staff';
  const res = await S.loginAdmin('nv1', 'x');
  assert.equal(res.ok, true);
  const st = S.getState();
  assert.deepEqual(ids(st.customers), ['c1', 'c3']);
  assert.deepEqual(st.contracts.map((c) => c.customerId).sort(), ['c1', 'c3']);
  assert.deepEqual(st.requests.map((r) => r.customerId).sort(), ['c1', 'c3']);
  assert.deepEqual([...st.pushSubscribedCustomerIds].sort(), ['c1', 'c3']);
  assert.deepEqual(st.zaloCustomers.map((r) => r.customerId).sort(), ['c1', 'c3']);
  assert.deepEqual(st.zaloAutoSendList.map((r) => r.customerId).sort(), ['c1', 'c3']);
  assert.deepEqual(st.zaloSendLog.map((r) => r.customerId).sort(), ['c1', 'c3']);
  assert.equal(st.chatUnreadCount, 2, 'chỉ đếm tin chưa đọc của khách trong địa bàn (c1), không tính c2');
});

test('nhân viên: log OA cũ và danh sách hội thoại đọc thêm cũng chỉ còn khách trong địa bàn', async () => {
  S.setSession({ id: 'a_staff', role: 'admin', sbToken: jwtFor('a_staff') });
  const older = await S.fetchOlderZaloSendLog({ before: '2026-12-31T00:00:00Z', limit: 3 });
  assert.deepEqual(older.rows.map((r) => r.customerId).sort(), ['c1', 'c3']);
  assert.equal(older.hasMore, true, 'vẫn tính "còn nữa" theo số dòng máy chủ trả về');
  const convs = await S.listChatConversations();
  assert.deepEqual(convs.map((c) => c.customerId), ['c1']);
});

test('quản trị viên toàn quyền: không bị lọc gì', async () => {
  loginAs = 'a_super';
  S.setSession(null);
  await S.loginAdmin('chuquy', 'x');
  const st = S.getState();
  assert.deepEqual(ids(st.customers), ['c1', 'c2', 'c3']);
  assert.equal(st.zaloSendLog.length, 3);
  assert.equal(st.chatUnreadCount, 3);
  assert.equal(S.scopeStateToTerritory('a_super'), false, 'toàn quyền: không lọc');
  assert.equal(S.scopeStateToTerritory('a_staff'), true);
  assert.deepEqual(ids(S.getState().customers), ['c1', 'c3']);
});

test('màn hình: Tổng quan, Quản lý OA, Quản lý User, Hỗ trợ theo đúng địa bàn', () => {
  const overview = read('js/views/admin/overview.js');
  assert.match(overview, /const snapshots = currentRoles\(\)\.isStaff \? \[\] : S\.listMonthlySnapshots\(\);/, 'nhân viên không dùng số liệu tháng đã chốt của cả quỹ');
  const oa = read('js/views/admin/zaloOA.js');
  assert.match(oa, /const autoTile = `<button type="button" class="oa-kp oa-kp-btn g" data-auto-breakdown/, 'ô Báo lãi tự động bấm được cho mọi người vào được trang OA');
  assert.doesNotMatch(oa, /function openAutoBreakdownModal\(\) \{\n  if \(S\.getAdmin/, 'không còn chặn chỉ toàn quyền');
  const staff = read('js/views/admin/staff.js');
  assert.match(staff, /const admins = viewerIsSuper \? S\.listAdmins\(\) : \[\];/, 'nhân viên Quản lý User không thấy tài khoản quản trị');
  assert.match(staff, /\$\{viewerIsSuper \? `<button class="chip \$\{filterRole === 'admin'/);
  assert.match(staff, /\$\{viewerIsSuper \? `<div class="stat-tile c-purple">/);
  assert.doesNotMatch(staff, /tự tạo\/sửa\/xóa Use và nhân viên khác/);
  const support = read('js/views/admin/support.js');
  assert.match(support, /if \(isStaff && !S\.getCustomer\(conv\.customerId\)\) return false;/, 'hội thoại lưu sẵn trong máy cũng lọc theo địa bàn');
  const state = read('js/state.js');
  assert.match(state, /if \(state\.session\?\.role === 'admin' && Array\.isArray\(state\.admins\)\) scopeStateToTerritory\(state\.session\.id\);/);
});

test('SQL: 9 bảng gắn với khách chỉ cho nhân viên đọc trong địa bàn, cờ quyền không còn mở rộng', () => {
  const sql = read('supabase/migrations/20261216_staff_territory_scope.sql');
  const blocks = sql.split(/^do \$\$ begin$/m).slice(1);
  assert.equal(blocks.length, 9);
  for (const b of blocks) {
    assert.match(b, /exception when others then raise warning/, 'mỗi bảng lỗi riêng chỉ báo cảnh báo');
    assert.match(b, /create policy/);
  }
  assert.doesNotMatch(sql.replace(/^--.*$/gm, ''), /can_manage_users = true or|can_manage_zalo_oa = true or/, 'không còn kiểu "có cờ thì thấy hết"');
  for (const name of ['admin sees zalo send log in scope', 'admin sees zalo customers in scope', 'admin sees zalo auto send list in scope', 'super sees monthly snapshots']) {
    assert.match(sql, new RegExp(`drop policy if exists "${name}"`), `bỏ cả policy cũ trùng: ${name}`);
  }
  assert.match(sql, /a\.role = 'super' or a\.can_view_balance_sheet = true/, 'số liệu tháng đã chốt chỉ cho toàn quyền / người xem mục Quản trị');
  assert.match(sql, /select count\(\*\) as so_policy_theo_dia_ban/);
});

async function newSim(t) {
  const sim = await createAccountSim();
  t.after(() => sim.teardown());
  const staff = sim.tables.admins.find((a) => a.id === 'a_staff');
  Object.assign(staff, { can_manage_users: true, can_manage_zalo_oa: true });
  sim.addCustomer({ id: 'c1', cccd: '001', name: 'Khách Thôn 1', thon: 'Thôn 1', salt: null, hash: null });
  sim.addCustomer({ id: 'c2', cccd: '002', name: 'Khách Thôn 2', thon: 'Thôn 2', salt: null, hash: null });
  return sim;
}

test('máy chủ: danh sách gửi tự động "cả nhóm" của nhân viên chỉ gồm khách trong địa bàn', { skip }, async (t) => {
  const sim = await newSim(t);
  sim.tables.zalo_auto_send_list.push({ id: 'z1', customer_id: 'c1', contract_id: 'k1', kind: 'interest', created_by: 'a_super' },
    { id: 'z2', customer_id: 'c2', contract_id: 'k2', kind: 'interest', created_by: 'a_super' });
  const staff = await sim.call({ type: 'list-zalo-auto-overview' }, 'a_staff');
  assert.equal(staff.status, 200, JSON.stringify(staff.body));
  assert.deepEqual(staff.body.rows.map((r) => r.customerId), ['c1']);
  const sup = await sim.call({ type: 'list-zalo-auto-overview' }, 'a_super');
  assert.deepEqual(sup.body.rows.map((r) => r.customerId).sort(), ['c1', 'c2']);
});

test('máy chủ: nhân viên Quản lý User chỉ cấp tài khoản / mật khẩu / đăng xuất cho khách trong địa bàn', { skip }, async (t) => {
  const sim = await newSim(t);
  const out = await sim.call({ type: 'customer', cccd: '002', password: 'Matkhau123' }, 'a_staff');
  assert.equal(out.status, 403, JSON.stringify(out.body));
  assert.equal(sim.tables.customers.find((c) => c.id === 'c2').hash, null, 'khách ngoài địa bàn không bị cấp tài khoản');
  const unknown = await sim.call({ type: 'customer', cccd: '999', password: 'Matkhau123' }, 'a_staff');
  assert.equal(unknown.status, 403, 'nhân viên không tạo khách mới ngoài hệ thống');
  const inside = await sim.call({ type: 'customer', cccd: '001', password: 'Matkhau123' }, 'a_staff');
  assert.equal(inside.status, 200, JSON.stringify(inside.body));
  for (const type of ['reset-customer-password', 'force-logout-customer']) {
    const no = await sim.call({ type, customerId: 'c2' }, 'a_staff');
    assert.equal(no.status, 403, `${type} ngoài địa bàn`);
    const yes = await sim.call({ type, customerId: 'c1' }, 'a_staff');
    assert.equal(yes.status, 200, `${type} trong địa bàn: ${JSON.stringify(yes.body)}`);
  }
  const sup = await sim.call({ type: 'reset-customer-password', customerId: 'c2' }, 'a_super');
  assert.equal(sup.status, 200, 'toàn quyền không bị giới hạn');
});
