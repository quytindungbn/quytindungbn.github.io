// Bảng "Lãi suất" trong chi tiết hợp đồng: ghi chú khi mốc điều chỉnh đã qua mà khách chưa trả lãi tới mốc (docs mục 10.155).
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

test('mốc đã qua mà khách chưa trả lãi tới mốc và chưa có lãi cũ: nói rõ hệ thống chưa biết lãi trước mốc, gợi ý mức trong Bảng lãi suất, không còn khẳng định "lãi không đổi"', (t) => {
  mock.timers.enable({ apis: ['Date'], now: day('2026-12-09') });
  t.after(() => mock.timers.reset());
  const html = panel([['2025-06-01', 10.83], ['2026-05-01', 10.95]], c525);
  const plain = text(html);
  assert.match(plain, /Mốc 20\/05\/2026 đã qua, khách mới trả lãi đến 02\/04\/2026: hệ thống chưa có lãi các ngày trước mốc nên đang tính cả kỳ chưa trả cùng mức 10\.95%\./);
  assert.match(plain, /Bảng lãi suất lúc trước mốc là 10\.83%\./);
  assert.match(plain, /chọn "Nhập mức cũ" ở mục bên dưới/);
  assert.doesNotMatch(plain, /lãi không đổi/);
  assert.match(html, /Lãi các ngày trước mốc 20\/05\/2026/, 'mục nhập lãi cũ hiện sẵn');
  assert.match(html, /data-rp-p="1"/, 'nút "Nhập mức cũ" có mặt');
});

test('ghi chú: bảng không có dòng cho thời điểm trước mốc thì không gợi ý; file khác bảng tại mốc thì giữ câu cũ; đã nhập lãi cũ thì không hiện ghi chú', (t) => {
  mock.timers.enable({ apis: ['Date'], now: day('2026-12-09') });
  t.after(() => mock.timers.reset());
  const noHint = text(panel([['2026-05-01', 10.95]], c525));
  assert.match(noHint, /hệ thống chưa có lãi các ngày trước mốc/);
  assert.doesNotMatch(noHint, /lúc trước mốc là/);
  const same = text(panel([['2025-06-01', 10.95], ['2026-05-01', 10.95]], c525));
  assert.doesNotMatch(same, /lúc trước mốc là/, 'bảng cùng mức với lãi hiện tại thì không có gì để gợi ý');

  const differs = text(panel([['2025-06-01', 10.83], ['2026-05-01', 11.2]], c525));
  assert.match(differs, /đang tính theo lãi trong file 10\.95% \(Bảng lãi suất tại mốc là 11\.2%\)/);
  assert.doesNotMatch(differs, /hệ thống chưa có lãi các ngày trước mốc/);

  const typed = text(panel([['2025-06-01', 10.83], ['2026-05-01', 10.95]], { ...c525, rateInitial: 10.83, rateOverrides: [{ from: '2026-05-20', rate: 10.95 }] }, { prevOn: true, prev: '10.83' }));
  assert.doesNotMatch(typed, /hệ thống chưa có lãi các ngày trước mốc/);
});
