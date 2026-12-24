// Lãi trong hạn + lãi quá hạn (150% từ ngày sau ngày đến hạn) trong ứng dụng và cách tính lãi hiển thị (docs mục 10.157).
import test from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { readFileSync } from 'node:fs';
import { overdueInfoOf, splitOverdueSegments, interestBreakdown, breakdownLines, breakdownLineText, breakdownTermText, hasOverdueLine, hasWaivedLine, isoAddDays } from '../js/lib/interestBreakdown.js';
import { icon } from '../js/icons.js';
import { zaloInterestParts } from '../js/lib/zaloTemplateData.js';
import { rateConfigOf, rateInterest } from '../js/lib/rateAdjust.js';
import { formatVND, formatDate, toDateInputValue } from '../js/utils.js';
import { buildNoticeHtml } from '../js/lib/printNotices.js';

// state.js nạp thư viện Supabase từ trình duyệt: giả lập để chạy trong Node
register('data:text/javascript,' + encodeURIComponent(`
export async function resolve(specifier, context, next) {
  if (specifier === '@supabase/supabase-js') return { url: 'data:text/javascript,export const createClient = () => ({})', shortCircuit: true };
  return next(specifier, context);
}`));
const TABLE = [['2025-06-01', 10.83], ['2026-05-01', 10.95]];
globalThis.localStorage = {
  getItem: () => JSON.stringify({ rateConfig: rateConfigOf({ enabled: true, defaultMonths: 6, table: TABLE.map(([from, rate]) => ({ from, secured: rate, unsecured: rate })) }) }),
  setItem() {},
};
const S = await import('../js/state.js');
await S.init();

const fmt = (n) => String(n);
// Tính tay độc lập với lõi: lãi = dư nợ × Σ(ngày × %) / 36500, làm tròn đến nghìn
const hand = (balance, parts) => Math.round((balance * parts.reduce((sum, [days, rate]) => sum + days * rate, 0)) / 36500 / 1000) * 1000;

test('số ngày quá hạn và gốc quá hạn: lấy ngày gần hạn nhất giữa hạn hợp đồng và kỳ trả gốc, giống tin Zalo', () => {
  assert.deepEqual(overdueInfoOf({ balance: 50e6, mainDaysLeft: -19, installment: null }), { daysLeft: -19, overdueDays: 19, goc: 50e6 });
  assert.deepEqual(overdueInfoOf({ balance: 50e6, mainDaysLeft: 200, installment: { daysLeft: -5, dueAmount: 20e6 } }), { daysLeft: -5, overdueDays: 5, goc: 20e6 }, 'kỳ trả gốc quá hạn: lãi quá hạn chỉ trên gốc của kỳ');
  assert.deepEqual(overdueInfoOf({ balance: 50e6, mainDaysLeft: -10, installment: { daysLeft: 30, dueAmount: 30e6 } }), { daysLeft: -10, overdueDays: 10, goc: 30e6 });
  assert.equal(overdueInfoOf({ balance: 50e6, mainDaysLeft: 5, installment: null }).overdueDays, 0, 'chưa quá hạn');
  assert.equal(overdueInfoOf({ balance: 50e6, mainDaysLeft: 0, installment: null }).overdueDays, 0, 'đúng ngày đến hạn vẫn là trong hạn');
  assert.deepEqual(overdueInfoOf({ balance: 50e6, mainDaysLeft: NaN, installment: null }), { daysLeft: 0, overdueDays: 0, goc: 50e6 }, 'ngày hạn hỏng không làm hỏng');
});

test('tách các ngày quá hạn khỏi giai đoạn lãi suất: lấy từ cuối kỳ, có thể cắt giữa một giai đoạn; số tiền trùng hàm của tin Zalo (200 trường hợp ngẫu nhiên)', () => {
  assert.deepEqual(splitOverdueSegments([{ days: 48, rate: 10.83 }, { days: 203, rate: 10.95 }], 19), { inTerm: [{ days: 48, rate: 10.83 }, { days: 184, rate: 10.95 }], late: [{ days: 19, rate: 10.95 }] });
  assert.deepEqual(splitOverdueSegments([{ days: 10, rate: 6 }, { days: 5, rate: 8 }], 7), { inTerm: [{ days: 8, rate: 6 }], late: [{ days: 2, rate: 6 }, { days: 5, rate: 8 }] }, 'quá hạn trải qua hai giai đoạn');
  assert.deepEqual(splitOverdueSegments([{ days: 10, rate: 6 }], 99).inTerm, [], 'quá hạn dài hơn kỳ tính lãi: cả kỳ là quá hạn');
  let seed = 12345;
  const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
  for (let i = 0; i < 200; i++) {
    const n = 1 + Math.floor(rnd() * 4);
    const segments = Array.from({ length: n }, () => ({ days: 1 + Math.floor(rnd() * 120), rate: Math.round((5 + rnd() * 10) * 100) / 100 }));
    const balance = Math.round((1 + rnd() * 99) * 1e6);
    const goc = Math.round(rnd() * balance);
    const overdueDays = Math.floor(rnd() * 150);
    const parts = zaloInterestParts({ balance, goc, segments, overdueDays });
    const bd = interestBreakdown({ balance, goc, segments, overdueDays });
    assert.deepEqual([bd.inTermInterest, bd.overdueInterest, bd.interest], [parts.inTermInterest, parts.overdueInterest, parts.interest], `lệch tin Zalo ở ca ${i}`);
    assert.deepEqual([...bd.inTerm, ...bd.lateHigh].map((s) => s.days), parts.segments.map((s) => s.days));
    assert.deepEqual([...bd.inTerm, ...bd.lateHigh].map((s) => s.rate), parts.segments.map((s) => s.rate));
    const total = segments.reduce((sum, s) => sum + s.days, 0);
    assert.equal(bd.inTerm.reduce((s, x) => s + x.days, 0) + bd.late.reduce((s, x) => s + x.days, 0), total, 'không mất ngày');
  }
});

test('HĐTD 525/25: 48 ngày × 10,83% + 184 ngày × 10,95% trong hạn, 19 ngày × 16,425% quá hạn = 1.528.000 + 188.000 = 1.716.000, cách tính hiện từng dòng', () => {
  const bd = interestBreakdown({ balance: 22e6, goc: 22e6, segments: [{ days: 48, rate: 10.83 }, { days: 203, rate: 10.95 }], overdueDays: 19 });
  assert.deepEqual([bd.inTermInterest, bd.overdueInterest, bd.interest], [1528000, 188000, 1716000]);
  assert.equal(bd.inTermInterest, hand(22e6, [[48, 10.83], [184, 10.95]]));
  assert.equal(bd.overdueInterest, hand(22e6, [[19, 16.425]]));
  assert.equal(hasOverdueLine(bd), true);
  assert.equal(bd.overdueDays, 19);
  const lines = breakdownLines(bd);
  assert.deepEqual(lines.map((l) => [l.kind, l.label, l.amount]), [['inTerm', 'Lãi trong hạn', 1528000], ['overdue', 'Lãi quá hạn', 188000]]);
  assert.equal(breakdownLineText(lines[0], { money: fmt }), '22000000 × (48 ngày × 10.83% + 184 ngày × 10.95%) ÷ 365 ngày = 1528000');
  assert.equal(breakdownLineText(lines[1], { money: fmt }), '22000000 × 19 ngày × 16.425% ÷ 365 ngày = 188000');
  assert.equal(breakdownTermText(lines[1].terms[0], { money: fmt, seg: (t) => `[${t}]` }), '22000000 × [19 ngày × 16.425%] ÷ [365 ngày]');
});

test('trả gốc theo kỳ: lãi quá hạn chỉ trên gốc của kỳ quá hạn; phần gốc còn lại vẫn tính lãi trong hạn và hiện thêm một số hạng trong dòng lãi trong hạn', () => {
  const bd = interestBreakdown({ balance: 50e6, goc: 20e6, segments: [{ days: 100, rate: 10 }], overdueDays: 30 });
  assert.equal(bd.inTermInterest, hand(50e6, [[70, 10]]) + hand(30e6, [[30, 10]]));
  assert.equal(bd.overdueInterest, hand(20e6, [[30, 15]]));
  assert.equal(bd.interest, 1453000);
  const [inTerm, overdue] = breakdownLines(bd);
  assert.equal(inTerm.terms.length, 2);
  assert.equal(breakdownLineText(inTerm, { money: fmt }), '50000000 × 70 ngày × 10% ÷ 365 ngày + 30000000 × 30 ngày × 10% ÷ 365 ngày = 1206000');
  assert.equal(breakdownLineText(overdue, { money: fmt }), '20000000 × 30 ngày × 15% ÷ 365 ngày = 247000');
});

test('chưa quá hạn: không có dòng lãi quá hạn, số tiền đúng như cách tính cũ; cả kỳ quá hạn thì bỏ dòng lãi trong hạn', () => {
  const segments = [{ days: 40, rate: 9 }, { days: 20, rate: 10 }];
  const none = interestBreakdown({ balance: 30e6, goc: 30e6, segments, overdueDays: 0 });
  assert.equal(hasOverdueLine(none), false);
  assert.equal(none.interest, rateInterest(30e6, segments));
  assert.deepEqual(breakdownLines(none).map((l) => l.kind), ['inTerm']);
  const all = interestBreakdown({ balance: 30e6, goc: 30e6, segments: [{ days: 10, rate: 9 }], overdueDays: 10 });
  assert.deepEqual(breakdownLines(all).map((l) => l.kind), ['overdue']);
  assert.equal(all.inTermInterest, 0);
  assert.equal(isoAddDays('2026-12-09', -18), '2026-11-21');
  assert.equal(isoAddDays('2026-03-01', -1), '2026-02-28');
  assert.equal(isoAddDays('', 3), '');
});

const contractOf = (over = {}) => ({
  id: 'k525', code: '525/25', balance: 22e6, principal: 22e6, interestRate: 10.95, disbursedDate: '2025-11-20', dueDate: '2026-11-20', interestPaidUntil: '2026-04-02',
  hasCollateral: false, collateralType: null, rateInitial: null, rateOverrides: [], rateAdjustMonths: null, rateAdjustOff: false, rateFixedMonths: null, installmentSchedule: null, ...over,
});
const DEC9 = new Date(2026, 11, 9);

test('ứng dụng: lãi đến nay của HĐTD 525/25 gồm lãi quá hạn và theo từng kỳ lãi suất của Bảng lãi suất (1.716.000 ₫, khớp phần mềm quỹ và tin Zalo)', () => {
  const ct = contractOf();
  assert.equal(S.accruedInterest(ct, DEC9), 1716000);
  assert.equal(S.accruedInterest(ct, DEC9, { overdue: false }), 1653000, 'bản không tính phần tăng thêm của lãi quá hạn (dùng cho báo cáo)');
  const bd = S.contractInterestBreakdown(ct, DEC9);
  assert.deepEqual([bd.inTermInterest, bd.overdueInterest, bd.overdueDays], [1528000, 188000, 19]);
  assert.deepEqual(bd.inTerm, [{ days: 48, rate: 10.83 }, { days: 184, rate: 10.95 }]);
  assert.deepEqual(bd.lateHigh, [{ days: 19, rate: 16.425 }]);
});

test('ứng dụng: chưa quá hạn / đúng ngày đến hạn / đã tất toán giữ nguyên số cũ; báo cáo nợ nhóm 1 vẫn dùng lãi chưa cộng phần quá hạn', () => {
  const future = contractOf({ dueDate: '2027-05-20' });
  assert.equal(S.accruedInterest(future, DEC9), S.accruedInterest(future, DEC9, { overdue: false }));
  assert.equal(hasOverdueLine(S.contractInterestBreakdown(future, DEC9)), false);
  const onDue = contractOf({ dueDate: '2026-12-09' });
  assert.equal(S.accruedInterest(onDue, DEC9), S.accruedInterest(onDue, DEC9, { overdue: false }), 'đúng ngày đến hạn vẫn là lãi trong hạn');
  const dayAfter = contractOf({ dueDate: '2026-12-08' });
  assert.equal(S.contractInterestBreakdown(dayAfter, DEC9).overdueDays, 1, 'hôm sau là ngày quá hạn đầu tiên');
  assert.equal(S.accruedInterest(contractOf({ balance: 0 }), DEC9), 0);
  const fiveDays = contractOf({ dueDate: '2026-12-04' });
  assert.ok(S.accruedInterest(fiveDays, DEC9) > S.accruedInterest(fiveDays, DEC9, { overdue: false }));
  assert.equal(S.debtGroupSummary([fiveDays], DEC9).interestReceivable, S.accruedInterest(fiveDays, DEC9, { overdue: false }), 'số liệu cân đối không đổi');
});

test('ứng dụng: trả gốc theo kỳ — kỳ 2026 quá hạn 96 ngày: lãi quá hạn chỉ trên 40 triệu của kỳ, 60 triệu còn lại tính lãi trong hạn', () => {
  const ct = contractOf({
    disbursedDate: '2025-09-04', dueDate: '2027-09-04', principal: 100e6, balance: 100e6, interestRate: 10, interestPaidUntil: '2026-08-04',
    installmentSchedule: { 2026: 40e6, 2027: 60e6 },
  });
  const plain = S.accruedInterest(ct, DEC9, { overdue: false });
  const bd = S.contractInterestBreakdown(ct, DEC9);
  assert.equal(bd.overdueDays, 96);
  assert.equal(bd.goc, 40e6);
  // lãi file 10% khác bảng: mốc 04/03/2026 đã qua nên 31 ngày đầu (04/08 → 04/09) tính 10,83%; từ mốc 04/09/2026 tính 10,95%, quá hạn 96 ngày × 150% × 10,95%
  assert.equal(bd.inTermInterest, hand(100e6, [[31, 10.83]]) + hand(60e6, [[96, 10.95]]));
  assert.equal(bd.overdueInterest, hand(40e6, [[96, 16.425]]));
  assert.equal(S.accruedInterest(ct, DEC9), bd.interest);
  assert.ok(bd.interest > plain);
});

// Cách tính hiển thị trong màn hình hợp đồng của quản trị (đọc đúng mã nguồn, chỉ giả lập phần trạng thái)
const customersSource = readFileSync(new URL('../js/views/admin/customers.js', import.meta.url), 'utf8');
const block = customersSource.slice(customersSource.indexOf('function contractFormulaMulti'), customersSource.indexOf('export function openContractView'));
const formulaFns = new Function('S', 'formatVND', 'formatDate', 'toDateInputValue', 'hasOverdueLine', 'hasWaivedLine', 'isoAddDays', 'breakdownLines', 'breakdownTermText', 'icon', `${block}\nreturn { contractFormulaMulti, contractFormulaHtml, noOverdueHtml };`)(
  S, formatVND, formatDate, toDateInputValue, hasOverdueLine, hasWaivedLine, isoAddDays, breakdownLines, breakdownTermText, icon,
);
const plainText = (html) => html.replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
const noticeText = (html) => html.replace(/<style[\s\S]*?<\/style>/g, ' ').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();

test('màn hình hợp đồng: Cách tính lãi hiện dòng Lãi trong hạn, dòng Lãi quá hạn (số ngày, ngày bắt đầu, 150%) và Tổng lãi', () => {
  const ct = contractOf();
  assert.equal(formulaFns.contractFormulaMulti(ct, DEC9), true);
  const html = formulaFns.contractFormulaHtml(ct, DEC9, S.accruedInterest(ct, DEC9));
  const text = plainText(html);
  assert.match(text, /Lãi trong hạn .*22\.000\.000 ₫ × \(48 ngày × 10\.83% \+ 184 ngày × 10\.95%\) ÷ 365 ngày = 1\.528\.000 ₫/);
  assert.match(text, /Lãi quá hạn \(19 ngày từ 21\/11\/2026, 150% lãi suất\) 22\.000\.000 ₫ × 19 ngày × 16\.425% ÷ 365 ngày = 188\.000 ₫/);
  assert.match(text, /Tổng lãi = 1\.716\.000 ₫/);
  assert.equal((html.match(/class="fxl/g) || []).length, 3, 'ba dòng');
});

test('màn hình hợp đồng: chưa quá hạn thì Cách tính lãi giữ nguyên như cũ (một dòng, nhiều giai đoạn nếu đổi lãi)', () => {
  const ct = contractOf({ dueDate: '2027-05-20' });
  const text = plainText(formulaFns.contractFormulaHtml(ct, DEC9, S.accruedInterest(ct, DEC9)));
  assert.equal(text, '22.000.000 ₫ × (48 ngày × 10.83% + 203 ngày × 10.95%) ÷ 365 ngày = 1.653.000 ₫');
  assert.equal(formulaFns.contractFormulaMulti(ct, DEC9), true, 'đổi lãi trong kỳ: nhiều giai đoạn');
  const flat = contractOf({ dueDate: '2027-05-20', interestPaidUntil: '2026-11-20' });
  assert.equal(plainText(formulaFns.contractFormulaHtml(flat, DEC9, S.accruedInterest(flat, DEC9))), '22.000.000 ₫ × 19 ngày × 10.95% ÷ 365 ngày = 125.000 ₫');
  assert.equal(formulaFns.contractFormulaMulti(flat, DEC9), false);
});

test('giấy báo in: hợp đồng quá hạn thêm dòng lãi trong hạn và lãi quá hạn trước tổng lãi; hợp đồng chưa quá hạn không đổi', () => {
  const ct = contractOf();
  const base = { contract: ct, customer: { name: 'Lê Thị Xuân Phước', address: 'Xóm 1' }, org: { name: 'Quỹ A' }, rate: 10.95, asOf: DEC9, interest: S.accruedInterest(ct, DEC9) };
  const breakdown = S.contractInterestBreakdown(ct, DEC9);
  for (const type of ['interest', 'due']) {
    const html = noticeText(buildNoticeHtml({ ...base, type, breakdown }));
    assert.match(html, /Lãi trong hạn 1\.528\.000 ₫/, type);
    assert.match(html, /Lãi quá hạn \(19 ngày, 150% lãi suất trong hạn\) 188\.000 ₫/, type);
    assert.match(html, /Tổng lãi tạm tính đến ngày 09\/12\/2026 1\.716\.000 ₫/, type);
    assert.doesNotMatch(html, /class="line [a-z]+ inline"/, 'nhiều dòng lãi: căn phải hết');
    if (type === 'interest') assert.match(html, /Lãi trong hạn 1\.528\.000 ₫.*Lãi quá hạn .*188\.000 ₫.*Tổng lãi tạm tính .*1\.716\.000 ₫.*Bằng chữ/s, 'giấy báo lãi: dòng tổng nằm ngay trên Bằng chữ');
    else assert.match(html, /Tổng lãi tạm tính .*1\.716\.000 ₫.*Lãi trong hạn 1\.528\.000 ₫/s, 'giấy đến hạn: các dòng lãi nằm dưới mục II');
    assert.doesNotMatch(noticeText(buildNoticeHtml({ ...base, type })), /Lãi quá hạn \(/, 'không có phân tích thì giữ nguyên');
  }
  assert.match(noticeText(buildNoticeHtml({ ...base, type: 'due', breakdown })), /Tổng gốc và lãi tạm tính 23\.716\.000 ₫/);
  const calm = contractOf({ dueDate: '2027-05-20' });
  const calmHtml = noticeText(buildNoticeHtml({ ...base, contract: calm, type: 'interest', interest: S.accruedInterest(calm, DEC9), breakdown: S.contractInterestBreakdown(calm, DEC9) }));
  assert.doesNotMatch(calmHtml, /Lãi quá hạn \(|Lãi trong hạn \d/);
});

test('nối dây: màn hình hợp đồng, cổng khách và giấy báo in dùng cùng phân tích lãi; thông báo đẩy của máy chủ cũng ghi lãi gồm lãi quá hạn', () => {
  const portal = readFileSync(new URL('../js/views/contractDetail.js', import.meta.url), 'utf8');
  assert.match(portal, /S\.contractInterestBreakdown\(contract\)/);
  assert.match(portal, /Lãi quá hạn \(\$\{breakdown\.overdueDays\} ngày từ/);
  assert.match(customersSource, /breakdown: S\.contractInterestBreakdown\(contract\)/);
  const push = readFileSync(new URL('../supabase/functions/send-due-reminders/index.ts', import.meta.url), 'utf8');
  assert.equal((push.match(/So_tien_lai: formatVNDBold\(accruedInterestDue\(ct, today\)\)/g) || []).length, 2);
});
