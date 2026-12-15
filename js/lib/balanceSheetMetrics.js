import { vnNow } from './vnTime.js';
export function compareBalance(current, base) {
  if (!Number.isFinite(current) || !Number.isFinite(base)) return null;
  const amount = current - base;
  return { amount, percent: base === 0 ? (amount === 0 ? 0 : null) : amount / Math.abs(base) * 100 };
}

export function yearOpeningReport(reports, yearMonth) {
  if (!/^\d{4}-\d{2}$/.test(yearMonth || '')) return null;
  return reports.find((report) => report.year_month === `${yearMonth.slice(0, 4)}-01`) || null;
}

export function previousDecemberReport(reports, yearMonth) {
  if (!/^\d{4}-\d{2}$/.test(yearMonth || '')) return null;
  return reports.find((report) => report.year_month === `${Number(yearMonth.slice(0, 4)) - 1}-12`) || null;
}

export function historicAccountLines(reports, yearMonth, key) {
  if (!/^\d{4}-\d{2}$/.test(yearMonth || '')) return [];
  const lines = new Map();
  const id = (line) => `${line.code}\u0000${line.residual ? 'residual' : 'account'}`;
  for (const report of [...reports].filter((item) => item.year_month?.slice(0, 4) === yearMonth.slice(0, 4)
    && item.year_month <= yearMonth).sort((a, b) => a.year_month.localeCompare(b.year_month))) {
    for (const period of ['start', 'end']) {
      for (const line of report.figures?.[period]?.accountDetails?.[key] || []) {
        if (!Number.isFinite(line.balance) || line.balance === 0) continue;
        lines.set(id(line), { ...line, lastBalance: line.balance, lastMonth: report.year_month });
      }
    }
  }
  return [...lines.values()];
}

export function accountDetailChanges(endLines, startLines, yearLines, historyLines = []) {
  if (!Array.isArray(endLines)) return null;
  const sources = [endLines, startLines, yearLines, historyLines];
  const id = (line) => `${line.code}\u0000${line.residual ? 'residual' : 'account'}`;
  const maps = sources.map((lines) => Array.isArray(lines)
    ? new Map(lines.map((line) => [id(line), line])) : null);
  const details = new Map();
  for (const lines of sources) {
    if (!Array.isArray(lines)) continue;
    for (const line of lines) {
      const key = id(line);
      if (!details.has(key)) details.set(key, line);
    }
  }
  return [...details].map(([key, detail]) => ({
    ...detail,
    balance: maps[0].get(key)?.balance ?? 0,
    startBalance: maps[1] ? (maps[1].get(key)?.balance ?? 0) : undefined,
    yearBalance: maps[2] ? (maps[2].get(key)?.balance ?? 0) : undefined,
    lastBalance: maps[3]?.get(key)?.lastBalance,
    lastMonth: maps[3]?.get(key)?.lastMonth,
  }));
}

const LOAN_TERM_ROWS = [['Ngắn hạn', 'loanTermShort'], ['Trung hạn', 'loanTermMedium'], ['Dài hạn', 'loanTermLong']];

export function loanTermChildren(start, end, { showZero = false } = {}) {
  if (!LOAN_TERM_ROWS.every(([, key]) => Number.isFinite(end?.[key]))) return [];
  return [...LOAN_TERM_ROWS, ['Khác', 'loanTermOther']]
    .filter(([, key], index) => (showZero && index < LOAN_TERM_ROWS.length) || end[key] || start?.[key]);
}

export function selectLatestBalanceImports(imports) {
  const byMonth = new Map();
  const skipped = [];
  for (const item of imports) {
    const previous = byMonth.get(item.parsed.yearMonth);
    if (!previous) { byMonth.set(item.parsed.yearMonth, item); continue; }
    if (previous.parsed.periodEnd === item.parsed.periodEnd) {
      throw new Error(`Có hai file cùng kỳ ${item.parsed.yearMonth} và cùng ngày ${item.parsed.periodEnd}. Chỉ chọn một file cho ngày này.`);
    }
    const latest = previous.parsed.periodEnd > item.parsed.periodEnd ? previous : item;
    skipped.push(latest === previous ? item : previous);
    byMonth.set(item.parsed.yearMonth, latest);
  }
  return { selected: [...byMonth.values()].sort((a, b) => a.parsed.yearMonth.localeCompare(b.parsed.yearMonth)), skipped };
}

export function provisionDifference(balance, required) {
  return Number.isFinite(balance) && Number.isFinite(required) ? balance - required : null;
}

export function nextProvisionDeadline(yearMonth) {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(yearMonth || '')) return null;
  const year = Number(yearMonth.slice(0, 4));
  const month = Number(yearMonth.slice(5));
  const nextMonth = month === 12 ? 1 : month + 1;
  return `07/${String(nextMonth).padStart(2, '0')}/${month === 12 ? year + 1 : year}`;
}

export function monthlyProfit(report) {
  const end = Number(report?.figures?.end?.profit);
  if (!Number.isFinite(end)) return null;
  if (/-01$/.test(report.year_month || '')) return end;
  const start = Number(report.figures.start?.profit);
  return Number.isFinite(start) ? end - start : null;
}

export function previousMonthReport(reports, yearMonth) {
  if (!/^\d{4}-\d{2}$/.test(yearMonth || '')) return null;
  const year = Number(yearMonth.slice(0, 4));
  const month = Number(yearMonth.slice(5));
  const key = month === 1 ? `${year - 1}-12` : `${year}-${String(month - 1).padStart(2, '0')}`;
  return reports.find((report) => report.year_month === key) || null;
}

const monthKey = (date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;

export const PROVISION_REMINDER_LAST_DAY = 15;

export function provisionAlertTargets(reports, viewedMonth, today = vnNow()) {
  const own = reports.find((report) => report.year_month === viewedMonth) || null;
  const carried = viewedMonth === monthKey(today) && today.getDate() <= PROVISION_REMINDER_LAST_DAY
    ? previousMonthReport(reports, viewedMonth) : null;
  return [carried, own].filter(Boolean);
}

export const PROVISION_TOLERANCE = 1000;

const totalProvisionOf = (report) => {
  const end = report?.figures?.end;
  return end ? end.totalProvision ?? end.generalProvision + end.specificProvision : NaN;
};

export function provisionAdjustment(report, required) {
  if (!report?.figures?.end || !required) return null;
  const gap = provisionDifference(totalProvisionOf(report), required.generalProvision + required.specificProvision);
  if (gap == null || Math.abs(Math.round(gap)) <= PROVISION_TOLERANCE) return null;
  return { gap: Math.round(gap), yearMonth: report.year_month, deadline: nextProvisionDeadline(report.year_month) };
}

export function provisionFollowUp(previous, current, required) {
  const base = provisionAdjustment(previous, required);
  if (!base) return null;
  const total = totalProvisionOf(current);
  const mustHave = required.generalProvision + required.specificProvision;
  const gap = provisionDifference(total, mustHave);
  if (gap == null) return { ...base, short: base.gap < 0, settled: false, comparedWith: null };
  const rounded = Math.round(gap);
  const settled = base.gap < 0 ? rounded >= -PROVISION_TOLERANCE : rounded <= PROVISION_TOLERANCE;
  return { ...base, gap: rounded, short: base.gap < 0, settled, comparedWith: current.year_month, total: Math.round(total), required: Math.round(mustHave) };
}

export const PROVISION_FREEZE_DAY = 7;

const isoDay = (date) => `${monthKey(date)}-${String(date.getDate()).padStart(2, '0')}`;

// Kết quả đối chiếu tháng trước lưu cùng báo cáo tháng này: nạp đến hết ngày 07 thì cập nhật theo số liệu mới; từ ngày 08 giữ nguyên, không tính lại.
export function followUpToStore(previous, next, required, existing, today = vnNow()) {
  if (!next || next.year_month !== monthKey(today)) return existing || null;
  if (today.getDate() > PROVISION_FREEZE_DAY && existing) return existing;
  const result = provisionFollowUp(previous, next, required);
  return result && result.comparedWith ? { ...result, asOf: isoDay(today) } : null;
}

// Dòng nhắc tháng trước ở báo cáo tháng này: từ ngày 08 dùng kết quả đã chốt (nếu có), đến hết ngày 07 tính theo số liệu hiện có.
export function followUpForDisplay(previous, current, required, today = vnNow()) {
  const saved = current?.provision_followup;
  if (today.getDate() > PROVISION_FREEZE_DAY && saved && saved.comparedWith === current.year_month && saved.yearMonth === previous?.year_month) return saved;
  return provisionFollowUp(previous, current, required);
}

// Các dòng lưu vào balance_sheet_reports khi nạp file, kèm kết quả đối chiếu dự phòng tháng trước đã chốt (hoặc giữ bản đã chốt cũ).
export function buildReportRows(selected, reports, { importedBy, importedAt, requiredOf, today = vnNow() }) {
  const incoming = selected.map(({ file, parsed }) => ({
    year_month: parsed.yearMonth, period_end: parsed.periodEnd, source_name: file.name, figures: { start: parsed.start, end: parsed.end },
  }));
  const pool = [...incoming, ...reports];
  return incoming.map((row) => {
    const previous = previousMonthReport(pool, row.year_month);
    const required = previous ? requiredOf(previous.year_month) : null;
    const existing = reports.find((report) => report.year_month === row.year_month)?.provision_followup ?? null;
    return { ...row, imported_by: importedBy, imported_at: importedAt, provision_followup: required ? followUpToStore(previous, row, required, existing, today) : existing };
  });
}

export function managementRatios(end) {
  if (!end) return null;
  const profit = Number(end.profit);
  const equity = Number(end.equity);
  const assets = Number(end.assets);
  const loans = Number(end.grossLoans);
  const deposits = Number(end.customerDeposits);
  const ownCapital = Number.isFinite(equity) && Number.isFinite(profit) ? equity + profit : null;
  const divide = (numerator, denominator, scale = 1) =>
    Number.isFinite(numerator) && Number.isFinite(denominator) && denominator > 0
      ? numerator / denominator * scale : null;
  return {
    ownCapital,
    roe: divide(profit, ownCapital, 100),
    roa: divide(profit, assets, 100),
    loanDeposit: divide(loans, deposits, 100),
    depositCapital: divide(deposits, ownCapital),
  };
}
