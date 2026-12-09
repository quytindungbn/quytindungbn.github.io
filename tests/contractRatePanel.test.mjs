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
  const { rateIso, rateNext, rateLast, rateAfter, rateSame, rateActive, rateFrameStart, rateTableAt, rateClassOf, ratePlanPrev, rateUnpaidBefore } = RA;
  const { isoToVi, nextDayIso, parseMonthsText, parseRateText } = RT;
  ${body}
  return { panelHtml };
`);

const day = (iso) => Date.parse(`${iso}T05:00:00Z`);
const config = (rows) => RA.rateConfigOf({ enabled: true, defaultMonths: 6, applyFrom: '2026-12-01', table: rows.map(([from, rate]) => ({ from, secured: rate, unsecured: rate })) });
function panel(rows, contract, draft = {}) {
  const cfg = config(rows);
  const S = { getRateConfig: () => cfg, contractRate: (c) => c.interestRate, contractRateChip: () => ({ kind: 'off' }), canEditRates: () => true };
  const { panelHtml } = build(S, (name) => `[${name}]`, () => {}, (text) => String(text), RA, RT);
  return panelHtml(contract, { months: 6, off: false, other: false, fixed: 0, fixedOther: false, prevOn: false, prev: '', error: '', ...draft });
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

test('Bảng lãi suất chưa có dòng cho thời điểm trước mốc: nói rõ hệ thống chưa biết lãi cũ, chỉ cách thêm dòng vào bảng hoặc nhập mức cũ', (t) => {
  mock.timers.enable({ apis: ['Date'], now: day('2026-12-09') });
  t.after(() => mock.timers.reset());
  const html = panel([['2026-05-01', 10.95]], c525);
  const plain = text(html);
  assert.match(plain, /Mốc 20\/05\/2026 đã qua, khách mới trả lãi đến 02\/04\/2026: hệ thống chưa biết lãi các ngày trước mốc nên đang tính cả kỳ chưa trả cùng mức 10\.95%\./);
  assert.match(plain, /Thêm dòng lãi suất cũ \(hiệu lực từ 20\/11\/2025 trở về trước\) vào Bảng lãi suất để hệ thống tự tính, hoặc chọn "Nhập mức cũ" ở mục bên dưới\./);
  assert.doesNotMatch(plain, /lãi không đổi/);
  assert.match(html, /Lãi các ngày trước mốc 20\/05\/2026/, 'mục nhập lãi cũ hiện sẵn');
  assert.match(html, /data-rp-p="1"/, 'nút "Nhập mức cũ" có mặt');
  const fixed = text(panel([['2026-05-01', 10.95]], c525, { fixed: 6 }));
  assert.match(fixed, /cùng mức 10\.95%\. Chọn "Nhập mức cũ" ở mục bên dưới\./, 'kỳ cố định lãi ưu đãi: không khuyên thêm dòng vào bảng');
  assert.doesNotMatch(fixed, /Thêm dòng lãi suất cũ/);
});

test('lãi trong file khác Bảng lãi suất tại mốc thì giữ câu cũ (tin file); đã nhập lãi cũ thì không hiện ghi chú', (t) => {
  mock.timers.enable({ apis: ['Date'], now: day('2026-12-09') });
  t.after(() => mock.timers.reset());
  const differs = text(panel([['2025-06-01', 10.83], ['2026-05-01', 11.2]], c525));
  assert.match(differs, /đang tính theo lãi trong file 10\.95% \(Bảng lãi suất tại mốc là 11\.2%\)/);
  assert.doesNotMatch(differs, /hệ thống chưa biết lãi/);
  const typed = text(panel([['2026-05-01', 10.95]], { ...c525, rateInitial: 10.83, rateOverrides: [{ from: '2026-05-20', rate: 10.95 }] }, { prevOn: true, prev: '10.83' }));
  assert.doesNotMatch(typed, /hệ thống chưa biết lãi/);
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
