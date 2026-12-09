import { zaloInterestParts } from './zaloTemplateData.js';

// Lãi trong hạn + lãi quá hạn của một hợp đồng, dùng chung cho màn hình hợp đồng, cổng khách, giấy báo in và tin nhắn.
// Số tiền lấy từ cùng hàm với tin Zalo (zaloInterestParts) nên ứng dụng và tin Zalo luôn ra cùng số:
// các ngày quá hạn là những ngày CUỐI của kỳ tính lãi (từ ngày sau ngày đến hạn), tính 150% lãi suất của đúng giai đoạn đó, chỉ trên phần gốc quá hạn.

const DAY_MS = 86400000;

export function overdueInfoOf({ balance, mainDaysLeft, installment }) {
  const bal = Math.max(0, Number(balance) || 0);
  const inst = installment && Number.isFinite(Number(installment.daysLeft)) ? installment : null;
  const days = [Number(mainDaysLeft), inst ? Number(inst.daysLeft) : NaN].filter((n) => Number.isFinite(n));
  const daysLeft = days.length ? Math.min(...days) : 0;
  return {
    daysLeft,
    overdueDays: daysLeft < 0 ? Math.round(-daysLeft) : 0,
    goc: inst ? Math.max(0, Number(inst.dueAmount) || 0) : bal,
  };
}

export function splitOverdueSegments(segments, overdueDays) {
  const total = segments.reduce((sum, s) => sum + s.days, 0);
  let left = Math.min(Math.max(0, Math.round(Number(overdueDays) || 0)), total);
  const inTerm = [];
  const late = [];
  for (let i = segments.length - 1; i >= 0; i--) {
    const s = segments[i];
    const take = Math.min(left, s.days);
    left -= take;
    if (take > 0) late.unshift({ days: take, rate: s.rate });
    if (s.days > take) inTerm.unshift({ days: s.days - take, rate: s.rate });
  }
  return { inTerm, late };
}

export function interestBreakdown({ balance, goc, segments, overdueDays, noOverdue = false, lateRate = 0 }) {
  const waive = noOverdue === true;
  const parts = zaloInterestParts({ balance, goc, segments, overdueDays, lateRate });
  const { inTerm, late } = splitOverdueSegments(segments, overdueDays);
  const bal = Math.max(0, Number(balance) || 0);
  const principal = Math.min(Math.max(0, Number(goc) || 0), bal);
  const lateDays = late.reduce((sum, s) => sum + s.days, 0);
  const high = parts.segments.slice(inTerm.length);
  return {
    balance: bal,
    goc: principal,
    rest: bal - principal,
    inTerm,
    late,
    lateHigh: waive ? [] : high,
    overdueDays: lateDays,
    lateApplied: Number(lateRate) > 0,
    waived: waive && lateDays > 0 && principal > 0,
    waivedHigh: waive ? high : [],
    waivedInterest: waive ? parts.overdueInterest : 0,
    inTermInterest: parts.inTermInterest,
    overdueInterest: waive ? 0 : parts.overdueInterest,
    interest: waive ? parts.inTermInterest : parts.interest,
  };
}

export function isoAddDays(iso, days) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso || ''));
  if (!m) return '';
  const t = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])) + Math.round(Number(days) || 0) * DAY_MS;
  return new Date(t).toISOString().slice(0, 10);
}

export function hasOverdueLine(bd) {
  return !!bd && bd.lateHigh.length > 0 && bd.goc > 0;
}

export function hasWaivedLine(bd) {
  return !!bd && bd.waived === true;
}

export function breakdownLines(bd) {
  const lines = [];
  const terms = [];
  if (bd.inTerm.length && bd.balance > 0) terms.push({ base: bd.balance, segs: bd.inTerm });
  if (bd.late.length && bd.rest > 0) terms.push({ base: bd.rest, segs: bd.late });
  if (terms.length) lines.push({ kind: 'inTerm', label: 'Lãi trong hạn', terms, amount: bd.inTermInterest });
  if (bd.lateHigh.length && bd.goc > 0) lines.push({ kind: 'overdue', label: 'Lãi quá hạn', terms: [{ base: bd.goc, segs: bd.lateHigh }], amount: bd.overdueInterest });
  if (hasWaivedLine(bd)) lines.push({ kind: 'overdue', waived: true, label: 'Lãi quá hạn', terms: [{ base: bd.goc, segs: bd.waivedHigh }], amount: bd.waivedInterest });
  return lines;
}

export function breakdownTermText(term, { money, seg = (text) => text }) {
  const parts = term.segs.map((x) => seg(`${x.days} ngày × ${x.rate}%`));
  const inside = parts.length > 1 ? `(${parts.join(' + ')})` : parts[0];
  return `${money(term.base)} × ${inside} ÷ ${seg('365 ngày')}`;
}

export function breakdownLineText(line, opts) {
  return `${line.terms.map((term) => breakdownTermText(term, opts)).join(' + ')} = ${opts.money(line.amount)}`;
}
