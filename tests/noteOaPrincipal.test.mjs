// Ghi chú "Thu gốc hàng tháng" đã tích "Gửi Zalo OA kèm số gốc cần thu" = "báo lãi và gốc hàng tháng": thay cho tin Báo lãi, tin Zalo (gửi tay và gửi tự động)
// dùng mẫu Gần đến hạn với Gốc phải trả = số cần thu của ghi chú (không quá dư nợ gốc còn lại) + lãi đến ngày báo lãi; ngày đến hạn là ngày báo lãi, thời gian còn lại là số ngày từ hôm nay đến ngày đó
// (gửi tự động và gửi tay hôm nay: 0; gửi tay chỉnh sang 12/12 khi hôm nay 09/12: ngày đến hạn 12/12, còn 3 ngày). Bấm "Đã thu" thì tháng sau và gửi tay vẫn báo gốc, chỉ xóa ghi chú (hoặc bỏ tích) mới về Báo lãi.
// Hợp đồng gần đến hạn / quá hạn thì giữ mẫu Gần đến hạn / Quá hạn như cũ với toàn bộ dư nợ (docs mục 10.158). Chạy THẬT hai Edge Function.
import test, { mock } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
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
test('zaloNotePick: số cần thu, không quá dư nợ gốc còn lại; ghi chú có ngày nhắc sớm nhất; bỏ qua ghi chú không áp dụng; ngày của ghi chú không còn chặn', () => {
  const pick = (notes, balance = 36e6) => zaloNotePick(notes, balance);
  assert.deepEqual(pick([NOTE]), { amount: 2e6 });
  assert.equal(pick([NOTE], 1.5e6).amount, 1.5e6, 'dư nợ còn ít hơn số cần thu thì lấy dư nợ gốc');
  assert.equal(pick([NOTE], 2e6).amount, 2e6, 'bằng nhau thì như nhau');
  assert.equal(pick([NOTE], 0), null, 'hết dư nợ');
  assert.equal(pick([{ ...NOTE, amount: 5e6, remind_on: '2026-12-30' }, NOTE]).amount, 2e6, 'ngày nhắc sớm nhất');
  assert.equal(pick([NOTE, { ...NOTE, id: 'n2', amount: 5e6, remind_on: '2026-12-30' }]).amount, 2e6);
  assert.equal(pick([{ ...NOTE, amount: 1e6 }, { ...NOTE, id: 'n2', amount: 3e6 }]).amount, 3e6, 'cùng ngày thì số lớn hơn, không phụ thuộc thứ tự');
  assert.equal(pick([{ ...NOTE, id: 'n2', amount: 3e6 }, { ...NOTE, amount: 1e6 }]).amount, 3e6);
  assert.equal(pick([{ ...NOTE, zalo_oa: false }]), null, 'chưa tích');
  assert.equal(pick([{ ...NOTE, zalo_oa: undefined }]), null);
  assert.equal(pick([{ ...NOTE, status: 'done' }]), null, 'đã xong');
  assert.equal(pick([{ ...NOTE, kind: 'date' }]), null, 'chỉ ghi chú hàng tháng');
  assert.equal(pick([{ ...NOTE, amount: 0 }]), null, 'không có số cần thu');
  assert.equal(pick([{ ...NOTE, amount: null }]), null);
  assert.equal(pick([{ ...NOTE, remind_on: '2026-12-08' }]).amount, 2e6, 'quá ngày mà chưa bấm Đã thu: tháng này vẫn báo gốc');
  assert.equal(pick([{ ...NOTE, remind_on: null }]).amount, 2e6, 'không cần ngày nhắc');
  assert.equal(pick(null), null);
  assert.equal(pick(undefined), null);
  assert.equal(pick([]), null);
});

test('zaloPickWithNote: thay mẫu Báo lãi bằng mẫu Gần đến hạn (hoặc mẫu Đến hạn cũ); gần đến hạn / quá hạn của hợp đồng giữ như cũ; thiếu ID mẫu thì giữ Báo lãi', () => {
  const notes = [NOTE];
  const p = zaloPickWithNote(300, ORG, notes, 36e6);
  assert.deepEqual([p.kind, p.logKind, p.templateId, p.label, p.due, p.note], ['gan_den_han', 'gan_den_han', 'T_GAN', 'Gần đến hạn', true, { amount: 2e6 }]);
  const legacy = zaloPickWithNote(300, { ...ORG, zalo_template_near_due_id: null, zalo_template_due_id: 'T_HAN' }, notes, 36e6);
  assert.deepEqual([legacy.templateId, legacy.logKind], ['T_HAN', 'den_han'], 'mẫu Đến hạn cũ dùng cho cả hai loại như hiện nay');
  const none = zaloPickWithNote(300, { ...ORG, zalo_template_near_due_id: null }, notes, 36e6);
  assert.deepEqual([none.kind, none.templateId, none.note], ['lai_hang_thang', 'T_LAI', null], 'chưa có ID mẫu Gần đến hạn thì giữ mẫu Báo lãi');
  assert.equal(zaloPickWithNote(300, ORG, [], 36e6).kind, 'lai_hang_thang', 'không có ghi chú: giữ cách chọn cũ');
  assert.equal(zaloPickWithNote(300, ORG, [{ ...NOTE, zalo_oa: false }], 36e6).kind, 'lai_hang_thang', 'chưa tích');
  // ranh giới "gần đến hạn" của hợp đồng (ngưỡng 15 ngày): còn 16 ngày vẫn là tin báo lãi kèm gốc, từ 15 ngày trở xuống là tin của hợp đồng
  const far = zaloPickWithNote(16, ORG, notes, 36e6);
  assert.deepEqual([far.kind, far.templateId, far.note], ['gan_den_han', 'T_GAN', { amount: 2e6 }]);
  const near = zaloPickWithNote(15, ORG, notes, 36e6);
  assert.deepEqual([near.kind, near.templateId, near.note], ['gan_den_han', 'T_GAN', null], 'mẫu Gần đến hạn của hợp đồng, toàn bộ dư nợ');
  const today = zaloPickWithNote(0, ORG, notes, 36e6);
  assert.deepEqual([today.kind, today.note], ['gan_den_han', null]);
  const over = zaloPickWithNote(-3, ORG, notes, 36e6);
  assert.deepEqual([over.kind, over.templateId, over.note], ['qua_han', 'T_QUA', null], 'quá hạn: mẫu Quá hạn, toàn bộ dư nợ');
  assert.equal(zaloPayVerb({ due: true, note: { amount: 2e6 } }), 'TRA GOC VA LAI');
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

test('gửi tự động: ghi chú đã tích → mẫu Gần đến hạn "báo lãi và gốc": Gốc phải trả 2.000.000 + lãi đến ngày gửi, ngày đến hạn là ngày báo lãi, còn lại 0 ngày, chuyển khoản "TRA GOC VA LAI"', { skip }, async (t) => {
  const { calls, log, res } = await autoRun(t);
  assert.equal(res.body.zaloBaoLai, 1);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].templateId, 'T_GAN');
  const interest = hand(36e6, 30, 10.95);
  assert.equal(interest, 324000);
  assert.deepEqual(calls[0].data, {
    TEN_KHACH_HANG: 'Nguyễn Văn A', SO_DU: '36000000', GOC_PHAI_TRA: '2000000', LAI_PHAI_TRA: String(interest), SO_TIEN_CHUYEN_KHOAN: String(2e6 + interest),
    NGAY_KE_HOACH: '09/12/2026', NOI_DUNG_CHUYEN_KHOAN: 'TRA GOC VA LAI HDTD 465 26 NGUYEN VAN A', NGAY_DAO_HAN: '09/12/2026',
    SO_HDTD: '465/26', SO_KHE_UOC: '465/26', LAI_SUAT: '0.90%/tháng', KY_TINH_LAI: '09/11/2026 – 09/12/2026 (30 ngày)',
    LAI_TRONG_HAN: String(interest), LAI_QUA_HAN: '0', SO_NGAY: '0 ngày',
  });
  assert.deepEqual(log.map((r) => [r.status, r.kind, r.template_id]), [['success', 'gan_den_han', 'T_GAN']]);
  const card = zaloMessageCard('gan_den_han', log[0].template_data);
  assert.deepEqual(card.rows.map((r) => [r.label, r.value]), [
    ['Ngày đến hạn', '09/12/2026'], ['Thời gian còn lại', '0 ngày'], ['Số dư nợ gốc', '36.000.000 đ'], ['Gốc phải trả', '2.000.000 đ'],
    ['Kỳ tính lãi', '09/11/2026 – 09/12/2026 (30 ngày)'], ['Số tiền lãi', '324.000 đ'], ['Tổng cần thanh toán', '2.324.000 đ'],
  ], 'Lịch sử OA xem lại đúng nội dung tin');
});

test('gửi tự động: ngày đến hạn luôn là ngày báo lãi, không phụ thuộc ngày nhắc của ghi chú (ghi chú ngày 23 mà báo lãi ngày 09; quá ngày chưa bấm Đã thu hay đã bấm Đã thu — ngày nhắc sang tháng sau — vẫn báo gốc)', { skip }, async (t) => {
  for (const remind_on of ['2026-12-23', '2026-12-09', '2026-12-08', '2026-11-23', '2027-01-23', null]) {
    const { calls } = await autoRun(t, { notes: [{ ...NOTE, remind_on }] });
    assert.deepEqual([calls[0].templateId, calls[0].data.GOC_PHAI_TRA, calls[0].data.NGAY_DAO_HAN, calls[0].data.SO_NGAY], ['T_GAN', '2000000', '09/12/2026', '0 ngày'], String(remind_on));
  }
});

test('gửi tự động: số cần thu lớn hơn dư nợ gốc còn lại thì lấy theo dư nợ gốc (còn 1,5 triệu, ghi chú 2 triệu)', { skip }, async (t) => {
  const { calls } = await autoRun(t, { contract: { balance: 1.5e6, principal: 36e6 } });
  const interest = hand(1.5e6, 30, 10.95);
  assert.deepEqual([calls[0].templateId, calls[0].data.GOC_PHAI_TRA, calls[0].data.LAI_PHAI_TRA, calls[0].data.SO_TIEN_CHUYEN_KHOAN], ['T_GAN', '1500000', String(interest), String(1.5e6 + interest)]);
});

test('gửi tự động theo "ngày cụ thể" cũng dùng ghi chú đã tích', { skip }, async (t) => {
  const { calls, log } = await autoRun(t, { autoKind: 'lai_hang_thang_custom_day', customDay: 9 });
  assert.equal(calls.length, 1);
  assert.deepEqual([calls[0].templateId, calls[0].data.GOC_PHAI_TRA, calls[0].data.NGAY_DAO_HAN, calls[0].data.SO_NGAY], ['T_GAN', '2000000', '09/12/2026', '0 ngày']);
  assert.equal(log[0].kind, 'gan_den_han');
});

test('gửi tự động: không tích / đã xong / ghi chú kiểu khác / không có ghi chú → Báo lãi như cũ, gốc 0, nội dung "TRA LAI"', { skip }, async (t) => {
  for (const [name, notes] of [
    ['không tích', [{ ...NOTE, zalo_oa: false }]],
    ['đã xong', [{ ...NOTE, status: 'done' }]],
    ['ghi chú kiểu ngày cụ thể', [{ ...NOTE, kind: 'date' }]],
    ['không có số cần thu', [{ ...NOTE, amount: null }]],
    ['không có ghi chú', []],
  ]) {
    const { calls, log } = await autoRun(t, { notes });
    assert.equal(calls.length, 1, name);
    assert.equal(calls[0].templateId, 'T_LAI', name);
    assert.deepEqual([calls[0].data.GOC_PHAI_TRA, calls[0].data.NOI_DUNG_CHUYEN_KHOAN, calls[0].data.NGAY_DAO_HAN], ['0', 'TRA LAI HDTD 465 26 NGUYEN VAN A', '09/04/2027'], name);
    assert.equal(log[0].kind, 'lai_hang_thang', name);
  }
});

test('gửi tự động: hợp đồng gần đến hạn → mẫu Gần đến hạn của hợp đồng (tất toán toàn bộ dư nợ); quá hạn → mẫu Quá hạn với tổng số tiền; ghi chú không còn dùng', { skip }, async (t) => {
  const over = await autoRun(t, { contract: { due_date: '2026-11-20' } });
  assert.equal(over.calls[0].templateId, 'T_QUA');
  assert.deepEqual([over.calls[0].data.GOC_PHAI_TRA, over.calls[0].data.NGAY_DAO_HAN], ['36000000', '20/11/2026']);
  for (const due_date of ['2026-12-20', '2026-12-24']) { // còn 11 ngày và đúng 15 ngày (ngưỡng gần đến hạn)
    const near = await autoRun(t, { contract: { due_date } });
    assert.equal(near.calls[0].templateId, 'T_GAN', due_date);
    assert.deepEqual([near.calls[0].data.GOC_PHAI_TRA, near.calls[0].data.NOI_DUNG_CHUYEN_KHOAN], ['36000000', 'TAT TOAN HDTD 465 26 NGUYEN VAN A'], due_date);
    assert.equal(near.calls[0].data.NGAY_DAO_HAN, due_date.split('-').reverse().join('/'), due_date);
    assert.notEqual(near.calls[0].data.SO_NGAY, '0 ngày', due_date);
  }
  const far = await autoRun(t, { contract: { due_date: '2026-12-25' } }); // còn 16 ngày: vẫn là tin báo lãi kèm gốc theo ghi chú
  assert.deepEqual([far.calls[0].templateId, far.calls[0].data.GOC_PHAI_TRA, far.calls[0].data.NGAY_DAO_HAN, far.calls[0].data.SO_NGAY], ['T_GAN', '2000000', '09/12/2026', '0 ngày']);
});

test('gửi tự động: nhiều ghi chú đã tích thì lấy ghi chú có ngày nhắc sớm nhất; ghi chú của hợp đồng khác không lẫn vào', { skip }, async (t) => {
  const { calls } = await autoRun(t, { notes: [{ ...NOTE, id: 'n2', amount: 5e6, remind_on: '2026-12-30' }, { ...NOTE, id: 'n3', contract_id: 'k_khac', amount: 9e6, remind_on: '2026-12-10' }, NOTE] });
  assert.deepEqual([calls[0].data.GOC_PHAI_TRA, calls[0].data.NGAY_DAO_HAN, calls[0].data.SO_NGAY], ['2000000', '09/12/2026', '0 ngày']);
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
  const sim = await createSim({ now: NOW });
  t.after(() => sim.teardown());
  Object.assign(sim.tables.orgs[0], ORG);
  sim.addCustomer({ id: 'c1', name: 'Nguyễn Văn A', phone: '0910000001' });
  sim.addContract({ ...CONTRACT });
  sim.addAuto({ contract_id: 'k465', customer_id: 'c1', interval_months: 1 });
  sim.tables.customer_notes.push({ ...NOTE });
  sim.zalo.respond = (body) => (String(body.template_data.KY_TINH_LAI).length > 20 ? { error: -1000, message: 'KY_TINH_LAI data breaks max length' } : undefined);
  await sim.invoke();
  const last = sim.zalo.calls[sim.zalo.calls.length - 1];
  assert.equal(last.data.KY_TINH_LAI, '30 ngày');
  assert.equal(last.data.GOC_PHAI_TRA, '2000000');
  assert.equal(sim.tables.zalo_send_log[0].status, 'success');
});

// ───────── gửi tay (create-account) giống gửi tự động ─────────
async function manualRun(t, { notes = [NOTE], contract = {}, org = {}, fail = null, asOf = null, now = NOW, prior = null, adminId = 'a_super' } = {}) {
  mock.timers.reset();
  mock.timers.enable({ apis: ['Date'], now: new Date(now) });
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
  sim.tables.admins.find((a) => a.id === 'a_staff').can_manage_zalo_oa = true;
  sim.tables.zalo_oa_tokens = [{ id: 'default', access_token: 'AT', refresh_token: 'RT', updated_at: new Date().toISOString() }];
  sim.addCustomer({ id: 'c1', name: 'Nguyễn Văn A', phone: '0910000001', thon: 'Thôn 1' });
  sim.tables.zalo_customers.push({ customer_id: 'c1' });
  sim.addContract({ ...CONTRACT, ...contract });
  for (const n of notes) sim.tables.customer_notes.push({ ...n });
  if (prior) sim.tables.zalo_send_log.push({ ...prior });
  if (fail) sim.failure = fail;
  const res = await sim.call(asOf ? { type: 'send-zalo-manual-asof', contractId: CONTRACT.id, asOf } : { type: 'send-zalo-manual', contractId: CONTRACT.id }, adminId);
  return { sim, res, calls, log: sim.tables.zalo_send_log, activity: sim.tables.activity_log };
}

test('gửi tay: giống hệt gửi tự động — cùng mẫu, cùng từng ô dữ liệu; nhật ký ghi "gốc theo ghi chú"', { skip }, async (t) => {
  const auto = await autoRun(t);
  const manual = await manualRun(t);
  assert.equal(manual.res.body.ok, true, JSON.stringify(manual.res.body));
  assert.equal(manual.calls[0].templateId, 'T_GAN');
  assert.deepEqual(manual.calls[0].data, auto.calls[0].data);
  assert.deepEqual([manual.calls[0].data.NGAY_DAO_HAN, manual.calls[0].data.SO_NGAY, manual.calls[0].data.GOC_PHAI_TRA], ['09/12/2026', '0 ngày', '2000000']);
  assert.deepEqual(manual.log.map((r) => [r.status, r.kind, r.template_id]), [['success', 'gan_den_han', 'T_GAN']]);
  assert.match(manual.activity.at(-1).description, /mẫu \*\*Gần đến hạn\*\*, gốc theo ghi chú/);
});

test('gửi tay giống gửi tự động ở mọi tình huống: số cần thu quá dư nợ, không tích, ghi chú quá ngày, hợp đồng quá hạn / gần đến hạn / sát ngưỡng, thiếu mẫu, nhiều ghi chú', { skip }, async (t) => {
  const cases = [
    ['số cần thu lớn hơn dư nợ gốc', { contract: { balance: 1.5e6 } }],
    ['không tích', { notes: [{ ...NOTE, zalo_oa: false }] }],
    ['ghi chú quá ngày chưa bấm Đã thu', { notes: [{ ...NOTE, remind_on: '2026-12-08' }] }],
    ['ghi chú đúng ngày hôm nay', { notes: [{ ...NOTE, remind_on: '2026-12-09' }] }],
    ['đã xong', { notes: [{ ...NOTE, status: 'done' }] }],
    ['hợp đồng đã quá hạn', { contract: { due_date: '2026-11-20' } }],
    ['hợp đồng còn 11 ngày đến hạn', { contract: { due_date: '2026-12-20' } }],
    ['hợp đồng còn đúng 15 ngày (ngưỡng)', { contract: { due_date: '2026-12-24' } }],
    ['hợp đồng còn 16 ngày', { contract: { due_date: '2026-12-25' } }],
    ['thiếu ID mẫu Gần đến hạn', { org: { zalo_template_near_due_id: null, zalo_template_due_id: null } }],
    ['nhiều ghi chú', { notes: [{ ...NOTE, id: 'n2', amount: 5e6, remind_on: '2026-12-30' }, NOTE] }],
  ];
  for (const [name, opts] of cases) {
    const auto = await autoRun(t, opts);
    const manual = await manualRun(t, opts);
    assert.equal(manual.res.body.ok, true, `${name}: ${JSON.stringify(manual.res.body)}`);
    assert.equal(manual.calls[0].templateId, auto.calls[0].templateId, name);
    assert.deepEqual(manual.calls[0].data, auto.calls[0].data, name);
  }
});

test('gửi tay chỉnh ngày tính lãi sang 12/12 khi hôm nay 09/12: ngày đến hạn là 12/12, thời gian còn lại 3 ngày, lãi tính đến 12/12', { skip }, async (t) => {
  const manual = await manualRun(t, { asOf: '2026-12-12' });
  assert.equal(manual.res.body.ok, true, JSON.stringify(manual.res.body));
  const interest = hand(36e6, 33, 10.95);
  assert.equal(manual.calls[0].templateId, 'T_GAN');
  assert.deepEqual(
    [manual.calls[0].data.GOC_PHAI_TRA, manual.calls[0].data.LAI_PHAI_TRA, manual.calls[0].data.SO_TIEN_CHUYEN_KHOAN, manual.calls[0].data.NGAY_DAO_HAN, manual.calls[0].data.NGAY_KE_HOACH, manual.calls[0].data.SO_NGAY, manual.calls[0].data.NOI_DUNG_CHUYEN_KHOAN],
    ['2000000', String(interest), String(2e6 + interest), '12/12/2026', '12/12/2026', '3 ngày', 'TRA GOC VA LAI HDTD 465 26 NGUYEN VAN A'],
  );
  assert.equal(manual.calls[0].data.KY_TINH_LAI, '09/11/2026 – 12/12/2026 (33 ngày)');
  const month = await manualRun(t, { asOf: '2027-01-09' }); // chỉnh sang một tháng sau: còn 31 ngày
  assert.deepEqual([month.calls[0].data.NGAY_DAO_HAN, month.calls[0].data.SO_NGAY, month.calls[0].data.GOC_PHAI_TRA], ['09/01/2027', '31 ngày', '2000000']);
});

// ───────── ngày Việt Nam (docs mục 10.174): máy chủ chạy giờ UTC, từ 0h đến 7h sáng giờ Việt Nam ngày của máy chủ vẫn là hôm qua ─────────
const DATA_KEYS = (d) => [d.GOC_PHAI_TRA, d.LAI_PHAI_TRA, d.SO_TIEN_CHUYEN_KHOAN, d.NGAY_DAO_HAN, d.NGAY_KE_HOACH, d.SO_NGAY, d.KY_TINH_LAI];

test('gửi tay lúc 6h43 sáng giờ Việt Nam ngày 10/12 (máy chủ UTC còn là 09/12): ngày đến hạn 10/12, còn 0 ngày, lãi đến 10/12; giống hệt gửi lúc 8h sáng cùng ngày', { skip }, async (t) => {
  const early = await manualRun(t, { now: '2026-12-09T23:43:00Z' });
  assert.equal(early.res.body.ok, true, JSON.stringify(early.res.body));
  const interest = hand(36e6, 31, 10.95); // 09/11 → 10/12 = 31 ngày (trước khi sửa tính đến 09/12 = 30 ngày)
  assert.equal(early.calls[0].templateId, 'T_GAN');
  assert.deepEqual(DATA_KEYS(early.calls[0].data), ['2000000', String(interest), String(2e6 + interest), '10/12/2026', '10/12/2026', '0 ngày', '09/11/2026 – 10/12/2026 (31 ngày)']);
  const morning = await manualRun(t, { now: '2026-12-10T01:00:00Z' }); // 8h sáng giờ Việt Nam cùng ngày 10/12
  assert.deepEqual(early.calls[0].data, morning.calls[0].data);
  // ranh giới: 6h59 sáng (23:59 UTC) vẫn là ngày 10/12; 0h00 giờ Việt Nam (17:00 UTC hôm trước) là ngày mới
  const edge = await manualRun(t, { now: '2026-12-09T23:59:59Z' });
  assert.equal(edge.calls[0].data.NGAY_DAO_HAN, '10/12/2026');
  const midnight = await manualRun(t, { now: '2026-12-09T17:00:00Z' });
  assert.equal(midnight.calls[0].data.NGAY_DAO_HAN, '10/12/2026');
  const before = await manualRun(t, { now: '2026-12-09T16:59:59Z' }); // 23h59 ngày 09/12 giờ Việt Nam
  assert.equal(before.calls[0].data.NGAY_DAO_HAN, '09/12/2026');
});

test('gửi tay lúc 6h43 sáng giờ Việt Nam chỉnh ngày tính lãi sang 12/12: còn 2 ngày (không phải 3), ngày đến hạn 12/12', { skip }, async (t) => {
  const manual = await manualRun(t, { now: '2026-12-09T23:43:00Z', asOf: '2026-12-12' });
  assert.equal(manual.res.body.ok, true, JSON.stringify(manual.res.body));
  assert.deepEqual([manual.calls[0].data.NGAY_DAO_HAN, manual.calls[0].data.NGAY_KE_HOACH, manual.calls[0].data.SO_NGAY], ['12/12/2026', '12/12/2026', '2 ngày']);
});

test('gửi tay: hợp đồng thường (không ghi chú) lúc 6h43 sáng giờ Việt Nam cũng đếm ngày đến hạn theo ngày Việt Nam', { skip }, async (t) => {
  // đến hạn 25/12/2026: 10/12 (giờ Việt Nam) còn 15 ngày = đúng ngưỡng Gần đến hạn; tính theo ngày UTC (09/12) sẽ ra 16 ngày và nhầm sang mẫu Báo lãi
  const manual = await manualRun(t, { now: '2026-12-09T23:43:00Z', notes: [], contract: { due_date: '2026-12-25' } });
  assert.equal(manual.res.body.ok, true, JSON.stringify(manual.res.body));
  assert.equal(manual.calls[0].templateId, 'T_GAN');
  assert.equal(manual.calls[0].data.SO_NGAY, '15 ngày');
  assert.equal(manual.calls[0].data.NGAY_DAO_HAN, '25/12/2026');
});

test('gửi tay: giới hạn 5 ngày giữa hai lần gửi và ngày ghi trong thông báo tính theo ngày Việt Nam (gửi 6h43 ngày 10/12 giờ Việt Nam, lưu 23:43 UTC ngày 09/12)', { skip }, async (t) => {
  const prior = { contract_id: 'k465', status: 'success', sent_at: '2026-12-09T23:43:00Z', triggered_by: 'manual', kind: 'gan_den_han' };
  const tooSoon = await manualRun(t, { now: '2026-12-14T01:00:00Z', prior, adminId: 'a_staff' }); // 8h sáng 14/12: mới 4 ngày kể từ 10/12 (nhân viên bị chặn)
  assert.equal(tooSoon.res.body.ok, false);
  assert.match(tooSoon.res.body.reason, /vào ngày 10\/12\/2026/);
  assert.match(tooSoon.res.body.reason, /còn 1 ngày nữa/);
  assert.equal(tooSoon.calls.length, 0);
  const enough = await manualRun(t, { now: '2026-12-15T01:00:00Z', prior }); // 8h sáng 15/12: đủ 5 ngày
  assert.equal(enough.res.body.ok, true, JSON.stringify(enough.res.body));
});

test('gửi tay khi chưa đủ 5 ngày: quản trị toàn quyền vẫn gửi được (nhật ký như một lần gửi thường); nhân viên bị chặn như cũ', { skip }, async (t) => {
  const prior = { contract_id: 'k465', status: 'success', sent_at: '2026-12-08T03:00:00Z', triggered_by: 'manual', kind: 'gan_den_han' }; // 08/12, hôm nay 09/12
  const staff = await manualRun(t, { prior, adminId: 'a_staff' });
  assert.equal(staff.res.body.ok, false);
  assert.match(staff.res.body.reason, /vào ngày 08\/12\/2026 — phải đợi đủ 5 ngày mới gửi lại được \(còn 4 ngày nữa\)/);
  assert.equal(staff.calls.length, 0);
  const admin = await manualRun(t, { prior });
  assert.equal(admin.res.body.ok, true, JSON.stringify(admin.res.body));
  assert.equal(admin.calls.length, 1);
  assert.ok(!/5 ngày|quản trị toàn quyền/.test(admin.activity.at(-1).description), 'nhật ký không ghi thêm dòng về giới hạn 5 ngày');
  const asOf = await manualRun(t, { prior, asOf: '2026-12-12' });
  assert.equal(asOf.res.body.ok, true, 'chọn ngày tính lãi cũng được');
  const enough = await manualRun(t, { prior: { ...prior, sent_at: '2026-12-03T03:00:00Z' } });
  assert.equal(enough.res.body.ok, true);
  assert.equal(enough.activity.at(-1).description, admin.activity.at(-1).description, 'cùng nội dung nhật ký dù gửi sớm hay đủ 5 ngày');
});

test('mã nguồn: toàn bộ khối gửi tay lấy "hôm nay" từ vnToday(now); không còn tính ngày từ đồng hồ máy chủ; định dạng ngày đổi thời điểm sang ngày Việt Nam', () => {
  const src = readFileSync(new URL('../supabase/functions/create-account/index.ts', import.meta.url), 'utf8');
  const start = src.indexOf("if (body.type === 'send-zalo-manual' ||");
  const block = src.slice(start, src.indexOf('\n    }\n', start)); // hết khối `if` của hành động (dấu } thụt 4 ô; các khối con thụt sâu hơn)
  assert.ok(block.length > 3000 && block.includes('json({ ok: true, sent:'), 'cắt đúng cả khối gửi tay, từ đầu đến câu trả lời cuối');
  assert.ok(block.includes('const today = vnToday(now);'));
  for (const bad of ['rateIso(now)', 'now.toISOString()', ', now)', '|| now)']) assert.ok(!block.includes(bad), bad);
  assert.match(src, /function formatDateVNZalo\(iso: string\): string \{\s*const m = \/\^\(\\d\{4\}\)-\(\\d\{2\}\)-\(\\d\{2\}\)\$\/\.exec\(String\(iso\)\);\s*if \(m\) return `\$\{m\[3\]\}\/\$\{m\[2\]\}\/\$\{m\[1\]\}`;\s*const d = new Date\(new Date\(iso\)\.getTime\(\) \+ VN_OFFSET_MS\);/);
  assert.match(src, /function vnToday\(at: Date\): Date \{\s*const v = new Date\(at\.getTime\(\) \+ VN_OFFSET_MS\);\s*return new Date\(v\.getUTCFullYear\(\), v\.getUTCMonth\(\), v\.getUTCDate\(\)\);\s*\}/);
});

test('gửi tay chọn ngày tính lãi đã qua (05/12 khi hôm nay 09/12): ngày đến hạn là ngày đó, thời gian còn lại 0 ngày (không ghi số ngày âm)', { skip }, async (t) => {
  const manual = await manualRun(t, { asOf: '2026-12-05' });
  assert.equal(manual.res.body.ok, true, JSON.stringify(manual.res.body));
  const interest = hand(36e6, 26, 10.95);
  assert.equal(manual.calls[0].templateId, 'T_GAN');
  assert.deepEqual(
    [manual.calls[0].data.GOC_PHAI_TRA, manual.calls[0].data.LAI_PHAI_TRA, manual.calls[0].data.SO_TIEN_CHUYEN_KHOAN, manual.calls[0].data.NGAY_DAO_HAN, manual.calls[0].data.NGAY_KE_HOACH, manual.calls[0].data.SO_NGAY],
    ['2000000', String(interest), String(2e6 + interest), '05/12/2026', '05/12/2026', '0 ngày'],
  );
});

test('gửi tay sau khi bấm "Đã thu" (ngày nhắc đã sang tháng sau) vẫn báo gốc cần thu + lãi; chỉ khi ghi chú bị xóa hoặc bỏ tích mới về Báo lãi như cũ', { skip }, async (t) => {
  const afterDone = await manualRun(t, { notes: [{ ...NOTE, remind_on: '2027-01-23' }] });
  assert.deepEqual([afterDone.calls[0].templateId, afterDone.calls[0].data.GOC_PHAI_TRA, afterDone.calls[0].data.NGAY_DAO_HAN, afterDone.calls[0].data.SO_NGAY], ['T_GAN', '2000000', '09/12/2026', '0 ngày']);
  const adjusted = await manualRun(t, { notes: [{ ...NOTE, remind_on: '2027-01-23' }], asOf: '2026-12-12' });
  assert.deepEqual([adjusted.calls[0].data.GOC_PHAI_TRA, adjusted.calls[0].data.NGAY_DAO_HAN, adjusted.calls[0].data.SO_NGAY], ['2000000', '12/12/2026', '3 ngày']);
  for (const [name, notes] of [['đã xóa ghi chú', []], ['bỏ tích', [{ ...NOTE, zalo_oa: false }]]]) {
    const back = await manualRun(t, { notes });
    assert.deepEqual([back.calls[0].templateId, back.calls[0].data.GOC_PHAI_TRA, back.calls[0].data.NOI_DUNG_CHUYEN_KHOAN], ['T_LAI', '0', 'TRA LAI HDTD 465 26 NGUYEN VAN A'], name);
  }
});

test('gửi tay: chưa chạy SQL (lỗi đọc ghi chú) vẫn gửi được như cũ', { skip }, async (t) => {
  const manual = await manualRun(t, { fail: (table) => table === 'customer_notes' && 'column customer_notes.zalo_oa does not exist' });
  assert.equal(manual.res.body.ok, true, JSON.stringify(manual.res.body));
  assert.deepEqual([manual.calls[0].templateId, manual.calls[0].data.GOC_PHAI_TRA], ['T_LAI', '0']);
});
