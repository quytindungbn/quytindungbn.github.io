// Bảo mật (docs mục 10.181): mật khẩu băm, đăng nhập, giới hạn tốc độ, CRON_SECRET, CSP, XSS, quyền cột của SQL.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { createAccountSim, canStrip } from './helpers/accountSim.mjs';
import { createSim, FUNCTION_PATH } from './helpers/reminderSim.mjs';
import { bindPrintPage } from '../js/lib/printPage.js';

const skip = canStrip ? false : 'Cần Node 22.13 trở lên (module.stripTypeScriptTypes)';
const ROOT = fileURLToPath(new URL('../', import.meta.url));
const read = (p) => readFileSync(join(ROOT, p), 'utf8');
const walk = (d) => readdirSync(d).flatMap((f) => { const p = join(d, f); return statSync(p).isDirectory() ? walk(p) : p.endsWith('.js') ? [p] : []; });
const login = (sim, role, identifier, password, ip = '10.0.0.1') => sim.call({ type: 'login', role, identifier, password }, null, { 'x-forwarded-for': ip });

async function newSim(t) {
  const sim = await createAccountSim();
  t.after(() => sim.teardown());
  return sim;
}

test('tạo tài khoản: mật khẩu băm PBKDF2, phản hồi không lộ salt và hash', { skip }, async (t) => {
  const sim = await newSim(t);
  const made = await sim.call({ type: 'customer', cccd: '079000000001', name: 'Khách A', phone: '0900000001', password: 'MatKhau123' });
  assert.equal(made.body.ok, true);
  assert.equal(made.body.customer.has_password, true);
  assert.ok(!('salt' in made.body.customer) && !('hash' in made.body.customer), 'không được trả salt/hash về trình duyệt');
  const row = sim.tables.customers.find((c) => c.cccd === '079000000001');
  assert.match(row.hash, /^pbkdf2\$1000\$[0-9a-f]{64}$/);
  assert.match(row.salt, /^[0-9a-f]{16,}$/);
  const staff = await sim.call({ type: 'staff', username: 'nv2', name: 'NV 2', password: 'MatKhau123' });
  assert.equal(staff.body.ok, true);
  assert.match(sim.tables.admins.find((a) => a.username === 'nv2').hash, /^pbkdf2\$1000\$/);
  assert.equal((await login(sim, 'customer', '079000000001', 'MatKhau123')).body.ok, true);
  assert.equal((await login(sim, 'admin', 'nv2', 'MatKhau123')).body.ok, true);
});

test('đăng nhập: không tìm thấy, sai mật khẩu hay chưa có mật khẩu đều báo giống hệt (không dò được tài khoản)', { skip }, async (t) => {
  const sim = await newSim(t);
  await sim.call({ type: 'customer', cccd: '079000000001', name: 'Khách A', password: 'MatKhau123' });
  await sim.call({ type: 'staff', username: 'nv2', name: 'NV 2', password: 'MatKhau123' });
  sim.addCustomer({ id: 'c_nopw', cccd: '079000000002', name: 'Chưa có mật khẩu', salt: null, hash: null });
  const wrong = await login(sim, 'customer', '079000000001', 'sai-mat-khau');
  const unknown = await login(sim, 'customer', '079999999999', 'sai-mat-khau');
  const noPw = await login(sim, 'customer', '079000000002', 'sai-mat-khau');
  assert.equal(wrong.body.ok, false);
  assert.deepEqual(unknown.body, wrong.body);
  assert.deepEqual(noPw.body, wrong.body);
  const aWrong = await login(sim, 'admin', 'nv2', 'sai-mat-khau');
  const aUnknown = await login(sim, 'admin', 'khong-co-nguoi-nay', 'sai-mat-khau');
  assert.equal(aWrong.body.ok, false);
  assert.deepEqual(aUnknown.body, aWrong.body);
});

test('đăng nhập: mật khẩu băm kiểu cũ (SHA-256) vẫn dùng được và tự nâng cấp lên PBKDF2', { skip }, async (t) => {
  const sim = await newSim(t);
  const salt = 'abc123def456', pw = 'MatKhauCu1';
  sim.addCustomer({ id: 'c_old', cccd: '079000000003', name: 'Mật khẩu cũ', salt, hash: createHash('sha256').update(`${salt}:${pw}`).digest('hex') });
  assert.equal((await login(sim, 'customer', '079000000003', 'khong-dung')).body.ok, false);
  assert.equal((await login(sim, 'customer', '079000000003', pw)).body.ok, true);
  const row = sim.tables.customers.find((c) => c.id === 'c_old');
  assert.match(row.hash, /^pbkdf2\$1000\$[0-9a-f]{64}$/, 'sau khi đăng nhập đúng thì đổi sang băm mới');
  assert.notEqual(row.salt, salt);
  assert.equal((await login(sim, 'customer', '079000000003', pw)).body.ok, true, 'đăng nhập lại bằng băm mới');
});

test('đăng nhập: sai 5 lần thì khóa tạm, đúng mật khẩu cũng không vào được', { skip }, async (t) => {
  const sim = await newSim(t);
  await sim.call({ type: 'customer', cccd: '079000000001', name: 'Khách A', password: 'MatKhau123' });
  for (let i = 0; i < 5; i++) assert.equal((await login(sim, 'customer', '079000000001', 'sai-mat-khau')).body.ok, false);
  const locked = await login(sim, 'customer', '079000000001', 'MatKhau123');
  assert.equal(locked.body.ok, false);
  assert.match(locked.body.reason, /tạm khóa/);
});

test('giới hạn tốc độ theo địa chỉ IP: đăng nhập 100 lần/10 phút, quên mật khẩu 10 lần/giờ', { skip }, async (t) => {
  const sim = await newSim(t);
  let last;
  for (let i = 0; i < 100; i++) { last = await login(sim, 'admin', 'khong-co', 'xxxxxxxx', '10.1.1.1'); assert.equal(last.status, 200); }
  last = await login(sim, 'admin', 'khong-co', 'xxxxxxxx', '10.1.1.1');
  assert.equal(last.status, 429, 'lần thứ 101 cùng IP bị chặn');
  assert.equal((await login(sim, 'admin', 'khong-co', 'xxxxxxxx', '10.1.1.2')).status, 200, 'IP khác không bị ảnh hưởng');
  const forgot = (ip) => sim.call({ type: 'forgot-password', cccd: '1', phone: '2' }, null, { 'x-forwarded-for': ip });
  for (let i = 0; i < 10; i++) assert.equal((await forgot('10.2.2.2')).status, 200);
  assert.equal((await forgot('10.2.2.2')).status, 429);
  assert.equal((await forgot('10.2.2.3')).status, 200);
});

test('mật khẩu tối thiểu 8 ký tự ở mọi đường đặt mật khẩu', { skip }, async (t) => {
  const sim = await newSim(t);
  const staffRow = sim.tables.admins.find((a) => a.id === 'a_staff');
  staffRow.must_change_password = true; // đổi bắt buộc sau khi được cấp mật khẩu tạm: không cần mật khẩu hiện tại
  const weak = await sim.call({ type: 'set-own-password', newPassword: '1234567' }, 'a_staff');
  assert.equal(weak.status, 400);
  assert.equal((await sim.call({ type: 'set-own-password', newPassword: 'Abcd1234' }, 'a_staff')).body.ok, true);
  assert.match(staffRow.hash, /^pbkdf2\$/);
  assert.equal((await sim.call({ type: 'staff', username: 'yeu', password: 'abc1234' })).status, 400);
  assert.equal((await sim.call({ type: 'customer', cccd: '079000000009', name: 'Yếu', password: 'abc1234' })).status, 400);
  assert.equal(sim.tables.customers.length, 0);
});

test('đăng ký nhận thông báo đẩy: chỉ nhận địa chỉ https công khai', { skip }, async (t) => {
  const sim = await newSim(t);
  sim.tables.push_subscriptions = [];
  const send = (endpoint) => sim.call({ type: 'save-push-subscription', endpoint, p256dh: 'k'.repeat(40), auth: 'a'.repeat(20) }, 'a_staff');
  const bad = ['http://fcm.googleapis.com/x', 'https://127.0.0.1/x', 'https://localhost/x', 'https://169.254.169.254/latest', 'https://metadata.internal/x',
    'https://nas.local/x', 'https://user:pw@fcm.googleapis.com/x', 'https://fcm.googleapis.com:8443/x', 'https://[::1]/x', 'https://noidot/x', `https://fcm.googleapis.com/${'a'.repeat(800)}`, 'not a url'];
  for (const endpoint of bad) assert.equal((await send(endpoint)).status, 400, endpoint.slice(0, 60));
  assert.equal(sim.tables.push_subscriptions.length, 0);
  const good = await send('https://fcm.googleapis.com/fcm/send/abc123');
  assert.equal(good.body.ok, true);
  assert.equal(sim.tables.push_subscriptions.length, 1);
});

test('send-due-reminders: sai CRON_SECRET bị từ chối; chưa đặt CRON_SECRET thì force=1 không có tác dụng', { skip }, async (t) => {
  const outside = '2026-11-04T05:00:00Z'; // 12h trưa giờ Việt Nam, ngoài khung 8h00–8h15
  const withSecret = await createSim({ now: outside });
  t.after(() => withSecret.teardown());
  assert.equal((await withSecret.invoke('', { secret: 'sai' })).status, 401);
  assert.equal((await withSecret.invoke('', { secret: '' })).status, 401);
  assert.equal((await withSecret.invoke('')).body.boQua, 'ngoài khung 8h00–8h15', 'đúng secret nhưng ngoài khung giờ thì bỏ qua');
  assert.equal((await withSecret.invoke('', { force: true })).body.boQua, undefined, 'có secret thì được ép chạy');

  const original = "const CRON_SECRET = Deno.env.get('CRON_SECRET');";
  const source = readFileSync(FUNCTION_PATH, 'utf8');
  assert.ok(source.includes(original), 'mã nguồn hàm đổi, cập nhật bài kiểm thử');
  const noSecret = await createSim({ now: outside, source: source.replace(original, 'const CRON_SECRET = undefined;') });
  t.after(() => noSecret.teardown());
  const res = await noSecret.invoke('', { secret: 'bat-ky', force: true });
  assert.equal(res.status, 200);
  assert.equal(res.body.boQua, 'ngoài khung 8h00–8h15', 'force=1 bị bỏ qua khi chưa đặt CRON_SECRET');
});

const cspOf = (html) => {
  const m = /http-equiv="Content-Security-Policy" content="([^"]+)"/.exec(html);
  assert.ok(m, 'index.html phải có thẻ CSP');
  return Object.fromEntries(m[1].split(';').map((s) => s.trim()).filter(Boolean).map((s) => { const [k, ...v] = s.split(/\s+/); return [k, v]; }));
};

test('index.html: CSP chặn script nội dòng, plugin, đổi <base>; mã băm importmap khớp', () => {
  const html = read('index.html');
  const csp = cspOf(html);
  assert.deepEqual(csp['object-src'], ["'none'"]);
  assert.deepEqual(csp['base-uri'], ["'self'"]);
  assert.deepEqual(csp['form-action'], ["'self'"]);
  assert.ok(!csp['script-src'].includes("'unsafe-inline'") && !csp['script-src'].includes("'unsafe-eval'"));
  const map = /<script type="importmap">([\s\S]*?)<\/script>/.exec(html)[1];
  assert.ok(csp['script-src'].includes(`'sha256-${createHash('sha256').update(map, 'utf8').digest('base64')}'`), 'đổi importmap thì phải tính lại mã băm');
  assert.deepEqual([...html.matchAll(/<script(?![^>]*\bsrc=)([^>]*)>/g)].map((m) => m[1].trim()), ['type="importmap"'], 'không có script nội dòng nào khác');
  assert.ok(csp['connect-src'].includes('https://img.vietqr.io'), 'app tải ảnh mã QR bằng fetch');
});

test('mọi địa chỉ ngoài trong mã đều nằm trong CSP (thêm địa chỉ mới phải sửa CSP)', () => {
  const csp = cspOf(read('index.html'));
  const allowed = new Set(Object.values(csp).flat().filter((v) => /^(https|wss):\/\//.test(v)));
  const ignore = new Set(['https://quytindungbn.github.io', 'http://www.w3.org', 'http://schemas.openxmlformats.org']);
  const found = new Set();
  for (const file of [...walk(join(ROOT, 'js')), join(ROOT, 'sw.js')]) {
    for (const m of readFileSync(file, 'utf8').matchAll(/https?:\/\/[a-zA-Z0-9.-]+/g)) found.add(m[0]);
  }
  const outside = [...found].filter((u) => !allowed.has(u) && !ignore.has(u));
  assert.deepEqual(outside, [], 'địa chỉ chưa có trong CSP');
});

test('không còn thuộc tính onclick/onerror hay liên kết javascript: trong mã', () => {
  const offenders = [];
  for (const file of [...walk(join(ROOT, 'js')), join(ROOT, 'index.html')]) {
    const src = readFileSync(file, 'utf8');
    if (/\son[a-z]+=["']|javascript:/i.test(src)) offenders.push(file.replace(ROOT, ''));
  }
  assert.deepEqual(offenders, []);
});

test('bindPrintPage: gắn nút In và ẩn logo lỗi từ cửa sổ gốc', () => {
  const events = [];
  const button = { addEventListener: (name, fn) => events.push({ target: 'button', name, fn }) };
  const broken = { complete: true, naturalWidth: 0, hidden: false, addEventListener: (name) => events.push({ target: 'broken', name }) };
  const loading = { complete: false, naturalWidth: 0, hidden: false, addEventListener: (name, fn) => events.push({ target: 'loading', name, fn }) };
  let printed = 0;
  bindPrintPage({ print: () => { printed++; }, document: { querySelector: () => button, querySelectorAll: () => [broken, loading] } });
  events.find((e) => e.target === 'button' && e.name === 'click').fn();
  assert.equal(printed, 1);
  assert.equal(broken.hidden, true, 'ảnh đã lỗi sẵn thì ẩn ngay');
  assert.equal(loading.hidden, false);
  events.find((e) => e.target === 'loading' && e.name === 'error').fn();
  assert.equal(loading.hidden, true, 'ảnh lỗi muộn cũng bị ẩn');
  assert.doesNotThrow(() => bindPrintPage({ document: { querySelector() { throw new Error('cửa sổ đã đóng'); } } }));
});

const stateSrc = read('js/state.js');
const sliceFn = (header) => {
  const i = stateSrc.indexOf(header);
  assert.ok(i >= 0, `không thấy ${header}`);
  return stateSrc.slice(i, stateSrc.indexOf('\n}\n', i) + 2);
};

test('state.js: không đọc salt/hash vào bộ nhớ ứng dụng và không lưu vào localStorage', () => {
  for (const header of ['function mapCustomerRow(', 'function mapAdminRow(']) assert.ok(!/\b(salt|hash)\b/.test(sliceFn(header)), header);
  assert.match(sliceFn('function flushPersist()'), /stripSecrets/);
  assert.match(sliceFn('function migrateState('), /delete [\w.]+\.(salt|hash)|salt|hash/);
});

test('selectColumns: thiếu has_password thì tạm đọc salt/hash, cột khác thiếu thì bỏ, lỗi quyền thì trả nguyên', async () => {
  const text = sliceFn('export async function selectColumns(').replace('export ', '');
  const selectColumns = new Function(`return (${text});`)();
  const fake = (missing, other) => {
    const calls = [];
    return { calls, from: (table) => ({ select: async (list) => {
      calls.push(list);
      const bad = list.split(',').find((c) => missing.includes(c));
      if (bad) return { data: null, error: { message: `column ${table}.${bad} does not exist` } };
      return other ? { data: null, error: { message: other } } : { data: [{ ok: 1 }], error: null };
    } }) };
  };
  const a = fake(['has_password']);
  assert.equal((await selectColumns(a, 'customers', ['id', 'name', 'has_password'])).data[0].ok, 1);
  assert.deepEqual(a.calls, ['id,name,has_password', 'id,name,salt,hash']);
  const b = fake(['co_people', 'zalo_to_co']);
  await selectColumns(b, 'customers', ['id', 'co_people', 'zalo_to_co', 'name']);
  assert.equal(b.calls.at(-1), 'id,name');
  const c = fake([], 'permission denied for table customers');
  const res = await selectColumns(c, 'customers', ['id', 'has_password']);
  assert.match(res.error.message, /permission denied/);
  assert.equal(c.calls.length, 1, 'lỗi khác không được thử lại');
});

const columnsOf = (name) => [...new RegExp(`const ${name} = \\[([^\\]]*)\\]`).exec(stateSrc)[1].matchAll(/'([a-z_]+)'/g)].map((m) => m[1]);
const schemaText = () => [read('docs/supabase-migration.md'), ...readdirSync(join(ROOT, 'supabase/migrations')).map((f) => read(`supabase/migrations/${f}`))].join('\n');
const schemaColumns = (table) => {
  const text = schemaText();
  const cols = new Set();
  for (const m of text.matchAll(new RegExp(`create table (?:if not exists )?(?:public\\.)?${table} \\(([\\s\\S]*?)\\n\\);`, 'g'))) {
    for (const line of m[1].split('\n')) { const c = /^\s+([a-z_]+)\s+[a-z]/.exec(line); if (c && !['primary', 'unique', 'constraint', 'foreign', 'check'].includes(c[1])) cols.add(c[1]); }
  }
  for (const m of text.matchAll(new RegExp(`alter table (?:if exists )?(?:public\\.)?${table}\\b([^;]*);`, 'g'))) {
    for (const a of m[1].matchAll(/add column (?:if not exists )?([a-z_]+)/g)) cols.add(a[1]);
  }
  return cols;
};

test('SQL bảo mật: loại salt/hash khỏi quyền đọc, thêm has_password; danh sách cột của web nằm trong lược đồ', () => {
  const sql = read('supabase/migrations/20261212_security_hardening.sql');
  assert.match(sql, /add column if not exists has_password boolean generated always as/);
  assert.match(sql, /column_name not in \('salt', 'hash'\)/);
  assert.match(sql, /revoke select on public\.%I from anon, authenticated/);
  assert.match(sql, /revoke insert, update, delete on public\.admins, public\.customers, public\.push_subscriptions/);
  assert.match(sql, /notify pgrst, 'reload schema'/);
  for (const [name, table] of [['CUSTOMER_COLUMNS', 'customers'], ['ADMIN_COLUMNS', 'admins']]) {
    const cols = columnsOf(name);
    assert.ok(cols.includes('has_password') && !cols.includes('salt') && !cols.includes('hash'), name);
    const known = schemaColumns(table);
    for (const c of cols.filter((x) => x !== 'has_password')) assert.ok(known.has(c), `${name}: cột ${c} không có trong lược đồ ${table}`);
  }
});

// Bề mặt tấn công XSS: dữ liệu khách/nhân viên (tên, số điện thoại, ghi chú, mã) không được chèn thẳng vào HTML.
const SINK_FIELDS = /^(name|fullName|phone|address|username|note|purpose|cccd|tempPassword|message|msg|loginId|roleLabel|heirName|coName|coPhone|bankAccountName|orgName|shortName)$/;
const BARE_PATH = /^[A-Za-z_$][\w$]*(?:\??\.[A-Za-z_$][\w$]*|\[[^\]]*\])*$/;
const SAFE_SITES = new Set([
  'views/admin/balanceSheet.js::name', // nhãn dòng cố định trong mã
  'views/admin/contractRate.js::note', // câu ghi chú do mã dựng từ số và ngày
  'views/admin/customerNotes.js::phone', // đoạn HTML đã escape ở trên
  'views/admin/importReview.js::note', // số hợp đồng không đổi
  'views/admin/loanCalc.js::name', 'views/admin/loanCalc.js::custom.note', // tên nhóm và mô tả cố định
  'views/admin/overview.js::name', // đã escapeHtml ở dòng trên
  'views/admin/staff.js::roleLabel', // nhãn vai trò cố định
  'views/admin/zaloOA.js::name', // tên mẫu và ô dữ liệu cố định
  'components/modal.js::message', 'components/ui.js::message', // tham số HTML do nơi gọi dựng sẵn
]);

test('giao diện: không chèn thẳng tên, số điện thoại, ghi chú, mã vào HTML (phải qua escapeHtml)', () => {
  const hits = [];
  for (const file of ['views', 'components'].flatMap((d) => walk(join(ROOT, 'js', d)))) {
    const src = readFileSync(file, 'utf8');
    const lines = src.split('\n');
    for (const m of src.matchAll(/\$\{([^{}]*)\}/g)) {
      const parts = m[1].split(/\s*(?:\|\||\?\?)\s*/).map((s) => s.trim());
      if (!parts.every((p) => p === "''" || p === '""' || BARE_PATH.test(p))) continue;
      const line = lines[src.slice(0, m.index).split('\n').length - 1];
      if (!line.includes('<')) continue; // không phải mẫu HTML (nhật ký, thông báo, khóa so sánh)
      for (const p of parts.filter((x) => BARE_PATH.test(x) && SINK_FIELDS.test(x.split(/\??\./).pop().replace(/\[.*$/, '')))) {
        const key = `${file.replace(join(ROOT, 'js') + '/', '')}::${p}`;
        if (!SAFE_SITES.has(key)) hits.push(`${key}  ←  ${line.trim().slice(0, 100)}`);
      }
    }
  }
  assert.deepEqual(hits, [], 'dữ liệu người dùng phải qua escapeHtml trước khi chèn vào HTML');
});

const nowSec = () => Math.floor(Date.now() / 1000);
const pushBody = { type: 'save-push-subscription', endpoint: 'https://fcm.googleapis.com/fcm/send/x1', p256dh: 'k'.repeat(40), auth: 'a'.repeat(20) };

test('thu hồi phiên: buộc đăng xuất, xóa tài khoản hay vô hiệu hóa thì mã đăng nhập cũ không dùng được nữa', { skip }, async (t) => {
  const sim = await newSim(t);
  sim.tables.push_subscriptions = [];
  const staff = sim.tables.admins.find((a) => a.id === 'a_staff');
  const old = { iat: nowSec() - 100 };
  assert.equal((await sim.call(pushBody, 'a_staff', {}, old)).body.ok, true, 'chưa bị buộc đăng xuất thì dùng được');
  assert.equal((await sim.call(pushBody, 'a_staff')).body.ok, true, 'mã cũ không có iat vẫn dùng được khi chưa bị buộc đăng xuất');
  staff.force_logout_at = new Date().toISOString();
  assert.equal((await sim.call(pushBody, 'a_staff', {}, old)).status, 401, 'mã cấp TRƯỚC lúc buộc đăng xuất bị chặn');
  assert.equal((await sim.call({ type: 'force-logout-customer', customerId: 'x' }, 'a_staff', {}, old)).status, 401);
  assert.equal((await sim.call(pushBody, 'a_staff', {}, { iat: nowSec() + 5 })).body.ok, true, 'đăng nhập lại sau đó thì dùng được');
  // quản trị toàn quyền bị thu hồi cũng không thực hiện được thao tác quản lý
  sim.addCustomer({ id: 'c1', cccd: '079000000001', name: 'Khách 1' });
  sim.tables.admins.find((a) => a.id === 'a_super').force_logout_at = new Date().toISOString();
  assert.equal((await sim.call({ type: 'force-logout-customer', customerId: 'c1' }, 'a_super', {}, old)).status, 401);
  assert.equal(sim.tables.customers[0].force_logout_at, undefined);
  // tài khoản bị xóa
  sim.tables.admins.splice(sim.tables.admins.findIndex((a) => a.id === 'a_staff'), 1);
  assert.equal((await sim.call(pushBody, 'a_staff', {}, { iat: nowSec() + 5 })).status, 401);
  // khách bị vô hiệu hóa (xóa mật khẩu) hoặc bị buộc đăng xuất
  const customerToken = { app_role: 'customer', iat: nowSec() - 100 };
  assert.equal((await sim.call(pushBody, 'c1', {}, customerToken)).body.ok, true);
  const res = await sim.call({ type: 'deactivate-customer', customerId: 'c1' });
  assert.equal(res.body.ok, true);
  assert.equal((await sim.call(pushBody, 'c1', {}, customerToken)).status, 401);
});

test('cấp lại mật khẩu thu hồi các phiên đang mở (trừ khi tự cấp lại cho chính mình)', { skip }, async (t) => {
  const sim = await newSim(t);
  sim.addCustomer({ id: 'c1', cccd: '079000000001', name: 'Khách 1' });
  const old = { iat: nowSec() - 100 };
  assert.equal((await sim.call({ type: 'reset-customer-password', customerId: 'c1', password: 'MatKhauMoi1' })).body.ok, true);
  assert.ok(sim.tables.customers[0].force_logout_at, 'khách bị đăng xuất khỏi các thiết bị cũ');
  assert.equal((await sim.call({ type: 'reset-staff-password', staffId: 'a_staff', password: 'MatKhauMoi1' })).body.ok, true);
  assert.equal((await sim.call(pushBody, 'a_staff', {}, old)).status, 401);
  const self = await sim.call({ type: 'reset-staff-password', staffId: 'a_super', password: 'MatKhauMoi1' }, 'a_super', {}, old);
  assert.equal(self.body.ok, true);
  assert.equal(sim.tables.admins.find((a) => a.id === 'a_super').force_logout_at, undefined, 'tự cấp lại cho mình thì không tự đăng xuất');
});

test('tự đổi mật khẩu: phải nhập đúng mật khẩu hiện tại (trừ lần đổi bắt buộc), thử sai quá nhiều lần bị chặn', { skip }, async (t) => {
  const sim = await newSim(t);
  await sim.call({ type: 'staff', username: 'nv9', name: 'NV 9', password: 'MatKhau123' });
  const row = sim.tables.admins.find((a) => a.username === 'nv9');
  const hashBefore = row.hash;
  const change = (payload) => sim.call({ type: 'set-own-password', ...payload }, row.id);
  assert.equal(row.must_change_password, true);
  row.must_change_password = false;
  assert.equal((await change({ newPassword: 'MatKhauMoi1' })).status, 400, 'thiếu mật khẩu hiện tại');
  assert.equal((await change({ newPassword: 'MatKhauMoi1', currentPassword: 'sai-mat-khau' })).status, 400, 'sai mật khẩu hiện tại');
  assert.equal(row.hash, hashBefore, 'mật khẩu không bị đổi');
  assert.equal((await change({ newPassword: 'MatKhauMoi1', currentPassword: 'MatKhau123' })).body.ok, true);
  assert.equal((await login(sim, 'admin', 'nv9', 'MatKhauMoi1')).body.ok, true);
  row.must_change_password = true; // vừa được cấp mật khẩu tạm: đổi bắt buộc không cần mật khẩu hiện tại
  assert.equal((await change({ newPassword: 'MatKhauMoi2' })).body.ok, true);
  for (let i = 0; i < 12; i++) await sim.call({ type: 'verify-own-password', password: 'doan-mo' }, row.id);
  assert.equal((await sim.call({ type: 'verify-own-password', password: 'doan-mo' }, row.id)).status, 429, 'dò mật khẩu bằng mã đăng nhập đánh cắp bị chặn');
});

test('web: gửi mật khẩu hiện tại khi tự đổi mật khẩu và tự đăng xuất khi phiên bị thu hồi', () => {
  assert.match(stateSrc, /type: 'set-own-password', newPassword, currentPassword: opts\.currentPassword/);
  assert.equal((stateSrc.match(/currentPassword: opts\.currentPassword \|\| ''/g) || []).length, 2, 'cả khách và nhân viên');
  assert.match(read('js/views/changePasswordSelf.js'), /setStaffPassword\(session\.id, pw1, \{ currentPassword: pwOld \}\)/);
  assert.match(read('js/views/changePasswordSelf.js'), /setCustomerPassword\(session\.id, pw1, \{ mustChangePassword: false, currentPassword: pwOld \}\)/);
  const poll = sliceFn('export async function checkForceLogout()');
  assert.match(poll, /if \(res\.error\) return;/, 'lỗi mạng thì bỏ qua lần này');
  assert.match(poll, /:gone/, 'không đọc được dòng của chính mình (phiên bị thu hồi) thì đăng xuất');
});

test('SQL thu hồi phiên: mọi bảng có policy cho tài khoản đăng nhập đều có policy "session live", trùng quy tắc với create-account', () => {
  const sql = read('supabase/migrations/20261213_session_revocation.sql');
  const listed = new Set([...sql.match(/array\[([^\]]*)\]/)[1].matchAll(/'([a-z_]+)'/g)].map((m) => m[1]));
  const withPolicy = new Set([...schemaText().matchAll(/create policy\s+(?:"[^"]+"|\w+)\s+on\s+(?:public\.)?([a-z_]+)(?![\w%.])/gi)].map((m) => m[1]));
  for (const table of withPolicy) if (table !== 'orgs') assert.ok(listed.has(table), `bảng ${table} có policy nhưng chưa có "session live"`);
  assert.match(sql, /create policy "session live update" on public\.orgs as restrictive for update/);
  assert.match(sql, /security definer set search_path = ''/);
  assert.match(sql, /\(auth\.jwt\(\) ->> 'iat'\)::numeric \+ 1/, 'cùng cách so iat + 1 giây với sessionRevoked');
  assert.match(read('supabase/functions/create-account/index.ts'), /forced >= \(iat \+ 1\) \* 1000/);
  assert.match(sql, /c\.has_password/, 'khách bị vô hiệu hóa (xóa mật khẩu) thì phiên cũ bị thu hồi');
  assert.match(sql, /create policy "customer creates own request" on public\.requests for insert/);
  assert.match(sql, /create policy "admins see all calls" on public\.call_log for select using \(\(auth\.jwt\(\) ->> 'app_role'\) = 'admin'\)/, 'ai cũng hỗ trợ được thôn khác: nhật ký cuộc gọi không giới hạn theo thôn');
  assert.match(sql, /create policy "admin updates requests" on public\.requests for update using \(\(auth\.jwt\(\) ->> 'app_role'\) = 'admin'\);/);
  assert.doesNotMatch(sql, /create policy "admins see calls in scope"/);
  assert.match(sql, /alter table public\.requests add column if not exists read_at timestamptz/, 'project chưa chạy bước read_at của docs mục 10.24 vẫn chạy được');
  assert.match(sql, /grant update \(status, read_at\) on public\.requests to authenticated/);
  assert.match(sql, /raise warning 'Bỏ qua phần siết việc khách tạo yêu cầu/, 'phần tùy chọn không làm hỏng phần thu hồi phiên');
  assert.match(sql, /select\s+\(select count\(\*\) from pg_policies[^;]*as so_bang_session_live/, 'có bảng kết quả cuối file');
  assert.ok(sql.indexOf('add column if not exists read_at') < sql.indexOf('create policy "customer creates own request"'), 'thêm cột trước khi policy dùng nó');
});

test('service worker: bấm thông báo chỉ mở địa chỉ cùng nguồn với ứng dụng', () => {
  assert.match(read('sw.js'), /target\.origin !== self\.location\.origin\) target = new URL\('\.\/', self\.location\.origin\)/);
});
