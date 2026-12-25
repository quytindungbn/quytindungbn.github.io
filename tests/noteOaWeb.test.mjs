// Ô tích "Gửi Zalo OA kèm số gốc cần thu" trong ghi chú Thu gốc hàng tháng — phần ứng dụng web (docs mục 10.158):
// lưu cờ vào cơ sở dữ liệu (chỉ gửi cột mới khi cần để chưa chạy SQL vẫn lưu ghi chú bình thường), ô tích, nhãn trên thẻ ghi chú, kiểu dáng.
import test, { mock } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { readFileSync } from 'node:fs';
import { escapeHtml, formatVND } from '../js/utils.js';
import { repeatLabel, noteOaEligible, noteState, pillLabel, formatVnDate, dayMonthTile, isoOf } from '../js/lib/customerNotes.js';
import { vnWall, vnNow } from '../js/lib/vnTime.js';
import { daysBetween } from '../js/utils.js';
import { colorFor, initials } from '../js/utils.js';

// state.js nạp thư viện Supabase từ trình duyệt: giả lập, ghi lại mọi lệnh ghi vào bảng customer_notes
globalThis.__noteCalls = [];
globalThis.__noteError = null;
const chain = (table, op, payload) => new Proxy(function () {}, {
  get(_, prop) {
    if (prop === 'then') {
      return (resolve) => {
        if (table === 'customer_notes' && (op === 'insert' || op === 'update')) globalThis.__noteCalls.push({ op, payload });
        resolve({ data: [{ id: 'x' }], error: table === 'customer_notes' ? globalThis.__noteError : null });
      };
    }
    return (...args) => (['insert', 'update', 'upsert', 'delete'].includes(String(prop)) ? chain(table, String(prop), args[0]) : chain(table, op, payload));
  },
  apply() { return undefined; },
});
globalThis.__sbFake = { from: (table) => chain(table, 'select', null) };
register('data:text/javascript,' + encodeURIComponent(`
export async function resolve(specifier, context, next) {
  if (specifier === '@supabase/supabase-js') return { url: 'data:text/javascript,export const createClient = () => globalThis.__sbFake', shortCircuit: true };
  return next(specifier, context);
}`));
globalThis.fetch = async () => ({ ok: true, json: async () => ({}) }); // logUiAction gọi hàm máy chủ, không cần mạng thật
const CUSTOMER = { id: 'c1', name: 'Nguyễn Văn A', thon: 'Thôn 1', xom: 'Xóm 1', phone: '0910000001' };
const OLD_NOTE = { id: 'n1', customerId: 'c1', contractId: 'k465', text: 'Thu gốc hàng tháng 2 triệu.', kind: 'monthly', afterDays: null, monthlyDay: 23, remindOn: '2026-12-23', amount: 2000000, visibility: 'all', status: 'open', oaPrincipal: false, createdBy: 'a1', createdByName: 'Quản trị viên', createdAt: '2026-10-26T01:00:00Z', updatedAt: '2026-10-26T01:00:00Z' };
globalThis.localStorage = {
  getItem: () => JSON.stringify({
    org: {}, admins: [{ id: 'a1', name: 'Quản trị viên', role: 'super', allowedThon: [], allowedXom: [] }], customers: [CUSTOMER],
    contracts: [{ id: 'k465', customerId: 'c1', code: '465/26', balance: 36e6, status: 'dang_vay', dueDate: '2027-04-09' }],
    session: { id: 'a1', role: 'admin', sbToken: 'tok' }, customerNotes: [{ ...OLD_NOTE }],
  }),
  setItem() {},
};
const S = await import('../js/state.js');
await S.init();

const DRAFT = { customerId: 'c1', contractId: 'k465', text: 'Thu gốc hàng tháng 2 triệu.', kind: 'monthly', monthlyDay: 23, amount: '2.000.000', visibility: 'all' };
const last = () => globalThis.__noteCalls[globalThis.__noteCalls.length - 1];
const reset = () => { globalThis.__noteCalls.length = 0; globalThis.__noteError = null; S.getState().customerNotes = [{ ...OLD_NOTE }]; };

test('lưu ghi chú mới đã tích: ghi cột zalo_oa = true, ghi chú trong bộ nhớ có oaPrincipal', async () => {
  reset();
  const res = await S.saveNote({ ...DRAFT, oaPrincipal: true });
  assert.equal(res.ok, true, JSON.stringify(res));
  assert.equal(last().op, 'insert');
  assert.equal(last().payload.zalo_oa, true);
  assert.equal(last().payload.amount, 2000000);
  assert.equal(res.note.oaPrincipal, true);
});

test('lưu ghi chú mới KHÔNG tích: không gửi cột zalo_oa nên chưa chạy SQL vẫn lưu được như trước', async () => {
  reset();
  const res = await S.saveNote({ ...DRAFT });
  assert.equal(res.ok, true);
  assert.equal('zalo_oa' in last().payload, false);
  assert.equal(res.note.oaPrincipal, false);
  const plain = await S.saveNote({ customerId: 'c1', text: 'Ghi chú thường', kind: 'none', oaPrincipal: true });
  assert.equal(plain.ok, true);
  assert.equal('zalo_oa' in last().payload, false, 'ghi chú không đủ điều kiện thì không bao giờ ghi cờ');
  assert.equal(plain.note.oaPrincipal, false);
});

test('sửa ghi chú: chỉ ghi cột zalo_oa khi cờ đổi; đổi sang kiểu không hợp lệ hoặc xóa số tiền thì tự bỏ tích', async () => {
  reset();
  let res = await S.saveNote({ ...DRAFT, oaPrincipal: false }, 'n1');
  assert.equal(res.ok, true);
  assert.equal(last().op, 'update');
  assert.equal('zalo_oa' in last().payload, false, 'cờ không đổi thì không ghi');
  res = await S.saveNote({ ...DRAFT, oaPrincipal: true }, 'n1');
  assert.equal(last().payload.zalo_oa, true);
  assert.equal(res.note.oaPrincipal, true);
  res = await S.saveNote({ ...DRAFT, oaPrincipal: true }, 'n1');
  assert.equal('zalo_oa' in last().payload, false, 'đã tích sẵn, giữ nguyên thì không ghi lại');
  res = await S.saveNote({ ...DRAFT, oaPrincipal: false }, 'n1');
  assert.equal(last().payload.zalo_oa, false, 'bỏ tích');
  assert.equal(res.note.oaPrincipal, false);
  await S.saveNote({ ...DRAFT, oaPrincipal: true }, 'n1');
  res = await S.saveNote({ ...DRAFT, kind: 'date', date: '2026-12-23', oaPrincipal: true }, 'n1');
  assert.equal(last().payload.zalo_oa, false, 'đổi sang Ngày cụ thể thì tự bỏ tích');
  await S.saveNote({ ...DRAFT, oaPrincipal: true }, 'n1');
  res = await S.saveNote({ ...DRAFT, amount: '', oaPrincipal: true }, 'n1');
  assert.equal(last().payload.zalo_oa, false, 'xóa số cần thu thì tự bỏ tích');
});

test('đánh dấu "Đã thu" / "Hoãn" giữ nguyên cờ gửi OA của ghi chú hàng tháng', async () => {
  reset();
  S.getState().customerNotes = [{ ...OLD_NOTE, oaPrincipal: true }];
  const done = await S.completeNote('n1');
  assert.equal(done.ok, true, JSON.stringify(done));
  const note = S.getState().customerNotes.find((n) => n.id === 'n1');
  assert.equal(note.oaPrincipal, true);
  assert.equal(note.status, 'open', 'ghi chú hàng tháng vẫn mở: tháng sau và gửi tay vẫn báo gốc cần thu, chỉ xóa ghi chú mới dừng');
  assert.ok(note.remindOn > '2026-12-23', 'ngày chuyển sang kỳ tiếp theo');
  assert.equal('zalo_oa' in last().payload, false, 'cờ không bị ghi đè');
  assert.equal('status' in last().payload, false, 'không đóng ghi chú');
  const again = await S.completeNote('n1');
  assert.equal(again.ok, true);
  assert.equal(S.getState().customerNotes.find((n) => n.id === 'n1').status, 'open', 'bấm Đã thu nhiều tháng liền vẫn mở');
  assert.equal(S.getState().customerNotes.find((n) => n.id === 'n1').oaPrincipal, true);
});

test('chưa chạy SQL mà tích rồi lưu: báo rõ cần chạy SQL ghi chú gửi OA, không nhầm với lỗi thiếu bảng', async () => {
  reset();
  globalThis.__noteError = { code: 'PGRST204', message: "Could not find the 'zalo_oa' column of 'customer_notes' in the schema cache" };
  const res = await S.saveNote({ ...DRAFT, oaPrincipal: true });
  assert.equal(res.ok, false);
  assert.match(res.reason, /Chưa thêm cột "Gửi Zalo OA kèm gốc"/);
  assert.match(res.reason, /mục 10\.158/);
  globalThis.__noteError = { code: '42P01', message: 'relation "customer_notes" does not exist' };
  const noTable = await S.saveNote({ ...DRAFT });
  assert.match(noTable.reason, /Chưa tạo bảng ghi chú/);
});

// ───────── ô tích và nhãn trên thẻ: chạy mã của giao diện ─────────
const view = readFileSync(new URL('../js/views/admin/customerNotes.js', import.meta.url), 'utf8');
const slice = (from, to) => view.slice(view.indexOf(from), view.indexOf(to));
const ic = (name) => `<svg data-i="${name}"></svg>`;
const { oaBlockHtml } = new Function('ic', 'noteOaEligible', 'formatVND', `${slice('function oaBlockHtml', 'function whenHtml')}\nreturn { oaBlockHtml };`)(ic, noteOaEligible, formatVND);
const { chipsHtml } = new Function('ic', 'repeatLabel', 'escapeHtml', 'contractCodeOf', 'noteOaEligible', `${slice('function oaChipHtml', 'function amountHtml')}\nreturn { chipsHtml };`)(ic, repeatLabel, escapeHtml, () => '465/26', noteOaEligible);
// danh sách "Nhắc việc đến hạn" (ngoài trang chủ): chạy mã thật của dueRowHtml với hàm thật của thư viện
const tileHtml = (note) => { const t = note.remindOn ? dayMonthTile(note.remindOn) : null; return t ? `<div class="nt-date"><span>${t.month}</span><b>${t.day}</b></div>` : ''; };
const { dueRowHtml } = new Function('ic', 'repeatLabel', 'escapeHtml', 'contractCodeOf', 'noteOaEligible', 'noteState', 'tileHtml', 'pillLabel', 'formatVND', 'colorFor', 'initials', 'formatVnDate', 'actionsHtml', 'isoOf', 'vnWall',
  `${slice('function oaChipHtml', 'function amountHtml')}\n${slice('function dueRowHtml', 'function dueBodyHtml')}\nreturn { dueRowHtml };`)(ic, repeatLabel, escapeHtml, () => '466/26', noteOaEligible, noteState, tileHtml, pillLabel, formatVND, colorFor, initials, formatVnDate, () => '', isoOf, vnWall);
const text = (html) => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();

test('ô tích: tiêu đề "Gửi Zalo OA kèm số gốc cần thu" và trong ô chỉ ghi "Gốc phải trả: <số tiền> + Số tiền lãi" (đã bỏ câu "Khi hệ thống tự gửi…")', () => {
  const html = oaBlockHtml({ kind: 'monthly', contractId: 'k465', amount: '2000000', oa: true });
  assert.equal(text(html), 'Gửi Zalo OA kèm số gốc cần thu Gốc phải trả: 2.000.000 ₫ + Số tiền lãi');
  assert.match(html, /<input type="checkbox" id="nf-oa" checked>/);
  assert.match(html, /class="nt-oa on"/);
  assert.ok(!/Khi hệ thống tự gửi|Gần đến hạn|Báo lãi/.test(html), 'không còn câu giải thích dài');
  const off = oaBlockHtml({ kind: 'monthly', contractId: 'k465', amount: '2000000', oa: false });
  assert.match(off, /<input type="checkbox" id="nf-oa">/);
  assert.match(off, /class="nt-oa"/);
  assert.equal(text(oaBlockHtml({ kind: 'monthly', contractId: 'k465', amount: '3500000', oa: false })), 'Gửi Zalo OA kèm số gốc cần thu Gốc phải trả: 3.500.000 ₫ + Số tiền lãi', 'số tiền theo ô Số tiền cần thu');
});

test('ô tích chỉ hiện khi ghi chú Hàng tháng + gắn một hợp đồng + có số tiền cần thu', () => {
  const ok = { kind: 'monthly', contractId: 'k465', amount: '2000000', oa: true };
  assert.notEqual(oaBlockHtml(ok), '');
  for (const bad of [{ kind: 'date' }, { kind: 'after' }, { kind: 'none' }, { contractId: null }, { amount: '' }, { amount: '0' }]) assert.equal(oaBlockHtml({ ...ok, ...bad }), '', JSON.stringify(bad));
});

test('thẻ ghi chú: nhãn "Zalo OA · kèm gốc" chỉ hiện khi đã tích và ghi chú còn hợp lệ', () => {
  const note = { kind: 'monthly', monthlyDay: 23, contractId: 'k465', amount: 2000000, visibility: 'all', remindOn: '2026-12-23', oaPrincipal: true };
  assert.match(text(chipsHtml(note)), /HĐ 465\/26 Hàng tháng · ngày 23 Nhắc mọi nhân viên Zalo OA · kèm gốc/);
  assert.ok(!/Zalo OA/.test(chipsHtml({ ...note, oaPrincipal: false })));
  assert.ok(!/Zalo OA/.test(chipsHtml({ ...note, kind: 'none' })), 'hợp đồng đã tất toán thì ghi chú thành thường, bỏ nhãn');
  assert.ok(!/Zalo OA/.test(chipsHtml({ ...note, amount: null })));
  assert.ok(!/Zalo OA/.test(chipsHtml({ ...note, contractId: null })));
});

test('Nhắc việc đến hạn (ngoài trang chủ): ghi chú đã tích Zalo OA kèm gốc cũng hiện nhãn "Zalo OA · kèm gốc"; chưa tích hoặc không còn hợp lệ thì không hiện', () => {
  const note = { id: 'n1', kind: 'monthly', monthlyDay: 10, contractId: 'k466', amount: 2000000, oaPrincipal: true, text: 'Thu gốc hàng tháng 2tr', remindOn: '2026-12-10', createdByName: 'Quản trị viên', createdAt: '2026-10-26T01:00:00Z' };
  const row = dueRowHtml(note, '2026-12-10');
  assert.match(text(row), /Thu gốc hàng tháng 2tr .*HĐ 466\/26 Hàng tháng · ngày 10 Zalo OA · kèm gốc/);
  assert.match(row, /<span class="nt-chip oa"[^>]*>.*Zalo OA · kèm gốc<\/span><\/div>/, 'nhãn nằm trong cùng hàng nhãn với HĐ và kiểu lặp, dùng đúng kiểu .nt-chip.oa');
  assert.ok(row.includes('2.000.000 ₫'), 'số tiền cần thu vẫn ở bên phải');
  assert.ok(!/Zalo OA/.test(dueRowHtml({ ...note, oaPrincipal: false }, '2026-12-10')), 'chưa tích');
  for (const bad of [{ kind: 'none' }, { kind: 'date' }, { contractId: null }, { amount: null }, { amount: 0 }]) {
    assert.ok(!/Zalo OA/.test(dueRowHtml({ ...note, ...bad }, '2026-12-10')), JSON.stringify(bad));
  }
  // cùng một hàm cho cả hai nơi: thẻ ghi chú và danh sách Nhắc việc ra cùng một nhãn
  const label = (html) => (html.match(/<span class="nt-chip oa"[\s\S]*?<\/span>/) || [''])[0];
  assert.equal(label(dueRowHtml(note, '2026-12-10')), label(chipsHtml(note)));
});

test('nối dây: bấm ô tích đổi trạng thái và vẽ lại, ô cập nhật theo số tiền / hợp đồng / kiểu nhắc, bản nháp gửi kèm oaPrincipal; có kiểu dáng', () => {
  assert.match(view, /<div id="nf-oa-wrap">\$\{oaBlockHtml\(f\)\}<\/div>/);
  assert.match(view, /q\('#nf-oa-wrap'\)\.innerHTML = oaBlockHtml\(f\); \};/, 'làm mới cùng lúc với dòng "Nhắc lần đầu"');
  assert.match(view, /if \(e\.target\.id === 'nf-oa'\) \{ f\.oa = e\.target\.checked;/);
  assert.match(view, /visibility: f\.visibility, oaPrincipal: f\.oa \}/);
  const css = readFileSync(new URL('../css/styles.css', import.meta.url), 'utf8');
  for (const rule of ['.nt-oa {', '.nt-oa.on {', '.nt-oa .cb {', '.nt-oa.on .cb {', '.nt-chip.oa {']) assert.ok(css.includes(rule), rule);
});

// ───────── ngày nhắc đầu tiên của ghi chú hàng tháng (docs mục 10.159) ─────────
const TODAY_1209 = () => mock.timers.enable({ apis: ['Date'], now: new Date('2026-12-09T03:00:00Z') }); // 09/12/2026, 10h sáng giờ Việt Nam

test('ghi chú hàng tháng mới: hôm nay 09/12 chọn ngày 10 thì nhắc 10/12/2026, không tự đẩy sang 10/01/2027', async (t) => {
  TODAY_1209();
  t.after(() => mock.timers.reset());
  reset();
  const res = await S.saveNote({ ...DRAFT, monthlyDay: 10 });
  assert.equal(res.ok, true, JSON.stringify(res));
  assert.equal(last().payload.remind_on, '2026-12-10');
  assert.equal(res.note.remindOn, '2026-12-10');
  const same = await S.saveNote({ ...DRAFT, monthlyDay: 9 });
  assert.equal(same.note.remindOn, '2026-12-09', 'đúng hôm nay');
  const past = await S.saveNote({ ...DRAFT, monthlyDay: 8 });
  assert.equal(past.note.remindOn, '2027-01-08', 'ngày đã qua thì tháng sau');
});

test('ghi chú hàng tháng đã lưu với ngày bị cách cũ đẩy sang tháng sau (chưa Đã thu / Hoãn): bấm Lưu thì tính lại về ngày gần nhất; đã Đã thu / Hoãn, ghi chú trễ hoặc đúng nhịp thì giữ nguyên', async (t) => {
  TODAY_1209();
  t.after(() => mock.timers.reset());
  const keep = (over) => { reset(); S.getState().customerNotes = [{ ...OLD_NOTE, monthlyDay: 10, remindOn: '2027-01-10', ...over }]; S.getState().customerNoteLog = []; };
  // bị đẩy sang 10/01/2027 bởi cách tính cũ, chưa thao tác lần nào
  keep();
  let res = await S.saveNote({ ...DRAFT, monthlyDay: 10 }, 'n1');
  assert.equal(res.ok, true, JSON.stringify(res));
  assert.equal(last().payload.remind_on, '2026-12-10');
  assert.equal(res.note.remindOn, '2026-12-10');
  // đã bấm Đã thu: ngày sang tháng sau là đúng, giữ nguyên
  keep();
  S.getState().customerNoteLog = [{ id: 'l1', noteId: 'n1', customerId: 'c1', action: 'done' }];
  res = await S.saveNote({ ...DRAFT, monthlyDay: 10 }, 'n1');
  assert.equal(last().payload.remind_on, '2027-01-10', 'Đã thu');
  // đã Hoãn
  keep({ remindOn: '2026-12-20' });
  S.getState().customerNoteLog = [{ id: 'l2', noteId: 'n1', customerId: 'c1', action: 'snooze' }];
  res = await S.saveNote({ ...DRAFT, monthlyDay: 10 }, 'n1');
  assert.equal(last().payload.remind_on, '2026-12-20', 'Hoãn');
  // ghi chú trễ (ngày 8, hôm nay 09/12, chưa bấm Đã thu): vẫn trễ, không bị đưa sang tháng sau hay kéo về
  keep({ monthlyDay: 8, remindOn: '2026-12-08' });
  res = await S.saveNote({ ...DRAFT, monthlyDay: 8 }, 'n1');
  assert.equal(last().payload.remind_on, '2026-12-08', 'trễ');
  // đúng nhịp (ngày 23, nhắc 23/12)
  keep({ monthlyDay: 23, remindOn: '2026-12-23' });
  res = await S.saveNote({ ...DRAFT, monthlyDay: 23 }, 'n1');
  assert.equal(last().payload.remind_on, '2026-12-23', 'đúng nhịp');
  // đổi ngày trong tháng thì tính lại như trước
  keep({ monthlyDay: 10, remindOn: '2026-12-10' });
  res = await S.saveNote({ ...DRAFT, monthlyDay: 11 }, 'n1');
  assert.equal(last().payload.remind_on, '2026-12-11', 'đổi ngày');
  // ghi chú kiểu khác không bị đụng
  keep({ kind: 'date', monthlyDay: null, remindOn: '2027-01-10' });
  res = await S.saveNote({ ...DRAFT, kind: 'date', date: '2027-01-10' }, 'n1');
  assert.equal(last().payload.remind_on, '2027-01-10', 'ngày cụ thể giữ nguyên');
});

// ───────── giới hạn 5 ngày gửi Zalo OA tay: chỉ quản trị toàn quyền được bỏ qua (docs mục 10.176) ─────────
const customersSrc = readFileSync(new URL('../js/views/admin/customers.js', import.meta.url), 'utf8');
const oaStateOf = (bypass, sentAt) => new Function('S', 'manualOaSentAt', 'daysBetween', 'vnWall', 'vnNow',
  `${customersSrc.slice(customersSrc.indexOf('function manualOaState'), customersSrc.indexOf('async function sendManualOa'))}\nreturn manualOaState;`)(
  { isZaloCustomer: () => true, lastSuccessfulZaloSend: () => (sentAt ? { sentAt, triggeredBy: 'manual' } : null), canBypassOaCooldown: () => bypass }, new Map(), daysBetween, vnWall, vnNow);

test('canBypassOaCooldown: chỉ tài khoản quản trị toàn quyền; nhân viên và khách thì không', () => {
  const st = S.getState();
  const [admins0, session0] = [st.admins, st.session];
  try {
    assert.equal(S.canBypassOaCooldown(), true);
    st.admins = [{ id: 'a1', name: 'Nhân viên', role: 'staff', allowedThon: ['Thôn 1'], allowedXom: [] }];
    assert.equal(S.canBypassOaCooldown(), false);
    st.admins = admins0; st.session = { id: 'c1', role: 'customer' };
    assert.equal(S.canBypassOaCooldown(), false);
  } finally { st.admins = admins0; st.session = session0; }
});

test('màn hình hợp đồng: còn 5 ngày giới hạn thì nhân viên bị chặn (blocked), quản trị toàn quyền không bị chặn nhưng vẫn có số ngày còn lại để hiện cảnh báo đỏ', (t) => {
  mock.timers.enable({ apis: ['Date'], now: new Date('2026-12-10T01:00:00Z') }); // 8h sáng 10/12 giờ Việt Nam
  t.after(() => mock.timers.reset());
  const sent = '2026-12-09T23:43:00Z'; // 06:43 ngày 10/12 giờ Việt Nam
  assert.deepEqual([oaStateOf(false, sent)({ id: 'k', customerId: 'c1' })].map((x) => [x.cooldownDaysLeft, x.blocked]), [[5, true]]);
  assert.deepEqual([oaStateOf(true, sent)({ id: 'k', customerId: 'c1' })].map((x) => [x.cooldownDaysLeft, x.blocked]), [[5, false]]);
  assert.deepEqual([oaStateOf(false, '2026-12-05T01:00:00Z')({ id: 'k', customerId: 'c1' })].map((x) => [x.cooldownDaysLeft, x.blocked]), [[0, false]], 'đủ 5 ngày');
  assert.deepEqual([oaStateOf(false, null)({ id: 'k', customerId: 'c1' })].map((x) => [x.cooldownDaysLeft, x.blocked]), [[0, false]], 'chưa gửi lần nào');
});

test('mã nguồn màn hình hợp đồng: nút gửi chỉ tắt khi bị chặn (blocked); dòng cảnh báo đỏ vẫn hiện theo số ngày còn lại', () => {
  assert.ok(customersSrc.includes("id=\"btn-zalo-manual-ct\" ${!inZaloList || zaloBlocked ? 'disabled' : ''}"));
  assert.ok(customersSrc.includes("${!oa.inZaloList || oa.blocked || manualOaSending.has(ct.id) ? 'disabled' : ''}"));
  assert.equal((customersSrc.match(/!st\.inZaloList \|\| st\.blocked/g) || []).length, 2);
  assert.ok(!/cooldownDaysLeft > 0 \? 'disabled'|CooldownDaysLeft > 0 \? 'disabled'|\|\| st\.cooldownDaysLeft > 0/.test(customersSrc), 'không còn tắt nút theo số ngày còn lại');
  assert.match(customersSrc, /if \(zaloCooldownDaysLeft > 0\) \{\s*return link\(' text-danger', /, 'cảnh báo đỏ giữ nguyên');
  assert.ok(customersSrc.includes("(còn <strong style=\"white-space:nowrap\">${zaloCooldownDaysLeft} ngày</strong> gửi lại được)`);"), 'lời cảnh báo: Đã gửi bằng tay ngày …, (còn N ngày gửi lại được)');
  assert.ok(!customersSrc.includes('mới gửi lại được (giới hạn 5 ngày/lần)') && !customersSrc.includes('gần nhất ngày <strong>'), 'bỏ lời cũ');
});

test('bấm dòng "Đã gửi … ngày …" mở lịch sử gửi OA của khách hàng đó', () => {
  const from = customersSrc.indexOf('function zaloHintHtml');
  const src = customersSrc.slice(from, customersSrc.indexOf('function zaloAutoStatusHtml'));
  const hint = new Function('icon', 'formatDate', 'vnWall', `${src}\nreturn zaloHintHtml;`)(() => '', () => '21/12/2026', (x) => x);
  for (const days of [1, 0]) {
    const out = hint(true, days, { sentAt: '2026-12-21T01:00:00Z', triggeredBy: 'manual' });
    assert.match(out, /^<button type="button" class="field-hint zalo-history-link[^"]*" data-zalo-history/);
    assert.match(out, /Đã gửi bằng tay ngày <strong>21\/12\/2026<\/strong>/);
  }
  assert.doesNotMatch(hint(false, 0, null), /data-zalo-history/, 'chưa có trong Danh sách OA thì không phải nút');
  assert.equal(hint(true, 0, null), '', 'chưa gửi lần nào thì không có dòng');
  assert.match(customersSrc, /closest\('\[data-zalo-history\]'\)\) openCustomerSendHistory\(customerId, loadHistory\(\)\);/);
  const state = readFileSync(new URL('../js/state.js', import.meta.url), 'utf8');
  assert.match(state, /fetchCustomerZaloSendLog[\s\S]{0,300}\.eq\('customer_id', customerId\)[\s\S]{0,200}keepInMyTerritory/, 'mọi hợp đồng của khách đó, đúng địa bàn được xem');
});
