import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { compareBalance, yearOpeningReport, previousDecemberReport, historicAccountLines, accountDetailChanges, loanTermChildren, selectLatestBalanceImports, provisionDifference, nextProvisionDeadline, managementRatios, monthlyProfit, previousMonthReport, provisionAlertTargets, provisionAdjustment, provisionFollowUp, followUpToStore, followUpForDisplay, buildReportRows, PROVISION_FREEZE_DAY, PROVISION_REMINDER_LAST_DAY, PROVISION_TOLERANCE } from '../js/lib/balanceSheetMetrics.js';

test('biến động dùng số gốc tuyệt đối và không tạo tỷ lệ giả khi gốc bằng 0', () => {
  assert.deepEqual(compareBalance(70_147_510_875, 70_726_277_233), {
    amount: -578_766_358,
    percent: (-578_766_358 / 70_726_277_233) * 100,
  });
  assert.deepEqual(compareBalance(100, 0), { amount: 100, percent: null });
  assert.deepEqual(compareBalance(0, 0), { amount: 0, percent: 0 });
  assert.equal(compareBalance(100, undefined), null);
});

test('mốc từ đầu năm là số đầu kỳ tháng 01 cùng năm', () => {
  const january = { year_month: '2026-01', figures: { start: { assets: 80 }, end: { assets: 78 } } };
  const reports = [
    { year_month: '2025-12', figures: { end: { assets: 90 } } },
    january,
    { year_month: '2026-09', figures: { end: { assets: 65 } } },
  ];
  assert.equal(yearOpeningReport(reports, '2026-09'), january);
  assert.equal(compareBalance(65, yearOpeningReport(reports, '2026-09').figures.start.assets).amount, -15);
  assert.equal(yearOpeningReport(reports, '2025-12'), null);
});

test('mốc vốn chủ sở hữu mục chính là cuối tháng 12 năm trước', () => {
  const reports = [
    { year_month: '2025-12', figures: { end: { equity: 3_800 } } },
    { year_month: '2026-01', figures: { start: { equity: 3_790 } } },
  ];
  assert.equal(compareBalance(4_200, previousDecemberReport(reports, '2026-09').figures.end.equity).amount, 400);
  assert.equal(previousDecemberReport(reports, '2025-12'), null);
});

test('chi tiết tài khoản giữ cả mã đã về 0 và phân biệt phần chưa tách', () => {
  const end = [{ code: '3611', balance: 120 }, { code: '484', residual: true, balance: 10 }];
  const start = [{ code: '3611', balance: 100 }, { code: '3612', balance: 50 }, { code: '484', residual: true, balance: 20 }];
  const year = [{ code: '3611', balance: 80 }, { code: '484', balance: 30 }];
  const lines = accountDetailChanges(end, start, year);
  assert.deepEqual(lines.map(({ code, residual, balance, startBalance, yearBalance }) =>
    [code, !!residual, balance, startBalance, yearBalance]), [
    ['3611', false, 120, 100, 80],
    ['484', true, 10, 20, 0],
    ['3612', false, 0, 50, 0],
    ['484', false, 0, 0, 30],
  ]);
  assert.equal(compareBalance(lines[2].balance, lines[2].startBalance).percent, -100);
  assert.equal(accountDetailChanges(end, undefined, undefined)[0].startBalance, undefined);
  assert.equal(accountDetailChanges(undefined, start, year), null);
});

test('tài khoản vốn biến mất khỏi file vẫn hiện số dư gần nhất và mức giảm từ đầu năm', () => {
  const januaryLine = { code: '69', name: 'Lợi nhuận chưa phân phối', balance: 5 };
  const reports = [
    { year_month: '2026-01', figures: { start: { accountDetails: { equityOther: [januaryLine] } }, end: { accountDetails: { equityOther: [januaryLine] } } } },
    { year_month: '2026-04', figures: { start: { accountDetails: { equityOther: [] } }, end: { accountDetails: { equityOther: [] } } } },
  ];
  const history = historicAccountLines(reports, '2026-04', 'equityOther');
  const [line] = accountDetailChanges([], [], [januaryLine], history);
  assert.equal(line.name, 'Lợi nhuận chưa phân phối');
  assert.equal(line.balance, 0);
  assert.equal(line.lastBalance, 5);
  assert.equal(line.lastMonth, '2026-01');
  assert.equal(compareBalance(line.balance, line.yearBalance).percent, -100);
});

test('nạp nhiều file lấy bản mới nhất từng tháng và chặn hai bản cùng ngày', () => {
  const file = (name, yearMonth, periodEnd) => ({ file: { name }, parsed: { yearMonth, periodEnd } });
  const older = file('a.xls', '2026-09', '2026-09-05');
  const newer = file('b.xls', '2026-09', '2026-09-30');
  const october = file('c.xls', '2026-10', '2026-10-07');
  const result = selectLatestBalanceImports([october, older, newer]);
  assert.deepEqual(result.selected, [newer, october]);
  assert.deepEqual(result.skipped, [older]);
  assert.throws(() => selectLatestBalanceImports([newer, file('d.xls', '2026-09', '2026-09-30')]), /cùng ngày/);
});

test('dự phòng lấy bảng cân đối trừ phải trích và hạn ngày 07 tháng sau kể cả qua năm', () => {
  assert.equal(provisionDifference(120, 100), 20);
  assert.equal(provisionDifference(80, 100), -20);
  assert.equal(provisionDifference(100, 100), 0);
  assert.equal(provisionDifference(100, undefined), null);
  assert.equal(nextProvisionDeadline('2026-09'), '07/10/2026');
  assert.equal(nextProvisionDeadline('2026-12'), '07/01/2027');
});

test('chỉ số quản trị dùng lợi nhuận lũy kế và vốn chủ sở hữu gồm lợi nhuận', () => {
  const ratios = managementRatios({ profit: 400, equity: 3600, assets: 8000, grossLoans: 5000, customerDeposits: 6000 });
  assert.equal(ratios.ownCapital, 4000);
  assert.equal(ratios.roe, 10);
  assert.equal(ratios.roa, 5);
  assert.equal(ratios.loanDeposit, 5000 / 6000 * 100);
  assert.equal(ratios.depositCapital, 1.5);
  assert.equal(managementRatios({ profit: 1, equity: -1, assets: 0, grossLoans: 1, customerDeposits: 0 }).depositCapital, null);
});

test('lợi nhuận hàng tháng là chênh lệch lợi nhuận lũy kế đầu và cuối tháng', () => {
  const report = (yearMonth, start, end) => ({ year_month: yearMonth, figures: { start: { profit: start }, end: { profit: end } } });
  assert.equal(monthlyProfit(report('2026-10', 828e6, 920e6)), 92e6);
  assert.equal(monthlyProfit(report('2026-05', 352e6, 300e6)), -52e6);
  assert.equal(monthlyProfit(report('2026-01', 0, 86e6)), 86e6);
  assert.equal(monthlyProfit(report('2026-01', 1_000e6, 86e6)), 86e6);
  assert.equal(monthlyProfit(report('2026-01', undefined, -15e6)), -15e6);
  assert.equal(monthlyProfit(report('2026-02', undefined, 86e6)), null);
  assert.equal(monthlyProfit({ year_month: '2026-03', figures: { end: {} } }), null);
  assert.equal(monthlyProfit(null), null);
});

test('tháng liền trước kể cả qua năm', () => {
  const reports = [{ year_month: '2025-12' }, { year_month: '2026-01' }, { year_month: '2026-03' }];
  assert.equal(previousMonthReport(reports, '2026-01').year_month, '2025-12');
  assert.equal(previousMonthReport(reports, '2026-02').year_month, '2026-01');
  assert.equal(previousMonthReport(reports, '2026-04').year_month, '2026-03');
  assert.equal(previousMonthReport(reports, '2026-03'), null);
  assert.equal(previousMonthReport(reports, 'abc'), null);
});

const alertMonths = (reports, viewed, today) => provisionAlertTargets(reports, viewed, today).map((report) => report.year_month);
const calendarDay = (year, month, date) => new Date(year, month - 1, date, 12);

test('cảnh báo dự phòng của tháng nào thì tháng đó luôn hiện, không mất theo thời gian', () => {
  const reports = ['2026-09', '2026-10'].map((year_month) => ({ year_month }));
  for (const today of [calendarDay(2026, 10, 25), calendarDay(2026, 11, 4), calendarDay(2026, 11, 11), calendarDay(2026, 11, 28), calendarDay(2027, 3, 15)]) {
    assert.deepEqual(alertMonths(reports, '2026-10', today), ['2026-10']);
    assert.deepEqual(alertMonths(reports, '2026-09', today), ['2026-09']);
  }
  assert.deepEqual(alertMonths(reports, '2026-08', calendarDay(2026, 11, 4)), []);
  assert.deepEqual(alertMonths([], '2026-10', calendarDay(2026, 11, 4)), []);
});

test('sang tháng sau: xem tháng hiện tại vẫn nhắc cảnh báo tháng liền trước, hết ngày 15 thì ẩn', () => {
  assert.equal(PROVISION_REMINDER_LAST_DAY, 15);
  const closed = ['2026-09', '2026-10'].map((year_month) => ({ year_month }));
  for (const date of [1, 4, 7, 8, 10, 11, 15]) assert.deepEqual(alertMonths(closed, '2026-11', calendarDay(2026, 11, date)), ['2026-10'], `ngày ${date}`);
  for (const date of [16, 20, 30]) assert.deepEqual(alertMonths(closed, '2026-11', calendarDay(2026, 11, date)), [], `ngày ${date}`);
  assert.deepEqual(alertMonths(closed, '2026-10', calendarDay(2026, 11, 20)), ['2026-10']);
});

test('nhắc sang tháng sau chỉ áp dụng khi đang xem tháng hiện tại và đã có báo cáo tháng liền trước', () => {
  const reports = ['2026-09', '2026-10', '2026-11'].map((year_month) => ({ year_month }));
  assert.deepEqual(alertMonths(reports, '2026-11', calendarDay(2026, 11, 4)), ['2026-10', '2026-11']);
  assert.deepEqual(alertMonths(reports, '2026-11', calendarDay(2026, 11, 16)), ['2026-11']);
  assert.deepEqual(alertMonths(reports, '2026-09', calendarDay(2026, 11, 4)), ['2026-09']);
  assert.deepEqual(alertMonths(reports.filter((item) => item.year_month !== '2026-10'), '2026-11', calendarDay(2026, 11, 4)), ['2026-11']);
  assert.deepEqual(alertMonths(['2026-10'].map((year_month) => ({ year_month })), '2026-12', calendarDay(2026, 12, 4)), []);
});

test('nhắc cảnh báo qua năm: tháng 12 được nhắc ở tháng 1 đến hết ngày 15', () => {
  const reports = [{ year_month: '2026-12' }];
  assert.deepEqual(alertMonths(reports, '2027-01', calendarDay(2027, 1, 3)), ['2026-12']);
  assert.deepEqual(alertMonths(reports, '2027-01', calendarDay(2027, 1, 15)), ['2026-12']);
  assert.deepEqual(alertMonths(reports, '2027-01', calendarDay(2027, 1, 16)), []);
  assert.deepEqual(alertMonths(reports, '2026-12', calendarDay(2027, 6, 1)), ['2026-12']);
});

test('chênh lệch dự phòng lấy theo dòng Tổng dự phòng: một số tiền, dư hay thiếu, hạn ngày 07 tháng sau', () => {
  const report = { year_month: '2026-10', figures: { end: { generalProvision: 342_000_000, specificProvision: 230_000_000, totalProvision: 572_000_000 } } };
  assert.deepEqual(provisionAdjustment(report, { generalProvision: 354_450_000, specificProvision: 203_000_000 }),
    { gap: 14_550_000, yearMonth: '2026-10', deadline: '07/11/2026' });
  assert.equal(provisionAdjustment(report, { generalProvision: 360_000_000, specificProvision: 240_000_000 }).gap, -28_000_000);
  assert.equal(provisionAdjustment(report, { generalProvision: 352_000_000, specificProvision: 220_000_000 }), null);
  const withOther = { ...report, figures: { end: { ...report.figures.end, totalProvision: 575_000_000 } } };
  assert.equal(provisionAdjustment(withOther, { generalProvision: 342_000_000, specificProvision: 230_000_000 }).gap, 3_000_000);
  const oldImport = { year_month: '2026-12', figures: { end: { generalProvision: 10_000_000, specificProvision: 5_000_000 } } };
  assert.deepEqual(provisionAdjustment(oldImport, { generalProvision: 12_000_000, specificProvision: 5_000_000 }), { gap: -2_000_000, yearMonth: '2026-12', deadline: '07/01/2027' });
  assert.equal(provisionAdjustment(report, { generalProvision: 342_000_000.3, specificProvision: 230_000_000 }), null);
  assert.equal(provisionAdjustment(report, null), null);
  assert.equal(provisionAdjustment(null, { generalProvision: 1, specificProvision: 1 }), null);
  assert.equal(provisionAdjustment(report, { generalProvision: NaN, specificProvision: 230_000_000 }), null);
});

const monthReport = (year_month, totalProvision) => ({ year_month, figures: { end: { generalProvision: totalProvision / 2, specificProvision: totalProvision / 2, totalProvision } } });

test('sang tháng sau: cân đối tháng này đã đủ mức phải trích tháng trước thì báo "đã trích đủ", không còn cảnh báo thiếu', () => {
  const required = { generalProvision: 380_000_000, specificProvision: 196_531_157 };
  const november = monthReport('2026-11', 572_000_000);
  assert.equal(provisionAdjustment(november, required).gap, -4_531_157);
  const enough = provisionFollowUp(november, monthReport('2026-12', 580_000_000), required);
  assert.deepEqual(enough, { gap: 3_468_843, yearMonth: '2026-11', deadline: '07/12/2026', short: true, settled: true, comparedWith: '2026-12', total: 580_000_000, required: 576_531_157 });
  assert.equal(provisionFollowUp(november, monthReport('2026-12', 576_531_157), required).settled, true, 'đúng bằng mức phải trích cũng là đủ');
  assert.equal(provisionFollowUp(november, monthReport('2026-12', 576_531_157.4), required).settled, true);
});

test('sang tháng sau: cân đối tháng này vẫn thấp hơn mức phải trích tháng trước thì còn cảnh báo, số thiếu là số còn lại', () => {
  const required = { generalProvision: 380_000_000, specificProvision: 196_531_157 };
  const left = provisionFollowUp(monthReport('2026-11', 572_000_000), monthReport('2026-12', 575_000_000), required);
  assert.deepEqual([left.settled, left.gap, left.short, left.comparedWith, left.deadline], [false, -1_531_157, true, '2026-12', '07/12/2026']);
  assert.equal(provisionFollowUp(monthReport('2026-11', 572_000_000), monthReport('2026-12', 572_000_000), required).gap, -4_531_157, 'chưa trích thêm đồng nào');
});

test('sang tháng sau: tháng trước dư dự phòng thì đã hoàn nhập khi cân đối tháng này không còn vượt mức phải trích', () => {
  const required = { generalProvision: 300_000_000, specificProvision: 275_000_000 };
  const november = monthReport('2026-11', 580_000_000);
  assert.deepEqual([provisionAdjustment(november, required).gap], [5_000_000]);
  assert.equal(provisionFollowUp(november, monthReport('2026-12', 575_000_000), required).settled, true);
  assert.equal(provisionFollowUp(november, monthReport('2026-12', 570_000_000), required).settled, true, 'hoàn nhập quá tay là việc của tháng này, không còn dư của tháng trước');
  const still = provisionFollowUp(november, monthReport('2026-12', 577_000_000), required);
  assert.deepEqual([still.settled, still.gap, still.short], [false, 2_000_000, false]);
});

test('đối chiếu dự phòng tháng sau: tháng trước không lệch thì không có dòng nào; thiếu số liệu để đối chiếu thì giữ nguyên cảnh báo cũ', () => {
  const required = { generalProvision: 300_000_000, specificProvision: 275_000_000 };
  assert.equal(provisionFollowUp(monthReport('2026-11', 575_000_000), monthReport('2026-12', 575_000_000), required), null);
  assert.equal(provisionFollowUp(monthReport('2026-11', 572_000_000), monthReport('2026-12', 575_000_000), null), null);
  assert.equal(provisionFollowUp(null, monthReport('2026-12', 575_000_000), required), null);
  const november = monthReport('2026-11', 572_000_000);
  for (const current of [null, { year_month: '2026-12', figures: { end: {} } }]) {
    assert.deepEqual(provisionFollowUp(november, current, required), { gap: -3_000_000, yearMonth: '2026-11', deadline: '07/12/2026', short: true, settled: false, comparedWith: null });
  }
  const oldImport = { year_month: '2026-12', figures: { end: { generalProvision: 300_000_000, specificProvision: 280_000_000 } } };
  assert.equal(provisionFollowUp(november, oldImport, required).settled, true, 'bản nạp cũ chưa có dòng Tổng dự phòng thì cộng dự phòng chung và cụ thể');
});

test('chênh lệch dự phòng từ 1.000 ₫ trở xuống không cảnh báo, trên 1.000 ₫ mới cảnh báo (cả thiếu lẫn dư)', () => {
  assert.equal(PROVISION_TOLERANCE, 1000);
  const report = monthReport('2026-11', 572_000_000);
  const need = (shortfall) => ({ generalProvision: 300_000_000, specificProvision: 272_000_000 + shortfall });
  for (const shortfall of [4, 999, 1000, -4, -1000]) assert.equal(provisionAdjustment(report, need(shortfall)), null, `lệch ${shortfall}`);
  assert.equal(provisionAdjustment(report, need(1001)).gap, -1001);
  assert.equal(provisionAdjustment(report, need(-1001)).gap, 1001);
});

test('sang tháng sau: còn thiếu hoặc còn dư từ 1.000 ₫ trở xuống coi như đủ, trên 1.000 ₫ vẫn cảnh báo', () => {
  const required = { generalProvision: 380_000_000, specificProvision: 196_531_157 };
  const november = monthReport('2026-11', 572_000_000);
  const december = (total) => monthReport('2026-12', total);
  for (const left of [4, 1000]) assert.equal(provisionFollowUp(november, december(576_531_157 - left), required).settled, true, `còn thiếu ${left}`);
  const open = provisionFollowUp(november, december(576_531_157 - 1001), required);
  assert.deepEqual([open.settled, open.gap], [false, -1001]);
  assert.equal(provisionFollowUp(monthReport('2026-11', 576_531_153), december(576_531_153), required), null, 'tháng trước chỉ lệch 4 ₫ thì không có dòng nào');
  const excessRequired = { generalProvision: 300_000_000, specificProvision: 275_000_000 };
  const excessNovember = monthReport('2026-11', 580_000_000);
  assert.equal(provisionFollowUp(excessNovember, december(575_001_000), excessRequired).settled, true);
  assert.equal(provisionFollowUp(excessNovember, december(575_001_001), excessRequired).settled, false);
});

test('mục con dư nợ cho vay theo kỳ hạn: loại không có số dư thì ẩn, có số ở đầu hoặc cuối kỳ thì hiện; kỳ chưa lưu thì không có mục nào', () => {
  const none = { loanTermShort: 0, loanTermMedium: 0, loanTermLong: 0, loanTermOther: 0 };
  const terms = { ...none, loanTermShort: 100, loanTermMedium: 50 };
  const labels = (rows) => rows.map(([label]) => label);
  assert.deepEqual(labels(loanTermChildren({ ...terms }, { ...terms })), ['Ngắn hạn', 'Trung hạn']);
  assert.deepEqual(labels(loanTermChildren({ ...terms, loanTermLong: 5 }, { ...terms })), ['Ngắn hạn', 'Trung hạn', 'Dài hạn']);
  assert.deepEqual(labels(loanTermChildren({ ...terms }, { ...terms, loanTermLong: 8 })), ['Ngắn hạn', 'Trung hạn', 'Dài hạn']);
  assert.deepEqual(loanTermChildren({ ...terms }, { ...terms, loanTermOther: 7 }).at(-1), ['Khác', 'loanTermOther']);
  assert.deepEqual(loanTermChildren({ ...terms, loanTermOther: 3 }, { ...terms }).at(-1), ['Khác', 'loanTermOther']);
  assert.deepEqual(labels(loanTermChildren(null, { ...terms })), ['Ngắn hạn', 'Trung hạn']);
  assert.deepEqual(loanTermChildren({ ...none }, { ...none }), []);
  assert.deepEqual(labels(loanTermChildren(null, { ...terms }, { showZero: true })), ['Ngắn hạn', 'Trung hạn', 'Dài hạn']);
  assert.deepEqual(loanTermChildren({ grossLoans: 150 }, { grossLoans: 150 }), []);
  assert.deepEqual(loanTermChildren({ ...terms }, { loanTermShort: 100, loanTermMedium: 50 }), []);
  assert.deepEqual(loanTermChildren(undefined, undefined), []);
  assert.deepEqual(loanTermChildren(null, { grossLoans: 150 }, { showZero: true }), []);
});

// Chốt kết quả đối chiếu dự phòng tháng trước đến hết ngày 07 (docs mục 10.185).
const REQ = { generalProvision: 380_000_000, specificProvision: 196_531_157 };
const NOV = monthReport('2026-11', 572_000_000);
const dec = (total) => monthReport('2026-12', total);

test('chốt đối chiếu dự phòng: đến hết ngày 07 cập nhật theo số liệu mới, từ ngày 08 giữ nguyên dù số liệu đổi', () => {
  const d3 = followUpToStore(NOV, dec(574_000_000), REQ, null, calendarDay(2026, 12, 3));
  assert.deepEqual([d3.settled, d3.gap, d3.asOf], [false, -2_531_157, '2026-12-03']);
  const d7 = followUpToStore(NOV, dec(580_000_000), REQ, d3, calendarDay(2026, 12, 7));
  assert.deepEqual([d7.settled, d7.asOf], [true, '2026-12-07'], 'ngày 07 vẫn còn tính');
  assert.deepEqual(followUpToStore(NOV, dec(570_000_000), REQ, d7, calendarDay(2026, 12, 12)), d7, 'sau ngày 07 phát sinh thiếu cũng không đổi');
  const short7 = followUpToStore(NOV, dec(573_000_000), REQ, null, calendarDay(2026, 12, 7));
  assert.equal(short7.settled, false);
  assert.deepEqual(followUpToStore(NOV, dec(590_000_000), REQ, short7, calendarDay(2026, 12, 11)), short7, 'ngày 07 còn thiếu thì sau đó trích đủ vẫn báo thiếu đến hết ngày 15');
});

test('chốt đối chiếu: chưa có bản chốt thì lấy số liệu đầu tiên sau ngày 07 rồi giữ; chỉ chốt cho tháng hiện tại; không đối chiếu được thì không chốt', () => {
  const first = followUpToStore(NOV, dec(580_000_000), REQ, null, calendarDay(2026, 12, 9));
  assert.deepEqual([first.settled, first.asOf], [true, '2026-12-09']);
  assert.equal(followUpToStore(NOV, dec(580_000_000), REQ, null, calendarDay(2027, 1, 5)), null, 'cân đối tháng 12 nạp trong tháng 1 không chốt');
  assert.deepEqual(followUpToStore(NOV, dec(570_000_000), REQ, first, calendarDay(2027, 1, 5)), first, 'giữ bản đã có');
  assert.equal(followUpToStore(NOV, { year_month: '2026-12', figures: { end: {} } }, REQ, null, calendarDay(2026, 12, 5)), null, 'cân đối không có dòng tổng dự phòng');
  assert.equal(followUpToStore(monthReport('2026-11', 576_531_000), dec(580_000_000), REQ, null, calendarDay(2026, 12, 5)), null, 'tháng trước không lệch thì không có gì để chốt');
});

test('dòng nhắc tháng trước: đến hết ngày 07 tính theo số liệu hiện có, từ ngày 08 dùng bản đã chốt', () => {
  const saved = followUpToStore(NOV, dec(580_000_000), REQ, null, calendarDay(2026, 12, 6));
  const later = { ...dec(570_000_000), provision_followup: saved };
  assert.equal(followUpForDisplay(NOV, later, REQ, calendarDay(2026, 12, 7)).settled, false, 'ngày 07 vẫn tính theo số liệu hiện có');
  const shown = followUpForDisplay(NOV, later, REQ, calendarDay(2026, 12, 15));
  assert.deepEqual([shown.settled, shown.total, shown.asOf], [true, 580_000_000, '2026-12-06']);
  assert.equal(followUpForDisplay(NOV, dec(570_000_000), REQ, calendarDay(2026, 12, 15)).settled, false, 'chưa có bản chốt thì tính như cũ');
  assert.equal(followUpForDisplay(NOV, { ...later, provision_followup: { ...saved, comparedWith: '2026-11' } }, REQ, calendarDay(2026, 12, 15)).settled, false, 'bản chốt của tháng khác bị bỏ qua');
  assert.equal(followUpForDisplay(NOV, { ...later, provision_followup: { ...saved, yearMonth: '2026-10' } }, REQ, calendarDay(2026, 12, 15)).settled, false);
  assert.equal(PROVISION_FREEZE_DAY, 7);
});

test('nạp file cân đối: dòng lưu kèm kết quả đã chốt; nạp cả tháng 11 và 12 cùng lúc dùng tháng 11 mới; sau ngày 07 giữ bản chốt cũ', () => {
  const parsed = (ym, total) => ({ yearMonth: ym, periodEnd: `${ym}-30`, start: {}, end: { generalProvision: total / 2, specificProvision: total / 2, totalProvision: total } });
  const opts = (day) => ({ importedBy: 'a1', importedAt: 'T', requiredOf: (ym) => (ym === '2026-11' ? REQ : null), today: calendarDay(2026, 12, day) });
  const [dec4] = buildReportRows([{ file: { name: 't12.xlsx' }, parsed: parsed('2026-12', 580_000_000) }], [NOV], opts(4));
  assert.equal(dec4.provision_followup.settled, true);
  assert.deepEqual([dec4.imported_by, dec4.imported_at, dec4.source_name], ['a1', 'T', 't12.xlsx']);
  const both = buildReportRows([{ file: { name: 't11.xlsx' }, parsed: parsed('2026-11', 572_000_000) }, { file: { name: 't12.xlsx' }, parsed: parsed('2026-12', 578_000_000) }], [], opts(5));
  assert.equal(both[0].provision_followup, null, 'tháng 11 không phải tháng hiện tại');
  assert.equal(both[1].provision_followup.settled, true, 'dùng bản tháng 11 vừa nạp');
  const [dec12] = buildReportRows([{ file: { name: 't12b.xlsx' }, parsed: parsed('2026-12', 570_000_000) }], [NOV, { ...dec(580_000_000), provision_followup: dec4.provision_followup }], opts(12));
  assert.deepEqual(dec12.provision_followup, dec4.provision_followup, 'sau ngày 07 nạp bản mới cũng không đổi kết quả đã chốt');
  const [noRequired] = buildReportRows([{ file: { name: 'x.xlsx' }, parsed: parsed('2026-12', 580_000_000) }], [monthReport('2026-10', 1)], opts(4));
  assert.equal(noRequired.provision_followup, null);
});

test('màn Cân đối: dòng nhắc ghi rõ số liệu đã chốt đến ngày nào; nạp file lưu kết quả chốt; đọc được cả khi chưa chạy SQL', () => {
  const view = readFileSync(new URL('../js/views/admin/balanceSheet.js', import.meta.url), 'utf8');
  const src = view.slice(view.indexOf('function provisionAlertLine(a) {'), view.indexOf('function provisionComparison(report)'));
  const names = ['monthName', 'reportDate', 'money'];
  const line = new Function(...names, `${src}\nreturn provisionAlertLine;`)((ym) => `Tháng ${ym.slice(5, 7)}/${ym.slice(0, 4)}`, (iso) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`, (v) => `${Number(v).toLocaleString('vi-VN')} ₫`);
  const base = { yearMonth: '2026-11', deadline: '07/12/2026', short: true, comparedWith: '2026-12', total: 572_000_000, required: 576_531_157 };
  const lacking = line({ ...base, gap: -9_750_004, settled: false, asOf: '2026-12-07' });
  assert.match(lacking, /Chưa trích đủ dự phòng — Tổng dự phòng thiếu <strong>9\.750\.004 ₫<\/strong> so với mức phải trích \(theo cân đối tháng 12\/2026, số liệu đến ngày 07\/12\/2026\); cần trích bổ sung chậm nhất ngày 07\/12\/2026\./);
  assert.match(line({ ...base, gap: -9_750_004, settled: false }), /\(theo cân đối tháng 12\/2026\); cần trích bổ sung/, 'chưa có bản chốt thì giữ chữ như cũ');
  assert.match(line({ ...base, gap: 3_000_000, settled: true, asOf: '2026-12-05' }), /Đã trích đủ dự phòng — .*mức phải trích tháng 11\/2026 là <strong>576\.531\.157 ₫<\/strong> \(số liệu đến ngày 05\/12\/2026\)\.<\/p>$/);
  assert.match(line({ ...base, gap: 3_000_000, settled: true }), /<strong>576\.531\.157 ₫<\/strong>\.<\/p>$/);
  assert.match(view, /followUpForDisplay\(target, report, required, today\)/);
  assert.match(view, /buildReportRows\(selected, reports, \{ importedBy: session\.id, importedAt, requiredOf \}\)/);
  assert.match(view, /error && \/provision_followup\/\.test\(error\.message \|\| ''\)/, 'chưa chạy SQL thì lưu lại không kèm cột này');
  assert.match(view, /REPORT_COLUMNS = \[[^\]]*'provision_followup'\]/);
  assert.equal((view.match(/S\.selectColumns\(client, 'balance_sheet_reports', REPORT_COLUMNS/g) || []).length, 2, 'cả hai chỗ đọc đều chịu được khi chưa có cột');
  const sql = readFileSync(new URL('../supabase/migrations/20261215_balance_sheet_provision_followup.sql', import.meta.url), 'utf8');
  assert.match(sql, /add column if not exists provision_followup jsonb/);
});
