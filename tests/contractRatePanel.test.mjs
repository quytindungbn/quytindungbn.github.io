// Bảng "Lãi suất" trong chi tiết hợp đồng khi mốc điều chỉnh đã qua mà khách chưa trả lãi tới mốc (docs mục 10.155, 10.156).
// Chạy THẬT hàm dựng bảng (panelHtml) của js/views/admin/contractRate.js, chỉ giả lập phần trạng thái web.
import test, { mock } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as RA from '../js/lib/rateAdjust.js';
import * as RT from '../js/lib/rateTable.js';

const source = readFileSync(new URL('../js/views/admin/contractRate.js', import.meta.url), 'utf8');
const body = source.replace(/^import .*$/gm, '').replace(/^export /gm, '');
const build = new Function('S', 'icon', 'toast', 'escapeHtml', 'RA', 'RT', `
  const { rateIso, rateNext, rateLast, rateAfter, rateSame, rateActive, rateFrameStart, rateTableAt, rateClassOf, rateUnpaidBefore } = RA;
  const { isoToVi, nextDayIso, parseMonthsText } = RT;
  ${body}
  return { panelHtml };
`);

const day = (iso) => Date.parse(`${iso}T05:00:00Z`);
const config = (rows) => RA.rateConfigOf({ enabled: true, defaultMonths: 6, table: rows.map(([from, rate]) => ({ from, secured: rate, unsecured: rate })) });
function panel(rows, contract, draft = {}) {
  const cfg = config(rows);
  const S = { getRateConfig: () => cfg, contractRate: (c) => c.interestRate, contractRateChip: () => ({ kind: 'off' }), canEditRates: () => true };
  const { panelHtml } = build(S, (name) => `[${name}]`, () => {}, (text) => String(text), RA, RT);
  return panelHtml(contract, { months: 6, off: false, other: false, fixed: 0, fixedOther: false, error: '', ...draft });
}
const text = (html) => html.replace(/<[^>]+>/g, '').replace(/\s+/g, ' ');
// HĐTD 525/25: vay 20/11/2025 (hạn 20/11/2026), lãi hiện tại 10,95%, trả lãi đến 02/04/2026; mốc 6 tháng 20/05/2026 đổi từ 10,83% lên 10,95%
const c525 = { id: 'k525', balance: 22e6, disbursedDate: '2025-11-20', dueDate: '2026-11-20', interestRate: 10.95, interestPaidUntil: '2026-04-02', hasCollateral: false, collateralType: null, rateInitial: null, rateOverrides: [], rateAdjustMonths: null, rateAdjustOff: false, rateFixedMonths: null };

test('Bảng lãi suất đủ lãi cũ và lãi mới: hệ thống tự tính, bảng hợp đồng hiện "Đã điều chỉnh" 10,83% → 10,95%, không bắt nhập tay', (t) => {
  mock.timers.enable({ apis: ['Date'], now: day('2026-12-09') });
  t.after(() => mock.timers.reset());
  const html = panel([['2025-06-01', 10.83], ['2026-05-01', 10.95]], c525);
  const plain = text(html);
  assert.match(plain, /Đã điều chỉnh lãi suất/);
  assert.match(plain, /Lần vừa rồi\s*20\/05\/2026\s*10\.83% → 10\.95%\/năm/);
  assert.match(plain, /Lãi đến hết 20\/05\/2026 tính 10\.83%; từ 21\/05\/2026 tính 10\.95%\./);
  assert.doesNotMatch(plain, /hệ thống chưa biết lãi/);
  assert.doesNotMatch(plain, /lãi không đổi/);
});

test('Bảng lãi suất chưa có dòng cho thời điểm trước mốc: ghi chú nói rõ bảng thiếu mức (không còn nhập tay từng hợp đồng)', (t) => {
  mock.timers.enable({ apis: ['Date'], now: day('2026-12-09') });
  t.after(() => mock.timers.reset());
  const html = panel([['2026-05-01', 10.95]], c525);
  const plain = text(html);
  assert.match(plain, /Mốc 20\/05\/2026 đã qua, khách mới trả lãi đến 02\/04\/2026: Bảng lãi suất chưa có mức từ 20\/11\/2025 trở về trước nên đang tính cả kỳ chưa trả theo lãi trong file 10\.95%\. Thêm mức đó vào Bảng lãi suất thì hệ thống tự tính\./);
  assert.doesNotMatch(plain, /hệ thống chưa biết lãi|Nhập mức cũ|lãi không đổi/);
  assert.doesNotMatch(html, /Lãi các ngày trước mốc|data-rp-p|data-rp-prev/, 'không còn dòng nhập lãi các ngày trước mốc');
  const fixed = text(panel([['2026-05-01', 10.95]], c525, { fixed: 6 }));
  assert.doesNotMatch(fixed, /Bảng lãi suất chưa có mức|Nhập mức cũ/, 'kỳ cố định lãi ưu đãi: mức đầu không nằm trong bảng, không khuyên thêm dòng');
});

test('lãi trong file khác Bảng lãi suất tại mốc: mốc đã qua đổi theo bảng (hiện "Đã điều chỉnh"), không còn ghi chú "tính theo lãi trong file"; lãi cũ đã lưu từ lần nhập file không báo bảng thiếu', (t) => {
  mock.timers.enable({ apis: ['Date'], now: day('2026-12-09') });
  t.after(() => mock.timers.reset());
  const differs = text(panel([['2025-06-01', 10.83], ['2026-05-01', 11.2]], c525));
  assert.match(differs, /Lần vừa rồi\s*20\/05\/2026\s*10\.95% → 11\.2%\/năm/, 'bảng ghi 11,2% tại mốc 20/05 nên đổi theo bảng');
  assert.doesNotMatch(differs, /đang tính theo lãi trong file|hệ thống chưa biết lãi|Nhập mức cũ/);
  const stored = text(panel([['2026-05-01', 10.95]], { ...c525, rateInitial: 10.83, rateOverrides: [{ from: '2026-05-20', rate: 10.95 }] }));
  assert.doesNotMatch(stored, /hệ thống chưa biết lãi|Bảng lãi suất chưa có mức|Nhập mức cũ/);
});

// HĐ của chủ quỹ vay 09/06/2026 (hạn 09/06/2027), 15 triệu, lãi 10,95%, trả lãi đến 10/06/2026; mốc 6 tháng 09/12/2026 đã qua.
// Bảng đã có lãi trước ngày vay thì hệ thống TỰ DÒ bảng, không được nói "chưa biết lãi các ngày trước mốc" và không có dòng nhập tay.
const c609 = { id: 'k609', balance: 15e6, disbursedDate: '2026-06-09', dueDate: '2027-06-09', interestRate: 10.95, interestPaidUntil: '2026-06-10', hasCollateral: false, collateralType: null, rateInitial: null, rateOverrides: [], rateAdjustMonths: null, rateAdjustOff: false, rateFixedMonths: null };
test('HĐ vay 09/06/2026 (mốc 09/12/2026 đã qua), bảng đã có dòng lãi trước ngày vay: hệ thống tự dò bảng, không hỏi nhập mức cũ, không báo "chưa biết lãi"', (t) => {
  mock.timers.enable({ apis: ['Date'], now: day('2026-12-09') });
  t.after(() => mock.timers.reset());
  const rows = [['2024-07-16', 10.83], ['2026-02-24', 10.95], ['2026-06-10', 10.95]];
  const html = panel(rows, c609);
  const plain = text(html);
  assert.doesNotMatch(plain, /hệ thống chưa biết lãi|Nhập mức cũ|Bảng lãi suất chưa có mức/);
  assert.doesNotMatch(html, /Lãi các ngày trước mốc|data-rp-p|data-rp-prev/);
  assert.match(plain, /Mốc 09\/12\/2026 đã qua nhưng Bảng lãi suất không đổi lãi \(lúc vay và lúc này đều là 10\.95%\) nên lãi hợp đồng giữ nguyên 10\.95%; các ngày trước mốc hệ thống tự lấy theo Bảng lãi suất\./, 'giải thích vì sao hợp đồng này không có lần đổi lãi');
  assert.match(plain, /Hợp đồng không còn mốc điều chỉnh nào trước ngày đến hạn\./);
  assert.deepEqual(RA.rateSegments(c609, config(rows), '2026-12-09'), [{ days: 183, rate: 10.95 }], 'cả kỳ chưa trả theo mức của bảng tại ngày vay (10,95%)');
  // bảng có mức KHÁC tại ngày vay: hệ thống tự áp mức đó cho các ngày trước mốc
  const older = [['2024-07-16', 10.83], ['2026-06-10', 10.95]];
  assert.deepEqual(RA.rateSegments(c609, config(older), '2026-12-09'), [{ days: 183, rate: 10.83 }], 'ngày vay 09/06 thuộc dòng 16/07/2024 (10,83%) nên các ngày trước mốc tính 10,83%');
  assert.doesNotMatch(text(panel(older, c609)), /Bảng lãi suất chưa có mức|hệ thống chưa biết lãi/);
});

test('bảng chỉnh lãi hợp đồng không còn nhập tay lãi các ngày trước mốc (mã nguồn không còn nút, ô nhập, lưu prevRate)', () => {
  assert.ok(!/Nhập mức cũ|data-rp-p|data-rp-prev|prevRate|prevOn|ratePlanPrev|parseRateText|Lãi các ngày trước mốc/.test(source), 'giao diện không còn dòng nhập mức cũ');
});

// HĐ 500 triệu vay 21/06/2022 (hạn 21/06/2024), lãi file 13,69% = 150% × 9,13% (đã là lãi quá hạn): bảng "Lãi suất" hiện 13,69% nhưng
// bảng chỉnh lãi so sánh theo MỨC TRONG HẠN, không được báo "sẽ đổi từ 13,69% sang …" khi người dùng chưa đổi gì.
const c500 = { id: 'k500', balance: 429e6, disbursedDate: '2022-06-21', dueDate: '2024-06-21', interestRate: 13.69, interestPaidUntil: '2022-11-08', hasCollateral: false, collateralType: null, rateInitial: null, rateOverrides: [], rateAdjustOff: false, rateAdjustMonths: null, rateFixedMonths: null };
test('hợp đồng đã áp lãi quá hạn trong file (13,69%): bảng chỉnh lãi không báo "sẽ đổi từ 13,69%" khi chưa đổi gì', (t) => {
  mock.timers.enable({ apis: ['Date'], now: day('2026-12-09') });
  t.after(() => mock.timers.reset());
  const cfg = config([['2022-01-01', 9.13], ['2023-06-01', 10.34]]);
  assert.equal(RA.rateFollows(c500, cfg, '2026-12-09'), true, 'file 13,69 = 150% × 9,13 (mức bảng lúc vay) nên nhận diện đã áp lãi quá hạn');
  const html = panel([['2022-01-01', 9.13], ['2023-06-01', 10.34]], c500);
  const plain = text(html);
  assert.doesNotMatch(plain, /sẽ đổi ngay lãi suất hợp đồng này/, 'chưa đổi gì thì không có cảnh báo "Bấm Lưu sẽ đổi ngay…"');
  assert.doesNotMatch(plain, /từ 13\.69% sang/);
});
