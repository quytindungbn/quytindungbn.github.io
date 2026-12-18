// <rate-core>
function rateIso(value) {
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) return '';
    return `${value.getFullYear()}-${String(value.getMonth() + 1).padStart(2, '0')}-${String(value.getDate()).padStart(2, '0')}`;
  }
  const s = String(value == null ? '' : value).slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : '';
}

function rateDayNo(iso) {
  const [y, m, d] = iso.split('-').map(Number);
  return Math.floor(Date.UTC(y, m - 1, d) / 86400000);
}

function rateAddMonths(iso, months) {
  const [y, m, d] = iso.split('-').map(Number);
  const total = y * 12 + (m - 1) + months;
  const ny = Math.floor(total / 12);
  const nm = total - ny * 12;
  const last = new Date(Date.UTC(ny, nm + 1, 0)).getUTCDate();
  return `${String(ny).padStart(4, '0')}-${String(nm + 1).padStart(2, '0')}-${String(Math.min(d, last)).padStart(2, '0')}`;
}

function rateClassOf(contract) {
  if (contract && contract.hasCollateral) {
    const type = String(contract.collateralType || '').trim();
    if (type === '01' || type === '02') return 'secured';
    if (type === '06') return 'fixed';
  }
  return 'unsecured';
}

function rateConfigOf(raw) {
  const rows = Array.isArray(raw && raw.table) ? raw.table : [];
  const byDate = new Map();
  for (const r of rows) {
    const from = rateIso(r && (r.from != null ? r.from : r.effectiveFrom != null ? r.effectiveFrom : r.effective_from));
    const secured = Number(r && (r.secured != null ? r.secured : r.securedRate != null ? r.securedRate : r.rate_secured));
    const unsecured = Number(r && (r.unsecured != null ? r.unsecured : r.unsecuredRate != null ? r.unsecuredRate : r.rate_unsecured));
    if (from && secured > 0 && unsecured > 0) byDate.set(from, { from, secured, unsecured });
  }
  const months = Number(raw && raw.defaultMonths);
  return {
    enabled: !raw || raw.enabled !== false,
    defaultMonths: Number.isInteger(months) && months >= 1 && months <= 120 ? months : 6,
    applyFrom: rateIso(raw && raw.applyFrom),
    table: [...byDate.values()].sort((a, b) => (a.from < b.from ? -1 : a.from > b.from ? 1 : 0)),
  };
}

function rateTableAt(cfg, iso, cls) {
  if (!cfg || cls === 'fixed' || !iso) return null;
  let hit = null;
  for (const row of cfg.table) {
    if (row.from <= iso) hit = row;
    else break;
  }
  if (!hit) return null;
  const rate = cls === 'secured' ? hit.secured : hit.unsecured;
  return rate > 0 ? rate : null;
}

// Mức Bảng lãi suất có hiệu lực SAU ngày đầu kỳ: phần mềm quỹ đã đổi lãi hiển thị theo mức này nhưng chỉ tính từ mốc điều chỉnh kế tiếp (docs 10.193).
function rateNewer(cfg, afterIso, cls) {
  if (!cfg || cls === 'fixed' || !afterIso) return [];
  return cfg.table.filter((row) => row.from > afterIso).map((row) => (cls === 'secured' ? row.secured : row.unsecured)).filter((rate) => rate > 0);
}

function rateMonthsOf(contract, cfg) {
  const m = Number(contract && contract.rateAdjustMonths);
  if (Number.isInteger(m) && m >= 1 && m <= 120) return m;
  return cfg && cfg.defaultMonths ? cfg.defaultMonths : 6;
}

function rateFixedOf(contract) {
  const f = Number(contract && contract.rateFixedMonths);
  return Number.isInteger(f) && f >= 1 && f <= 120 ? f : 0;
}

function rateMarkMonths(contract, cfg, k) {
  const fixed = rateFixedOf(contract);
  const months = rateMonthsOf(contract, cfg);
  return fixed ? fixed + (k - 1) * months : k * months;
}

function rateActive(contract, cfg) {
  return !!cfg && cfg.enabled && cfg.table.length > 0 && !!contract && !contract.rateAdjustOff
    && rateClassOf(contract) !== 'fixed' && !!rateIso(contract.disbursedDate);
}

function rateScheduleDates(contract, cfg, untilIso) {
  const start = rateIso(contract.disbursedDate);
  const due = rateIso(contract.dueDate);
  const out = [];
  for (let k = 1; k <= 1200; k++) {
    const d = rateAddMonths(start, rateMarkMonths(contract, cfg, k));
    if (d > untilIso || (due && d >= due)) break;
    out.push(d);
  }
  return out;
}

function rateFrameStart(contract, cfg, iso) {
  const marks = rateScheduleDates(contract, cfg, iso);
  return marks.length ? marks[marks.length - 1] : rateIso(contract.disbursedDate);
}

function rateChecks(contract, cfg, refIso) {
  if (!refIso || !rateActive(contract, cfg)) return null;
  const now = Number(contract.interestRate);
  if (!(now > 0)) return null;
  const marks = rateScheduleDates(contract, cfg, refIso);
  const cls = rateClassOf(contract);
  const dates = marks.length ? [marks[marks.length - 1]] : [];
  if (marks.length && cfg.applyFrom) {
    const old = marks.filter((d) => d <= cfg.applyFrom);
    if (old.length) dates.push(old[old.length - 1]);
  }
  const due = rateIso(contract.dueDate);
  const late = !!due && refIso > due;
  const tableOf = (list) => list.map((d) => rateTableAt(cfg, d, cls)).filter((t) => t != null);
  const loan = late ? tableOf([rateIso(contract.disbursedDate)]) : [];
  const ahead = rateNewer(cfg, marks.length ? marks[marks.length - 1] : rateIso(contract.disbursedDate), cls);
  return { now, tables: tableOf(dates), ahead, lateTables: late ? tableOf([...dates, due]) : [], loanTable: loan.length ? loan[0] : null };
}

function rateOverdueSame(table, now) {
  return Math.abs(Number(now) - Number(table) * 1.5) < 0.0105;
}

function rateFollows(contract, cfg, refIso) {
  const c = rateChecks(contract, cfg, refIso);
  return !!c && (c.tables.some((t) => rateSame(t, c.now)) || c.ahead.some((t) => rateSame(t, c.now)) || c.lateTables.some((t) => rateOverdueSame(t, c.now)) || (c.loanTable != null && rateOverdueSame(c.loanTable, c.now)));
}

function rateLateFileRate(contract, cfg, refIso) {
  const c = rateChecks(contract, cfg, refIso);
  if (!c || c.tables.some((t) => rateSame(t, c.now)) || c.ahead.some((t) => rateSame(t, c.now))) return 0;
  return c.lateTables.some((t) => rateOverdueSame(t, c.now)) || (c.loanTable != null && rateOverdueSame(c.loanTable, c.now)) ? c.now : 0;
}

function rateEvents(contract, cfg, untilIso, refIso) {
  const cls = rateClassOf(contract);
  const follow = !!cfg.applyFrom && rateFollows(contract, cfg, refIso || untilIso);
  const events = [];
  for (const date of rateScheduleDates(contract, cfg, untilIso)) {
    if (cfg.applyFrom && date <= cfg.applyFrom && !follow) continue;
    const rate = rateTableAt(cfg, date, cls);
    if (rate) events.push({ date, rate, kind: 'table' });
  }
  const overrides = Array.isArray(contract.rateOverrides) ? contract.rateOverrides : [];
  for (const o of overrides) {
    const from = rateIso(o && o.from);
    const rate = Number(o && o.rate);
    const date = from ? rateFrameStart(contract, cfg, from) : '';
    if (date && date <= untilIso && rate > 0) events.push({ date, rate, kind: 'file' });
  }
  return events.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.kind === b.kind ? 0 : a.kind === 'table' ? -1 : 1));
}

function rateBase(contract, cfg, refIso) {
  const initial = Number(contract.rateInitial);
  if (initial > 0) return initial;
  if (cfg && !rateFixedOf(contract) && rateFollows(contract, cfg, refIso)) {
    const table = rateTableAt(cfg, rateIso(contract.disbursedDate), rateClassOf(contract));
    if (table) return table;
  }
  return Number(contract.interestRate);
}

function rateAfter(contract, cfg, iso, refIso) {
  if (!rateActive(contract, cfg)) return Number(contract.interestRate);
  const ref = refIso || iso;
  let rate = rateBase(contract, cfg, ref);
  for (const ev of rateEvents(contract, cfg, iso, ref)) rate = ev.rate;
  return rate;
}

function rateBonusDays(contract) {
  const paidUntil = rateIso(contract.interestPaidUntil) || rateIso(contract.disbursedDate);
  const disbursed = rateIso(contract.disbursedDate);
  return disbursed && paidUntil && rateDayNo(paidUntil) - rateDayNo(disbursed) === 1 ? 1 : 0;
}

function rateSegments(contract, cfg, asOfIso) {
  const paidUntil = rateIso(contract.interestPaidUntil) || rateIso(contract.disbursedDate);
  if (!paidUntil || !asOfIso) return [];
  const total = Math.max(0, rateDayNo(asOfIso) - rateDayNo(paidUntil) + rateBonusDays(contract));
  if (total <= 0) return [];
  if (!rateActive(contract, cfg)) return [{ days: total, rate: Number(contract.interestRate) }];
  const cuts = [...new Set(rateEvents(contract, cfg, asOfIso).map((e) => e.date))].filter((d) => d > paidUntil && d < asOfIso).sort();
  const bounds = [paidUntil, ...cuts];
  const segs = [];
  for (let i = 0; i < bounds.length; i++) {
    const to = i + 1 < bounds.length ? bounds[i + 1] : asOfIso;
    segs.push({ days: rateDayNo(to) - rateDayNo(bounds[i]), rate: rateAfter(contract, cfg, bounds[i], asOfIso) });
  }
  segs[0].days += total - segs.reduce((s, x) => s + x.days, 0);
  const merged = [];
  for (const s of segs) {
    if (s.days <= 0) continue;
    const last = merged[merged.length - 1];
    if (last && Math.abs(last.rate - s.rate) < 1e-9) last.days += s.days;
    else merged.push({ days: s.days, rate: s.rate });
  }
  return merged;
}

function rateFraction(value) {
  const [mantissa, exponent = '0'] = String(value).trim().toLowerCase().split('e');
  const [whole, decimal = ''] = mantissa.split('.');
  const digits = BigInt(whole + decimal);
  const scale = decimal.length - Number(exponent);
  return scale >= 0 ? [digits, 10n ** BigInt(scale)] : [digits * 10n ** BigInt(-scale), 1n];
}

function rateInterest(balance, segments) {
  if (!Number.isFinite(Number(balance))) throw new Error('Du lieu tinh lai khong hop le');
  const items = [];
  let common = 1n;
  for (const s of segments) {
    if (!Number.isFinite(Number(s.rate)) || !Number.isFinite(Number(s.days))) throw new Error('Du lieu tinh lai khong hop le');
    if (!Number.isSafeInteger(Number(s.days)) || Number(s.days) < 0) throw new Error('So ngay tinh lai khong hop le');
    if (Number(s.days) === 0 || Number(s.rate) <= 0) continue;
    const [num, den] = rateFraction(s.rate);
    if (den > common) common = den;
    items.push([BigInt(s.days), num, den]);
  }
  if (Number(balance) <= 0 || !items.length) return 0;
  let sum = 0n;
  for (const [days, num, den] of items) sum += days * num * (common / den);
  const [balanceNum, balanceDen] = rateFraction(balance);
  const numerator = balanceNum * sum;
  const denominator = balanceDen * common * 100n * 365n * 1000n;
  const thousands = numerator / denominator;
  const remainder = numerator % denominator;
  const result = Number((thousands + (remainder * 2n >= denominator ? 1n : 0n)) * 1000n);
  if (!Number.isSafeInteger(result)) throw new Error('So tien vuot gioi han an toan');
  return result;
}

function rateNext(contract, cfg, todayIso) {
  if (!rateActive(contract, cfg)) return null;
  const start = rateIso(contract.disbursedDate);
  const due = rateIso(contract.dueDate);
  const fixed = rateFixedOf(contract);
  const cls = rateClassOf(contract);
  const floor = cfg.applyFrom && cfg.applyFrom > todayIso ? cfg.applyFrom : todayIso;
  for (let k = 1; k <= 1200; k++) {
    const date = rateAddMonths(start, rateMarkMonths(contract, cfg, k));
    if (due && date >= due) return null;
    if (date > floor) {
      const first = k === 1 && fixed > 0;
      return { date, daysLeft: rateDayNo(date) - rateDayNo(todayIso), months: first ? fixed : rateMonthsOf(contract, cfg), fixed: first, cls, newRate: rateTableAt(cfg, date, cls) };
    }
  }
  return null;
}

function rateLast(contract, cfg, todayIso) {
  if (!rateActive(contract, cfg)) return null;
  const events = rateEvents(contract, cfg, todayIso);
  let before = rateBase(contract, cfg, todayIso);
  let found = null;
  for (const ev of events) {
    if (Math.abs(ev.rate - before) >= 1e-9) found = { date: ev.date, oldRate: before, newRate: ev.rate, kind: ev.kind };
    before = ev.rate;
  }
  return found;
}

function rateSame(a, b) {
  return Math.abs(Number(a) - Number(b)) < 1e-9;
}

function rateRemember(view, cfg, from, overrides, paidIso) {
  if (!cfg.applyFrom) return overrides;
  const stored = rateIso(view.interestPaidUntil);
  const fresh = rateIso(paidIso);
  const paid = stored && fresh ? (stored < fresh ? stored : fresh) : stored || fresh || rateIso(view.disbursedDate);
  const floor = rateFrameStart(view, cfg, paid);
  const cls = rateClassOf(view);
  const have = new Set(overrides.map((o) => rateFrameStart(view, cfg, rateIso(o && o.from))));
  const added = [];
  for (const date of rateScheduleDates(view, cfg, from)) {
    if (date <= floor || date >= from || date > cfg.applyFrom || have.has(date)) continue;
    const rate = rateTableAt(cfg, date, cls);
    if (rate) added.push({ from: date, rate });
  }
  if (!added.length) return overrides;
  return [...overrides, ...added].sort((a, b) => (rateIso(a.from) < rateIso(b.from) ? -1 : rateIso(a.from) > rateIso(b.from) ? 1 : 0));
}

function ratePlanImport(existing, fileRate, cfg, importIso, paidIso) {
  const keep = {
    rateInitial: existing && Number(existing.rateInitial) > 0 ? Number(existing.rateInitial) : null,
    rateOverrides: existing && Array.isArray(existing.rateOverrides) ? existing.rateOverrides : [],
    warning: null,
  };
  const rate = Number(fileRate);
  if (!existing || !(rate > 0) || !(Number(existing.interestRate) > 0) || rateSame(rate, existing.interestRate)) return keep;
  const rateInitial = keep.rateInitial || Number(existing.interestRate);
  const view = { ...existing, rateInitial, rateOverrides: keep.rateOverrides };
  if (!rateActive(view, cfg)) return { rateInitial: null, rateOverrides: [], warning: null };
  const from = rateFrameStart(view, cfg, importIso);
  if (from === rateIso(view.disbursedDate)) {
    const first = rateAfter(view, cfg, importIso);
    if (!rateSame(rate, first) && rateNewer(cfg, from, rateClassOf(view)).some((t) => rateSame(t, rate))) return { rateInitial, rateOverrides: keep.rateOverrides, warning: null };
    return { rateInitial: null, rateOverrides: [], warning: rateSame(rate, first) ? null : { expected: first, fileRate: rate } };
  }
  const mine = keep.rateOverrides.find((o) => rateFrameStart(view, cfg, rateIso(o && o.from)) === from && Number(o && o.rate) > 0);
  const early = !!cfg.applyFrom && from <= cfg.applyFrom;
  const table = early ? rateTableAt(cfg, from, rateClassOf(view)) : null;
  const expected = mine ? Number(mine.rate) : table || rateAfter(view, cfg, importIso);
  const same = rateSame(rate, expected);
  const upcoming = !same && rateNewer(cfg, from, rateClassOf(view)).some((t) => rateSame(t, rate));
  if ((same && (mine || !early)) || upcoming) return { rateInitial, rateOverrides: rateRemember(view, cfg, from, keep.rateOverrides, paidIso).slice(-24), warning: null };
  const others = keep.rateOverrides.filter((o) => rateFrameStart(view, cfg, rateIso(o && o.from)) !== from);
  return { rateInitial, rateOverrides: rateRemember(view, cfg, from, [...others, { from, rate }], paidIso).slice(-24), warning: same ? null : { expected, fileRate: rate } };
}

function ratePlanPrev(contract, cfg, todayIso, prevRate, fileRate) {
  const rateInitial = Number(prevRate);
  const fileNow = Number(fileRate);
  const view = { ...contract, rateInitial, rateAdjustOff: false };
  if (!(rateInitial > 0) || !(fileNow > 0) || !rateActive(view, cfg)) return null;
  const from = rateFrameStart(view, cfg, todayIso);
  if (from === rateIso(view.disbursedDate)) return null;
  const rateOverrides = Array.isArray(view.rateOverrides) ? view.rateOverrides : [];
  if (rateSame(rateAfter({ ...view, interestRate: 0 }, cfg, todayIso), fileNow)) return { rateInitial, rateOverrides };
  const others = rateOverrides.filter((o) => rateFrameStart(view, cfg, rateIso(o && o.from)) !== from);
  return { rateInitial, rateOverrides: [...others, { from, rate: fileNow }].slice(-24) };
}
// Chọn hợp đồng để điều chỉnh kỳ lãi suất hàng loạt (Bảng lãi suất › Điều chỉnh hàng loạt): còn dư nợ, không phải sổ tiết kiệm
// (cố định), chưa tắt điều chỉnh; lọc theo lãi trong file (sai số 0,0001), loại tài sản bảo đảm và khoảng ngày vay (từ ngày – đến ngày, gồm cả hai đầu).
function rateBulkMatch(contract, filter, includeOff) {
  if (!contract || !(Number(contract.balance) > 0)) return false;
  if (contract.rateAdjustOff && !includeOff) return false;
  const cls = rateClassOf(contract);
  if (cls === 'fixed') return false;
  const f = filter || {};
  if ((f.cls === 'secured' || f.cls === 'unsecured') && cls !== f.cls) return false;
  const want = f.rate == null || f.rate === '' ? null : Number(f.rate);
  if (want !== null && !(Math.abs(Number(contract.interestRate) - want) < 0.0001)) return false;
  const from = rateIso(f.from);
  const to = rateIso(f.to);
  if (from || to) {
    const day = rateIso(contract.disbursedDate);
    if (!day || (from && day < from) || (to && day > to)) return false;
  }
  return true;
}
// </rate-core>
import { vnNow } from './vnTime.js';

import { interestDaysBetween } from './interestDays.js';

export const DEFAULT_ADJUST_MONTHS = 6;
export const RATE_APPLY_FROM_FALLBACK = '2026-12-01';
export const RECENT_ADJUST_DAYS = 30;

export {
  rateIso, rateDayNo, rateAddMonths, rateClassOf, rateConfigOf, rateTableAt, rateMonthsOf, rateFixedOf, rateMarkMonths, rateActive, rateScheduleDates,
  rateEvents, rateFollows, rateLateFileRate, rateFrameStart, rateAfter, rateSegments, rateInterest, rateNext, rateLast, ratePlanImport, ratePlanPrev, rateSame, rateBulkMatch,
};

export function interestSegments(contract, cfg, asOf = vnNow()) {
  return rateSegments(contract, cfg, rateIso(asOf));
}

export function interestAmount(contract, cfg, asOf = vnNow()) {
  return rateInterest(contract.balance, interestSegments(contract, cfg, asOf));
}

export function currentRate(contract, cfg, asOf = vnNow()) {
  return rateAfter(contract, cfg, rateIso(asOf));
}

export function rateUnpaidBefore(contract, last) {
  const paid = rateIso(contract && contract.interestPaidUntil);
  return !!(last && paid && paid < last.date);
}

export function rateChangeAhead(contract, cfg, todayIso, withinDays = 30) {
  const rate = rateAfter(contract, cfg, todayIso);
  let cursor = todayIso;
  for (let i = 0; i < 60; i++) {
    const next = rateNext(contract, cfg, cursor);
    const daysLeft = next ? rateDayNo(next.date) - rateDayNo(todayIso) : 0;
    if (!next || daysLeft > withinDays) return null;
    if (next.newRate && !rateSame(rate, next.newRate)) return { rate, next: { ...next, daysLeft } };
    cursor = next.date;
  }
  return null;
}

export function rateChip(contract, cfg, asOf = vnNow()) {
  const cls = rateClassOf(contract);
  if (cls === 'fixed') return { kind: 'fixed', cls };
  if (!rateActive(contract, cfg)) return { kind: 'off', cls };
  const today = rateIso(asOf);
  const last = rateLast(contract, cfg, today);
  if (last && (rateDayNo(today) - rateDayNo(last.date) <= RECENT_ADJUST_DAYS || rateUnpaidBefore(contract, last))) {
    return { kind: 'done', cls, last, next: rateNext(contract, cfg, today) };
  }
  const next = rateNext(contract, cfg, today);
  return next ? { kind: 'soon', cls, last, next } : { kind: 'off', cls, last };
}

export function legacyInterestDays(contract, asOf = vnNow()) {
  return interestDaysBetween(contract, asOf);
}
