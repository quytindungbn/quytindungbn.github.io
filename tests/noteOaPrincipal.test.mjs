// Ghi chú "Thu gốc hàng tháng" đã tích "Gửi Zalo OA kèm số gốc cần thu": tin Zalo gửi tay và gửi tự động đều dùng mẫu Gần đến hạn,
// Gốc phải trả = số cần thu của ghi chú (không quá dư nợ gốc còn lại) + lãi đến ngày gửi (docs mục 10.158). Chạy THẬT hai Edge Function.
import test, { mock } from 'node:test';
import assert from 'node:assert/strict';
import { createSim, canStrip } from './helpers/reminderSim.mjs';
import { createAccountSim } from './helpers/accountSim.mjs';
import { zaloNotePick, zaloPickWithNote, zaloPayVerb } from '../js/lib/zaloTemplateData.js';
import { zaloMessageCard } from '../js/lib/zaloMessageView.js';

const skip = canStrip ? false : 'Cần Node 22.13 trở lên (module.stripTypeScriptTypes)';
const NOW = '2026-12-09T01:00:00Z'; // 8h00 giờ Việt Nam, 09/12/2026
// Lãi tính tay bằng số nguyên (lãi suất nhân 100) để 13.500 làm tròn lên 14.000 như phần mềm quỹ, không dính sai số số thực
const hand = (balance, days, rate) => Math.round((balance * days * Math.round(rate * 100)) / 3650000 / 1000) * 1000;
const NOTE = { id: 'n1', contract_id: 'k465', kind: 'monthly', amount: 2e6, remind_on: '2026-12-23', status: 'open', zalo_oa: true };
const CONTRACT = { id: 'k465', code: '465/26', customer_id: 'c1', principal: 36e6, balance: 36e6, interest_rate: 10.95, disbursed_date: '2026-04-09', due_date: '2027-04-09', interest_paid_until: '2026-11-09' };
const ORG = { zalo_template_interest_id: 'T_LAI', zalo_template_near_due_id: 'T_GAN', zalo_template_overdue_id: 'T_QUA', zalo_template_due_id: null, zalo_near_due_days: 15 };

// ───────── lõi dùng chung (3 bản giống hệt: web, create-account, send-due-reminders) ─────────
test('zaloNotePick: số cần thu, không quá dư nợ gốc còn lại; ghi chú gần ngày nhất; bỏ qua ghi chú không áp dụng', () => {
  const pick = (notes, balance = 36e6, main = 300, today = '2026-12-09') => zaloNotePick(notes, balance, main, today);
  assert.deepEqual(pick([NOTE]), { amount: 2e6, dueIso: '2026-12-23', daysLeft: 14 });
  assert.equal(pick([NOTE], 1.5e6).amount, 1.5e6, 'dư nợ còn ít hơn số cần thu thì lấy dư nợ gốc');
  assert.equal(pick([NOTE], 2e6).amount, 2e6, 'bằng nhau thì như nhau');
  assert.equal(pick([NOTE], 0), null, 'hết dư nợ');
  assert.deepEqual(pick([{ ...NOTE, amount: 5e6, remind_on: '2026-12-30' }, NOTE]), { amount: 2e6, dueIso: '2026-12-23', daysLeft: 14 }, 'gần ngày nhất');
  assert.equal(pick([{ ...NOTE, amount: 1e6 }, { ...NOTE, id: 'n2', amount: 3e6 }]).amount, 3e6, 'cùng ngày thì số lớn hơn, không phụ thuộc thứ tự');
  assert.equal(pick([{ ...NOTE, id: 'n2', amount: 3e6 }, { ...NOTE, amount: 1e6 }]).amount, 3e6);
  assert.equal(pick([{ ...NOTE, zalo_oa: false }]), null, 'chưa tích');
  assert.equal(pick([{ ...NOTE, zalo_oa: undefined }]), null);
  assert.equal(pick([{ ...NOTE, status: 'done' }]), null, 'đã xong');
  assert.equal(pick([{ ...NOTE, kind: 'date' }]), null, 'chỉ ghi chú hàng tháng');
  assert.equal(pick([{ ...NOTE, amount: 0 }]), null, 'không có số cần thu');
  assert.equal(pick([{ ...NOTE, amount: null }]), null);
  assert.equal(pick([{ ...NOTE, remind_on: null }]), null);
  assert.equal(pick([{ ...NOTE, remind_on: '2026-12-08' }]), null, 'quá ngày mà chưa bấm Đã thu thì không dùng ghi chú');
  assert.deepEqual(pick([{ ...NOTE, remind_on: '2026-12-09' }]), { amount: 2e6, dueIso: '2026-12-09', daysLeft: 0 }, 'đúng ngày hôm nay vẫn tính');
  assert.equal(pick([NOTE], 36e6, -3), null, 'hợp đồng đã quá hạn: tin Quá hạn như cũ');
  assert.equal(pick([NOTE], 36e6, 14), null, 'hợp đồng đến hạn cùng ngày với ghi chú: tin của hợp đồng');
  assert.equal(pick([NOTE], 36e6, 10), null, 'hợp đồng đến hạn sớm hơn ghi chú');
  assert.equal(pick([NOTE], 36e6, 15).amount, 2e6, 'hợp đồng đến hạn sau ghi chú một ngày: dùng ghi chú');
  assert.equal(pick(null), null);
  assert.equal(pick([NOTE], 36e6, 300, 'hôm nay'), null);
});

test('zaloPickWithNote / zaloPayVerb: mẫu Gần đến hạn (hoặc mẫu Đến hạn cũ), thiếu ID mẫu thì giữ mẫu thường; nội dung chuyển khoản không ghi "tất toán"', () => {
  const note = { amount: 2e6, dueIso: '2026-12-23', daysLeft: 14 };
  const p = zaloPickWithNote(300, ORG, note);
  assert.deepEqual([p.kind, p.logKind, p.templateId, p.label, p.due, p.note], ['gan_den_han', 'gan_den_han', 'T_GAN', 'Gần đến hạn', true, note]);
  const legacy = zaloPickWithNote(300, { ...ORG, zalo_template_near_due_id: null, zalo_template_due_id: 'T_HAN' }, note);
  assert.deepEqual([legacy.templateId, legacy.logKind], ['T_HAN', 'den_han'], 'mẫu Đến hạn cũ dùng cho cả hai loại như hiện nay');
  const none = zaloPickWithNote(300, { ...ORG, zalo_template_near_due_id: null }, note);
  assert.deepEqual([none.kind, none.templateId, none.note], ['lai_hang_thang', 'T_LAI', null], 'chưa có ID mẫu Gần đến hạn thì giữ mẫu Báo lãi');
  assert.equal(zaloPickWithNote(300, ORG, null).kind, 'lai_hang_thang');
  assert.equal(zaloPickWithNote(5, ORG, null).kind, 'gan_den_han', 'không có ghi chú: giữ cách chọn cũ');
  assert.equal(zaloPayVerb({ due: true, note }), 'TRA GOC VA LAI');
  assert.equal(zaloPayVerb({ due: true }), 'TAT TOAN');
  assert.equal(zaloPayVerb({ due: false }), 'TRA LAI');
});

// ───────── gửi tự động (send-due-reminders) ─────────
async function autoRun(t, { now = NOW, contract = {}, notes = [NOTE], org = {}, autoKind = 'lai_hang_thang_auto', customDay = null, fail = null } = {}) {
  const sim = await createSim({ now });
  t.after(() => sim.teardown());
  Object.assign(sim.tables.orgs[0], ORG, org);
  sim.addCustomer({ id: 'c1', name: 'Nguyễn Văn A', phone: '0910000001' });
  sim.addContract({ ...CONTRACT, ...contract });
  sim.addAuto({ contract_id: CONTRACT.id, customer_id: 'c1', kind: autoKind, interval_months: 1, custom_day: customDay });
  for (const n of notes) sim.tables.customer_notes.push({ ...n });
  if (fail) sim.failure = fail;
  const res = await sim.invoke();
  assert.equal(res.status, 200, JSON.stringify(res.body));
  return { sim, res, calls: sim.zalo.calls, log: sim.tables.zalo_send_log };
}

test('gửi tự động: ghi chú đã tích → mẫu Gần đến hạn, Gốc phải trả 2.000.000 + lãi đến ngày gửi, hạn là ngày của ghi chú, nội dung chuyển khoản "TRA GOC VA LAI"', { skip }, async (t) => {
  const { calls, log, res } = await autoRun(t);
  assert.equal(res.body.zaloBaoLai, 1);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].templateId, 'T_GAN');
  const interest = hand(36e6, 30, 10.95);
  assert.equal(interest, 324000);
  assert.deepEqual(calls[0].data, {
    TEN_KHACH_HANG: 'Nguyễn Văn A', SO_DU: '36000000', GOC_PHAI_TRA: '2000000', LAI_PHAI_TRA: String(interest), SO_TIEN_CHUYEN_KHOAN: String(2e6 + interest),
    NGAY_KE_HOACH: '09/12/2026', NOI_DUNG_CHUYEN_KHOAN: 'TRA GOC VA LAI HDTD 465 26 NGUYEN VAN A', NGAY_DAO_HAN: '23/12/2026',
    SO_HDTD: '465/26', SO_KHE_UOC: '465/26', LAI_SUAT: '10.95%/năm', KY_TINH_LAI: '09/11/2026 – 09/12/2026 (30 ngày)',
    LAI_TRONG_HAN: String(interest), LAI_QUA_HAN: '0', SO_NGAY: '14 ngày',
  });
  assert.deepEqual(log.map((r) => [r.status, r.kind, r.template_id]), [['success', 'gan_den_han', 'T_GAN']]);
  const card = zaloMessageCard('gan_den_han', log[0].template_data);
  assert.deepEqual(card.rows.map((r) => [r.label, r.value]), [
    ['Ngày đến hạn', '23/12/2026'], ['Thời gian còn lại', '14 ngày'], ['Số dư nợ gốc', '36.000.000 đ'], ['Gốc phải trả', '2.000.000 đ'],
    ['Kỳ tính lãi', '09/11/2026 – 09/12/2026 (30 ngày)'], ['Số tiền lãi', '324.000 đ'], ['Tổng cần thanh toán', '2.324.000 đ'],
  ], 'Lịch sử OA xem lại đúng nội dung tin');
});

test('gửi tự động: số cần thu lớn hơn dư nợ gốc còn lại thì lấy theo dư nợ gốc (còn 1,5 triệu, ghi chú 2 triệu)', { skip }, async (t) => {
  const { calls } = await autoRun(t, { contract: { balance: 1.5e6, principal: 36e6 } });
  const interest = hand(1.5e6, 30, 10.95);
  assert.deepEqual([calls[0].templateId, calls[0].data.GOC_PHAI_TRA, calls[0].data.LAI_PHAI_TRA, calls[0].data.SO_TIEN_CHUYEN_KHOAN], ['T_GAN', '1500000', String(interest), String(1.5e6 + interest)]);
});

test('gửi tự động theo "ngày cụ thể" cũng dùng ghi chú đã tích', { skip }, async (t) => {
  const { calls, log } = await autoRun(t, { autoKind: 'lai_hang_thang_custom_day', customDay: 9 });
  assert.equal(calls.length, 1);
  assert.deepEqual([calls[0].templateId, calls[0].data.GOC_PHAI_TRA, calls[0].data.NGAY_DAO_HAN], ['T_GAN', '2000000', '23/12/2026']);
  assert.equal(log[0].kind, 'gan_den_han');
});

test('gửi tự động: không tích / đã xong / quá ngày chưa bấm Đã thu / không còn dư nợ → Báo lãi như cũ, gốc 0, nội dung "TRA LAI"', { skip }, async (t) => {
  for (const [name, notes] of [
    ['không tích', [{ ...NOTE, zalo_oa: false }]],
    ['đã xong', [{ ...NOTE, status: 'done' }]],
    ['quá ngày chưa Đã thu', [{ ...NOTE, remind_on: '2026-12-08' }]],
    ['ghi chú kiểu ngày cụ thể', [{ ...NOTE, kind: 'date' }]],
    ['không có ghi chú', []],
  ]) {
    const { calls, log } = await autoRun(t, { notes });
    assert.equal(calls.length, 1, name);
    assert.equal(calls[0].templateId, 'T_LAI', name);
    assert.deepEqual([calls[0].data.GOC_PHAI_TRA, calls[0].data.NOI_DUNG_CHUYEN_KHOAN, calls[0].data.NGAY_DAO_HAN], ['0', 'TRA LAI HDTD 465 26 NGUYEN VAN A', '09/04/2027'], name);
    assert.equal(log[0].kind, 'lai_hang_thang', name);
  }
});

test('gửi tự động: hợp đồng đã quá hạn vẫn mẫu Quá hạn; hợp đồng đến hạn sớm hơn ghi chú vẫn mẫu Gần đến hạn tất toán toàn bộ dư nợ', { skip }, async (t) => {
  const over = await autoRun(t, { contract: { due_date: '2026-11-20' } });
  assert.equal(over.calls[0].templateId, 'T_QUA');
  assert.equal(over.calls[0].data.GOC_PHAI_TRA, '36000000');
  const sooner = await autoRun(t, { contract: { due_date: '2026-12-20' } });
  assert.equal(sooner.calls[0].templateId, 'T_GAN');
  assert.deepEqual([sooner.calls[0].data.GOC_PHAI_TRA, sooner.calls[0].data.NGAY_DAO_HAN, sooner.calls[0].data.NOI_DUNG_CHUYEN_KHOAN], ['36000000', '20/12/2026', 'TAT TOAN HDTD 465 26 NGUYEN VAN A']);
});

test('gửi tự động: nhiều ghi chú đã tích thì lấy ghi chú gần ngày nhất; ghi chú của hợp đồng khác không lẫn vào', { skip }, async (t) => {
  const { calls } = await autoRun(t, { notes: [{ ...NOTE, id: 'n2', amount: 5e6, remind_on: '2026-12-30' }, { ...NOTE, id: 'n3', contract_id: 'k_khac', amount: 9e6, remind_on: '2026-12-10' }, NOTE] });
  assert.deepEqual([calls[0].data.GOC_PHAI_TRA, calls[0].data.NGAY_DAO_HAN, calls[0].data.SO_NGAY], ['2000000', '23/12/2026', '14 ngày']);
});

test('gửi tự động: chưa có ID mẫu Gần đến hạn thì vẫn gửi Báo lãi; chưa chạy SQL (lỗi đọc ghi chú) thì tin vẫn gửi như cũ, không sập', { skip }, async (t) => {
  const noTpl = await autoRun(t, { org: { zalo_template_near_due_id: null, zalo_template_due_id: null } });
  assert.deepEqual([noTpl.calls[0].templateId, noTpl.calls[0].data.GOC_PHAI_TRA], ['T_LAI', '0']);
  const noSql = await autoRun(t, { fail: (table) => table === 'customer_notes' && 'column customer_notes.zalo_oa does not exist' });
  assert.equal(noSql.res.status, 200);
  assert.deepEqual([noSql.calls[0].templateId, noSql.calls[0].data.GOC_PHAI_TRA], ['T_LAI', '0']);
  assert.ok(noSql.sim.consoleErrors.some((m) => /ghi chú thu gốc/.test(m)), 'ghi lỗi vào nhật ký hàm để dễ tra');
});

test('gửi tự động: ô Kỳ tính lãi quá ngắn vẫn tự rút gọn như cũ khi tin theo ghi chú', { skip }, async (t) => {
  const { sim, calls } = await (async () => {
    const sim = await createSim({ now: NOW });
    t.after(() => sim.teardown());
    Object.assign(sim.tables.orgs[0], ORG);
    sim.addCustomer({ id: 'c1', name: 'Nguyễn Văn A', phone: '0910000001' });
    sim.addContract({ ...CONTRACT });
    sim.addAuto({ contract_id: 'k465', customer_id: 'c1', interval_months: 1 });
    sim.tables.customer_notes.push({ ...NOTE });
    sim.zalo.respond = (body) => (String(body.template_data.KY_TINH_LAI).length > 20 ? { error: -1000, message: 'KY_TINH_LAI data breaks max length' } : undefined);
    await sim.invoke();
    return { sim, calls: sim.zalo.calls };
  })();
  const last = calls[calls.length - 1];
  assert.equal(last.data.KY_TINH_LAI, '30 ngày');
  assert.equal(last.data.GOC_PHAI_TRA, '2000000');
  assert.equal(sim.tables.zalo_send_log[0].status, 'success');
});

// ───────── gửi tay (create-account) giống gửi tự động ─────────
async function manualRun(t, { notes = [NOTE], contract = {}, org = {}, fail = null } = {}) {
  mock.timers.reset();
  mock.timers.enable({ apis: ['Date'], now: new Date(NOW) });
  const sim = await createAccountSim({ env: { ZALO_APP_ID: 'app', ZALO_SECRET_KEY: 'sec' } });
  const realFetch = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (url, init = {}) => {
    if (String(url).startsWith('https://business.openapi.zalo.me/message/template')) {
      const body = JSON.parse(init.body);
      calls.push({ templateId: body.template_id, data: body.template_data });
      return { ok: true, json: async () => ({ error: 0, message: 'Success' }) };
    }
    throw new Error(`fetch chưa được giả lập: ${url}`);
  };
  t.after(() => { globalThis.fetch = realFetch; sim.teardown(); mock.timers.reset(); });
  Object.assign(sim.tables.orgs[0], ORG, org);
  sim.tables.zalo_oa_tokens = [{ id: 'default', access_token: 'AT', refresh_token: 'RT', updated_at: new Date().toISOString() }];
  sim.addCustomer({ id: 'c1', name: 'Nguyễn Văn A', phone: '0910000001' });
  sim.tables.zalo_customers.push({ customer_id: 'c1' });
  sim.addContract({ ...CONTRACT, ...contract });
  for (const n of notes) sim.tables.customer_notes.push({ ...n });
  if (fail) sim.failure = fail;
  const res = await sim.call({ type: 'send-zalo-manual', contractId: CONTRACT.id });
  return { sim, res, calls, log: sim.tables.zalo_send_log, activity: sim.tables.activity_log };
}

test('gửi tay: giống hệt gửi tự động — cùng mẫu, cùng từng ô dữ liệu; nhật ký ghi "gốc theo ghi chú"', { skip }, async (t) => {
  const auto = await autoRun(t);
  const manual = await manualRun(t);
  assert.equal(manual.res.body.ok, true, JSON.stringify(manual.res.body));
  assert.equal(manual.calls[0].templateId, 'T_GAN');
  assert.deepEqual(manual.calls[0].data, auto.calls[0].data);
  assert.deepEqual(manual.log.map((r) => [r.status, r.kind, r.template_id]), [['success', 'gan_den_han', 'T_GAN']]);
  assert.match(manual.activity.at(-1).description, /mẫu \*\*Gần đến hạn\*\*, gốc theo ghi chú/);
});

test('gửi tay giống gửi tự động ở mọi tình huống: số cần thu quá dư nợ, không tích, quá ngày, hợp đồng quá hạn / đến hạn sớm, thiếu mẫu, nhiều ghi chú', { skip }, async (t) => {
  const cases = [
    ['số cần thu lớn hơn dư nợ gốc', { contract: { balance: 1.5e6 } }],
    ['không tích', { notes: [{ ...NOTE, zalo_oa: false }] }],
    ['quá ngày chưa bấm Đã thu', { notes: [{ ...NOTE, remind_on: '2026-12-08' }] }],
    ['đã xong', { notes: [{ ...NOTE, status: 'done' }] }],
    ['hợp đồng đã quá hạn', { contract: { due_date: '2026-11-20' } }],
    ['hợp đồng đến hạn sớm hơn ghi chú', { contract: { due_date: '2026-12-20' } }],
    ['thiếu ID mẫu Gần đến hạn', { org: { zalo_template_near_due_id: null, zalo_template_due_id: null } }],
    ['nhiều ghi chú', { notes: [{ ...NOTE, id: 'n2', amount: 5e6, remind_on: '2026-12-30' }, NOTE] }],
    ['đúng ngày hôm nay', { notes: [{ ...NOTE, remind_on: '2026-12-09' }] }],
  ];
  for (const [name, opts] of cases) {
    const auto = await autoRun(t, opts);
    const manual = await manualRun(t, opts);
    assert.equal(manual.res.body.ok, true, `${name}: ${JSON.stringify(manual.res.body)}`);
    assert.equal(manual.calls[0].templateId, auto.calls[0].templateId, name);
    assert.deepEqual(manual.calls[0].data, auto.calls[0].data, name);
  }
});

test('gửi tay: chưa chạy SQL (lỗi đọc ghi chú) vẫn gửi được như cũ', { skip }, async (t) => {
  const manual = await manualRun(t, { fail: (table) => table === 'customer_notes' && 'column customer_notes.zalo_oa does not exist' });
  assert.equal(manual.res.body.ok, true, JSON.stringify(manual.res.body));
  assert.deepEqual([manual.calls[0].templateId, manual.calls[0].data.GOC_PHAI_TRA], ['T_LAI', '0']);
});
