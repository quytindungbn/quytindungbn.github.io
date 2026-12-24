// Mẫu Zalo OA: chọn mẫu Báo lãi / Gần đến hạn / Quá hạn, số hợp đồng kèm khế ước, Lãi suất, Kỳ tính lãi (docs mục 10.149).
import test, { mock } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as nodeModule from 'node:module';
import { createSim, canStrip } from './helpers/reminderSim.mjs';
import { createAccountSim } from './helpers/accountSim.mjs';
import { zaloContractNumber, zaloRateText, zaloMonthlyRate, zaloPeriodText, zaloPickTemplate, zaloExtraData, zaloInterestParts, zaloOverdueRate, zaloFitValue, zaloFitData, zaloShrinkNext, zaloSendFitted, zaloDottedKeys } from '../js/lib/zaloTemplateData.js';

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
  assert.equal(zaloRateText([{ days: 56, rate: 10.34 }], 10.34), '0.85%/tháng');
  assert.equal(zaloRateText([{ days: 48, rate: 6.69 }, { days: 8, rate: 10.34 }], 10.34), '0.55% → 0.85%/tháng');
  assert.equal(zaloRateText([{ days: 20, rate: 6.5 }, { days: 30, rate: 8 }, { days: 6, rate: 10 }], 10), '0.53% → 0.66% → 0.82%/tháng');
  assert.equal(zaloRateText([], 10), '0.82%/tháng', 'chưa có ngày nào tính lãi thì lấy mức đang áp dụng');
});

test('Lãi suất đổi trong kỳ: mức mới kèm "(từ ngày …)" là ngày đầu tiên áp mức đó; ghi từng mức theo thứ tự; mức trùng liền nhau gộp một; thiếu ngày hợp lệ thì không ghi ngày', () => {
  assert.equal(zaloRateText([{ days: 56, rate: 10.34 }], 10.34, '2026-10-12'), '0.85%/tháng', 'một mức thì không có ngày');
  assert.equal(zaloRateText([{ days: 44, rate: 6.69 }, { days: 12, rate: 10.34 }], 10.34, '2026-10-12'), '0.55% → 0.85%/tháng (từ 26/11/2026)');
  assert.equal(zaloRateText([{ days: 48, rate: 10.83 }, { days: 184, rate: 10.95 }, { days: 19, rate: 16.425 }], 16.425, '2026-04-02'), '0.89% → 0.90% (từ 21/05/2026) → 1.35%/tháng (từ 21/11/2026)');
  assert.equal(zaloRateText([{ days: 10, rate: 9 }, { days: 5, rate: 9 }, { days: 5, rate: 10 }], 10, '2026-01-01'), '0.74% → 0.82%/tháng (từ 17/01/2026)', 'hai đoạn liền cùng mức gộp một; ngày tính theo tổng số ngày đã qua');
  assert.equal(zaloRateText([{ days: 44, rate: 6.69 }, { days: 12, rate: 10.34 }], 10.34, ''), '0.55% → 0.85%/tháng');
  assert.equal(zaloRateText([{ days: 44, rate: 6.69 }, { days: 12, rate: 10.34 }], 10.34, '2026-13-45'), '0.55% → 0.85%/tháng', 'ngày không hợp lệ thì không ghi ngày, không báo lỗi');
  assert.equal(zaloRateText([{ days: 1, rate: 6 }, { days: 1, rate: 9 }], 9, '2026-12-31'), '0.49% → 0.74%/tháng (từ 02/01/2027)', 'qua năm mới');
});

test('Kỳ tính lãi của mẫu Báo lãi chứa tới 200 ký tự (mẫu Gần đến hạn / Quá hạn gửi dạng ngắn): đổi lãi nhiều lần vẫn ghi đủ cách tính', () => {
  const segments = [{ days: 30, rate: 6.69 }, { days: 30, rate: 7.5 }, { days: 30, rate: 8.25 }, { days: 30, rate: 9.5 }, { days: 30, rate: 10.95 }];
  const parts = { inTermInterest: 1, overdueInterest: 0, segments };
  const input = { code: '1/26', agreementCode: '', paidUntilIso: '2026-10-12', asOfIso: '2027-03-11', parts, rateNow: 10.95, daysLeft: 100, hdtdMax: 30 };
  const full = '12/10/2026 – 11/03/2027 (150 ngày): 30 ngày × 0.55% + 30 ngày × 0.62% + 30 ngày × 0.68% + 30 ngày × 0.78% + 30 ngày × 0.90%';
  assert.ok(full.length > 100 && full.length <= 200, `độ dài ${full.length}`);
  const lai = zaloExtraData({ ...input, due: false });
  assert.equal(lai.KY_TINH_LAI, full, 'Báo lãi: đủ cách tính');
  assert.equal(zaloExtraData({ ...input, due: true }).KY_TINH_LAI, '12/10/26 – 11/03/27 (150 ngày)', 'Gần đến hạn / Quá hạn: gửi sẵn năm 2 số, không kèm cách tính');
  assert.equal(lai.LAI_SUAT, '0.55% → 0.62% (từ 12/11/2026) → 0.68% (từ 12/12/2026) → 0.78% (từ 11/01/2027) → 0.90%/tháng (từ 10/02/2027)');
  const huge = Array.from({ length: 12 }, (_, i) => ({ days: 10, rate: 6 + i }));
  assert.equal(zaloExtraData({ ...input, parts: { ...parts, segments: huge }, due: false }).KY_TINH_LAI, '12/10/2026 – 11/03/2027 (120 ngày)', 'dài quá 200 ký tự thì vẫn bỏ cách tính');
  assert.equal(zaloPeriodText('2025-01-01', '2026-05-15', Array.from({ length: 5 }, () => ({ days: 100, rate: 10.34 })), 200).includes(': 100 ngày × 0.85%'), true);
});

test('Kỳ tính lãi: ngày đầu – ngày cuối (số ngày); đổi lãi thì thêm cách tính ngay trong ô; quá dài thì bỏ phần cách tính', () => {
  assert.equal(zaloPeriodText('2026-10-12', '2026-12-07', [{ days: 56, rate: 10.34 }]), '12/10/2026 – 07/12/2026 (56 ngày)');
  assert.equal(zaloPeriodText('2026-10-12', '2026-12-07', [{ days: 48, rate: 6.69 }, { days: 8, rate: 10.34 }]),
    '12/10/2026 – 07/12/2026 (56 ngày): 48 ngày × 0.55% + 8 ngày × 0.85%');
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
    SO_HDTD: '243/26 (khế ước số 1045/26)', SO_KHE_UOC: '1045/26', LAI_SUAT: '0.85%/tháng', KY_TINH_LAI: '12/10/2026 – 07/12/2026 (56 ngày)',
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
  assert.equal(zaloPeriodText('2026-10-12', '2026-12-07', p.segments), '12/10/2026 – 07/12/2026 (56 ngày): 44 ngày × 0.85% + 12 ngày × 1.27%');
  assert.equal(zaloRateText(p.segments, 10.34), '0.85% → 1.27%/tháng');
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
    SO_HDTD: '243/26', SO_KHE_UOC: '243/26', LAI_SUAT: '0.85% → 1.27%/tháng (từ 26/11/2026)',
    KY_TINH_LAI: '12/10/26 – 07/12/26 (56 ngày)',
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
  assert.equal(fixed.zalo.calls[0].data.LAI_SUAT, '0.90%/tháng');
  assert.equal(fixed.zalo.calls[0].data.KY_TINH_LAI, '04/09/2026 – 04/11/2026 (61 ngày)', 'kỳ lãi đầu tính cả ngày giải ngân: ngày đầu là ngày giải ngân, khớp số ngày tính lãi');

  const changed = await newSim(t);
  changed.tables.interest_rate_table = [{ effective_from: '2026-01-01', rate_secured: 10.34, rate_unsecured: 10.34 }];
  changed.addDue(1, { disbursed_date: '2026-05-04', interest_paid_until: '2026-09-04', interest_rate: 6.6, rate_adjust_months: 5 });
  await send(changed);
  const data = changed.zalo.calls[0].data;
  assert.equal(data.LAI_SUAT, '0.54% → 0.85%/tháng (từ 05/10/2026)');
  assert.equal(data.KY_TINH_LAI, '04/09/2026 – 04/11/2026 (61 ngày): 30 ngày × 0.54% + 31 ngày × 0.85%');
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
  assert.equal(d.LAI_SUAT, '0.90% → 1.35%/tháng (từ 16/10/2026)');
  assert.equal(d.KY_TINH_LAI, '04/09/26 – 04/11/26 (61 ngày)');
  assert.ok(Object.values(d).every((v) => typeof v === 'string'));
  assert.ok(['SO_DU', 'GOC_PHAI_TRA', 'LAI_TRONG_HAN', 'LAI_QUA_HAN', 'LAI_PHAI_TRA', 'SO_TIEN_CHUYEN_KHOAN'].every((k) => /^\d+$/.test(d[k])), 'mẫu Quá hạn: mọi ô tiền chỉ gồm chữ số như trước');
});

test('gửi tự động: chưa nhập mẫu Quá hạn mới thì tin quá hạn gửi y như cũ — mẫu cũ, số tiền cũ, chưa tính lãi quá hạn', { skip }, async (t) => {
  const sim = await newSim(t);
  sim.addDue(1, { due_date: '2026-10-15' });
  await send(sim);
  const d = dataOf(sim, 'T_HAN');
  assert.deepEqual([d.GOC_PHAI_TRA, d.LAI_PHAI_TRA, d.SO_TIEN_CHUYEN_KHOAN, d.LAI_TRONG_HAN, d.LAI_QUA_HAN], ['50000000', '915000', '50915000', '915000', '0']);
  assert.deepEqual([d.SO_NGAY, d.LAI_SUAT, d.KY_TINH_LAI], ['20 ngày', '0.90%/tháng', '04/09/26 – 04/11/26 (61 ngày)']);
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
  assert.equal(onDue.KY_TINH_LAI, '04/09/26 – 04/11/26 (61 ngày)', 'chưa quá hạn thì Kỳ tính lãi không đổi');
  assert.equal(dayAfter.KY_TINH_LAI, '04/09/26 – 04/11/26 (61 ngày)');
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
  assert.equal(d.KY_TINH_LAI, '04/07/26 – 04/11/26 (123 ngày)');
});

test('ô Kỳ tính lãi 30 ký tự: tin Gần đến hạn / Quá hạn được nhận ngay lần đầu, Zalo không còn lượt từ chối', { skip }, async (t) => {
  const sim = await newSim(t);
  Object.assign(org(sim), { zalo_template_overdue_id: 'T_QUA', zalo_template_near_due_id: 'T_GAN', zalo_near_due_days: 10 });
  sim.addDue(1, { disbursed_date: '2025-09-04', interest_paid_until: '2026-07-04', due_date: '2027-09-04', installment_schedule: { 2026: 20e6, 2027: 30e6 } });
  sim.addDue(2, { due_date: '2026-11-10' });
  sim.zalo.respond = (body) => (String(body.template_data.KY_TINH_LAI).length > 30 ? { error: -1121, message: 'KY_TINH_LAI data breaks max length' } : undefined);
  await send(sim);
  assert.deepEqual(sim.zalo.calls.map((c) => c.templateId).sort(), ['T_GAN', 'T_QUA'], 'mỗi tin đúng một lượt gửi');
  assert.ok(sim.zalo.calls.every((c) => /^\d{2}\/\d{2}\/\d{2} – \d{2}\/\d{2}\/\d{2} \(\d+ ngày\)$/.test(c.data.KY_TINH_LAI)), sim.zalo.calls.map((c) => c.data.KY_TINH_LAI).join(' | '));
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

// "Hôm nay" theo NGÀY VIỆT NAM (UTC+7), đúng như hàm gửi tay (docs mục 10.174): từ 0h đến 7h sáng giờ Việt Nam ngày UTC vẫn là hôm trước, nên không lấy ngày của đồng hồ máy chạy kiểm thử
const VN_NOW = new Date(Date.now() + 7 * 60 * 60 * 1000);
const TODAY = new Date(VN_NOW.getUTCFullYear(), VN_NOW.getUTCMonth(), VN_NOW.getUTCDate());
const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const addDays = (n) => { const d = new Date(TODAY); d.setDate(d.getDate() + n); return iso(d); };

async function manualSim(t, orgPatch = {}, respond = null) {
  const sim = await createAccountSim({ env: { ZALO_APP_ID: 'app', ZALO_SECRET_KEY: 'sec' } });
  const realFetch = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (url, init = {}) => {
    if (String(url).startsWith('https://business.openapi.zalo.me/message/template')) {
      const body = JSON.parse(init.body);
      calls.push({ templateId: body.template_id, data: body.template_data, phone: body.phone });
      return { ok: true, json: async () => respond?.(body) ?? { error: 0, message: 'Success' } };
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
  assert.equal(data.LAI_SUAT, '0.86%/tháng');
  assert.equal(data.KY_TINH_LAI, '12/10/2026 – 07/12/2026 (56 ngày)');
  assert.equal(data.NGAY_KE_HOACH, '07/12/2026');
});

const vi = (s) => `${s.slice(8, 10)}/${s.slice(5, 7)}/${s.slice(0, 4)}`;
const vi2 = (d) => vi(d).replace(/\/\d{2}(\d{2})$/, '/$1');

test('gửi tay mẫu Quá hạn: lãi trong hạn và lãi quá hạn 1,5 lần; chọn ngày tính lãi sau thì số ngày quá hạn tính đến đúng ngày đó', { skip }, async (t) => {
  const { sim, calls, add } = await manualSim(t, { zalo_template_overdue_id: 'T_QUA' });
  add({ id: 'ko', due_date: addDays(-12), interest_paid_until: addDays(-56), interest_rate: 10.5, principal: 50e6, balance: 50e6 });
  const res = await sim.call({ type: 'send-zalo-manual', contractId: 'ko' });
  assert.equal(res.body.ok, true, JSON.stringify(res.body));
  const d = calls[0].data;
  assert.deepEqual([d.GOC_PHAI_TRA, d.LAI_TRONG_HAN, d.LAI_QUA_HAN, d.LAI_PHAI_TRA, d.SO_TIEN_CHUYEN_KHOAN], ['50000000', '633000', '259000', '892000', '50892000']);
  assert.equal(d.SO_NGAY, '12 ngày');
  assert.equal(d.KY_TINH_LAI, `${vi2(addDays(-56))} – ${vi2(addDays(0))} (56 ngày)`);

  sim.tables.zalo_send_log.length = 0;
  const later = await sim.call({ type: 'send-zalo-manual-asof', contractId: 'ko', asOf: addDays(10) });
  assert.equal(later.body.ok, true, JSON.stringify(later.body));
  const e = calls[1].data;
  assert.deepEqual([e.LAI_TRONG_HAN, e.LAI_QUA_HAN, e.LAI_PHAI_TRA, e.SO_TIEN_CHUYEN_KHOAN], ['633000', '475000', '1108000', '51108000']);
  assert.equal(e.KY_TINH_LAI, `${vi2(addDays(-56))} – ${vi2(addDays(10))} (66 ngày)`);
});

test('gửi tay: chưa nhập mẫu Quá hạn mới thì số tiền y như cũ (chưa có lãi quá hạn)', { skip }, async (t) => {
  const { sim, calls, add } = await manualSim(t);
  add({ id: 'ko', due_date: addDays(-12), interest_paid_until: addDays(-56), interest_rate: 10.5, principal: 50e6, balance: 50e6 });
  const res = await sim.call({ type: 'send-zalo-manual', contractId: 'ko' });
  assert.equal(res.body.ok, true, JSON.stringify(res.body));
  assert.equal(calls[0].templateId, 'T_HAN');
  const d = calls[0].data;
  assert.deepEqual([d.LAI_TRONG_HAN, d.LAI_QUA_HAN, d.LAI_PHAI_TRA, d.SO_TIEN_CHUYEN_KHOAN], ['805000', '0', '805000', '50805000']);
  assert.equal(d.KY_TINH_LAI, `${vi2(addDays(-56))} – ${vi2(addDays(0))} (56 ngày)`);
});

test('gửi tay: hợp đồng chưa quá hạn tính như trước (không có lãi quá hạn)', { skip }, async (t) => {
  const { sim, calls, add } = await manualSim(t, { zalo_template_near_due_id: 'T_GAN' });
  add({ id: 'kn', due_date: addDays(6), interest_paid_until: addDays(-56), interest_rate: 10.5, principal: 50e6, balance: 50e6 });
  const res = await sim.call({ type: 'send-zalo-manual', contractId: 'kn' });
  assert.equal(res.body.ok, true, JSON.stringify(res.body));
  const d = calls[0].data;
  assert.deepEqual([d.LAI_TRONG_HAN, d.LAI_QUA_HAN, d.LAI_PHAI_TRA, d.SO_TIEN_CHUYEN_KHOAN], ['805000', '0', '805000', '50805000']);
});

// ───────── Zalo báo ô vượt độ dài ("KY_TINH_LAI data breaks max length"): tự rút gọn rồi gửi lại (docs mục 10.154) ─────────
const LONG_PERIOD = '12/10/2026 – 07/12/2026 (56 ngày): 44 ngày × 0.85% + 12 ngày × 1.27%';

test('rút gọn ô khi Zalo báo vượt độ dài: Kỳ tính lãi bỏ cách tính → năm 2 số → chỉ số ngày; Số HĐTD bỏ khế ước; Lãi suất chỉ mức đang tính', () => {
  assert.equal(LONG_PERIOD.length, 68);
  const ladder = [0, 1, 2, 3, 4].map((level) => zaloFitValue('KY_TINH_LAI', LONG_PERIOD, level));
  assert.deepEqual(ladder, [LONG_PERIOD, '12/10/2026 – 07/12/2026 (56 ngày)', '12/10/26 – 07/12/26 (56 ngày)', '56 ngày', '56 ngày']);
  assert.deepEqual(ladder.map((v) => v.length), [68, 33, 29, 7, 7], 'mỗi bậc ngắn hơn: 33 → 29 → 7 ký tự');
  assert.equal(zaloFitValue('KY_TINH_LAI', '01/01/2025 – 15/05/2026 (500 ngày)', 2), '01/01/25 – 15/05/26 (500 ngày)');
  assert.equal(zaloFitValue('SO_HDTD', '243/26 (khế ước số 1045/26)', 1), '243/26');
  assert.equal(zaloFitValue('SO_HDTD', '243/26', 1), '243/26');
  assert.equal(zaloFitValue('LAI_SUAT', '6.69% → 10.34% → 12%/năm', 1), '6.69% → 10.34% → 12%/năm', 'bậc 1 chỉ bỏ ngày đổi lãi: chuỗi không có ngày thì giữ nguyên');
  assert.equal(zaloFitValue('LAI_SUAT', '6.69% → 10.34% → 12%/năm', 2), '12%/năm');
  const dated = '0.55% → 0.85% (từ 20/09/2026) → 0.99%/tháng (từ 20/12/2026)';
  assert.deepEqual([1, 2].map((level) => zaloFitValue('LAI_SUAT', dated, level)), ['0.55% → 0.85% → 0.99%/tháng', '0.99%/tháng'], 'bỏ ngày đổi lãi rồi chỉ giữ mức đang tính');
  assert.equal(zaloFitValue('LAI_SUAT', '10.34%/năm', 2), '10.34%/năm');
  assert.equal(zaloFitValue('TEN_KHACH_HANG', 'Nguyễn Văn A', 3), 'Nguyễn Văn A', 'ô không tự ghép thì không đụng tới');
  const data = { KY_TINH_LAI: LONG_PERIOD, SO_HDTD: '243/26 (khế ước số 1045/26)', TEN_KHACH_HANG: 'Nguyễn Văn A' };
  const fit = zaloFitData(data, { KY_TINH_LAI: 1, SO_HDTD: 1, KHAC: 2 });
  assert.deepEqual(fit, { KY_TINH_LAI: '12/10/2026 – 07/12/2026 (56 ngày)', SO_HDTD: '243/26', TEN_KHACH_HANG: 'Nguyễn Văn A' });
  assert.equal(data.KY_TINH_LAI, LONG_PERIOD, 'không sửa dữ liệu gốc');
  assert.deepEqual(zaloFitData(data, {}), data);
});

test('nhận ra lỗi vượt độ dài của Zalo và chọn bậc rút gọn kế tiếp; lỗi khác hoặc ô không rút được thì không gửi lại', () => {
  const msg = 'KY_TINH_LAI data breaks max length';
  const data = { KY_TINH_LAI: LONG_PERIOD, SO_HDTD: '243/26 (khế ước số 1045/26)', LAI_SUAT: '0.55% → 0.85%/tháng', TEN_KHACH_HANG: 'Nguyễn Văn A' };
  let levels = {};
  const seen = [];
  for (let i = 0; i < 6; i++) {
    const next = zaloShrinkNext(data, levels, msg);
    if (!next) break;
    seen.push(next.KY_TINH_LAI);
    levels = next;
  }
  assert.deepEqual(seen, [1, 2, 3], 'ba bậc rồi hết');
  assert.equal(zaloShrinkNext(data, levels, msg), null);
  assert.deepEqual(zaloShrinkNext(data, {}, 'SO_HDTD data breaks max length'), { SO_HDTD: 1 });
  assert.deepEqual(zaloShrinkNext(data, { KY_TINH_LAI: 1 }, 'LAI_SUAT data breaks max length'), { KY_TINH_LAI: 1, LAI_SUAT: 2 }, 'giữ bậc của ô khác; chuỗi chưa có ngày thì bỏ qua bậc bỏ ngày');
  assert.deepEqual(zaloShrinkNext({ LAI_SUAT: '6.69% → 10.34%/năm (từ 26/11/2026)' }, {}, 'LAI_SUAT data breaks max length'), { LAI_SUAT: 1 }, 'có ngày đổi lãi thì bậc đầu bỏ ngày');
  assert.equal(zaloShrinkNext(data, {}, 'TEN_KHACH_HANG data breaks max length'), null, 'tên khách không tự rút');
  assert.equal(zaloShrinkNext(data, {}, 'Access token invalid'), null);
  assert.equal(zaloShrinkNext(data, {}, 'KY_TINH_LAI invalid'), null, 'có tên ô nhưng không phải lỗi độ dài');
  assert.equal(zaloShrinkNext(data, {}, undefined), null);
  assert.equal(zaloShrinkNext({ KY_TINH_LAI: '12/10/2026 – 07/12/2026 (56 ngày)' }, {}, msg).KY_TINH_LAI, 2, 'đã chỉ có ngày thì bỏ qua bậc không đổi gì, nhảy tới bậc có rút');
  assert.equal(zaloShrinkNext({ KY_TINH_LAI: '56 ngày' }, {}, msg), null, 'đã ngắn nhất');
  assert.equal(zaloShrinkNext({ KY_TINH_LAI: LONG_PERIOD }, {}, 'Template data too long: KY_TINH_LAI').KY_TINH_LAI, 1, 'cách nói khác cùng nghĩa');
});

// Zalo giả: ô vượt giới hạn ký tự thì trả lỗi giống Zalo thật
const zaloLimits = (limits) => (body) => {
  for (const [name, max] of Object.entries(limits)) {
    if (String(body.template_data[name] ?? '').length > max) return { error: -1000, message: `${name} data breaks max length` };
  }
  return undefined;
};
const changedRate = (sim, over = {}) => {
  sim.tables.interest_rate_table = [{ effective_from: '2026-01-01', rate_secured: 10.34, rate_unsecured: 10.34 }];
  return sim.addDue(1, { disbursed_date: '2026-05-04', interest_paid_until: '2026-09-04', interest_rate: 6.6, rate_adjust_months: 5, ...over });
};
const withCo = (due) => {
  due.customer.co_people = [{ name: 'Lê Văn Khánh', phone: '0977111222' }];
  Object.assign(due.contract, { heir_name: 'Lê Văn Khánh', oa_to_co: true, oa_co_key: 'Lê Văn Khánh' });
};
const BASE_PERIOD = '04/09/2026 – 04/11/2026 (61 ngày)';
const FULL_PERIOD = `${BASE_PERIOD}: 30 ngày × 0.54% + 31 ngày × 0.85%`;

test('gửi tự động: Zalo báo Kỳ tính lãi quá dài → rút gọn bỏ cách tính và gửi lại, cả người vay lẫn người cùng vay; nhật ký ghi đúng nội dung đã gửi', { skip }, async (t) => {
  const sim = await newSim(t);
  const due = changedRate(sim);
  withCo(due);
  sim.zalo.respond = zaloLimits({ KY_TINH_LAI: 50 });
  await send(sim);
  assert.equal(FULL_PERIOD.length > 50 && BASE_PERIOD.length <= 50, true);
  assert.deepEqual(sim.zalo.calls.map((c) => [c.phone, c.data.KY_TINH_LAI]).sort(), [
    ['84910000001', BASE_PERIOD], ['84910000001', FULL_PERIOD], ['84977111222', BASE_PERIOD], ['84977111222', FULL_PERIOD],
  ], 'mỗi người: lần đầu bản đầy đủ bị từ chối, lần hai bản rút gọn');
  const rows = sim.logsOf('k1');
  assert.deepEqual(rows.map((r) => [r.recipient_who, r.status, r.error_message]).sort(), [['co', 'success', null], ['main', 'success', null]]);
  assert.ok(rows.every((r) => r.template_data.KY_TINH_LAI === BASE_PERIOD), 'nhật ký lưu đúng nội dung đã gửi được');
  assert.ok(rows.every((r) => r.template_data.LAI_SUAT === '0.54% → 0.85%/tháng (từ 05/10/2026)' && r.template_data.LAI_PHAI_TRA === '710000'), 'ô khác và số tiền không đổi');
});

test('gửi tự động: ô giới hạn chặt hơn thì rút gọn thêm bậc (29 ký tự rồi chỉ số ngày); hết bậc vẫn bị từ chối thì ghi lỗi gốc, không gửi lặp mãi', { skip }, async (t) => {
  const tight = await newSim(t);
  changedRate(tight);
  tight.zalo.respond = zaloLimits({ KY_TINH_LAI: 30 });
  await send(tight);
  assert.deepEqual(tight.zalo.calls.map((c) => c.data.KY_TINH_LAI), [FULL_PERIOD, BASE_PERIOD, '04/09/26 – 04/11/26 (61 ngày)']);
  assert.deepEqual(tight.logsOf('k1').map((r) => [r.status, r.template_data.KY_TINH_LAI]), [['success', '04/09/26 – 04/11/26 (61 ngày)']]);

  const days = await newSim(t);
  changedRate(days);
  days.zalo.respond = zaloLimits({ KY_TINH_LAI: 10 });
  await send(days);
  assert.deepEqual(days.zalo.calls.map((c) => c.data.KY_TINH_LAI), [FULL_PERIOD, BASE_PERIOD, '04/09/26 – 04/11/26 (61 ngày)', '61 ngày']);
  assert.equal(days.logsOf('k1')[0].status, 'success');

  const never = await newSim(t);
  changedRate(never);
  never.zalo.respond = zaloLimits({ KY_TINH_LAI: 3 });
  await send(never);
  const row = never.logsOf('k1')[0];
  assert.equal(row.status, 'error');
  assert.equal(row.error_message, 'KY_TINH_LAI data breaks max length', 'hiện đúng lỗi Zalo trả về');
  assert.equal(row.template_data.KY_TINH_LAI, '61 ngày', 'nhật ký ghi bản ngắn nhất đã thử');
  assert.deepEqual(never.zalo.calls.map((c) => c.data.KY_TINH_LAI), [FULL_PERIOD, BASE_PERIOD, '04/09/26 – 04/11/26 (61 ngày)', '61 ngày'], 'hết bậc thì dừng, không gửi lặp mãi');
});

test('gửi tự động: bậc đã học được dùng luôn cho các tin sau trong cùng lần chạy; ô khác như Số HĐTD, Lãi suất cũng rút được', { skip }, async (t) => {
  const sim = await newSim(t);
  const first = changedRate(sim, { agreement_code: '1045/26', code: '243/26' });
  const second = sim.addCustomer({ id: 'c7', name: 'Khách 7', phone: '0910000007' });
  sim.addContract({ id: 'k7', code: '7/26', customer_id: second.id, disbursed_date: '2026-05-04', interest_paid_until: '2026-09-04', interest_rate: 6.6, rate_adjust_months: 5 });
  sim.addAuto({ contract_id: 'k7', customer_id: second.id });
  sim.zalo.latencyMs = 1;
  sim.zalo.respond = zaloLimits({ SO_HDTD: 10, LAI_SUAT: 12 });
  await send(sim);
  const ok = sim.zalo.calls.filter((c) => c.data.SO_HDTD.length <= 10 && c.data.LAI_SUAT.length <= 12);
  assert.equal(ok.length, 2, 'cả hai hợp đồng cuối cùng đều gửi được');
  assert.ok(ok.every((c) => c.data.LAI_SUAT === '0.85%/tháng'), 'chỉ ghi mức đang tính khi ô Lãi suất ngắn');
  assert.equal(ok.find((c) => c.phone === '84910000001').data.SO_HDTD, '243/26', 'bỏ phần khế ước, giữ số hợp đồng');
  assert.equal(sim.okLogsOf(first.contract.id).length, 1);
  assert.equal(sim.okLogsOf('k7').length, 1);
});

test('gửi tự động: lỗi khác (không phải vượt độ dài) hoặc ô không tự rút gọn được thì ghi lỗi ngay, không gửi lại', { skip }, async (t) => {
  const token = await newSim(t);
  changedRate(token);
  token.zalo.respond = () => ({ error: -124, message: 'KY_TINH_LAI Access token invalid' });
  await send(token);
  assert.equal(token.zalo.calls.length, 1);
  assert.equal(token.logsOf('k1')[0].status, 'error');

  const name = await newSim(t);
  name.addDue(1);
  name.zalo.respond = zaloLimits({ TEN_KHACH_HANG: 3 });
  await send(name);
  assert.equal(name.zalo.calls.length, 1, 'tên khách không tự rút gọn');
  assert.equal(name.logsOf('k1')[0].error_message, 'TEN_KHACH_HANG data breaks max length');
});

test('gửi tay: Zalo báo Kỳ tính lãi quá dài → rút gọn và gửi lại; nhật ký và kết quả thành công; hết bậc thì báo đúng lỗi của Zalo', { skip }, async (t) => {
  const setup = async (limit) => {
    const m = await manualSim(t, {}, zaloLimits({ KY_TINH_LAI: limit }));
    m.sim.tables.interest_rate_table = [{ effective_from: '2026-01-01', rate_secured: 10.34, rate_unsecured: 10.34 }];
    m.add({ id: 'kx', due_date: addDays(400), disbursed_date: addDays(-200), interest_paid_until: addDays(-70), interest_rate: 6.6, rate_adjust_months: 5 });
    return m;
  };
  const ok = await setup(45);
  const res = await ok.sim.call({ type: 'send-zalo-manual', contractId: 'kx' });
  assert.equal(res.body.ok, true, JSON.stringify(res.body));
  assert.equal(ok.calls.length, 2, 'lần đầu bị từ chối, lần hai gửi bản rút gọn');
  assert.ok(ok.calls[0].data.KY_TINH_LAI.includes(': ') && ok.calls[0].data.KY_TINH_LAI.length > 45);
  assert.equal(ok.calls[1].data.KY_TINH_LAI, ok.calls[0].data.KY_TINH_LAI.split(': ')[0]);
  const logs = ok.sim.tables.zalo_send_log;
  assert.deepEqual(logs.map((r) => [r.status, r.error_message]), [['success', null]]);
  assert.equal(logs[0].template_data.KY_TINH_LAI, ok.calls[1].data.KY_TINH_LAI);

  const never = await setup(3);
  const fail = await never.sim.call({ type: 'send-zalo-manual', contractId: 'kx' });
  assert.equal(fail.body.ok, false);
  assert.match(fail.body.reason, /KY_TINH_LAI data breaks max length/);
  assert.equal(never.calls.length, 4, 'đủ 4 bậc rồi dừng');
});

// ───────── Lãi các kỳ trước mốc tự lấy từ Bảng lãi suất (docs mục 10.156): HĐTD 525/25 của chủ quỹ ─────────
test('gửi tay mẫu Quá hạn HĐTD 525/25 (đổi lãi 10,83% → 10,95% ở mốc 20/05/2026, khách mới trả lãi đến 02/04/2026): tự tách từng kỳ lãi theo Bảng lãi suất, khớp phần mềm quỹ 1.716.000, không cần nhập tay', { skip }, async (t) => {
  // ngày tính lãi cố định 09/12/2026 và số ngày quá hạn (SO_NGAY) đếm từ hôm nay: đóng băng đồng hồ ở 8h sáng giờ Việt Nam ngày 09/12/2026 để bài không phụ thuộc ngày chạy
  mock.timers.reset();
  mock.timers.enable({ apis: ['Date'], now: new Date('2026-12-09T01:00:00Z') });
  t.after(() => mock.timers.reset());
  const run = async (rows) => {
    const { sim, calls, add } = await manualSim(t, { zalo_template_overdue_id: 'T_QUA' });
    sim.tables.interest_rate_table = rows.map(([effective_from, rate]) => ({ effective_from, rate_secured: rate, rate_unsecured: rate }));
    add({ id: 'k525', code: '525/25', due_date: '2026-11-20', disbursed_date: '2025-11-20', interest_paid_until: '2026-04-02', interest_rate: 10.95, principal: 22e6, balance: 22e6 });
    const res = await sim.call({ type: 'send-zalo-manual-asof', contractId: 'k525', asOf: '2026-12-09' });
    assert.equal(res.body.ok, true, JSON.stringify(res.body));
    return calls[0].data;
  };
  const full = await run([['2025-06-01', 10.83], ['2026-05-01', 10.95]]);
  assert.equal(full.KY_TINH_LAI, '02/04/26 – 09/12/26 (251 ngày)');
  assert.equal(full.LAI_SUAT, '0.89% → 0.90% (từ 21/05/2026) → 1.35%/tháng (từ 21/11/2026)');
  assert.deepEqual([full.LAI_TRONG_HAN, full.LAI_QUA_HAN, full.LAI_PHAI_TRA, full.SO_TIEN_CHUYEN_KHOAN, full.SO_NGAY], ['1528000', '188000', '1716000', '23716000', '19 ngày']);

  const missing = await run([['2026-05-01', 10.95]]);
  assert.equal(missing.KY_TINH_LAI, '02/04/26 – 09/12/26 (251 ngày)', 'bảng chưa có dòng lãi cũ thì như trước: một mức cho cả kỳ trong hạn');
  assert.deepEqual([missing.LAI_TRONG_HAN, missing.LAI_QUA_HAN, missing.LAI_PHAI_TRA], ['1531000', '188000', '1719000']);
});

// Tin THẬT chủ quỹ chụp (HĐ 77/26: vay 12/02/2026, dư nợ 3.000.000, lãi 10,83% → 10,95%, gửi 09/12/2026): ô Kỳ tính lãi của mẫu Báo lãi chỉ chứa 30 ký tự
// nên tin ra "12/02/26 – 09/12/26 (300 ngày)". Mẫu Báo lãi mới dùng ô số cho Số dư nợ gốc nên số dư gửi chữ số thuần như các mẫu khác (docs mục 10.179).
test('HĐ 77/26 đổi lãi: ô 100 ký tự nhận đủ cách tính; ô 30 ký tự rút đúng như tin Zalo thật (12/02/26 – 09/12/26 (300 ngày)); số dư nợ gốc và các ô tiền đều chữ số thuần; Lãi suất ghi ngày đổi lãi', { skip }, async (t) => {
  const run = async (limit) => {
    const sim = await createSim({ now: '2026-12-09T01:00:00Z' });
    t.after(() => sim.teardown());
    sim.tables.interest_rate_table = [
      { effective_from: '2024-07-16', rate_secured: 10.83, rate_unsecured: 10.83 },
      { effective_from: '2026-02-24', rate_secured: 10.95, rate_unsecured: 10.95 },
    ];
    sim.addDue(77, { code: '77/26', balance: 3000000, disbursed_date: '2026-02-12', due_date: '2027-02-12', interest_paid_until: null, interest_rate: 10.95, rate_adjust_months: 6 });
    Object.assign(sim.tables.zalo_auto_send_list[0], { kind: 'lai_hang_thang_custom_day', custom_day: 9, interval_months: 1 });
    sim.zalo.respond = zaloLimits({ KY_TINH_LAI: limit });
    await send(sim);
    return sim.zalo.calls.map((c) => c.data);
  };
  const FULL = '12/02/2026 – 09/12/2026 (300 ngày): 181 ngày × 0.89% + 119 ngày × 0.90%';
  const wide = await run(100);
  assert.deepEqual(wide.map((d) => d.KY_TINH_LAI), [FULL], 'ô 100 ký tự: gửi một lần, đủ cách tính');
  const tight = await run(30);
  assert.deepEqual(tight.map((d) => d.KY_TINH_LAI), [FULL, '12/02/2026 – 09/12/2026 (300 ngày)', '12/02/26 – 09/12/26 (300 ngày)'], 'ô 30 ký tự: bỏ cách tính rồi năm hai chữ số');
  const sent = tight[tight.length - 1];
  assert.deepEqual([sent.LAI_SUAT, sent.SO_DU, sent.LAI_PHAI_TRA, sent.SO_TIEN_CHUYEN_KHOAN], ['0.89% → 0.90%/tháng (từ 13/08/2026)', '3000000', '268000', '268000'], 'mọi ô tiền chữ số thuần; 181 ngày × 10.83% + 119 ngày × 10.95% = 268.000; lãi mới từ hôm sau mốc 12/08/2026');
});

// ───────── Cơ chế gửi sẵn "3.000.000" (docs mục 10.164) hiện TẮT cho mọi mẫu (docs mục 10.179); các bài dưới truyền danh sách ô vào để kiểm thử cơ chế ─────────
const OK = { error: 0, message: 'Success' };
const isNoAccount = (resp) => !!resp && resp.error === -118;
const DOT = ['SO_DU'];
const sample = () => ({ SO_DU: '3000000', LAI_PHAI_TRA: '268000', KY_TINH_LAI: '12/02/2026 – 09/12/2026 (300 ngày)', TEN_KHACH_HANG: 'Nguyễn Nga' });
const fakePost = (reply) => {
  const calls = [];
  return { calls, post: async (data) => { calls.push({ ...data }); return reply(data, calls.length); } };
};

test('zaloSendFitted: ô nhận dấu chấm thì gửi một lần "3.000.000"; ô loại số từ chối thì gửi lại chữ số thuần, nhớ cho mẫu đó và tin sau gửi thẳng', async () => {
  const learned = {};
  const accept = fakePost(() => OK);
  assert.equal((await zaloSendFitted(accept.post, sample(), learned, isNoAccount, DOT)).ok, true);
  assert.deepEqual(accept.calls.map((d) => d.SO_DU), ['3.000.000']);
  assert.deepEqual(accept.calls[0].LAI_PHAI_TRA, '268000', 'ô tiền khác giữ chữ số thuần');
  assert.deepEqual(learned, {}, 'gửi được ngay thì không nhớ gì');

  for (const message of ['SO_DU data is invalid', 'Template data invalid']) {
    const memory = {};
    const reject = fakePost((d) => (d.SO_DU.includes('.') ? { error: -1000, message } : OK));
    const first = await zaloSendFitted(reject.post, sample(), memory, isNoAccount, DOT);
    assert.equal(first.ok, true, message);
    assert.deepEqual(reject.calls.map((d) => d.SO_DU), ['3.000.000', '3000000'], message);
    assert.deepEqual(memory, { SO_DU: 1 }, 'gửi lại bằng chữ số thuần được → nhớ cho mẫu này');
    const next = fakePost((d) => (d.SO_DU.includes('.') ? { error: -1000, message } : OK));
    await zaloSendFitted(next.post, sample(), memory, isNoAccount, DOT);
    assert.deepEqual(next.calls.map((d) => d.SO_DU), ['3000000'], 'tin sau cùng mẫu gửi thẳng chữ số thuần, không thử lại dấu chấm');
  }
});

test('zaloSendFitted: lỗi không do dấu chấm thì chỉ thử thêm một lần và không nhớ; lỗi rõ ràng không phải định dạng, lỗi ô khác quá dài, khách không có Zalo thì không gửi lại', async () => {
  const memory = {};
  const both = fakePost(() => ({ error: -1000, message: 'Template data invalid' }));
  const res = await zaloSendFitted(both.post, sample(), memory, isNoAccount, DOT);
  assert.equal(res.ok, false);
  assert.equal(res.resp.message, 'Template data invalid', 'báo đúng lỗi của Zalo');
  assert.deepEqual(both.calls.map((d) => d.SO_DU), ['3.000.000', '3000000'], 'chỉ thử thêm đúng một lần');
  assert.deepEqual(memory, {}, 'gửi lại vẫn lỗi: không phải do dấu chấm nên không nhớ');

  for (const resp of [{ error: -124, message: 'Access token invalid' }, { error: -1000, message: 'TEN_KHACH_HANG data breaks max length' }, { error: -1001, message: 'Quota exceeded' }, { error: -139, message: 'User refused to receive ZNS' }]) {
    const one = fakePost(() => resp);
    assert.equal((await zaloSendFitted(one.post, sample(), {}, isNoAccount, DOT)).ok, false);
    assert.equal(one.calls.length, 1, resp.message);
  }
  const none = fakePost(() => ({ error: -118, message: 'Account not exist' }));
  const gone = await zaloSendFitted(none.post, sample(), {}, isNoAccount, DOT);
  assert.deepEqual([gone.ok, gone.noAccount, none.calls.length], [false, true, 1]);

  const small = fakePost(() => ({ error: -1000, message: 'Template data invalid' }));
  await zaloSendFitted(small.post, { ...sample(), SO_DU: '500' }, {}, isNoAccount, DOT);
  assert.equal(small.calls.length, 1, 'số dư dưới 1.000 không có dấu chấm để bỏ');

  const long = fakePost((d) => (d.SO_DU.includes('.') ? { error: -1000, message: 'SO_DU data breaks max length' } : OK));
  assert.equal((await zaloSendFitted(long.post, sample(), {}, isNoAccount, DOT)).ok, true);
  assert.deepEqual(long.calls.map((d) => d.SO_DU), ['3.000.000', '3000000'], 'chính ô số dư báo quá dài (dạng chấm dài hơn) thì bỏ dấu chấm');
});

test('zaloSendFitted: phải rút gọn Kỳ tính lãi, số hợp đồng, lãi suất và bỏ dấu chấm cùng lúc vẫn gửi được (6 lần chỉnh, 7 lần gửi)', async () => {
  const data = { ...sample(), KY_TINH_LAI: '12/02/2026 – 09/12/2026 (300 ngày): 181 ngày × 0.89% + 119 ngày × 0.90%', SO_HDTD: '77/26 (khế ước số 1045/26)', LAI_SUAT: '0.89% → 0.90%/tháng' };
  const memory = {};
  const tough = fakePost((d) => {
    if (d.KY_TINH_LAI.length > 10) return { error: -1000, message: 'KY_TINH_LAI data breaks max length' };
    if (d.SO_HDTD.length > 10) return { error: -1000, message: 'SO_HDTD data breaks max length' };
    if (d.LAI_SUAT.length > 12) return { error: -1000, message: 'LAI_SUAT data breaks max length' };
    if (d.SO_DU.includes('.')) return { error: -1000, message: 'SO_DU data is invalid' };
    return OK;
  });
  const res = await zaloSendFitted(tough.post, data, memory, isNoAccount, DOT);
  assert.equal(res.ok, true);
  assert.equal(tough.calls.length, 7);
  const last = tough.calls[tough.calls.length - 1];
  assert.deepEqual([last.KY_TINH_LAI, last.SO_HDTD, last.LAI_SUAT, last.SO_DU], ['300 ngày', '77/26', '0.90%/tháng', '3000000']);
  assert.deepEqual(memory, { KY_TINH_LAI: 3, SO_HDTD: 1, LAI_SUAT: 2, SO_DU: 1 }, 'Lãi suất chưa có ngày đổi lãi thì bỏ qua bậc bỏ ngày, nhảy thẳng tới bậc chỉ giữ mức đang tính');
});

test('gửi tự động: mọi mẫu (Báo lãi, Gần đến hạn, Quá hạn) gửi số dư nợ gốc chữ số thuần, mỗi tin đúng một lần — không còn thử dấu chấm', { skip }, async (t) => {
  const sim = await newSim(t);
  Object.assign(org(sim), { zalo_template_near_due_id: 'T_GAN', zalo_template_overdue_id: 'T_QUA', zalo_near_due_days: 10 });
  for (let i = 1; i <= 8; i++) sim.addDue(i, { due_date: '2027-09-04', balance: (i + 1) * 1000000 });
  sim.addDue(9, { due_date: '2026-11-01', balance: 5000000 });
  sim.addDue(10, { due_date: '2026-11-10', balance: 4000000 });
  sim.zalo.respond = (body) => (body.template_data.SO_DU.includes('.') ? { error: -1000, message: 'SO_DU data is invalid' } : undefined);
  await send(sim);
  const sent = (tpl) => sim.zalo.calls.filter((c) => c.templateId === tpl).map((c) => c.data.SO_DU);
  assert.deepEqual(sent('T_LAI').sort(), Array.from({ length: 8 }, (_, i) => String((i + 2) * 1000000)).sort(), 'Báo lãi: mỗi hợp đồng một lần, chữ số thuần');
  assert.deepEqual(sent('T_QUA'), ['5000000']);
  assert.deepEqual(sent('T_GAN'), ['4000000']);
  assert.equal(sim.zalo.calls.length, 10, 'không có lần gửi thử thêm');
  for (let i = 1; i <= 10; i++) assert.deepEqual(sim.logsOf(`k${i}`).map((r) => r.status), ['success'], `k${i}`);
  for (let i = 1; i <= 8; i++) assert.equal(sim.logsOf(`k${i}`)[0].template_data.SO_DU, String((i + 1) * 1000000), `k${i}: nhật ký ghi đúng bản đã gửi`);
});

test('gửi tự động: tin Báo lãi gửi "9000000" (chữ số thuần), một lần; mẫu Gần đến hạn / Quá hạn cũng vậy', { skip }, async (t) => {
  const sim = await newSim(t);
  Object.assign(org(sim), { zalo_template_near_due_id: 'T_GAN', zalo_template_overdue_id: 'T_QUA', zalo_near_due_days: 10 });
  sim.addDue(1, { due_date: '2027-09-04', balance: 9000000 });
  sim.addDue(2, { due_date: '2026-11-01', balance: 5000000 });
  sim.addDue(3, { due_date: '2026-11-10', balance: 4000000 });
  await send(sim);
  assert.deepEqual(sim.zalo.calls.map((c) => [c.templateId, c.data.SO_DU]).sort(), [['T_GAN', '4000000'], ['T_LAI', '9000000'], ['T_QUA', '5000000']]);
});

test('gửi tay: số dư gốc mọi mẫu gửi chữ số thuần, một lần (kể cả khi Zalo từ chối chuỗi có dấu chấm); nhật ký ghi đúng nội dung đã gửi', { skip }, async (t) => {
  const reject = (body) => (body.template_data.SO_DU.includes('.') ? { error: -1000, message: 'SO_DU data is invalid' } : undefined);
  const lai = await manualSim(t, {}, reject);
  lai.add({ id: 'kd', balance: 12e6, principal: 12e6, due_date: addDays(400) });
  const ok = await lai.sim.call({ type: 'send-zalo-manual', contractId: 'kd' });
  assert.equal(ok.body.ok, true, JSON.stringify(ok.body));
  assert.deepEqual(lai.calls.map((c) => c.data.SO_DU), ['12000000'], 'Báo lãi: một lần, chữ số thuần');
  assert.deepEqual(lai.sim.tables.zalo_send_log.map((r) => [r.status, r.template_data.SO_DU]), [['success', '12000000']]);

  const other = await manualSim(t, { zalo_template_near_due_id: 'T_GAN', zalo_template_overdue_id: 'T_QUA' }, reject);
  other.add({ id: 'kn', code: '244/26', balance: 12e6, principal: 12e6, due_date: addDays(6) });
  other.add({ id: 'ko', code: '245/26', balance: 12e6, principal: 12e6, due_date: addDays(-3) });
  for (const id of ['kn', 'ko']) assert.equal((await other.sim.call({ type: 'send-zalo-manual', contractId: id })).body.ok, true, id);
  assert.deepEqual(other.calls.map((c) => [c.templateId, c.data.SO_DU]), [['T_GAN', '12000000'], ['T_QUA', '12000000']], 'một lần mỗi tin, chữ số thuần');

  const token = await manualSim(t, {}, () => ({ error: -124, message: 'Access token invalid' }));
  token.add({ id: 'kd', balance: 12e6, principal: 12e6, due_date: addDays(400) });
  const bad = await token.sim.call({ type: 'send-zalo-manual', contractId: 'kd' });
  assert.equal(bad.body.ok, false);
  assert.equal(token.calls.length, 1, 'lỗi token: không gửi lại');
});

test('zaloDottedKeys: không mẫu nào gửi sẵn số dư gốc dạng chấm; zaloSendFitted không truyền danh sách thì gửi chữ số thuần; truyền danh sách ô thì cơ chế cũ vẫn chạy', async () => {
  for (const kind of ['lai_hang_thang', 'gan_den_han', 'qua_han', 'den_han', '']) assert.deepEqual(zaloDottedKeys(kind), [], kind);
  const plain = fakePost(() => OK);
  await zaloSendFitted(plain.post, sample(), {}, isNoAccount);
  assert.deepEqual(plain.calls.map((d) => d.SO_DU), ['3000000']);
  assert.deepEqual(zaloFitData({ SO_DU: '3000000' }, {}), { SO_DU: '3000000' });
  assert.deepEqual(zaloFitData({ SO_DU: '3000000' }, {}, ['SO_DU']), { SO_DU: '3.000.000' });
});

test('gửi tự động: ô Lãi suất chỉ chứa 30 ký tự → bỏ "(từ ngày …)" rồi gửi lại; nhật ký ghi bản đã gửi được', { skip }, async (t) => {
  const sim = await newSim(t);
  changedRate(sim);
  sim.zalo.respond = zaloLimits({ LAI_SUAT: 30 });
  await send(sim);
  assert.deepEqual(sim.zalo.calls.map((c) => c.data.LAI_SUAT), ['0.54% → 0.85%/tháng (từ 05/10/2026)', '0.54% → 0.85%/tháng']);
  assert.deepEqual(sim.logsOf('k1').map((r) => [r.status, r.template_data.LAI_SUAT]), [['success', '0.54% → 0.85%/tháng']]);
});

test('gửi tự động: Kỳ tính lãi mẫu Báo lãi ghi đủ cách tính tới 200 ký tự (đổi lãi hằng tháng, 6 mức); mẫu Gần đến hạn gửi dạng ngắn', { skip }, async (t) => {
  const sim = await createSim({ now: '2026-12-09T01:00:00Z' });
  t.after(() => sim.teardown());
  Object.assign(org(sim), { zalo_template_near_due_id: 'T_GAN', zalo_near_due_days: 10 });
  sim.tables.interest_rate_table = [['2026-07-01', 6.5], ['2026-08-01', 7], ['2026-09-01', 8], ['2026-10-01', 9], ['2026-11-01', 10], ['2026-12-01', 11]]
    .map(([effective_from, rate]) => ({ effective_from, rate_secured: rate, rate_unsecured: rate }));
  const base = { disbursed_date: '2026-07-04', interest_paid_until: null, interest_rate: 6.5, rate_adjust_months: 1 };
  sim.addDue(1, { ...base, code: '1/26', due_date: '2027-07-04' });
  sim.addDue(2, { ...base, code: '2/26', due_date: '2026-12-15' });
  for (const row of sim.tables.zalo_auto_send_list) Object.assign(row, { kind: 'lai_hang_thang_custom_day', custom_day: 9, interval_months: 1 });
  await send(sim);
  const lai = dataOf(sim, 'T_LAI');
  const gan = dataOf(sim, 'T_GAN');
  const BASE = '04/07/2026 – 09/12/2026 (158 ngày)';
  assert.ok(lai && lai.KY_TINH_LAI.startsWith(`${BASE}: `) && lai.KY_TINH_LAI.length > 100 && lai.KY_TINH_LAI.length <= 200, `Báo lãi: ${lai && lai.KY_TINH_LAI}`);
  assert.equal(gan.KY_TINH_LAI, '04/07/26 – 09/12/26 (158 ngày)', 'Gần đến hạn: năm 2 số, không kèm cách tính');
  assert.equal(lai.LAI_SUAT, '0.53% → 0.58% (từ 05/08/2026) → 0.66% (từ 05/09/2026) → 0.74% (từ 05/10/2026) → 0.82% (từ 05/11/2026) → 0.90%/tháng (từ 05/12/2026)');
});

test('Lãi suất trong tin Zalo ghi theo tháng: lãi năm × 30 ÷ 365, làm tròn 2 số lẻ (ví dụ của chủ quỹ)', () => {
  assert.deepEqual([10.34, 11.32, 10.59, 10.95, 16.425, 13.69].map(zaloMonthlyRate), ['0.85', '0.93', '0.87', '0.90', '1.35', '1.13']);
  assert.equal(zaloRateText([{ days: 30, rate: 10.59 }], 10.59), '0.87%/tháng');
  assert.equal(zaloRateText([{ days: 10, rate: 10.34 }, { days: 20, rate: 11.32 }], 11.32, '2026-12-01'), '0.85% → 0.93%/tháng (từ 12/12/2026)');
  assert.equal(zaloRateText([{ days: 10, rate: 10.95 }, { days: 20, rate: 10.96 }], 10.96), '0.90%/tháng', 'hai mức năm ra cùng mức tháng thì gộp một');
});
