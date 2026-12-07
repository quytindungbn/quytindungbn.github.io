// Mẫu Zalo OA: chọn mẫu Báo lãi / Gần đến hạn / Quá hạn, số hợp đồng kèm khế ước, Lãi suất, Kỳ tính lãi (docs mục 10.149).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as nodeModule from 'node:module';
import { createSim, canStrip } from './helpers/reminderSim.mjs';
import { createAccountSim } from './helpers/accountSim.mjs';
import { zaloContractNumber, zaloRateText, zaloPeriodText, zaloPickTemplate, zaloExtraData, zaloInterestParts, zaloOverdueRate } from '../js/lib/zaloTemplateData.js';

const skip = canStrip ? false : 'Cần Node 22.13 trở lên (module.stripTypeScriptTypes)';
const read = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf8');
const flat = (text) => text.replace(/\s+/g, '');
const OPEN = '// <zalo-core>';
const CLOSE = '// </zalo-core>';
const core = (text) => {
  const a = text.indexOf(OPEN);
  const b = text.indexOf(CLOSE);
  assert.ok(a >= 0 && b > a, 'thiếu khối zalo-core');
  return text.slice(a, b + CLOSE.length);
};
const MIN1 = 60 * 1000;

test('khối zalo-core trong 2 Edge Function giống hệt js/lib/zaloTemplateData.js (sau khi bỏ kiểu TypeScript)', { skip }, () => {
  const js = flat(core(read('../js/lib/zaloTemplateData.js')));
  for (const file of ['create-account', 'send-due-reminders']) {
    const ts = flat(nodeModule.stripTypeScriptTypes(core(read(`../supabase/functions/${file}/index.ts`))));
    assert.equal(ts, js, `${file}: khối zalo-core đã lệch với js/lib/zaloTemplateData.js — sửa cả 3 nơi giống nhau`);
  }
});

test('số hợp đồng: chỉ ghi HĐTD khi không có khế ước hoặc khế ước trùng số; khác số thì thêm "(khế ước số …)"', () => {
  assert.equal(zaloContractNumber('243/26', '', 30), '243/26');
  assert.equal(zaloContractNumber('243/26', null, 30), '243/26');
  assert.equal(zaloContractNumber('243/26', '243/26', 30), '243/26');
  assert.equal(zaloContractNumber('243/26', ' 243 / 26 ', 30), '243/26');
  assert.equal(zaloContractNumber('KU-01', 'ku-01', 30), 'KU-01');
  assert.equal(zaloContractNumber('243/26', '1045/26', 30), '243/26 (khế ước số 1045/26)');
  assert.equal(zaloContractNumber('  243/26 ', ' 1045/26', 30), '243/26 (khế ước số 1045/26)');
});

test('số hợp đồng kèm khế ước quá giới hạn ký tự của ô thì chỉ ghi số hợp đồng (không để Zalo từ chối tin)', () => {
  const text = '243/26 (khế ước số 1045/26)';
  assert.equal(text.length, 27);
  assert.equal(zaloContractNumber('243/26', '1045/26', 27), text);
  assert.equal(zaloContractNumber('243/26', '1045/26', 26), '243/26');
  const parts = { inTermInterest: 0, overdueInterest: 0, segments: [] };
  assert.equal(zaloExtraData({ code: '243/26', agreementCode: '1045/26', paidUntilIso: '', asOfIso: '', parts, rateNow: 10, due: false, daysLeft: 99, hdtdMax: 20 }).SO_HDTD, '243/26');
  assert.equal(zaloExtraData({ code: '243/26', agreementCode: '1045/26', paidUntilIso: '', asOfIso: '', parts, rateNow: 10, due: false, daysLeft: 99, hdtdMax: 100 }).SO_HDTD, text);
  assert.equal(zaloExtraData({ code: '243/26', agreementCode: '1045/26', paidUntilIso: '', asOfIso: '', parts, rateNow: 10, due: false, daysLeft: 99, hdtdMax: null }).SO_HDTD, text, 'chưa cài giới hạn thì mặc định 30 ký tự');
});

test('Lãi suất: một mức thì ghi một mức; đổi lãi trong kỳ ghi cả các mức theo thứ tự', () => {
  assert.equal(zaloRateText([{ days: 56, rate: 10.34 }], 10.34), '10.34%/năm');
  assert.equal(zaloRateText([{ days: 48, rate: 6.69 }, { days: 8, rate: 10.34 }], 10.34), '6.69% → 10.34%/năm');
  assert.equal(zaloRateText([{ days: 20, rate: 6.5 }, { days: 30, rate: 8 }, { days: 6, rate: 10 }], 10), '6.5% → 8% → 10%/năm');
  assert.equal(zaloRateText([], 10), '10%/năm', 'chưa có ngày nào tính lãi thì lấy mức đang áp dụng');
});

test('Kỳ tính lãi: ngày đầu – ngày cuối (số ngày); đổi lãi thì thêm cách tính ngay trong ô; quá dài thì bỏ phần cách tính', () => {
  assert.equal(zaloPeriodText('2026-10-12', '2026-12-07', [{ days: 56, rate: 10.34 }]), '12/10/2026 – 07/12/2026 (56 ngày)');
  assert.equal(zaloPeriodText('2026-10-12', '2026-12-07', [{ days: 48, rate: 6.69 }, { days: 8, rate: 10.34 }]),
    '12/10/2026 – 07/12/2026 (56 ngày): 48 ngày × 6.69% + 8 ngày × 10.34%');
  assert.equal(zaloPeriodText('2026-10-12', '2026-10-12', []), '12/10/2026 – 12/10/2026 (0 ngày)');
  const many = Array.from({ length: 5 }, () => ({ days: 100, rate: 10.34 }));
  assert.equal(zaloPeriodText('2025-01-01', '2026-05-15', many), '01/01/2025 – 15/05/2026 (500 ngày)', 'dài hơn 100 ký tự thì chỉ giữ ngày và số ngày');
  assert.equal(zaloPeriodText('', '2026-12-07', [{ days: 3, rate: 10 }]), '3 ngày', 'thiếu ngày hợp lệ thì chỉ ghi số ngày');
});

test('chọn mẫu theo số ngày còn lại: xa hạn → Báo lãi; còn đúng ngưỡng trở xuống → Gần đến hạn; qua hạn → Quá hạn', () => {
  const org = { zalo_template_interest_id: 'LAI', zalo_template_near_due_id: 'GAN', zalo_template_overdue_id: 'QUA', zalo_template_due_id: 'CU', zalo_near_due_days: 15 };
  const pick = (days, o = org) => { const p = zaloPickTemplate(days, o); return [p.kind, p.templateId, p.logKind, p.due]; };
  assert.deepEqual(pick(400), ['lai_hang_thang', 'LAI', 'lai_hang_thang', false]);
  assert.deepEqual(pick(16), ['lai_hang_thang', 'LAI', 'lai_hang_thang', false]);
  assert.deepEqual(pick(15), ['gan_den_han', 'GAN', 'gan_den_han', true]);
  assert.deepEqual(pick(1), ['gan_den_han', 'GAN', 'gan_den_han', true]);
  assert.deepEqual(pick(0), ['gan_den_han', 'GAN', 'gan_den_han', true], 'đúng ngày đến hạn vẫn là Gần đến hạn');
  assert.deepEqual(pick(-1), ['qua_han', 'QUA', 'qua_han', true]);
  assert.deepEqual(pick(-90), ['qua_han', 'QUA', 'qua_han', true]);
  assert.deepEqual(pick(10, { ...org, zalo_near_due_days: 7 }), ['lai_hang_thang', 'LAI', 'lai_hang_thang', false], 'ngưỡng do chủ quỹ ghi');
  assert.deepEqual(pick(7, { ...org, zalo_near_due_days: 7 }), ['gan_den_han', 'GAN', 'gan_den_han', true]);
  assert.deepEqual(pick(20, { ...org, zalo_near_due_days: null }), ['lai_hang_thang', 'LAI', 'lai_hang_thang', false], 'chưa cài ngưỡng thì 15 ngày');
  assert.deepEqual(pick(NaN), ['lai_hang_thang', 'LAI', 'lai_hang_thang', false]);
});

test('chưa nhập mẫu Gần đến hạn / Quá hạn thì dùng tạm mẫu Đến hạn/Quá hạn cũ (nhật ký ghi "den_han"); chưa có gì thì không có mã mẫu', () => {
  const legacy = { zalo_template_interest_id: 'LAI', zalo_template_due_id: 'CU' };
  assert.deepEqual([zaloPickTemplate(5, legacy).templateId, zaloPickTemplate(5, legacy).logKind], ['CU', 'den_han']);
  assert.deepEqual([zaloPickTemplate(-5, legacy).templateId, zaloPickTemplate(-5, legacy).logKind], ['CU', 'den_han']);
  const onlyOverdue = { ...legacy, zalo_template_overdue_id: 'QUA' };
  assert.deepEqual([zaloPickTemplate(-5, onlyOverdue).templateId, zaloPickTemplate(-5, onlyOverdue).logKind], ['QUA', 'qua_han']);
  assert.deepEqual([zaloPickTemplate(5, onlyOverdue).templateId, zaloPickTemplate(5, onlyOverdue).logKind], ['CU', 'den_han'], 'mẫu nào chưa nhập thì dùng mẫu cũ');
  const none = zaloPickTemplate(5, { zalo_template_interest_id: 'LAI' });
  assert.deepEqual([none.templateId, none.logKind, none.label], [null, 'gan_den_han', 'Gần đến hạn']);
  assert.deepEqual([zaloPickTemplate(-5, null).templateId, zaloPickTemplate(-5, null).label], [null, 'Quá hạn']);
  assert.deepEqual([zaloPickTemplate(100, { zalo_template_due_id: 'CU' }).templateId, zaloPickTemplate(100, {}).label], [null, 'Báo lãi'], 'Báo lãi không dùng mẫu cũ');
  assert.deepEqual([zaloPickTemplate(5, { zalo_template_near_due_id: '  ' , zalo_template_due_id: ' CU ' }).templateId], ['CU'], 'ô trống toàn dấu cách coi như chưa nhập');
});

test('dữ liệu thêm cho mẫu: SO_NGAY chỉ có ở mẫu Gần đến hạn/Quá hạn; SO_KHE_UOC là số khế ước thật, trống thì lấy số hợp đồng', () => {
  const parts = zaloInterestParts({ balance: 80e6, goc: 0, segments: [{ days: 56, rate: 10.34 }], overdueDays: 0 });
  const base = { code: '243/26', agreementCode: '1045/26', paidUntilIso: '2026-10-12', asOfIso: '2026-12-07', parts, rateNow: 10.34, hdtdMax: 30 };
  assert.deepEqual(zaloExtraData({ ...base, due: false, daysLeft: 200 }), {
    SO_HDTD: '243/26 (khế ước số 1045/26)', SO_KHE_UOC: '1045/26', LAI_SUAT: '10.34%/năm', KY_TINH_LAI: '12/10/2026 – 07/12/2026 (56 ngày)',
    LAI_TRONG_HAN: '1269000', LAI_QUA_HAN: '0',
  });
  assert.equal(zaloExtraData({ ...base, due: true, daysLeft: 6 }).SO_NGAY, '6 ngày');
  assert.equal(zaloExtraData({ ...base, due: true, daysLeft: 0 }).SO_NGAY, '0 ngày');
  assert.equal(zaloExtraData({ ...base, due: true, daysLeft: -12 }).SO_NGAY, '12 ngày');
  assert.equal(zaloExtraData({ ...base, agreementCode: null, due: false, daysLeft: 9 }).SO_KHE_UOC, '243/26');
});

test('lãi suất quá hạn bằng 1,5 lần lãi suất trong hạn, làm tròn gọn (6.69 → 10.035)', () => {
  assert.equal(zaloOverdueRate(10.34), 15.51);
  assert.equal(zaloOverdueRate(6.69), 10.035);
  assert.equal(zaloOverdueRate(10.95), 16.425);
  assert.equal(zaloOverdueRate(6.695), 10.0425);
});

test('lãi trong hạn / lãi quá hạn: ngày đến hạn còn tính lãi trong hạn, từ hôm sau tính 1,5 lần (80 triệu, 10,34%, 44 + 12 ngày)', () => {
  const p = zaloInterestParts({ balance: 80e6, goc: 80e6, segments: [{ days: 56, rate: 10.34 }], overdueDays: 12 });
  assert.deepEqual([p.inTermInterest, p.overdueInterest, p.interest], [997000, 408000, 1405000]);
  assert.deepEqual(p.segments, [{ days: 44, rate: 10.34 }, { days: 12, rate: 15.51 }]);
  assert.equal(zaloPeriodText('2026-10-12', '2026-12-07', p.segments), '12/10/2026 – 07/12/2026 (56 ngày): 44 ngày × 10.34% + 12 ngày × 15.51%');
  assert.equal(zaloRateText(p.segments, 10.34), '10.34% → 15.51%/năm');
});

test('chưa quá hạn (số ngày quá hạn bằng 0, âm hoặc không hợp lệ) thì tính lãi đúng như trước, không có lãi quá hạn', () => {
  for (const overdueDays of [0, -5, -400, NaN, undefined, null]) {
    const p = zaloInterestParts({ balance: 80e6, goc: 80e6, segments: [{ days: 56, rate: 10.34 }], overdueDays });
    assert.deepEqual([p.inTermInterest, p.overdueInterest, p.interest], [1269000, 0, 1269000], String(overdueDays));
    assert.deepEqual(p.segments, [{ days: 56, rate: 10.34 }]);
  }
});

test('đổi lãi trong kỳ rồi quá hạn: các ngày quá hạn lấy từ cuối kỳ, mỗi ngày tính 1,5 lần mức lãi của ngày đó', () => {
  const a = zaloInterestParts({ balance: 80e6, goc: 80e6, segments: [{ days: 20, rate: 6.69 }, { days: 36, rate: 10.34 }], overdueDays: 12 });
  assert.deepEqual(a.segments, [{ days: 20, rate: 6.69 }, { days: 24, rate: 10.34 }, { days: 12, rate: 15.51 }]);
  assert.deepEqual([a.inTermInterest, a.overdueInterest], [837000, 408000]);
  const b = zaloInterestParts({ balance: 80e6, goc: 80e6, segments: [{ days: 30, rate: 6.69 }, { days: 26, rate: 10.34 }], overdueDays: 40 });
  assert.deepEqual(b.segments, [{ days: 16, rate: 6.69 }, { days: 14, rate: 10.035 }, { days: 26, rate: 15.51 }]);
  assert.deepEqual([b.inTermInterest, b.overdueInterest], [235000, 1192000]);
});

test('lãi trả đến sau ngày đến hạn (cả kỳ là quá hạn): số ngày quá hạn không vượt số ngày của kỳ', () => {
  const p = zaloInterestParts({ balance: 80e6, goc: 80e6, segments: [{ days: 10, rate: 10.34 }], overdueDays: 99 });
  assert.deepEqual([p.inTermInterest, p.overdueInterest], [0, 340000]);
  assert.deepEqual(p.segments, [{ days: 10, rate: 15.51 }]);
});

test('trả gốc theo kỳ: lãi quá hạn chỉ tính trên gốc của kỳ quá hạn, phần gốc còn lại vẫn tính lãi trong hạn', () => {
  const p = zaloInterestParts({ balance: 80e6, goc: 20e6, segments: [{ days: 56, rate: 10.34 }], overdueDays: 12 });
  assert.deepEqual([p.inTermInterest, p.overdueInterest, p.interest], [997000 + 204000, 102000, 1303000]);
});

test('số liệu bất thường không làm hỏng: gốc lớn hơn dư nợ bị cắt về dư nợ, dư nợ 0 thì không có lãi, chưa có ngày nào thì bằng 0', () => {
  const big = zaloInterestParts({ balance: 10e6, goc: 99e6, segments: [{ days: 10, rate: 10 }], overdueDays: 5 });
  assert.deepEqual([big.inTermInterest, big.overdueInterest], [14000, 21000]);
  assert.equal(zaloInterestParts({ balance: 0, goc: 0, segments: [{ days: 10, rate: 10 }], overdueDays: 5 }).interest, 0);
  const none = zaloInterestParts({ balance: 50e6, goc: 50e6, segments: [], overdueDays: 5 });
  assert.deepEqual([none.interest, none.segments], [0, []]);
});

test('dữ liệu thêm cho mẫu Quá hạn: LAI_TRONG_HAN, LAI_QUA_HAN chỉ chữ số; Kỳ tính lãi và Lãi suất ghi cả hai giai đoạn', () => {
  const parts = zaloInterestParts({ balance: 80e6, goc: 80e6, segments: [{ days: 56, rate: 10.34 }], overdueDays: 12 });
  const data = zaloExtraData({ code: '243/26', agreementCode: '', paidUntilIso: '2026-10-12', asOfIso: '2026-12-07', parts, rateNow: 10.34, due: true, daysLeft: -12, hdtdMax: 30 });
  assert.deepEqual(data, {
    SO_HDTD: '243/26', SO_KHE_UOC: '243/26', LAI_SUAT: '10.34% → 15.51%/năm',
    KY_TINH_LAI: '12/10/2026 – 07/12/2026 (56 ngày): 44 ngày × 10.34% + 12 ngày × 15.51%',
    LAI_TRONG_HAN: '997000', LAI_QUA_HAN: '408000', SO_NGAY: '12 ngày',
  });
});

async function newSim(t) {
  const sim = await createSim();
  t.after(() => sim.teardown());
  return sim;
}
const org = (sim) => sim.tables.orgs[0];
const send = async (sim) => { const out = await sim.invoke(); assert.equal(out.status, 200); return out; };
const dataOf = (sim, templateId) => sim.zalo.calls.find((c) => c.templateId === templateId)?.data;

test('gửi tự động: 3 mẫu mới được chọn đúng theo ngưỡng; nhật ký ghi Báo lãi / Gần đến hạn / Quá hạn; SO_NGAY đúng số ngày', { skip }, async (t) => {
  const sim = await newSim(t);
  Object.assign(org(sim), { zalo_template_near_due_id: 'T_GAN', zalo_template_overdue_id: 'T_QUA', zalo_near_due_days: 10 });
  sim.addDue(1, { due_date: '2027-09-04' });
  sim.addDue(2, { due_date: '2026-11-10' });
  sim.addDue(3, { due_date: '2026-11-01' });
  sim.addDue(4, { due_date: '2026-11-15' });
  await send(sim);
  assert.deepEqual(sim.logsOf('k1').map((r) => [r.kind, r.template_id]), [['lai_hang_thang', 'T_LAI']]);
  assert.deepEqual(sim.logsOf('k2').map((r) => [r.kind, r.template_id]), [['gan_den_han', 'T_GAN']]);
  assert.deepEqual(sim.logsOf('k3').map((r) => [r.kind, r.template_id]), [['qua_han', 'T_QUA']]);
  assert.deepEqual(sim.logsOf('k4').map((r) => [r.kind, r.template_id]), [['lai_hang_thang', 'T_LAI']], 'còn 11 ngày, ngưỡng 10 ngày → chưa gần đến hạn');
  const near = sim.zalo.calls.find((c) => c.templateId === 'T_GAN').data;
  const over = sim.zalo.calls.find((c) => c.templateId === 'T_QUA').data;
  assert.equal(near.SO_NGAY, '6 ngày');
  assert.equal(over.SO_NGAY, '3 ngày');
  assert.equal(near.NOI_DUNG_CHUYEN_KHOAN.startsWith('TAT TOAN HDTD'), true);
  assert.equal(sim.zalo.calls.find((c) => c.templateId === 'T_LAI').data.SO_NGAY, undefined, 'mẫu Báo lãi không có SO_NGAY');
});

test('gửi tự động: chưa nhập mẫu mới thì Gần đến hạn và Quá hạn dùng mẫu Đến hạn/Quá hạn cũ như trước, nhật ký ghi "Đến hạn"', { skip }, async (t) => {
  const sim = await newSim(t);
  sim.addDue(1, { due_date: '2026-11-10' });
  sim.addDue(2, { due_date: '2026-11-01' });
  await send(sim);
  assert.deepEqual(sim.logsOf('k1').map((r) => [r.kind, r.template_id, r.status]), [['den_han', 'T_HAN', 'success']]);
  assert.deepEqual(sim.logsOf('k2').map((r) => [r.kind, r.template_id, r.status]), [['den_han', 'T_HAN', 'success']]);
});

test('gửi tự động: chưa có cả mẫu mới lẫn mẫu cũ cho Quá hạn → ghi lý do "Quá hạn" vào lịch sử, không gửi', { skip }, async (t) => {
  const sim = await newSim(t);
  org(sim).zalo_template_due_id = null;
  sim.addDue(1, { due_date: '2026-11-01' });
  await send(sim);
  assert.equal(sim.zalo.calls.length, 0);
  const rows = sim.logsOf('k1');
  assert.deepEqual([rows.length, rows[0].kind, rows[0].template_id, rows[0].status], [1, 'qua_han', null, 'error']);
  assert.match(rows[0].error_message, /Chưa chọn mẫu tin Zalo "Quá hạn" trong Cài đặt/);
});

test('gửi tự động: chỉ cài mẫu mới (không còn mẫu cũ) vẫn gửi được; chỉ có mẫu Quá hạn mà chưa có Gần đến hạn thì Gần đến hạn ghi lỗi', { skip }, async (t) => {
  const sim = await newSim(t);
  Object.assign(org(sim), { zalo_template_due_id: null, zalo_template_overdue_id: 'T_QUA' });
  sim.addDue(1, { due_date: '2026-11-01' });
  sim.addDue(2, { due_date: '2026-11-10' });
  await send(sim);
  assert.deepEqual(sim.okLogsOf('k1').map((r) => [r.kind, r.template_id]), [['qua_han', 'T_QUA']]);
  assert.deepEqual(sim.logsOf('k2').map((r) => [r.kind, r.template_id, r.status]), [['gan_den_han', null, 'error']]);
  assert.equal(sim.zalo.calls.length, 1);
});

test('gửi tự động: chỉ cài mẫu Gần đến hạn / Quá hạn (chưa cài Báo lãi, chưa có mẫu cũ) vẫn bật được việc gửi Zalo', { skip }, async (t) => {
  const sim = await newSim(t);
  Object.assign(org(sim), { zalo_template_interest_id: null, zalo_template_due_id: null, zalo_template_near_due_id: 'T_GAN' });
  sim.addDue(1, { due_date: '2026-11-10' });
  await send(sim);
  assert.equal(sim.zalo.tokenCalls >= 0, true);
  assert.deepEqual(sim.okLogsOf('k1').map((r) => r.template_id), ['T_GAN']);
});

test('gửi tự động: số hợp đồng kèm khế ước khi khác số hợp đồng; theo giới hạn ký tự đã cài; SO_KHE_UOC là khế ước', { skip }, async (t) => {
  const sim = await newSim(t);
  sim.addDue(1, { code: '243/26', agreement_code: '1045/26' });
  sim.addDue(2, { code: '244/26', agreement_code: '244/26' });
  sim.addDue(3, { code: '245/26', agreement_code: null });
  await send(sim);
  const byCode = Object.fromEntries(sim.zalo.calls.map((c) => [c.data.SO_KHE_UOC === '1045/26' ? 'k1' : c.data.SO_HDTD.startsWith('244') ? 'k2' : 'k3', c.data]));
  assert.equal(byCode.k1.SO_HDTD, '243/26 (khế ước số 1045/26)');
  assert.equal(byCode.k1.SO_KHE_UOC, '1045/26');
  assert.equal(byCode.k2.SO_HDTD, '244/26');
  assert.equal(byCode.k3.SO_HDTD, '245/26');
  assert.equal(byCode.k3.SO_KHE_UOC, '245/26');

  const narrow = await newSim(t);
  org(narrow).zalo_hdtd_max_len = 20;
  narrow.addDue(1, { code: '243/26', agreement_code: '1045/26' });
  await send(narrow);
  assert.equal(narrow.zalo.calls[0].data.SO_HDTD, '243/26', 'vượt 20 ký tự thì chỉ ghi số hợp đồng');
  assert.equal(narrow.zalo.calls[0].data.SO_KHE_UOC, '1045/26');
});

test('gửi tự động: Lãi suất và Kỳ tính lãi — một mức thì một mức; đổi lãi giữa kỳ ghi 2 mức và cách tính ngay trong Kỳ tính lãi', { skip }, async (t) => {
  const fixed = await newSim(t);
  fixed.addDue(1, { interest_rate: 10.95 });
  await send(fixed);
  assert.equal(fixed.zalo.calls[0].data.LAI_SUAT, '10.95%/năm');
  assert.equal(fixed.zalo.calls[0].data.KY_TINH_LAI, '04/09/2026 – 04/11/2026 (61 ngày)', 'kỳ lãi đầu tính cả ngày giải ngân: ngày đầu là ngày giải ngân, khớp số ngày tính lãi');

  const changed = await newSim(t);
  changed.tables.interest_rate_table = [{ effective_from: '2026-01-01', rate_secured: 10.34, rate_unsecured: 10.34 }];
  changed.addDue(1, { disbursed_date: '2026-05-04', interest_paid_until: '2026-09-04', interest_rate: 6.6, rate_adjust_months: 5 });
  await send(changed);
  const data = changed.zalo.calls[0].data;
  assert.equal(data.LAI_SUAT, '6.6% → 10.34%/năm');
  assert.equal(data.KY_TINH_LAI, '04/09/2026 – 04/11/2026 (61 ngày): 30 ngày × 6.6% + 31 ngày × 10.34%');
  assert.equal(data.LAI_PHAI_TRA, '710000', 'số tiền vẫn tính đúng theo từng mức như trước');
});

test('gửi tự động mẫu Quá hạn: tách lãi trong hạn và lãi quá hạn 1,5 lần; tổng lãi, tổng chuyển khoản, Kỳ tính lãi cùng số liệu', { skip }, async (t) => {
  const sim = await newSim(t);
  Object.assign(org(sim), { zalo_template_overdue_id: 'T_QUA' });
  sim.addDue(1, { due_date: '2026-10-15' });
  await send(sim);
  const d = dataOf(sim, 'T_QUA');
  assert.deepEqual([d.SO_DU, d.GOC_PHAI_TRA, d.LAI_TRONG_HAN, d.LAI_QUA_HAN, d.LAI_PHAI_TRA, d.SO_TIEN_CHUYEN_KHOAN], ['50000000', '50000000', '615000', '450000', '1065000', '51065000']);
  assert.equal(d.SO_NGAY, '20 ngày');
  assert.equal(d.NGAY_DAO_HAN, '15/10/2026');
  assert.equal(d.LAI_SUAT, '10.95% → 16.425%/năm');
  assert.equal(d.KY_TINH_LAI, '04/09/2026 – 04/11/2026 (61 ngày): 41 ngày × 10.95% + 20 ngày × 16.425%');
  assert.ok(Object.values(d).every((v) => typeof v === 'string'));
  assert.ok(['SO_DU', 'GOC_PHAI_TRA', 'LAI_TRONG_HAN', 'LAI_QUA_HAN', 'LAI_PHAI_TRA', 'SO_TIEN_CHUYEN_KHOAN'].every((k) => /^\d+$/.test(d[k])), 'tiền chỉ gồm chữ số');
});

test('gửi tự động: chưa nhập mẫu Quá hạn mới thì tin quá hạn gửi y như cũ — mẫu cũ, số tiền cũ, chưa tính lãi quá hạn', { skip }, async (t) => {
  const sim = await newSim(t);
  sim.addDue(1, { due_date: '2026-10-15' });
  await send(sim);
  const d = dataOf(sim, 'T_HAN');
  assert.deepEqual([d.GOC_PHAI_TRA, d.LAI_PHAI_TRA, d.SO_TIEN_CHUYEN_KHOAN, d.LAI_TRONG_HAN, d.LAI_QUA_HAN], ['50000000', '915000', '50915000', '915000', '0']);
  assert.deepEqual([d.SO_NGAY, d.LAI_SUAT, d.KY_TINH_LAI], ['20 ngày', '10.95%/năm', '04/09/2026 – 04/11/2026 (61 ngày)']);
});

test('lãi quá hạn chỉ bật khi đã nhập mẫu Quá hạn mới (chưa nhập, ô trống hoặc thiếu cột thì tin gửi y như cũ)', () => {
  const on = (org, days = -5) => zaloPickTemplate(days, org).lateInterest;
  assert.equal(on({ zalo_template_overdue_id: 'QUA' }), true);
  assert.equal(on({ zalo_template_overdue_id: ' QUA ' }), true);
  assert.equal(on({ zalo_template_overdue_id: '   ' }), false);
  assert.equal(on({ zalo_template_overdue_id: null, zalo_template_due_id: 'CU' }), false, 'mẫu cũ không bật lãi quá hạn');
  assert.equal(on({}), false);
  assert.equal(on(null), false);
  assert.equal(on({ zalo_template_overdue_id: 'QUA' }, 5), true, 'cờ theo cấu hình; số ngày quá hạn do nơi gọi tính');
});

test('gửi tự động: đúng ngày đến hạn vẫn là lãi trong hạn; hôm sau là ngày quá hạn đầu tiên (1 ngày lãi quá hạn); chưa đến hạn không có lãi quá hạn', { skip }, async (t) => {
  const sim = await newSim(t);
  Object.assign(org(sim), { zalo_template_overdue_id: 'T_QUA', zalo_template_near_due_id: 'T_GAN' });
  sim.addDue(1, { due_date: '2026-11-04' });
  sim.addDue(2, { due_date: '2026-11-03' });
  sim.addDue(3, { due_date: '2026-11-10' });
  await send(sim);
  const onDue = sim.zalo.calls.find((c) => c.data.SO_HDTD === '1/26').data;
  const dayAfter = sim.zalo.calls.find((c) => c.data.SO_HDTD === '2/26').data;
  const before = sim.zalo.calls.find((c) => c.data.SO_HDTD === '3/26').data;
  assert.deepEqual([onDue.LAI_TRONG_HAN, onDue.LAI_QUA_HAN, onDue.LAI_PHAI_TRA, onDue.SO_NGAY], ['915000', '0', '915000', '0 ngày']);
  assert.deepEqual([dayAfter.LAI_TRONG_HAN, dayAfter.LAI_QUA_HAN, dayAfter.LAI_PHAI_TRA, dayAfter.SO_NGAY], ['900000', '23000', '923000', '1 ngày']);
  assert.deepEqual([before.LAI_TRONG_HAN, before.LAI_QUA_HAN, before.LAI_PHAI_TRA, before.SO_NGAY], ['915000', '0', '915000', '6 ngày']);
  assert.equal(onDue.KY_TINH_LAI, '04/09/2026 – 04/11/2026 (61 ngày)', 'chưa quá hạn thì Kỳ tính lãi không đổi');
  assert.equal(dayAfter.KY_TINH_LAI, '04/09/2026 – 04/11/2026 (61 ngày): 60 ngày × 10.95% + 1 ngày × 16.425%');
});

test('gửi tự động: mẫu Báo lãi có LAI_TRONG_HAN bằng lãi phải trả và LAI_QUA_HAN bằng 0', { skip }, async (t) => {
  const sim = await newSim(t);
  sim.addDue(1, { due_date: '2027-09-04' });
  await send(sim);
  const d = dataOf(sim, 'T_LAI');
  assert.deepEqual([d.LAI_PHAI_TRA, d.LAI_TRONG_HAN, d.LAI_QUA_HAN, d.GOC_PHAI_TRA, d.SO_TIEN_CHUYEN_KHOAN], ['915000', '915000', '0', '0', '915000']);
});

test('gửi tự động: hợp đồng trả gốc theo kỳ có kỳ quá hạn — lãi quá hạn chỉ tính trên gốc của kỳ đó, Gốc phải trả là gốc kỳ đó', { skip }, async (t) => {
  const sim = await newSim(t);
  Object.assign(org(sim), { zalo_template_overdue_id: 'T_QUA' });
  sim.addDue(1, { disbursed_date: '2025-09-04', interest_paid_until: '2026-07-04', due_date: '2027-09-04', installment_schedule: { 2026: 20e6, 2027: 30e6 } });
  await send(sim);
  const d = dataOf(sim, 'T_QUA');
  assert.deepEqual([d.SO_DU, d.GOC_PHAI_TRA, d.LAI_TRONG_HAN, d.LAI_QUA_HAN, d.LAI_PHAI_TRA, d.SO_TIEN_CHUYEN_KHOAN], ['50000000', '20000000', '1479000', '549000', '2028000', '22028000']);
  assert.equal(d.SO_NGAY, '61 ngày');
  assert.equal(d.NGAY_DAO_HAN, '04/09/2026');
  assert.equal(d.KY_TINH_LAI, '04/07/2026 – 04/11/2026 (123 ngày): 62 ngày × 10.95% + 61 ngày × 16.425%');
});

test('gửi tự động: bảng orgs chưa có cột mới (chưa chạy SQL) vẫn chạy bình thường như trước', { skip }, async (t) => {
  const sim = await newSim(t);
  assert.equal('zalo_template_near_due_id' in org(sim), false);
  sim.addDue(1);
  sim.addDue(2, { due_date: '2026-11-10' });
  const out = await send(sim);
  assert.equal(out.body.zaloBaoLai, 2);
  assert.deepEqual(sim.zalo.calls.map((c) => c.templateId).sort(), ['T_HAN', 'T_LAI']);
});

test('hai Edge Function dựng dữ liệu mẫu bằng cùng hàm zaloExtraData và chọn mẫu bằng zaloPickTemplate', () => {
  for (const file of ['create-account', 'send-due-reminders']) {
    const src = read(`../supabase/functions/${file}/index.ts`);
    assert.ok(src.includes('...zaloExtraData({'), file);
    assert.ok(src.includes('zaloPickTemplate('), file);
    assert.ok(!src.includes('isNearOrPastDueZalo'), file);
    assert.ok(!/SO_HDTD: (ct|contract)\.code/.test(src), `${file}: SO_HDTD phải do zaloExtraData tạo`);
  }
});

const TODAY = new Date();
const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const addDays = (n) => { const d = new Date(TODAY); d.setDate(d.getDate() + n); return iso(d); };

async function manualSim(t, orgPatch = {}) {
  const sim = await createAccountSim({ env: { ZALO_APP_ID: 'app', ZALO_SECRET_KEY: 'sec' } });
  const realFetch = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (url, init = {}) => {
    if (String(url).startsWith('https://business.openapi.zalo.me/message/template')) {
      const body = JSON.parse(init.body);
      calls.push({ templateId: body.template_id, data: body.template_data, phone: body.phone });
      return { ok: true, json: async () => ({ error: 0, message: 'Success' }) };
    }
    throw new Error(`fetch chưa được giả lập: ${url}`);
  };
  t.after(() => { globalThis.fetch = realFetch; sim.teardown(); });
  Object.assign(sim.tables.orgs[0], { zalo_template_interest_id: 'T_LAI', zalo_template_due_id: 'T_HAN', zalo_near_due_days: 15, ...orgPatch });
  sim.tables.zalo_oa_tokens = [{ id: 'default', access_token: 'AT', refresh_token: 'RT', updated_at: new Date().toISOString() }];
  const customer = sim.addCustomer({ id: 'c1', name: 'Nguyễn Văn A', phone: '0910000001' });
  sim.tables.zalo_customers.push({ customer_id: 'c1' });
  const add = (ct) => sim.addContract({ id: `k${sim.seq()}`, code: '243/26', customer_id: customer.id, disbursed_date: addDays(-120), interest_paid_until: addDays(-30), ...ct });
  return { sim, calls, add };
}

test('gửi tay: chọn đúng mẫu Báo lãi / Gần đến hạn / Quá hạn; nhật ký và dữ liệu giống gửi tự động', { skip }, async (t) => {
  const { sim, calls, add } = await manualSim(t, { zalo_template_near_due_id: 'T_GAN', zalo_template_overdue_id: 'T_QUA' });
  const far = add({ id: 'kf', due_date: addDays(400) });
  const near = add({ id: 'kn', code: '244/26', due_date: addDays(6) });
  const over = add({ id: 'ko', code: '245/26', due_date: addDays(-3) });
  for (const ct of [far, near, over]) {
    const res = await sim.call({ type: 'send-zalo-manual', contractId: ct.id });
    assert.equal(res.body.ok, true, JSON.stringify(res.body));
    sim.tables.zalo_send_log.length = 0;
  }
  assert.deepEqual(calls.map((c) => c.templateId), ['T_LAI', 'T_GAN', 'T_QUA']);
  assert.equal(calls[1].data.SO_NGAY, '6 ngày');
  assert.equal(calls[2].data.SO_NGAY, '3 ngày');
  assert.equal(calls[0].data.SO_NGAY, undefined);
  assert.ok(calls.every((c) => c.data.LAI_SUAT && c.data.KY_TINH_LAI && c.data.SO_HDTD));
});

test('gửi tay: nhật ký ghi kind theo mẫu; chưa nhập mẫu thì báo đúng tên mẫu; mẫu cũ vẫn dùng được', { skip }, async (t) => {
  const { sim, calls, add } = await manualSim(t, { zalo_template_near_due_id: 'T_GAN', zalo_template_overdue_id: null, zalo_template_due_id: null });
  add({ id: 'kn', due_date: addDays(6) });
  add({ id: 'ko', code: '245/26', due_date: addDays(-3) });
  const ok = await sim.call({ type: 'send-zalo-manual', contractId: 'kn' });
  assert.equal(ok.body.ok, true);
  assert.deepEqual(sim.tables.zalo_send_log.map((r) => [r.kind, r.template_id, r.status]), [['gan_den_han', 'T_GAN', 'success']]);
  const missing = await sim.call({ type: 'send-zalo-manual', contractId: 'ko' });
  assert.equal(missing.body.ok, false);
  assert.match(missing.body.reason, /mẫu "Quá hạn"/);
  assert.equal(calls.length, 1);

  const legacy = await manualSim(t);
  legacy.add({ id: 'kn', due_date: addDays(6) });
  const res = await legacy.sim.call({ type: 'send-zalo-manual', contractId: 'kn' });
  assert.equal(res.body.ok, true);
  assert.deepEqual(legacy.sim.tables.zalo_send_log.map((r) => [r.kind, r.template_id]), [['den_han', 'T_HAN']]);
});

test('gửi tay: số hợp đồng kèm khế ước, Lãi suất và Kỳ tính lãi; chọn ngày tính lãi thì Kỳ tính lãi đến đúng ngày đó', { skip }, async (t) => {
  const { sim, calls, add } = await manualSim(t);
  add({ id: 'kk', code: '243/26', agreement_code: '1045/26', due_date: addDays(400), interest_rate: 10.5, interest_paid_until: '2026-10-12' });
  const res = await sim.call({ type: 'send-zalo-manual-asof', contractId: 'kk', asOf: '2026-12-07' });
  assert.equal(res.body.ok, true, JSON.stringify(res.body));
  const data = calls[0].data;
  assert.equal(data.SO_HDTD, '243/26 (khế ước số 1045/26)');
  assert.equal(data.SO_KHE_UOC, '1045/26');
  assert.equal(data.LAI_SUAT, '10.5%/năm');
  assert.equal(data.KY_TINH_LAI, '12/10/2026 – 07/12/2026 (56 ngày)');
  assert.equal(data.NGAY_KE_HOACH, '07/12/2026');
});

const vi = (s) => `${s.slice(8, 10)}/${s.slice(5, 7)}/${s.slice(0, 4)}`;

test('gửi tay mẫu Quá hạn: lãi trong hạn và lãi quá hạn 1,5 lần; chọn ngày tính lãi sau thì số ngày quá hạn tính đến đúng ngày đó', { skip }, async (t) => {
  const { sim, calls, add } = await manualSim(t, { zalo_template_overdue_id: 'T_QUA' });
  add({ id: 'ko', due_date: addDays(-12), interest_paid_until: addDays(-56), interest_rate: 10.5, principal: 50e6, balance: 50e6 });
  const res = await sim.call({ type: 'send-zalo-manual', contractId: 'ko' });
  assert.equal(res.body.ok, true, JSON.stringify(res.body));
  const d = calls[0].data;
  assert.deepEqual([d.GOC_PHAI_TRA, d.LAI_TRONG_HAN, d.LAI_QUA_HAN, d.LAI_PHAI_TRA, d.SO_TIEN_CHUYEN_KHOAN], ['50000000', '633000', '259000', '892000', '50892000']);
  assert.equal(d.SO_NGAY, '12 ngày');
  assert.equal(d.KY_TINH_LAI, `${vi(addDays(-56))} – ${vi(addDays(0))} (56 ngày): 44 ngày × 10.5% + 12 ngày × 15.75%`);

  sim.tables.zalo_send_log.length = 0;
  const later = await sim.call({ type: 'send-zalo-manual-asof', contractId: 'ko', asOf: addDays(10) });
  assert.equal(later.body.ok, true, JSON.stringify(later.body));
  const e = calls[1].data;
  assert.deepEqual([e.LAI_TRONG_HAN, e.LAI_QUA_HAN, e.LAI_PHAI_TRA, e.SO_TIEN_CHUYEN_KHOAN], ['633000', '475000', '1108000', '51108000']);
  assert.equal(e.KY_TINH_LAI, `${vi(addDays(-56))} – ${vi(addDays(10))} (66 ngày): 44 ngày × 10.5% + 22 ngày × 15.75%`);
});

test('gửi tay: chưa nhập mẫu Quá hạn mới thì số tiền y như cũ (chưa có lãi quá hạn)', { skip }, async (t) => {
  const { sim, calls, add } = await manualSim(t);
  add({ id: 'ko', due_date: addDays(-12), interest_paid_until: addDays(-56), interest_rate: 10.5, principal: 50e6, balance: 50e6 });
  const res = await sim.call({ type: 'send-zalo-manual', contractId: 'ko' });
  assert.equal(res.body.ok, true, JSON.stringify(res.body));
  assert.equal(calls[0].templateId, 'T_HAN');
  const d = calls[0].data;
  assert.deepEqual([d.LAI_TRONG_HAN, d.LAI_QUA_HAN, d.LAI_PHAI_TRA, d.SO_TIEN_CHUYEN_KHOAN], ['805000', '0', '805000', '50805000']);
  assert.equal(d.KY_TINH_LAI, `${vi(addDays(-56))} – ${vi(addDays(0))} (56 ngày)`);
});

test('gửi tay: hợp đồng chưa quá hạn tính như trước (không có lãi quá hạn)', { skip }, async (t) => {
  const { sim, calls, add } = await manualSim(t, { zalo_template_near_due_id: 'T_GAN' });
  add({ id: 'kn', due_date: addDays(6), interest_paid_until: addDays(-56), interest_rate: 10.5, principal: 50e6, balance: 50e6 });
  const res = await sim.call({ type: 'send-zalo-manual', contractId: 'kn' });
  assert.equal(res.body.ok, true, JSON.stringify(res.body));
  const d = calls[0].data;
  assert.deepEqual([d.LAI_TRONG_HAN, d.LAI_QUA_HAN, d.LAI_PHAI_TRA, d.SO_TIEN_CHUYEN_KHOAN], ['805000', '0', '805000', '50805000']);
});
