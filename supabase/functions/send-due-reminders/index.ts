import { createClient } from 'npm:@supabase/supabase-js@2';
// @ts-ignore
import webpush from 'npm:web-push@3.6.7';

const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!;
const SERVICE_ROLE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const VAPID_PUBLIC_KEY = Deno.env.get('VAPID_PUBLIC_KEY')!;
const VAPID_PRIVATE_KEY = Deno.env.get('VAPID_PRIVATE_KEY')!;

const VAPID_SUBJECT = Deno.env.get('VAPID_SUBJECT') || 'mailto:admin@example.com';
const CRON_SECRET = Deno.env.get('CRON_SECRET');

const ZALO_APP_ID = Deno.env.get('ZALO_APP_ID');
const ZALO_SECRET_KEY = Deno.env.get('ZALO_SECRET_KEY');

const NEAR_DUE_START_DAYS = 10;
const NEAR_DUE_REPEAT_DAYS = 3;
const MONTHLY_REMINDER_OFFSETS = [0, 2];

const ZALO_FETCH_TIMEOUT_MS = 15000;
const ZALO_TOKEN_TIMEOUT_MS = 10000;
const RUN_BUDGET_MS = 100000;
const CONCURRENCY = 5;
const READ_PAGE_SIZE = 1000;
const ZALO_UNAVAILABLE_MESSAGE = 'Chưa lấy được mã truy cập Zalo OA nên chưa gửi được';
const NETWORK_ERROR_PREFIX = 'Lỗi kết nối Zalo';
const SEND_WINDOW_FROM_MIN_VN = 8 * 60;
const SEND_WINDOW_TO_MIN_VN = 8 * 60 + 15;
const RUN_DONE_KIND = 'zalo_run_done';
const RUN_LOCK_KIND = 'zalo_run_lock';
const RUN_LOCK_TTL_MS = 150000;

class RetryLater extends Error {}

const admin = createClient(SUPABASE_URL, SERVICE_ROLE_KEY);
webpush.setVapidDetails(VAPID_SUBJECT, VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY);

function daysBetween(a: Date, b: Date): number {
  const sa = new Date(a); sa.setHours(0, 0, 0, 0);
  const sb = new Date(b); sb.setHours(0, 0, 0, 0);
  return Math.round((sb.getTime() - sa.getTime()) / 86400000);
}

// Giờ Việt Nam UTC+7 (docs mục 10.175): vnToday = 0h ngày Việt Nam dạng Date; vnDayStart = thời điểm 0h ngày Việt Nam.
const VN_OFFSET_MS = 7 * 60 * 60 * 1000;
function vnToday(at: Date): Date {
  const v = new Date(at.getTime() + VN_OFFSET_MS);
  return new Date(v.getUTCFullYear(), v.getUTCMonth(), v.getUTCDate());
}
function vnDayStart(at: Date): Date {
  const v = new Date(at.getTime() + VN_OFFSET_MS);
  return new Date(Date.UTC(v.getUTCFullYear(), v.getUTCMonth(), v.getUTCDate()) - VN_OFFSET_MS);
}
function effectiveStatus(contract: any, asOf: Date): 'da_tat_toan' | 'qua_han' | 'dang_vay' {
  if ((contract.balance || 0) <= 0) return 'da_tat_toan';
  if (daysBetween(new Date(contract.due_date), asOf) > 0) return 'qua_han';
  return 'dang_vay';
}

function interestDaysAccrued(contract: any, asOf: Date): number {
  const paidUntil = contract.interest_paid_until || contract.disbursed_date;
  let days = daysBetween(new Date(paidUntil), asOf);
  if (contract.disbursed_date && daysBetween(new Date(contract.disbursed_date), new Date(paidUntil)) === 1) days += 1;
  return Math.max(0, days);
}

// <rate-core>
function rateIso(value: any): string {
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) return '';
    return `${value.getFullYear()}-${String(value.getMonth() + 1).padStart(2, '0')}-${String(value.getDate()).padStart(2, '0')}`;
  }
  const s = String(value == null ? '' : value).slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : '';
}

function rateDayNo(iso: string): number {
  const [y, m, d] = iso.split('-').map(Number);
  return Math.floor(Date.UTC(y, m - 1, d) / 86400000);
}

function rateAddMonths(iso: string, months: number): string {
  const [y, m, d] = iso.split('-').map(Number);
  const total = y * 12 + (m - 1) + months;
  const ny = Math.floor(total / 12);
  const nm = total - ny * 12;
  const last = new Date(Date.UTC(ny, nm + 1, 0)).getUTCDate();
  return `${String(ny).padStart(4, '0')}-${String(nm + 1).padStart(2, '0')}-${String(Math.min(d, last)).padStart(2, '0')}`;
}

function rateClassOf(contract: any): string {
  if (contract && contract.hasCollateral) {
    const type = String(contract.collateralType || '').trim();
    if (type === '01' || type === '02') return 'secured';
    if (type === '06') return 'fixed';
  }
  return 'unsecured';
}

function rateConfigOf(raw: any): any {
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
    table: [...byDate.values()].sort((a: any, b: any) => (a.from < b.from ? -1 : a.from > b.from ? 1 : 0)),
  };
}

function rateTableAt(cfg: any, iso: string, cls: string): number | null {
  if (!cfg || cls === 'fixed' || !iso) return null;
  let hit: any = null;
  for (const row of cfg.table) {
    if (row.from <= iso) hit = row;
    else break;
  }
  if (!hit) return null;
  const rate = cls === 'secured' ? hit.secured : hit.unsecured;
  return rate > 0 ? rate : null;
}

// Mức Bảng lãi suất có hiệu lực SAU ngày đầu kỳ: phần mềm quỹ đã đổi lãi hiển thị theo mức này nhưng chỉ tính từ mốc điều chỉnh kế tiếp (docs 10.193).
function rateNewer(cfg: any, afterIso: string, cls: string): number[] {
  if (!cfg || cls === 'fixed' || !afterIso) return [];
  return cfg.table.filter((row: any) => row.from > afterIso).map((row: any) => (cls === 'secured' ? row.secured : row.unsecured)).filter((rate: number) => rate > 0);
}

function rateMonthsOf(contract: any, cfg: any): number {
  const m = Number(contract && contract.rateAdjustMonths);
  if (Number.isInteger(m) && m >= 1 && m <= 120) return m;
  return cfg && cfg.defaultMonths ? cfg.defaultMonths : 6;
}

function rateFixedOf(contract: any): number {
  const f = Number(contract && contract.rateFixedMonths);
  return Number.isInteger(f) && f >= 1 && f <= 120 ? f : 0;
}

function rateMarkMonths(contract: any, cfg: any, k: number): number {
  const fixed = rateFixedOf(contract);
  const months = rateMonthsOf(contract, cfg);
  return fixed ? fixed + (k - 1) * months : k * months;
}

function rateActive(contract: any, cfg: any): boolean {
  return !!cfg && cfg.enabled && cfg.table.length > 0 && !!contract && !contract.rateAdjustOff
    && rateClassOf(contract) !== 'fixed' && !!rateIso(contract.disbursedDate);
}

function rateScheduleDates(contract: any, cfg: any, untilIso: string): string[] {
  const start = rateIso(contract.disbursedDate);
  const due = rateIso(contract.dueDate);
  const out: string[] = [];
  for (let k = 1; k <= 1200; k++) {
    const d = rateAddMonths(start, rateMarkMonths(contract, cfg, k));
    if (d > untilIso || (due && d >= due)) break;
    out.push(d);
  }
  return out;
}

function rateFrameStart(contract: any, cfg: any, iso: string): string {
  const marks = rateScheduleDates(contract, cfg, iso);
  return marks.length ? marks[marks.length - 1] : rateIso(contract.disbursedDate);
}

function rateChecks(contract: any, cfg: any, refIso: string): { now: number; tables: number[]; ahead: number[]; lateTables: number[]; loanTable: number | null } | null {
  if (!refIso || !rateActive(contract, cfg)) return null;
  const now = Number(contract.interestRate);
  if (!(now > 0)) return null;
  const marks = rateScheduleDates(contract, cfg, refIso);
  const cls = rateClassOf(contract);
  const dates = marks.length ? [marks[marks.length - 1]] : [];
  if (marks.length && cfg.applyFrom) {
    const old = marks.filter((d: string) => d <= cfg.applyFrom);
    if (old.length) dates.push(old[old.length - 1]);
  }
  const due = rateIso(contract.dueDate);
  const late = !!due && refIso > due;
  const tableOf = (list: string[]) => list.map((d: string) => rateTableAt(cfg, d, cls)).filter((t: number | null) => t != null) as number[];
  const loan = late ? tableOf([rateIso(contract.disbursedDate)]) : [];
  const ahead = rateNewer(cfg, marks.length ? marks[marks.length - 1] : rateIso(contract.disbursedDate), cls);
  return { now, tables: tableOf(dates), ahead, lateTables: late ? tableOf([...dates, due]) : [], loanTable: loan.length ? loan[0] : null };
}

function rateOverdueSame(table: number, now: number): boolean {
  return Math.abs(Number(now) - Number(table) * 1.5) < 0.0105;
}

function rateFollows(contract: any, cfg: any, refIso: string): boolean {
  const c = rateChecks(contract, cfg, refIso);
  return !!c && (c.tables.some((t: number) => rateSame(t, c.now)) || c.ahead.some((t: number) => rateSame(t, c.now)) || c.lateTables.some((t: number) => rateOverdueSame(t, c.now)) || (c.loanTable != null && rateOverdueSame(c.loanTable, c.now)));
}

function rateLateFileRate(contract: any, cfg: any, refIso: string): number {
  const c = rateChecks(contract, cfg, refIso);
  if (!c || c.tables.some((t: number) => rateSame(t, c.now)) || c.ahead.some((t: number) => rateSame(t, c.now))) return 0;
  return c.lateTables.some((t: number) => rateOverdueSame(t, c.now)) || (c.loanTable != null && rateOverdueSame(c.loanTable, c.now)) ? c.now : 0;
}

function rateEvents(contract: any, cfg: any, untilIso: string, refIso?: string): any[] {
  const cls = rateClassOf(contract);
  const follow = !!cfg.applyFrom && rateFollows(contract, cfg, refIso || untilIso);
  const events: any[] = [];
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
  return events.sort((a: any, b: any) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.kind === b.kind ? 0 : a.kind === 'table' ? -1 : 1));
}

function rateBase(contract: any, cfg?: any, refIso?: string): number {
  const initial = Number(contract.rateInitial);
  if (initial > 0) return initial;
  if (cfg && !rateFixedOf(contract) && rateFollows(contract, cfg, refIso as string)) {
    const table = rateTableAt(cfg, rateIso(contract.disbursedDate), rateClassOf(contract));
    if (table) return table;
  }
  return Number(contract.interestRate);
}

function rateAfter(contract: any, cfg: any, iso: string, refIso?: string): number {
  if (!rateActive(contract, cfg)) return Number(contract.interestRate);
  const ref = refIso || iso;
  let rate = rateBase(contract, cfg, ref);
  for (const ev of rateEvents(contract, cfg, iso, ref)) rate = ev.rate;
  return rate;
}

function rateBonusDays(contract: any): number {
  const paidUntil = rateIso(contract.interestPaidUntil) || rateIso(contract.disbursedDate);
  const disbursed = rateIso(contract.disbursedDate);
  return disbursed && paidUntil && rateDayNo(paidUntil) - rateDayNo(disbursed) === 1 ? 1 : 0;
}

function rateSegments(contract: any, cfg: any, asOfIso: string): any[] {
  const paidUntil = rateIso(contract.interestPaidUntil) || rateIso(contract.disbursedDate);
  if (!paidUntil || !asOfIso) return [];
  const total = Math.max(0, rateDayNo(asOfIso) - rateDayNo(paidUntil) + rateBonusDays(contract));
  if (total <= 0) return [];
  if (!rateActive(contract, cfg)) return [{ days: total, rate: Number(contract.interestRate) }];
  const cuts = [...new Set(rateEvents(contract, cfg, asOfIso).map((e: any) => e.date))].filter((d: any) => d > paidUntil && d < asOfIso).sort();
  const bounds = [paidUntil, ...cuts];
  const segs: any[] = [];
  for (let i = 0; i < bounds.length; i++) {
    const to = i + 1 < bounds.length ? bounds[i + 1] : asOfIso;
    segs.push({ days: rateDayNo(to) - rateDayNo(bounds[i]), rate: rateAfter(contract, cfg, bounds[i], asOfIso) });
  }
  segs[0].days += total - segs.reduce((s: number, x: any) => s + x.days, 0);
  const merged: any[] = [];
  for (const s of segs) {
    if (s.days <= 0) continue;
    const last = merged[merged.length - 1];
    if (last && Math.abs(last.rate - s.rate) < 1e-9) last.days += s.days;
    else merged.push({ days: s.days, rate: s.rate });
  }
  return merged;
}

function rateFraction(value: any): [bigint, bigint] {
  const [mantissa, exponent = '0'] = String(value).trim().toLowerCase().split('e');
  const [whole, decimal = ''] = mantissa.split('.');
  const digits = BigInt(whole + decimal);
  const scale = decimal.length - Number(exponent);
  return scale >= 0 ? [digits, 10n ** BigInt(scale)] : [digits * 10n ** BigInt(-scale), 1n];
}

function rateInterest(balance: any, segments: any[]): number {
  if (!Number.isFinite(Number(balance))) throw new Error('Du lieu tinh lai khong hop le');
  const items: [bigint, bigint, bigint][] = [];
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

function rateNext(contract: any, cfg: any, todayIso: string): any {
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

function rateLast(contract: any, cfg: any, todayIso: string): any {
  if (!rateActive(contract, cfg)) return null;
  const events = rateEvents(contract, cfg, todayIso);
  let before = rateBase(contract, cfg, todayIso);
  let found: any = null;
  for (const ev of events) {
    if (Math.abs(ev.rate - before) >= 1e-9) found = { date: ev.date, oldRate: before, newRate: ev.rate, kind: ev.kind };
    before = ev.rate;
  }
  return found;
}

function rateSame(a: any, b: any): boolean {
  return Math.abs(Number(a) - Number(b)) < 1e-9;
}

function rateRemember(view: any, cfg: any, from: string, overrides: any[], paidIso?: any): any[] {
  if (!cfg.applyFrom) return overrides;
  const stored = rateIso(view.interestPaidUntil);
  const fresh = rateIso(paidIso);
  const paid = stored && fresh ? (stored < fresh ? stored : fresh) : stored || fresh || rateIso(view.disbursedDate);
  const floor = rateFrameStart(view, cfg, paid);
  const cls = rateClassOf(view);
  const have = new Set(overrides.map((o: any) => rateFrameStart(view, cfg, rateIso(o && o.from))));
  const added: any[] = [];
  for (const date of rateScheduleDates(view, cfg, from)) {
    if (date <= floor || date >= from || date > cfg.applyFrom || have.has(date)) continue;
    const rate = rateTableAt(cfg, date, cls);
    if (rate) added.push({ from: date, rate });
  }
  if (!added.length) return overrides;
  return [...overrides, ...added].sort((a: any, b: any) => (rateIso(a.from) < rateIso(b.from) ? -1 : rateIso(a.from) > rateIso(b.from) ? 1 : 0));
}

function ratePlanImport(existing: any, fileRate: any, cfg: any, importIso: string, paidIso?: any): any {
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
    if (!rateSame(rate, first) && rateNewer(cfg, from, rateClassOf(view)).some((t: number) => rateSame(t, rate))) return { rateInitial, rateOverrides: keep.rateOverrides, warning: null };
    return { rateInitial: null, rateOverrides: [], warning: rateSame(rate, first) ? null : { expected: first, fileRate: rate } };
  }
  const mine = keep.rateOverrides.find((o: any) => rateFrameStart(view, cfg, rateIso(o && o.from)) === from && Number(o && o.rate) > 0);
  const early = !!cfg.applyFrom && from <= cfg.applyFrom;
  const table = early ? rateTableAt(cfg, from, rateClassOf(view)) : null;
  const expected = mine ? Number(mine.rate) : table || rateAfter(view, cfg, importIso);
  const same = rateSame(rate, expected);
  const upcoming = !same && rateNewer(cfg, from, rateClassOf(view)).some((t: number) => rateSame(t, rate));
  if ((same && (mine || !early)) || upcoming) return { rateInitial, rateOverrides: rateRemember(view, cfg, from, keep.rateOverrides, paidIso).slice(-24), warning: null };
  const others = keep.rateOverrides.filter((o: any) => rateFrameStart(view, cfg, rateIso(o && o.from)) !== from);
  return { rateInitial, rateOverrides: rateRemember(view, cfg, from, [...others, { from, rate }], paidIso).slice(-24), warning: same ? null : { expected, fileRate: rate } };
}

function ratePlanPrev(contract: any, cfg: any, todayIso: string, prevRate: any, fileRate: any): any {
  const rateInitial = Number(prevRate);
  const fileNow = Number(fileRate);
  const view = { ...contract, rateInitial, rateAdjustOff: false };
  if (!(rateInitial > 0) || !(fileNow > 0) || !rateActive(view, cfg)) return null;
  const from = rateFrameStart(view, cfg, todayIso);
  if (from === rateIso(view.disbursedDate)) return null;
  const rateOverrides = Array.isArray(view.rateOverrides) ? view.rateOverrides : [];
  if (rateSame(rateAfter({ ...view, interestRate: 0 }, cfg, todayIso), fileNow)) return { rateInitial, rateOverrides };
  const others = rateOverrides.filter((o: any) => rateFrameStart(view, cfg, rateIso(o && o.from)) !== from);
  return { rateInitial, rateOverrides: [...others, { from, rate: fileNow }].slice(-24) };
}
// Chọn hợp đồng để điều chỉnh kỳ lãi suất hàng loạt (Bảng lãi suất › Điều chỉnh hàng loạt): còn dư nợ, không phải sổ tiết kiệm
// (cố định), chưa tắt điều chỉnh; lọc theo lãi trong file (sai số 0,0001), loại tài sản bảo đảm và khoảng ngày vay (từ ngày – đến ngày, gồm cả hai đầu).
function rateBulkMatch(contract: any, filter: any, includeOff?: boolean): boolean {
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

function rateView(row: any): any {
  return {
    balance: row.balance, disbursedDate: row.disbursed_date, dueDate: row.due_date, interestRate: row.interest_rate,
    interestPaidUntil: row.interest_paid_until,
    hasCollateral: !!row.has_collateral && ['01', '02', '04', '06'].includes(String(row.collateral_type || '')),
    collateralType: row.collateral_type || null,
    rateInitial: row.rate_initial, rateOverrides: row.rate_overrides, rateAdjustMonths: row.rate_adjust_months, rateAdjustOff: !!row.rate_adjust_off,
    rateFixedMonths: row.rate_fixed_months,
  };
}

let rateCfg: any = null;

// Không còn luật "ngày bắt đầu điều chỉnh" (bỏ ở bản 1.0.77): mọi mốc điều chỉnh đều áp theo Bảng lãi suất.

async function loadRateConfig(): Promise<any> {
  try {
    const [{ data: rows, error }, { data: org }] = await Promise.all([
      admin.from('interest_rate_table').select('*').order('effective_from'),
      admin.from('orgs').select('*').limit(1).maybeSingle(),
    ]);
    if (error || !Array.isArray(rows)) return null;
    return rateConfigOf({ enabled: org ? org.rate_auto_adjust : true, defaultMonths: org ? org.rate_default_months : 6, table: rows });
  } catch (_e) {
    return null;
  }
}

function accruedInterest(contract: any, asOf: Date): number {
  if (effectiveStatus(contract, asOf) === 'da_tat_toan') return 0;
  return rateInterest(contract.balance, rateSegments(rateView(contract), rateCfg, rateIso(asOf)));
}

function withYear(date: Date, year: number): Date {
  const month = date.getMonth();
  const day = date.getDate();
  const d = new Date(year, month, day);
  if (d.getMonth() !== month) d.setDate(0);
  return d;
}

function toLocalISODate(date: Date): string {
  const yyyy = date.getFullYear();
  const mm = String(date.getMonth() + 1).padStart(2, '0');
  const dd = String(date.getDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}

function restoreLeadingInstallment(
  entries: { year: number; amount: number; restored?: boolean }[],
  info: { principal: number; balance: number; disbursedYear: number },
): { year: number; amount: number; restored?: boolean }[] {
  if (!entries.length || !Number.isFinite(info.disbursedYear)) return entries;
  const amountPaid = (Number(info.principal) || 0) - (Number(info.balance) || 0);
  const missing = (Number(info.principal) || 0) - entries.reduce((sum, e) => sum + e.amount, 0);
  if (entries[0].year === info.disbursedYear + 2 && missing > 0 && missing <= amountPaid) {
    return [{ year: info.disbursedYear + 1, amount: missing, restored: true }, ...entries];
  }
  return entries;
}

type InstallmentEntry = { year: number; dueDate: string; amount: number; dueAmount: number; daysLeft: number; shouldWarn: boolean };

function computeInstallmentPlan(contract: any, asOf: Date): InstallmentEntry[] | null {
  const schedule = contract.installment_schedule;
  if (!schedule) return null;
  const stored = Object.entries(schedule as Record<string, any>)
    .map(([year, amount]) => ({ year: Number(year), amount: Number(amount) }))
    .filter((e) => Number.isFinite(e.year) && e.amount > 0)
    .sort((a, b) => a.year - b.year);
  if (stored.length < 2) return null;

  const disbursed = new Date(contract.disbursed_date);
  const balance = Number(contract.balance) || 0;
  const amountPaid = (Number(contract.principal) || 0) - balance;
  const entries = restoreLeadingInstallment(stored, { principal: Number(contract.principal) || 0, balance, disbursedYear: Number(String(contract.disbursed_date || '').slice(0, 4)) });
  const sumBeforeLast = entries.slice(0, -1).reduce((s, e) => s + e.amount, 0);
  let cumulativeRequired = 0;
  return entries.map((e, idx) => {
    cumulativeRequired += e.amount;
    const isLast = idx === entries.length - 1;
    const dueDate = withYear(disbursed, e.year);
    const daysLeft = daysBetween(asOf, dueDate);
    const isPastOrToday = daysLeft <= 0;

    let dueAmount: number;
    if (isLast) {
      dueAmount = amountPaid > sumBeforeLast ? balance : e.amount;
    } else {
      const requiredBeforeThis = cumulativeRequired - e.amount;
      const coveredForThis = Math.max(0, amountPaid - requiredBeforeThis);
      dueAmount = Math.max(0, e.amount - coveredForThis);
    }

    return {
      year: e.year,
      dueDate: toLocalISODate(dueDate),
      amount: e.amount,
      dueAmount,
      daysLeft,
      shouldWarn: isPastOrToday && dueAmount > 0,
    };
  });
}

function nextInstallmentInfo(contract: any, asOf: Date): { idx: number; next: InstallmentEntry } | null {
  const plan = computeInstallmentPlan(contract, asOf);
  if (!plan) return null;
  const idx = plan.findIndex((p) => p.dueAmount > 0);
  if (idx < 0) return null;
  return { idx, next: plan[idx] };
}

function daysOverdue(contract: any, asOf: Date): number | null {
  if ((Number(contract.balance) || 0) <= 0) return null;
  const mainOverdue = daysBetween(new Date(contract.due_date), asOf);
  const inst = nextInstallmentInfo(contract, asOf);
  const instOverdue = inst ? -inst.next.daysLeft : -Infinity;
  return Math.max(0, mainOverdue, instOverdue);
}

const WIDE_NEAR_DUE_DAYS_ATTENTION = 45;

function contractAttention(contract: any, asOf: Date): { level: 'qua_han' | 'gan_den_han' | null; days: number; dueAmount: number } {
  const balance = Number(contract.balance) || 0;
  if (balance <= 0) return { level: null, days: 0, dueAmount: 0 };
  const d = daysBetween(asOf, new Date(contract.due_date));
  const contractLevel = d < 0 ? 'qua_han' : (d <= WIDE_NEAR_DUE_DAYS_ATTENTION ? 'gan_den_han' : null);
  const inst = nextInstallmentInfo(contract, asOf);
  const instDays = inst ? inst.next.daysLeft : null;
  const instLevel = inst ? (instDays! < 0 ? 'qua_han' : (instDays! <= WIDE_NEAR_DUE_DAYS_ATTENTION ? 'gan_den_han' : null)) : null;
  const overdue: { days: number; amount: number }[] = [];
  if (contractLevel === 'qua_han') overdue.push({ days: Math.abs(d), amount: balance });
  if (instLevel === 'qua_han') overdue.push({ days: Math.abs(instDays!), amount: inst!.next.dueAmount });
  if (overdue.length) {
    const worst = overdue.reduce((a, b) => (b.days > a.days ? b : a));
    return { level: 'qua_han', days: worst.days, dueAmount: worst.amount };
  }
  const near: { days: number; amount: number }[] = [];
  if (contractLevel === 'gan_den_han') near.push({ days: d, amount: balance });
  if (instLevel === 'gan_den_han') near.push({ days: instDays!, amount: inst!.next.dueAmount });
  if (near.length) {
    const soonest = near.reduce((a, b) => (b.days < a.days ? b : a));
    return { level: 'gan_den_han', days: soonest.days, dueAmount: soonest.amount };
  }
  return { level: null, days: 0, dueAmount: balance };
}

function debtGroup(contract: any, asOf: Date): number | null {
  const d = daysOverdue(contract, asOf);
  if (d === null) return null;
  if (d < 10) return 1;
  if (d <= 90) return 2;
  if (d <= 180) return 3;
  if (d <= 360) return 4;
  return 5;
}

const SPECIFIC_PROVISION_RATE: Record<number, number> = { 2: 0.05, 3: 0.2, 4: 0.5, 5: 1 };

const GENERAL_PROVISION_RATE = 0.0075;

function collateralDeductionRate(ct: any): number {
  if (!ct.has_collateral) return 0;
  const type = String(ct.collateral_type || '').trim().toUpperCase();
  if (type === '01' || type === '02') return 0.5;
  if (type === '04') return 0.3;
  if (type === '06') return 1;
  return 0;
}

function previousMonthEndInVietnam(now: Date): Date | null {
  const vietnamNow = new Date(now.getTime() + 7 * 60 * 60 * 1000);
  if (vietnamNow.getUTCDate() !== 1) return null;
  const startOfMonthUTC = Date.UTC(vietnamNow.getUTCFullYear(), vietnamNow.getUTCMonth(), 1) - 7 * 60 * 60 * 1000;
  return new Date(startOfMonthUTC - 1);
}

async function captureMonthlySnapshot(adminClient: any, asOf: Date): Promise<void> {

  async function readAll(table: 'contracts' | 'customers', columns: string): Promise<any[]> {
    const rows: any[] = [];
    for (let from = 0; ; from += 1000) {
      const { data, error } = await adminClient.from(table).select(columns).order('id').range(from, from + 999);
      if (error) throw new Error(`Không đọc được ${table} để chốt tháng: ${error.message}`);
      rows.push(...(data || []));
      if ((data || []).length < 1000) return rows;
    }
  }

  const [snapshotContracts, customers] = await Promise.all([
    readAll('contracts', '*'), readAll('customers', 'id, name, thon, xom, tinh, address'),
  ]);
  const custMap = new Map<string, any>((customers || []).map((c: any) => [c.id, c]));

  const groupBalances: Record<string, number> = { '1': 0, '2': 0, '3': 0, '4': 0, '5': 0 };
  let totalBalance = 0;
  let interestReceivable = 0;
  let generalBase = 0;
  let specificProvision = 0;
  const contractsDetail: any[] = [];
  for (const ct of snapshotContracts) {
    const g = debtGroup(ct, asOf);
    if (g === null) continue;
    const balance = Number(ct.balance) || 0;
    groupBalances[String(g)] += balance;
    totalBalance += balance;
    const rowInterest = g === 1 ? accruedInterest(ct, asOf) : 0;
    interestReceivable += rowInterest;
    if (g <= 4) generalBase += balance;
    const rate = SPECIFIC_PROVISION_RATE[g];
    if (rate) {
      const deductible = (Number(ct.collateral_value) || 0) * collateralDeductionRate(ct);
      specificProvision += Math.max(0, balance - deductible) * rate;
    }
    const cust = custMap.get(ct.customer_id);
    const attention = contractAttention(ct, asOf);
    contractsDetail.push({
      code: ct.code || null,
      name: cust?.name || null,
      address: (cust && [cust.thon, cust.xom, cust.tinh].filter(Boolean).join(', ')) || cust?.address || null,
      thon: cust?.thon ?? null,
      xom: cust?.xom ?? null,
      balance,
      group: g,
      interest: rowInterest,
      daysOverdue: daysOverdue(ct, asOf),

      attention: attention.level,
      attentionDays: attention.days,
      attentionAmount: attention.dueAmount,
      hasCollateral: !!ct.has_collateral,
      collateralValue: Number(ct.collateral_value) || 0,
      collateralType: ct.collateral_type || null,
      loanTerm: ct.loan_term || null,
      loanPurpose: ct.loan_purpose || null,
    });
  }
  const badDebtBalance = groupBalances['3'] + groupBalances['4'] + groupBalances['5'];
  const badDebtRatio = totalBalance > 0 ? (badDebtBalance / totalBalance) * 100 : 0;
  const yearMonth = `${asOf.getFullYear()}-${String(asOf.getMonth() + 1).padStart(2, '0')}`;
  const { error: snapshotError } = await adminClient.from('monthly_snapshots').upsert({
    year_month: yearMonth,
    snapshot_date: toLocalISODate(asOf),
    total_balance: totalBalance,
    interest_receivable: interestReceivable,
    group_balances: groupBalances,
    bad_debt_balance: badDebtBalance,
    bad_debt_ratio: badDebtRatio,
    general_provision: generalBase * GENERAL_PROVISION_RATE,
    specific_provision: specificProvision,
    contracts_detail: contractsDetail,
  }, { onConflict: 'year_month' });
  if (snapshotError) throw new Error(`Không lưu được số liệu tháng ${yearMonth}: ${snapshotError.message}`);
}

function formatVND(n: number): string {
  return Math.round(n).toLocaleString('vi-VN') + 'đ';
}
function formatDateVN(iso: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso));
  if (m) return `${m[3]}/${m[2]}/${m[1]}`;
  const d = new Date(new Date(iso).getTime() + VN_OFFSET_MS);
  return `${String(d.getUTCDate()).padStart(2, '0')}/${String(d.getUTCMonth() + 1).padStart(2, '0')}/${d.getUTCFullYear()}`;
}

const BOLD_DIGITS = ['\u{1D7CE}', '\u{1D7CF}', '\u{1D7D0}', '\u{1D7D1}', '\u{1D7D2}', '\u{1D7D3}', '\u{1D7D4}', '\u{1D7D5}', '\u{1D7D6}', '\u{1D7D7}'];
function boldDigits(s: string): string {
  return s.replace(/[0-9]/g, (d) => BOLD_DIGITS[Number(d)]);
}
function formatVNDBold(n: number): string { return boldDigits(formatVND(n)); }
function formatDateVNBold(iso: string): string { return boldDigits(formatDateVN(iso)); }

const DEFAULT_PUSH_TEMPLATES = {
  title: '<Ten_quy> thông báo:',
  interest: 'Số tiền lãi hợp đồng <Ma_HD> của quý khách đến hôm nay là: <So_tien_lai>. Quý khách vui lòng thanh toán đúng hạn.',
  nearDue: 'Hợp đồng <Ma_HD> của quý khách đã GẦN ĐẾN HẠN. Số tiền gốc là <So_tien_goc> và lãi đến nay là: <So_tien_lai>. Quý khách vui lòng thanh toán trước ngày <Ngay_dao_han>.',
  overdue: 'Hợp đồng <Ma_HD> ĐÃ TRỄ HẠN. Số tiền gốc là <So_tien_goc>, lãi đến nay là: <So_tien_lai>. Yêu cầu quý khách thanh toán và thực hiện đúng như cam kết.',
};
function renderNotificationTemplate(str: string, tokens: Record<string, string>): string {
  return String(str || '').replace(/<([A-Za-z0-9_]+)>/g, (m, key) => (key in tokens ? String(tokens[key]) : m));
}

function interestAnchorDate(contract: any): Date {
  const disbursed = new Date(contract.disbursed_date);
  const paidUntil = new Date(contract.interest_paid_until || contract.disbursed_date);
  if (contract.disbursed_date && daysBetween(disbursed, paidUntil) === 1) return disbursed;
  return paidUntil;
}

function latestMonthlyOccurrence(anchorDate: Date, today: Date): Date | null {
  const ay = anchorDate.getFullYear(), am = anchorDate.getMonth(), ad = anchorDate.getDate();
  const ty = today.getFullYear(), tm = today.getMonth();
  const occDayThisMonth = Math.min(ad, new Date(ty, tm + 1, 0).getDate());
  let occ = new Date(ty, tm, occDayThisMonth);
  if (occ > today) {

    const py = tm === 0 ? ty - 1 : ty, pm = tm === 0 ? 11 : tm - 1;
    occ = new Date(py, pm, Math.min(ad, new Date(py, pm + 1, 0).getDate()));
  }
  const monthDiff = (occ.getFullYear() - ay) * 12 + (occ.getMonth() - am);
  if (monthDiff < 1) return null;
  return occ;
}

function isMonthlyReminderDay(anchorDate: Date, today: Date): boolean {
  const occ = latestMonthlyOccurrence(anchorDate, today);
  if (!occ) return false;
  const d = daysBetween(occ, today);
  return MONTHLY_REMINDER_OFFSETS.includes(d);
}

function isMonthlyReminderDayOnce(anchorDate: Date, today: Date, intervalMonths = 1): boolean {
  const occ = latestMonthlyOccurrence(anchorDate, today);
  if (!occ) return false;
  if (daysBetween(occ, today) !== 0) return false;
  const monthDiff = (occ.getFullYear() - anchorDate.getFullYear()) * 12 + (occ.getMonth() - anchorDate.getMonth());
  return monthDiff >= intervalMonths;
}

function isCustomDayDue(customDay: number, anchorDate: Date, today: Date, intervalMonths = 1): boolean {
  if (today.getDate() !== customDay) return false;
  const targetMonth = new Date(anchorDate.getFullYear(), anchorDate.getMonth() + intervalMonths, 1);
  const anniversary = new Date(targetMonth.getFullYear(), targetMonth.getMonth(),
    Math.min(anchorDate.getDate(), new Date(targetMonth.getFullYear(), targetMonth.getMonth() + 1, 0).getDate()));
  return daysBetween(anniversary, today) >= 0;
}

async function sendPush(sub: { endpoint: string; p256dh: string; auth: string }, payload: Record<string, unknown>): Promise<boolean> {
  try {
    await webpush.sendNotification(
      { endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } },
      JSON.stringify(payload)
    );
    return true;
  } catch (e: any) {

    if (e && (e.statusCode === 404 || e.statusCode === 410)) {
      await admin.from('push_subscriptions').delete().eq('endpoint', sub.endpoint);
    } else {
      console.error('push send error:', e?.statusCode, e?.body || e);
    }
    return false;
  }
}

async function pushToCustomer(customerId: string, title: string, body: string, tag: string): Promise<boolean> {
  const { data: subs } = await admin.from('push_subscriptions').select('*').eq('owner_type', 'customer').eq('owner_id', customerId);
  if (!subs || !subs.length) return false;
  let anyOk = false;
  for (const sub of subs) {
    const ok = await sendPush(sub as any, { title, body, tag, url: './' });
    if (ok) anyOk = true;
  }
  return anyOk;
}

function stripDiacriticsUpper(str: string): string {
  return str
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd').replace(/Đ/g, 'D')
    .replace(/\s*₫/g, 'd')
    .toUpperCase()
    .replace(/[^A-Z0-9 ]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function normalizeZaloPhone(phone: string): string {
  const digits = String(phone || '').replace(/\D/g, '');
  if (digits.startsWith('84')) return digits;
  if (digits.startsWith('0')) return '84' + digits.slice(1);
  return digits;
}

async function getZaloAccessToken(): Promise<string | null> {
  if (!ZALO_APP_ID || !ZALO_SECRET_KEY) return null;
  const { data: tokenRow } = await admin.from('zalo_oa_tokens').select('*').eq('id', 'default').maybeSingle();
  if (!tokenRow?.refresh_token) return null;
  if (tokenRow.access_token && tokenRow.updated_at) {
    const ageMinutes = (Date.now() - new Date(tokenRow.updated_at).getTime()) / 60000;
    if (ageMinutes < 50) return tokenRow.access_token as string;
  }
  try {
    const res = await fetch('https://oauth.zaloapp.com/v4/oa/access_token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', secret_key: ZALO_SECRET_KEY },
      body: new URLSearchParams({ app_id: ZALO_APP_ID, grant_type: 'refresh_token', refresh_token: tokenRow.refresh_token }),
      signal: AbortSignal.timeout(ZALO_TOKEN_TIMEOUT_MS),
    });
    const json = await res.json();
    if (!json.access_token) { console.error('Lỗi làm mới Zalo access token:', json); return null; }
    await admin.from('zalo_oa_tokens').update({
      access_token: json.access_token,
      refresh_token: json.refresh_token || tokenRow.refresh_token,
      updated_at: new Date().toISOString(),
    }).eq('id', 'default');
    return json.access_token as string;
  } catch (e) {
    console.error('Lỗi gọi API làm mới Zalo access token:', e);
    return null;
  }
}

const ZALO_NO_ACCOUNT_MESSAGE = 'Số điện thoại này chưa đăng ký Zalo';
function isZaloNoAccountError(resp: any): boolean {
  if (!resp) return false;
  if (resp.error === -118) return true;
  return /account\s+not\s+exist/i.test(String(resp.message || ''));
}
async function removeCustomerFromZaloLists(customerId: string): Promise<void> {
  try {
    await admin.from('zalo_auto_send_list').delete().eq('customer_id', customerId);
    await admin.from('zalo_customers').delete().eq('customer_id', customerId);
  } catch (e) {
    console.error('Lỗi tự bỏ khách không có Zalo khỏi danh sách OA:', e);
  }
}

const noZaloCustomerIds = new Set<string>();
// Bậc rút gọn / bỏ dấu chấm đã học được, riêng từng mẫu Zalo (mỗi mẫu có loại ô khác nhau), xóa khi bắt đầu mỗi lần chạy.
const zaloLearnedByTemplate: Record<string, Record<string, number>> = {};
function zaloLearnedFor(templateId: string): Record<string, number> {
  return (zaloLearnedByTemplate[templateId] ||= {});
}

async function readAllRows(table: string, columns: string, orderBy: string[], filter?: (query: any) => any): Promise<{ rows: any[]; error: string | null }> {
  const rows: any[] = [];
  for (let from = 0; ;) {
    let query: any = admin.from(table).select(columns);
    if (filter) query = filter(query);
    for (const col of orderBy) query = query.order(col, { ascending: true });
    const { data, error } = await query.range(from, from + READ_PAGE_SIZE - 1);
    if (error) return { rows, error: String(error.message || error) };
    const page: any[] = data || [];
    if (!page.length) return { rows, error: null };
    rows.push(...page);
    from += page.length;
  }
}

async function dayAlreadyDone(now: Date): Promise<boolean> {
  const dayStart = vnDayStart(now);
  const { data, error } = await admin.from('notification_log').select('sent_at')
    .eq('owner_id', 'system').eq('kind', RUN_DONE_KIND).gte('sent_at', dayStart.toISOString())
    .order('sent_at', { ascending: false }).limit(1);
  if (error || !data || !data.length) return false;
  const markedAt = new Date(data[0].sent_at).toISOString();
  const { data: newer, error: newerError } = await admin.from('zalo_auto_send_list').select('id').gt('created_at', markedAt).limit(1);
  if (newerError) return false;
  return !(newer && newer.length);
}

async function acquireRunLock(now: Date): Promise<{ run: boolean; id: string | null }> {
  const { data: mine, error } = await admin.from('notification_log')
    .insert({ owner_id: 'system', kind: RUN_LOCK_KIND, contract_id: null }).select('id').maybeSingle();
  if (error || !mine) {
    console.error('Không đặt được dấu "đang chạy", vẫn chạy tiếp:', error?.message);
    return { run: true, id: null };
  }
  const since = new Date(now.getTime() - RUN_LOCK_TTL_MS).toISOString();
  const { data: first } = await admin.from('notification_log').select('id')
    .eq('owner_id', 'system').eq('kind', RUN_LOCK_KIND).gte('sent_at', since)
    .order('sent_at', { ascending: true }).order('id', { ascending: true }).limit(1);
  if (first && first.length && first[0].id !== mine.id) {
    await admin.from('notification_log').delete().eq('id', mine.id);
    return { run: false, id: null };
  }
  return { run: true, id: mine.id };
}

async function releaseRunLock(id: string | null): Promise<void> {
  if (id) await admin.from('notification_log').delete().eq('id', id);
}

async function runPool<T>(items: T[], limit: number, worker: (item: T) => Promise<void>, shouldStop: () => boolean): Promise<T[]> {
  let next = 0;
  const lanes = Array.from({ length: Math.max(1, Math.min(limit, items.length)) }, async () => {
    while (next < items.length && !shouldStop()) {
      const item = items[next++];
      try { await worker(item); } catch (e) { console.error('Lỗi không mong đợi khi xử lý:', e); }
    }
  });
  await Promise.all(lanes);
  return items.slice(next);
}

async function writeZaloLog(logRow: Record<string, unknown>, who?: 'main' | 'co', whoName?: string): Promise<void> {
  if (who) { logRow.recipient_who = who; logRow.recipient_name = whoName || null; }
  for (let attempt = 0; attempt < 3; attempt++) {
    const { error: logErr } = await admin.from('zalo_send_log').insert(logRow);
    if (!logErr) return;
    const message = String(logErr.message || '');
    if ('template_data' in logRow && /template_data/i.test(message)) delete logRow.template_data;
    else if ('recipient_who' in logRow && /recipient_(who|name)/i.test(message)) { delete logRow.recipient_who; delete logRow.recipient_name; }
    else return;
  }
}

async function sendZaloTemplate(opts: {
  accessToken: string; phone: string; templateId: string; templateData: Record<string, string>;
  contractId: string; customerId: string; kind: string;

  who?: 'main' | 'co'; whoName?: string;

  deferNoAccount?: boolean;
}): Promise<{ ok: boolean; noAccount: boolean; retry: boolean; deferred?: { logRow: Record<string, unknown>; who?: 'main' | 'co'; whoName?: string } }> {
  let status: 'success' | 'error' = 'error';
  let errorMessage = '';
  let noAccount = false;
  let retry = false;
  let sentData: Record<string, string> = opts.templateData;
  try {
    const outcome = await zaloSendFitted(async (data) => {
      sentData = data;
      const res = await fetch('https://business.openapi.zalo.me/message/template', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', access_token: opts.accessToken },
        body: JSON.stringify({
          phone: normalizeZaloPhone(opts.phone),
          template_id: opts.templateId,
          template_data: data,
          tracking_id: `qtd-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        }),
        signal: AbortSignal.timeout(ZALO_FETCH_TIMEOUT_MS),
      });
      return await res.json();
    }, opts.templateData, zaloLearnedFor(opts.templateId), isZaloNoAccountError, zaloDottedKeys(opts.kind));
    if (outcome.ok) status = 'success';
    else if (outcome.noAccount) { errorMessage = ZALO_NO_ACCOUNT_MESSAGE; noAccount = true; console.error('SĐT không có Zalo:', outcome.resp); }
    else { errorMessage = outcome.resp?.message || JSON.stringify(outcome.resp); console.error('Lỗi gửi tin Zalo:', outcome.resp); }
  } catch (e: any) {
    if (e?.name === 'TimeoutError' || e?.name === 'AbortError') {
      errorMessage = `Zalo không phản hồi sau ${ZALO_FETCH_TIMEOUT_MS / 1000} giây — tin có thể chưa gửi được`;
    } else {
      retry = true;
      errorMessage = `${NETWORK_ERROR_PREFIX}: ${String(e?.message || e)}`;
    }
    console.error('Lỗi gọi API gửi tin Zalo:', e);
  }
  if (noAccount && !opts.deferNoAccount) { noZaloCustomerIds.add(opts.customerId); await removeCustomerFromZaloLists(opts.customerId); }
  const logRow: Record<string, unknown> = {
    contract_id: opts.contractId, customer_id: opts.customerId, kind: opts.kind, template_id: opts.templateId,
    phone: opts.phone, status, error_message: errorMessage || null, triggered_by: 'auto', template_data: sentData,
  };
  if (retry) return { ok: false, noAccount: false, retry: true, deferred: { logRow, who: opts.who, whoName: opts.whoName } };
  await writeZaloLog(logRow, opts.who, opts.whoName);
  return { ok: status === 'success', noAccount, retry: false };
}

type ZaloCustomer = { name: string; phone: string; co_people?: unknown };
type ZaloRecipient = { who: 'main' | 'co'; phone: string };
function normPersonName(name: unknown): string {
  return String(name ?? '').normalize('NFC').replace(/\s+/g, ' ').trim().toLowerCase();
}
function samePerson(a: unknown, b: unknown): boolean {
  const x = normPersonName(a);
  return !!x && x === normPersonName(b);
}
function samePhone(a: unknown, b: unknown): boolean {
  const n = (v: unknown) => String(v ?? '').replace(/[^\d]/g, '').replace(/^84/, '0');
  return !!n(a) && n(a) === n(b);
}

function heirOfRow(ct: any, customerName: unknown): string {
  const n = String(ct?.heir_name ?? '').replace(/\s+/g, ' ').trim();
  return !n || samePerson(n, customerName) ? '' : n;
}

function coPhoneOfPeople(people: unknown, name: unknown): string {
  const p = (Array.isArray(people) ? people : []).find((x: any) => samePerson(x?.name, name));
  return p ? String((p as any).phone ?? '').trim() : '';
}

function contractRecipients(ct: any, customer: ZaloCustomer | undefined): ZaloRecipient[] {
  if (ct?.oa_enabled === false) return [];
  const main = String(customer?.phone ?? '').trim();
  const coName = heirOfRow(ct, customer?.name);
  const coPhone = coName ? coPhoneOfPeople(customer?.co_people, coName) : '';
  const ticked = ct?.oa_to_co === true && !!coName && samePerson(ct?.oa_co_key, coName);
  const toCo = !!coName && !!coPhone && !samePhone(coPhone, main) && (ticked || !main);
  const toMain = ct?.oa_to_main !== false || !toCo;
  const out: ZaloRecipient[] = [];
  if (toMain && main) out.push({ who: 'main', phone: main });
  if (toCo) out.push({ who: 'co', phone: coPhone });
  return out;
}

function planNoZaloUntick(cust: any, cts: any[], contractId: string, noAccountWho: Array<'main' | 'co'>): { patches: Map<string, Record<string, unknown>>; hasLeft: boolean } {
  const coPerson = heirOfRow(cts.find((c) => c.id === contractId), cust?.name);
  const patches = new Map<string, Record<string, unknown>>();
  for (const ct of cts) {
    const p: Record<string, unknown> = {};
    if (noAccountWho.includes('main')) p.oa_to_main = false;
    if (noAccountWho.includes('co') && coPerson && samePerson(heirOfRow(ct, cust?.name), coPerson)) { p.oa_to_co = false; p.oa_co_key = null; }
    if (Object.keys(p).length) patches.set(ct.id, p);
  }

  const coDead = noAccountWho.includes('co') ? coPerson : '';
  const main = String(cust?.phone ?? '').trim();
  const hasLeft = cts.some((ct) => {
    const a = { ...ct, ...(patches.get(ct.id) || {}) };
    if (a.oa_enabled === false) return false;
    const coName = heirOfRow(a, cust?.name);
    const coPhone = coName ? coPhoneOfPeople(cust?.co_people, coName) : '';
    const ticked = a.oa_to_co === true && !!coName && samePerson(a.oa_co_key, coName);
    const dead = !!coDead && samePerson(coName, coDead);
    const toCo = !!coName && !!coPhone && !samePhone(coPhone, main) && !dead && (ticked || !main);
    return toCo || (a.oa_to_main !== false && !!main);
  });
  return { patches, hasLeft };
}

async function sendZaloToCustomer(opts: {
  accessToken: string; customer: ZaloCustomer; contract: any; contractsOfCustomer: any[]; templateId: string; templateData: Record<string, string>;
  contractId: string; customerId: string; kind: string; finalChance: boolean;
}): Promise<{ ok: boolean; retry: boolean }> {
  const recipients = contractRecipients(opts.contract, opts.customer);
  if (!recipients.length) return { ok: false, retry: false };
  const results = await Promise.all(recipients.map((r) => sendZaloTemplate({
    accessToken: opts.accessToken, phone: r.phone, templateId: opts.templateId, templateData: opts.templateData,
    contractId: opts.contractId, customerId: opts.customerId, kind: opts.kind, deferNoAccount: true,
    who: r.who, whoName: r.who === 'co' ? heirOfRow(opts.contract, opts.customer.name) : String(opts.customer.name || ''),
  })));
  const noWho = recipients.filter((_, i) => results[i].noAccount).map((r) => r.who);
  if (noWho.length) {
    try {
      const cts = opts.contractsOfCustomer.filter((c) => Number(c.balance) > 0);
      const { patches, hasLeft } = planNoZaloUntick(opts.customer, cts, opts.contractId, noWho);
      if (!hasLeft) {

        noZaloCustomerIds.add(opts.customerId);
        await removeCustomerFromZaloLists(opts.customerId);
        const reset = { oa_to_main: true, oa_to_co: false, oa_co_key: null };
        await admin.from('contracts').update(reset).eq('customer_id', opts.customerId);
        for (const ct of opts.contractsOfCustomer) Object.assign(ct, reset);
      } else {
        for (const [id, p] of patches) {
          await admin.from('contracts').update(p).eq('id', id);
          const ct = opts.contractsOfCustomer.find((c) => c.id === id);
          if (ct) Object.assign(ct, p);
        }
      }
    } catch (e) {
      console.error('Lỗi tự bỏ tick gửi OA người không có Zalo:', e);
    }
  }
  const waiting = results.filter((r) => r.retry);
  const hasRealRow = results.some((r) => !r.retry);
  if (waiting.length && (hasRealRow || opts.finalChance)) {
    for (const r of waiting) if (r.deferred) await writeZaloLog(r.deferred.logRow, r.deferred.who, r.deferred.whoName);
  }
  return { ok: results.some((r) => r.ok), retry: waiting.length > 0 && !hasRealRow && !opts.finalChance };
}

function formatVNDZaloTemplate(n: number): string {
  return String(Math.round(n));
}

// <zalo-core>
const ZALO_DEFAULT_NEAR_DAYS = 15;
const ZALO_DEFAULT_HDTD_MAX = 30;
const ZALO_PERIOD_MAX = 100;
const ZALO_PERIOD_MAX_INTEREST = 200;
const ZALO_OVERDUE_FACTOR = 1.5;

function zaloText(value: unknown): string {
  return String(value == null ? '' : value).replace(/\s+/g, ' ').trim();
}

function zaloNumberKey(value: unknown): string {
  return zaloText(value).replace(/\s/g, '').toLowerCase();
}

function zaloContractNumber(code: unknown, agreementCode: unknown, maxLen: number): string {
  const main = zaloText(code);
  const agreement = zaloText(agreementCode);
  if (!agreement || zaloNumberKey(agreement) === zaloNumberKey(main)) return main;
  const text = `${main} (khế ước số ${agreement})`;
  return text.length <= maxLen ? text : main;
}

// Ô Lãi suất và cách tính trong ô Kỳ tính lãi ghi theo tháng: lãi năm × 30 ÷ 365, làm tròn 2 số lẻ (10.34%/năm → 0.85%/tháng), docs 10.190–10.192.
function zaloMonthlyRate(rate: unknown): string {
  const n = Number(rate);
  if (!Number.isFinite(n)) return String(rate ?? '');
  return (Math.round((n * 30 / 365) * 100 + 1e-9) / 100).toFixed(2);
}

function zaloViDate(iso: string): string {
  return `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`;
}

function zaloAddDays(iso: string, days: number): string {
  const time = Date.parse(`${iso}T00:00:00Z`);
  return Number.isFinite(time) ? new Date(time + days * 86400000).toISOString().slice(0, 10) : '';
}

// Đổi lãi trong kỳ: ghi các mức theo thứ tự, mức mới kèm "(từ ngày …)" là ngày đầu tiên áp mức đó (hôm sau mốc điều chỉnh).
function zaloRateText(segments: { days: number; rate: number }[], rateNow: unknown, paidUntilIso = ''): string {
  if (!segments.length) return `${zaloMonthlyRate(rateNow)}%/tháng`;
  const steps: { rate: string; before: number }[] = [];
  let before = 0;
  for (const s of segments) {
    const rate = zaloMonthlyRate(s.rate);
    if (!steps.length || steps[steps.length - 1].rate !== rate) steps.push({ rate, before });
    before += s.days;
  }
  return steps.map((step, i) => {
    const from = i > 0 && /^\d{4}-\d{2}-\d{2}$/.test(paidUntilIso) ? zaloAddDays(paidUntilIso, step.before + 1) : '';
    return `${step.rate}%${i === steps.length - 1 ? '/tháng' : ''}${from ? ` (từ ${zaloViDate(from)})` : ''}`;
  }).join(' → ');
}

function zaloPeriodText(paidUntilIso: string, asOfIso: string, segments: { days: number; rate: number }[], max = ZALO_PERIOD_MAX): string {
  const days = segments.reduce((sum, s) => sum + s.days, 0);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(paidUntilIso) || !/^\d{4}-\d{2}-\d{2}$/.test(asOfIso)) return `${days} ngày`;
  const base = `${zaloViDate(paidUntilIso)} – ${zaloViDate(asOfIso)} (${days} ngày)`;
  if (segments.length < 2) return base;
  const text = `${base}: ${segments.map((s) => `${s.days} ngày × ${zaloMonthlyRate(s.rate)}%`).join(' + ')}`; // lãi tháng như ô Lãi suất (docs mục 10.191)
  return text.length <= max ? text : base;
}

function zaloPickTemplate(daysLeft: number, org: any): { kind: string; logKind: string; templateId: string | null; label: string; due: boolean; lateInterest: boolean } {
  const near = Number(org?.zalo_near_due_days) > 0 ? Number(org.zalo_near_due_days) : ZALO_DEFAULT_NEAR_DAYS;
  const own = (key: string): string => zaloText(org?.[key]);
  const lateInterest = !!own('zalo_template_overdue_id');
  if (!(daysLeft <= near)) {
    return { kind: 'lai_hang_thang', logKind: 'lai_hang_thang', templateId: own('zalo_template_interest_id') || null, label: 'Báo lãi', due: false, lateInterest };
  }
  const over = daysLeft < 0;
  const kind = over ? 'qua_han' : 'gan_den_han';
  const specific = own(over ? 'zalo_template_overdue_id' : 'zalo_template_near_due_id');
  const legacy = own('zalo_template_due_id');
  return { kind, logKind: !specific && legacy ? 'den_han' : kind, templateId: specific || legacy || null, label: over ? 'Quá hạn' : 'Gần đến hạn', due: true, lateInterest };
}

type ZaloNote = { amount: number };

// Ghi chú "Thu gốc hàng tháng" đã tích "Gửi Zalo OA kèm số gốc cần thu" (docs mục 10.158).
// notes: các dòng customer_notes (status, kind, amount, remind_on, zalo_oa) của đúng hợp đồng.
// Trả về số gốc cần thu (không quá dư nợ gốc còn lại) của ghi chú đang mở, kiểu Hàng tháng, đã tích;
// nhiều ghi chú thì lấy ghi chú có ngày nhắc sớm nhất (cùng ngày thì số lớn hơn); null nếu không có.
function zaloNotePick(notes: any[] | null | undefined, balance: unknown): ZaloNote | null {
  const bal = Math.max(0, Number(balance) || 0);
  if (!(bal > 0)) return null;
  let best: { amount: number; due: string } | null = null;
  for (const n of notes || []) {
    if (!n || n.status !== 'open' || n.kind !== 'monthly' || n.zalo_oa !== true) continue;
    const amount = Number(n.amount);
    if (!(amount > 0)) continue;
    const pick = { amount: Math.min(amount, bal), due: String(n.remind_on || '9999-12-31').slice(0, 10) };
    if (!best || pick.due < best.due || (pick.due === best.due && pick.amount > best.amount)) best = pick;
  }
  return best ? { amount: best.amount } : null;
}

// Chọn mẫu Zalo như zaloPickTemplate. Hợp đồng còn xa hạn (đang là mẫu Báo lãi) mà có ghi chú thu gốc hàng tháng đã tích thì "báo lãi và gốc hàng tháng":
// dùng mẫu Gần đến hạn với Gốc phải trả theo ghi chú (chưa có ID mẫu Gần đến hạn thì giữ mẫu Báo lãi).
// Hợp đồng gần đến hạn / quá hạn: giữ như cũ (mẫu Gần đến hạn / Quá hạn, tính trên toàn bộ dư nợ), ghi chú không còn dùng.
function zaloPickWithNote(daysLeft: number, org: any, notes: any[] | null | undefined, balance: unknown): { kind: string; logKind: string; templateId: string | null; label: string; due: boolean; lateInterest: boolean; note: ZaloNote | null } {
  const base = zaloPickTemplate(daysLeft, org);
  if (base.kind !== 'lai_hang_thang') return { ...base, note: null };
  const note = zaloNotePick(notes, balance);
  if (!note) return { ...base, note: null };
  const specific = zaloText(org?.zalo_template_near_due_id);
  const legacy = zaloText(org?.zalo_template_due_id);
  const templateId = specific || legacy;
  if (!templateId) return { ...base, note: null };
  return { kind: 'gan_den_han', logKind: !specific && legacy ? 'den_han' : 'gan_den_han', templateId, label: 'Gần đến hạn', due: true, lateInterest: base.lateInterest, note };
}

// Lời ở ô nội dung chuyển khoản: thu gốc theo ghi chú hoặc trả một kỳ gốc của hợp đồng phân kỳ (partial: số gốc nhỏ hơn dư nợ) không phải tất toán.
function zaloPayVerb(picked: { due: boolean; note?: unknown; partial?: boolean }): string {
  return picked.note || picked.partial ? 'TRA GOC VA LAI' : picked.due ? 'TAT TOAN' : 'TRA LAI';
}

function zaloOverdueRate(rate: unknown): number {
  return Number((Number(rate) * ZALO_OVERDUE_FACTOR).toFixed(6));
}

function zaloInterestParts(input: { balance: unknown; goc: unknown; segments: { days: number; rate: number }[]; overdueDays: number; lateRate?: number }) {
  const total = input.segments.reduce((sum, s) => sum + s.days, 0);
  let left = Math.min(Math.max(0, Math.round(Number(input.overdueDays) || 0)), total);
  const inTerm: { days: number; rate: number }[] = [];
  const late: { days: number; rate: number }[] = [];
  for (let i = input.segments.length - 1; i >= 0; i--) {
    const s = input.segments[i];
    const take = Math.min(left, s.days);
    left -= take;
    if (take > 0) late.unshift({ days: take, rate: s.rate });
    if (s.days > take) inTerm.unshift({ days: s.days - take, rate: s.rate });
  }
  const balance = Math.max(0, Number(input.balance) || 0);
  const goc = Math.min(Math.max(0, Number(input.goc) || 0), balance);
  const lateRate = Number(input.lateRate) > 0 ? Number(input.lateRate) : 0;
  const lateHigh = late.map((s) => ({ days: s.days, rate: lateRate || zaloOverdueRate(s.rate) }));
  const inTermInterest = rateInterest(balance, inTerm) + rateInterest(balance - goc, late);
  const overdueInterest = rateInterest(goc, lateHigh);
  return { inTermInterest, overdueInterest, interest: inTermInterest + overdueInterest, segments: [...inTerm, ...lateHigh] };
}

function zaloExtraData(input: {
  code: unknown; agreementCode: unknown; paidUntilIso: string; asOfIso: string;
  parts: { inTermInterest: number; overdueInterest: number; segments: { days: number; rate: number }[] };
  rateNow: unknown; due: boolean; daysLeft: number; hdtdMax: unknown;
}): Record<string, string> {
  const max = Number(input.hdtdMax) > 0 ? Number(input.hdtdMax) : ZALO_DEFAULT_HDTD_MAX;
  const data: Record<string, string> = {
    SO_HDTD: zaloContractNumber(input.code, input.agreementCode, max),
    SO_KHE_UOC: zaloText(input.agreementCode) || zaloText(input.code),
    LAI_SUAT: zaloRateText(input.parts.segments, input.rateNow, input.paidUntilIso),
    // Ô của mẫu đến hạn / quá hạn chỉ chứa khoảng 30 ký tự: gửi sẵn dạng ngắn để Zalo khỏi từ chối.
    KY_TINH_LAI: input.due ? zaloFitValue('KY_TINH_LAI', zaloPeriodText(input.paidUntilIso, input.asOfIso, input.parts.segments), 2)
      : zaloPeriodText(input.paidUntilIso, input.asOfIso, input.parts.segments, ZALO_PERIOD_MAX_INTEREST),
    LAI_TRONG_HAN: String(Math.round(input.parts.inTermInterest)),
    LAI_QUA_HAN: String(Math.round(input.parts.overdueInterest)),
  };
  if (input.due) data.SO_NGAY = `${Math.abs(Math.round(input.daysLeft))} ngày`;
  return data;
}

const ZALO_SHRINK_TRIES = 6;

const ZALO_SHRINK_STEPS: Record<string, ((value: string) => string)[]> = {
  KY_TINH_LAI: [
    (v) => { const i = v.indexOf(': '); return i > 0 ? v.slice(0, i) : v; },
    (v) => v.replace(/^(\d{2}\/\d{2}\/)\d{2}(\d{2}) – (\d{2}\/\d{2}\/)\d{2}(\d{2}) /, '$1$2 – $3$4 '),
    (v) => { const m = /\((\d+ ngày)\)$/.exec(v); return m ? m[1] : v; },
  ],
  SO_HDTD: [
    (v) => { const i = v.indexOf(' (khế ước số'); return i > 0 ? v.slice(0, i) : v; },
  ],
  LAI_SUAT: [
    (v) => v.replace(/ \(từ \d{2}\/\d{2}\/\d{4}\)/g, ''),
    (v) => { const i = v.lastIndexOf('→'); return i >= 0 ? v.slice(i + 1).trim() : v; },
  ],
};

function zaloFitValue(name: string, value: unknown, level: number): string {
  const steps = ZALO_SHRINK_STEPS[name] || [];
  let out = String(value ?? '');
  for (let i = 0; i < level && i < steps.length; i++) out = steps[i](out);
  return out;
}

// Ô số dư nợ gốc gửi sẵn dạng 3.000.000: ô loại chữ của Zalo hiện đúng như gửi. Ô loại số/tiền của Zalo tự chấm nghìn và chỉ nhận chữ số
// nên sẽ từ chối: khi đó gửi lại chữ số thuần (bậc 1) và nhớ bậc đó cho mẫu này, nhưng chỉ nhớ khi gửi lại được.
const ZALO_DOTTED_KEYS = ['SO_DU'];
// Mẫu Báo lãi mới dùng ô số nên chưa mẫu nào gửi sẵn dạng 3.000.000 (mọi mẫu gửi chữ số thuần); muốn bật lại thì thêm tên mẫu vào danh sách này.
const ZALO_DOTTED_KINDS: string[] = [];
const ZALO_NOT_FORMAT = /token|expire|quota|rate.?limit|too\s+many|balance|insufficient|permission|unauthori[sz]ed|forbidden|not\s+approved|blocked|refus|consent|interact|follow/i;

function zaloDotted(value: string): string {
  return /^\d{4,}$/.test(value) ? value.replace(/\B(?=(\d{3})+(?!\d))/g, '.') : value;
}

function zaloDottedKeys(kind: string): string[] {
  return ZALO_DOTTED_KINDS.includes(kind) ? ZALO_DOTTED_KEYS : [];
}

function zaloFitData(data: Record<string, string>, levels: Record<string, number>, dotted: string[] = []): Record<string, string> {
  const out: Record<string, string> = { ...data };
  for (const name of Object.keys(levels)) if (typeof out[name] === 'string') out[name] = zaloFitValue(name, out[name], levels[name]);
  for (const name of dotted) if (typeof out[name] === 'string' && !levels[name]) out[name] = zaloDotted(out[name]);
  return out;
}

function zaloShrinkNext(data: Record<string, string>, levels: Record<string, number>, message: unknown): Record<string, number> | null {
  const text = String(message ?? '');
  if (!/max(imum)?\s*length|too\s+long/i.test(text)) return null;
  for (const name of Object.keys(ZALO_SHRINK_STEPS)) {
    if (!text.includes(name) || typeof data[name] !== 'string') continue;
    const have = levels[name] || 0;
    const now = zaloFitValue(name, data[name], have);
    for (let next = have + 1; next <= ZALO_SHRINK_STEPS[name].length; next++) {
      if (zaloFitValue(name, data[name], next) !== now) return { ...levels, [name]: next };
    }
  }
  return null;
}

// Zalo từ chối mà chưa rút gọn được ô nào: thử gửi lại số dư nợ gốc dạng chữ số thuần. Bỏ qua khi Zalo chỉ kêu ô KHÁC quá dài hoặc lỗi rõ ràng không phải do định dạng (token, hạn mức, quyền...).
function zaloPlainNext(data: Record<string, string>, levels: Record<string, number>, message: unknown, dotted: string[] = []): Record<string, number> | null {
  const text = String(message ?? '');
  const length = /max(imum)?\s*length|too\s+long/i.test(text);
  for (const name of dotted) {
    if (typeof data[name] !== 'string' || levels[name] || zaloDotted(data[name]) === data[name]) continue;
    if (!text.includes(name) && (length || ZALO_NOT_FORMAT.test(text))) continue;
    return { [name]: 1 };
  }
  return null;
}

// Gửi một tin tới Zalo và tự xử lý khi Zalo từ chối: rút gọn ô quá dài (chắc chắn, nhớ ngay) hoặc bỏ dấu chấm số dư gốc (chỉ nhớ khi gửi lại được).
// `learned` là bộ nhớ các bậc đã học của MỘT mẫu trong một lần chạy. `post` gửi dữ liệu đã chỉnh và trả về JSON của Zalo; lỗi mạng cứ để nó ném ra.
async function zaloSendFitted(
  post: (data: Record<string, string>) => Promise<any>,
  templateData: Record<string, string>,
  learned: Record<string, number>,
  isNoAccount: (resp: any) => boolean,
  dotted: string[] = [],
): Promise<{ ok: boolean; noAccount: boolean; resp: any }> {
  let tentative: Record<string, number> = {};
  let levels: Record<string, number> = { ...learned };
  let data = zaloFitData(templateData, levels, dotted);
  for (let tries = 0; ; tries++) {
    const resp = await post(data);
    if (resp && resp.error === 0) {
      for (const [name, level] of Object.entries(tentative)) learned[name] = Math.max(learned[name] || 0, level);
      return { ok: true, noAccount: false, resp };
    }
    if (isNoAccount(resp)) return { ok: false, noAccount: true, resp };
    const room = tries < ZALO_SHRINK_TRIES;
    const shrunk = room ? zaloShrinkNext(templateData, levels, resp && resp.message) : null;
    if (shrunk) {
      for (const [name, level] of Object.entries(shrunk)) if (level !== (levels[name] || 0)) learned[name] = Math.max(learned[name] || 0, level);
      console.error('Zalo báo ô vượt độ dài, rút gọn rồi gửi lại:', resp && resp.message);
    } else {
      const plain = room ? zaloPlainNext(templateData, levels, resp && resp.message, dotted) : null;
      if (!plain) return { ok: false, noAccount: false, resp };
      tentative = { ...tentative, ...plain };
      console.error('Zalo từ chối, thử gửi lại số dư nợ gốc dạng chữ số thuần:', resp && resp.message);
    }
    levels = { ...learned, ...tentative };
    data = zaloFitData(templateData, levels, dotted);
  }
}
// </zalo-core>

function zaloDaysToDue(contract: any, asOf: Date): number {
  const main = daysBetween(asOf, new Date(contract.due_date));
  const inst = nextInstallmentInfo(contract, asOf);
  return inst ? Math.min(main, inst.next.daysLeft) : main;
}

// Lãi đến nay gồm cả lãi quá hạn (150% lãi suất từ ngày sau ngày đến hạn, chỉ trên gốc của kỳ quá hạn): cùng cách tính với màn hình ứng dụng và tin Zalo.
// Chưa quá hạn thì giữ nguyên accruedInterest. Báo cáo dự thu (interestReceivable) vẫn dùng accruedInterest, chỉ tính lãi trong hạn.
function accruedInterestDue(contract: any, asOf: Date): number {
  if (effectiveStatus(contract, asOf) === 'da_tat_toan') return 0;
  const daysLeft = zaloDaysToDue(contract, asOf);
  if (!(daysLeft < 0)) return accruedInterest(contract, asOf);
  const inst = nextInstallmentInfo(contract, asOf);
  return zaloInterestParts({
    balance: contract.balance,
    goc: inst ? inst.next.dueAmount : Number(contract.balance),
    segments: rateSegments(rateView(contract), rateCfg, rateIso(asOf)),
    overdueDays: -daysLeft,
    lateRate: rateLateFileRate(rateView(contract), rateCfg, rateIso(asOf)),
  }).interest;
}

// notes: ghi chú "Thu gốc hàng tháng" đã tích gửi Zalo OA kèm gốc của hợp đồng (docs mục 10.158). Hợp đồng còn xa hạn thì thay mẫu Báo lãi
// bằng mẫu Gần đến hạn với gốc theo ghi chú: ngày đến hạn là ngày báo lãi (hôm nay), thời gian còn lại 0.
function pickZaloTemplate(ct: any, now: Date, orgRow: any, notes?: any[]) {
  const daysLeft = zaloDaysToDue(ct, now);
  const picked = zaloPickWithNote(daysLeft, orgRow, notes, ct.balance);
  return { ...picked, daysLeft: picked.note ? 0 : daysLeft };
}

function buildZaloTemplateData(ct: any, customer: { name: string; phone: string }, now: Date, picked: { due: boolean; daysLeft: number; lateInterest: boolean; note?: { amount: number } | null }, hdtdMax: unknown): Record<string, string> {
  const inst = picked.due && !picked.note ? nextInstallmentInfo(ct, now) : null;
  const goc = picked.note ? picked.note.amount : picked.due ? (inst ? inst.next.dueAmount : Number(ct.balance)) : 0;
  const view = rateView(ct);
  const asOfIso = rateIso(now);
  const lateRate = rateLateFileRate(view, rateCfg, asOfIso);
  const parts = zaloInterestParts({ balance: ct.balance, goc, segments: rateSegments(view, rateCfg, asOfIso), overdueDays: (picked.lateInterest || lateRate > 0) && !picked.note ? -picked.daysLeft : 0, lateRate });
  const interest = parts.interest;
  const total = goc + interest;
  const dueDate = picked.note ? toLocalISODate(now) : inst ? inst.next.dueDate : ct.due_date;
  const nameNoDiacritics = stripDiacriticsUpper(customer.name || '');
  return {
    TEN_KHACH_HANG: customer.name || '',
    SO_DU: formatVNDZaloTemplate(ct.balance),
    GOC_PHAI_TRA: formatVNDZaloTemplate(goc),
    LAI_PHAI_TRA: formatVNDZaloTemplate(interest),
    SO_TIEN_CHUYEN_KHOAN: formatVNDZaloTemplate(total),
    NGAY_KE_HOACH: formatDateVN(toLocalISODate(now)),
    NOI_DUNG_CHUYEN_KHOAN: stripDiacriticsUpper(`${zaloPayVerb({ ...picked, partial: !!inst && goc < Number(ct.balance) })} HDTD ${ct.code} ${nameNoDiacritics}`),
    NGAY_DAO_HAN: formatDateVN(dueDate),
    ...zaloExtraData({
      code: ct.code, agreementCode: ct.agreement_code, paidUntilIso: rateIso(rateBonusDays(view) ? ct.disbursed_date : (ct.interest_paid_until || ct.disbursed_date)), asOfIso,
      parts, rateNow: rateAfter(view, rateCfg, asOfIso), due: picked.due, daysLeft: picked.daysLeft, hdtdMax,
    }),
  };
}

type RunOutcome = { status: number; body: Record<string, unknown> };

async function runReminders(purpose: string, force: boolean): Promise<RunOutcome> {
  const now = new Date();
  if (purpose === 'monthly-close') return runPass(purpose, now, false);
  const minutes = ((now.getUTCHours() + 7) % 24) * 60 + now.getUTCMinutes();
  if (!force && (minutes < SEND_WINDOW_FROM_MIN_VN || minutes > SEND_WINDOW_TO_MIN_VN)) {
    return { status: 200, body: { ok: true, boQua: 'ngoài khung 8h00–8h15' } };
  }
  if (!force && await dayAlreadyDone(now)) return { status: 200, body: { ok: true, daXong: true } };
  const lock = await acquireRunLock(now);
  if (!lock.run) return { status: 200, body: { ok: true, boQua: 'đang có lượt khác chạy' } };
  try {
    return await runPass(purpose, now, force || minutes >= SEND_WINDOW_TO_MIN_VN - 1);
  } finally {
    await releaseRunLock(lock.id);
  }
}

async function runPass(purpose: string, now: Date, finalChance: boolean): Promise<RunOutcome> {
  const today = vnToday(now);
  noZaloCustomerIds.clear();
  for (const id of Object.keys(zaloLearnedByTemplate)) delete zaloLearnedByTemplate[id];
  rateCfg = await loadRateConfig();

  const startedAt = Date.now();
  const result = { laiHangThang: 0, ganDenHanQuaHan: 0, zaloBaoLai: 0, loiHeThong: 0, chuaXuLy: 0, canThuLai: 0 };
  const warnings: string[] = [];

  const { data: orgRow } = await admin.from('orgs').select('*').limit(1).maybeSingle();
  const pushTpl = (orgRow?.push_templates as typeof DEFAULT_PUSH_TEMPLATES | null) || DEFAULT_PUSH_TEMPLATES;
  const shortName = orgRow?.short_name || 'Quỹ tín dụng';
  const NOTI_TITLE = renderNotificationTemplate(pushTpl.title, { Ten_quy: shortName });

  const contractsRead = await readAllRows('contracts', '*', ['id']);
  if (contractsRead.error) return { status: 500, body: { ok: false, reason: contractsRead.error } };
  const contracts = contractsRead.rows;

  let customersRead = await readAllRows('customers', 'id, name, phone, co_people', ['id']);
  if (customersRead.error) customersRead = await readAllRows('customers', 'id, name, phone', ['id']);
  if (customersRead.error) return { status: 500, body: { ok: false, reason: customersRead.error } };
  const customerMap = new Map<string, ZaloCustomer>(
    customersRead.rows.map((c: any) => [c.id, { name: c.name, phone: c.phone, co_people: c.co_people ?? null }])
  );

  const contractsByCustomer = new Map<string, any[]>();
  for (const c of contracts) {
    const list = contractsByCustomer.get(c.customer_id);
    if (list) list.push(c); else contractsByCustomer.set(c.customer_id, [c]);
  }

  const zaloWanted = purpose !== 'monthly-close' && !!(orgRow?.zalo_template_interest_id || orgRow?.zalo_template_due_id || orgRow?.zalo_template_near_due_id || orgRow?.zalo_template_overdue_id);
  const zaloAccessToken = zaloWanted ? await getZaloAccessToken() : null;
  const zaloTokenFailed = zaloWanted && !zaloAccessToken;
  if (zaloTokenFailed) warnings.push('Không lấy được mã truy cập Zalo OA');

  let autoRead = await readAllRows('zalo_auto_send_list', 'contract_id, kind, custom_day, interval_months', ['created_at', 'id']);
  if (autoRead.error) autoRead = await readAllRows('zalo_auto_send_list', 'contract_id, kind, custom_day, interval_months', ['id']);
  if (autoRead.error) {
    console.error('Không đọc được danh sách gửi tự động Zalo:', autoRead.error);
    warnings.push('Không đọc được danh sách gửi tự động Zalo');
    result.canThuLai++;
  }
  const autoSendMap = new Map<string, { kind: string; customDay: number | null; intervalMonths: number }>(
    autoRead.rows.map((r: any) => [r.contract_id, { kind: r.kind, customDay: r.custom_day, intervalMonths: r.interval_months || 1 }])
  );

  // Ghi chú "Thu gốc hàng tháng" đã tích gửi Zalo OA kèm gốc (docs mục 10.158). Chưa chạy SQL hoặc lỗi đọc thì bỏ qua, tin vẫn gửi như cũ.
  const notesByContract = new Map<string, any[]>();
  if (zaloWanted) {
    const notesRead = await readAllRows('customer_notes', 'contract_id, kind, amount, remind_on, status, zalo_oa', ['id'], (q) => q.eq('status', 'open').eq('zalo_oa', true));
    if (notesRead.error) console.error('Không đọc được ghi chú thu gốc gửi Zalo (bỏ qua):', notesRead.error);
    else for (const n of notesRead.rows) {
      if (!n.contract_id) continue;
      const list = notesByContract.get(n.contract_id);
      if (list) list.push(n); else notesByContract.set(n.contract_id, [n]);
    }
  }

  async function shouldSend(contractId: string, kind: string): Promise<boolean> {
    const { data, error } = await admin.from('notification_log').select('sent_at')
      .eq('contract_id', contractId).eq('kind', kind)
      .order('sent_at', { ascending: false }).limit(1);
    if (error) throw new RetryLater(`Không đọc được nhật ký thông báo: ${error.message}`);
    if (!data || !data.length) return true;
    return daysBetween(vnToday(new Date(data[0].sent_at)), today) >= 1;
  }

  async function attemptedAutoZaloToday(contractId: string): Promise<boolean> {
    const dayStart = vnDayStart(now);
    const { data, error } = await admin.from('zalo_send_log').select('error_message')
      .eq('contract_id', contractId).eq('triggered_by', 'auto').gte('sent_at', dayStart.toISOString()).limit(20);
    if (error) throw new RetryLater(`Không kiểm tra được lịch sử gửi tự động hôm nay: ${error.message}`);
    const messages: string[] = (data || []).map((r: any) => String(r.error_message || ''));
    return messages.some((m) => !m.startsWith(ZALO_UNAVAILABLE_MESSAGE) && !m.startsWith(NETWORK_ERROR_PREFIX));
  }

  async function shouldSendAutoZalo(contractId: string, kind: string): Promise<boolean> {
    if (!await shouldSend(contractId, kind)) return false;
    if (await attemptedAutoZaloToday(contractId)) return false;
    const { data, error } = await admin.from('zalo_send_log').select('sent_at')
      .eq('contract_id', contractId).eq('triggered_by', 'manual').eq('status', 'success')
      .order('sent_at', { ascending: false }).limit(1).maybeSingle();
    if (error) throw new RetryLater(`Không kiểm tra được lịch sử gửi tay Zalo OA: ${error.message}`);
    return !data?.sent_at || now.getTime() - new Date(data.sent_at).getTime() >= 5 * 24 * 60 * 60 * 1000;
  }
  async function logSent(customerId: string, contractId: string, kind: string) {
    await admin.from('notification_log').insert({ owner_id: customerId, contract_id: contractId, kind, sent_at: now.toISOString() });
  }

  async function logZaloNote(ct: any, customer: ZaloCustomer, templateId: string | null, kind: string, message: string): Promise<void> {
    const dayStart = vnDayStart(now);
    const { data: written } = await admin.from('zalo_send_log').select('id')
      .eq('contract_id', ct.id).eq('triggered_by', 'auto').eq('error_message', message)
      .gte('sent_at', dayStart.toISOString()).limit(1);
    if (written && written.length) return;
    for (const r of contractRecipients(ct, customer)) {
      await writeZaloLog({
        contract_id: ct.id, customer_id: ct.customer_id, kind, template_id: templateId,
        phone: r.phone, status: 'error', error_message: message, triggered_by: 'auto',
      }, r.who, r.who === 'co' ? heirOfRow(ct, customer.name) : String(customer.name || ''));
    }
  }

  async function autoZalo(ct: any, logKind: string): Promise<void> {
    const customer = customerMap.get(ct.customer_id);
    if (!customer || !contractRecipients(ct, customer).length || noZaloCustomerIds.has(ct.customer_id)) return;
    if (!await shouldSendAutoZalo(ct.id, logKind)) return;
    const picked = pickZaloTemplate(ct, today, orgRow, notesByContract.get(ct.id));
    const kind = picked.logKind;
    if (!picked.templateId) {
      await logZaloNote(ct, customer, null, kind, `Chưa chọn mẫu tin Zalo "${picked.label}" trong Cài đặt nên chưa gửi được`);
      return;
    }
    if (!zaloAccessToken) {
      if (zaloTokenFailed) {
        if (finalChance) await logZaloNote(ct, customer, picked.templateId, kind, ZALO_UNAVAILABLE_MESSAGE);
        else result.canThuLai++;
      }
      return;
    }
    const sent = await sendZaloToCustomer({
      accessToken: zaloAccessToken, customer, contract: ct, contractsOfCustomer: contractsByCustomer.get(ct.customer_id) || [ct], templateId: picked.templateId,
      templateData: buildZaloTemplateData(ct, customer, today, picked, orgRow?.zalo_hdtd_max_len),
      contractId: ct.id, customerId: ct.customer_id, kind, finalChance,
    });
    if (sent.ok) { await logSent(ct.customer_id, ct.id, logKind); result.zaloBaoLai++; }
    if (sent.retry) result.canThuLai++;
  }

  async function handleContract(ct: any): Promise<void> {
    const status = effectiveStatus(ct, today);
    if (status === 'da_tat_toan') return;

    if (isMonthlyReminderDay(interestAnchorDate(ct), today)) {
      if (await shouldSend(ct.id, 'lai_hang_thang')) {
        const custName = customerMap.get(ct.customer_id)?.name || '';
        const tokens = {
          Ten_KH: custName, Ma_HD: ct.code,
          So_tien_goc: formatVNDBold(Number(ct.balance)),
          So_tien_lai: formatVNDBold(accruedInterestDue(ct, today)),
          So_du: formatVNDBold(Number(ct.balance)),
          Ngay_dao_han: formatDateVNBold(ct.due_date),
          Ten_quy: shortName,
        };
        const ok = await pushToCustomer(
          ct.customer_id, NOTI_TITLE,
          renderNotificationTemplate(pushTpl.interest, tokens),
          'lai-hang-thang'
        );
        if (ok) { await logSent(ct.customer_id, ct.id, 'lai_hang_thang'); result.laiHangThang++; }
      }
    }

    const autoEntry = autoSendMap.get(ct.id);
    if (autoEntry?.kind === 'lai_hang_thang_auto' && isMonthlyReminderDayOnce(interestAnchorDate(ct), today, autoEntry.intervalMonths)) {
      await autoZalo(ct, 'zalo_lai_hang_thang');
    }
    if (autoEntry?.kind === 'lai_hang_thang_custom_day' && autoEntry.customDay
      && isCustomDayDue(autoEntry.customDay, interestAnchorDate(ct), today, autoEntry.intervalMonths)
      && interestDaysAccrued(ct, today) > 20) {
      await autoZalo(ct, 'zalo_lai_ngay_cu_the');
    }

    const inst = nextInstallmentInfo(ct, today);
    const mainDaysToDue = daysBetween(today, new Date(ct.due_date));
    const useInstallment = inst != null && inst.next.daysLeft < mainDaysToDue;
    const daysToDue = useInstallment ? inst!.next.daysLeft : mainDaysToDue;
    const goc = useInstallment ? inst!.next.dueAmount : Number(ct.balance);
    const dueDateForMsg = useInstallment ? inst!.next.dueDate : ct.due_date;
    // Hợp đồng phân kỳ trả nợ ĐẾN KỲ TRẢ NỢ (hôm nay là ngày đến hạn của kỳ gốc chưa trả đủ): gửi Zalo OA theo mẫu Gần đến hạn, "Gốc phải trả" là số
    // tiền đến hạn của kỳ (docs mục 10.172). Chỉ với hợp đồng đã được chọn gửi tự động; mỗi ngày tối đa một tin tự động cho một hợp đồng
    // (hôm nay đã gửi Báo lãi / Gần đến hạn rồi thì không gửi thêm), tin gửi tay trong 5 ngày gần nhất vẫn chặn như mọi tin tự động.
    if (autoEntry && inst && inst.next.daysLeft === 0 && inst.next.dueAmount > 0) {
      await autoZalo(ct, 'zalo_ky_tra_no');
    }
    if (daysToDue <= NEAR_DUE_START_DAYS && (NEAR_DUE_START_DAYS - daysToDue) % NEAR_DUE_REPEAT_DAYS === 0) {
      if (await shouldSend(ct.id, 'gan_den_han')) {
        const custName = customerMap.get(ct.customer_id)?.name || '';
        const tokens = {
          Ten_KH: custName, Ma_HD: ct.code,
          So_tien_goc: formatVNDBold(goc),
          So_tien_lai: formatVNDBold(accruedInterestDue(ct, today)),
          So_du: formatVNDBold(Number(ct.balance)),
          Ngay_dao_han: formatDateVNBold(dueDateForMsg),
          Ten_quy: shortName,
        };
        const body = renderNotificationTemplate(daysToDue > 0 ? pushTpl.nearDue : pushTpl.overdue, tokens);
        const ok = await pushToCustomer(ct.customer_id, NOTI_TITLE, body, 'gan-den-han');
        if (ok) { await logSent(ct.customer_id, ct.id, 'gan_den_han'); result.ganDenHanQuaHan++; }

      }
    }
  }

  if (purpose !== 'monthly-close') {
    const openCount = (list: any[]) => list.filter((c) => effectiveStatus(c, today) !== 'da_tat_toan').length;
    const budgetOver = () => Date.now() - startedAt > RUN_BUDGET_MS;
    let left = 0;
    const notStarted = await runPool([...contractsByCustomer.values()], CONCURRENCY, async (list: any[]) => {
      for (let i = 0; i < list.length; i++) {
        if (budgetOver()) { left += openCount(list.slice(i)); return; }
        try {
          await handleContract(list[i]);
        } catch (e) {
          if (e instanceof RetryLater) {
            result.canThuLai++;
            console.error('Sẽ thử lại hợp đồng', list[i]?.code, e.message);
          } else {
            result.loiHeThong++;
            console.error('Lỗi xử lý hợp đồng', list[i]?.code, e);
          }
        }
      }
    }, budgetOver);
    for (const list of notStarted) left += openCount(list);
    result.chuaXuLy = left;
    result.canThuLai += left;
    if (left > 0) console.error(`Hết thời gian của lượt chạy: còn ${left} hợp đồng chưa xử lý, lượt bù sau đó sẽ làm tiếp.`);
  }

  try {
    const cutoff = new Date(now.getTime() - 60 * 24 * 3600 * 1000).toISOString();
    await admin.from('activity_log').delete().lt('created_at', cutoff);
    await admin.from('notification_log').delete().eq('owner_id', 'system').eq('kind', RUN_DONE_KIND).lt('sent_at', cutoff);
    await admin.from('notification_log').delete().eq('owner_id', 'system').eq('kind', RUN_LOCK_KIND)
      .lt('sent_at', new Date(now.getTime() - 24 * 3600 * 1000).toISOString());
  } catch (e) {
    console.error('Lỗi dọn activity_log cũ:', e);
  }

  if (purpose === 'monthly-close') {
    try {
      const monthEnd = previousMonthEndInVietnam(now);
      if (monthEnd) {
        await captureMonthlySnapshot(admin, monthEnd);
        console.info('Đã chốt số liệu tháng:', toLocalISODate(monthEnd));
      }
    } catch (e) {
      console.error('Lỗi chốt số liệu tháng:', e);
      return { status: 500, body: { ok: false, reason: 'Không chốt được số liệu tháng.' } };
    }
  }

  try {
    const { data: aug2026 } = await admin.from('monthly_snapshots').select('year_month').eq('year_month', '2026-08').maybeSingle();
    if (!aug2026) await captureMonthlySnapshot(admin, new Date(2026, 7, 31));
  } catch (e) {
    console.error('Lỗi chốt bù tháng 08/2026:', e);
  }

  const finished = purpose !== 'monthly-close' && result.canThuLai === 0;
  if (finished) {
    const { error: markError } = await admin.from('notification_log').insert({ owner_id: 'system', kind: RUN_DONE_KIND, contract_id: null, sent_at: now.toISOString() });
    if (markError) console.error('Không ghi được dấu "hôm nay đã xong":', markError.message);
  }
  console.info('send-due-reminders', purpose, JSON.stringify({ ...result, daXong: finished }));
  return { status: 200, body: { ok: true, ...(purpose !== 'monthly-close' ? { daXong: finished } : {}), ...result, ...(warnings.length ? { warnings } : {}) } };
}

const JSON_HEADERS = { 'Content-Type': 'application/json' };

function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

Deno.serve(async (req) => {
  if (CRON_SECRET) {
    if (!safeEqual(req.headers.get('x-cron-secret') || '', CRON_SECRET)) return new Response('Unauthorized', { status: 401 });
  } else {
    console.warn('Chưa đặt secret CRON_SECRET: ai cũng gọi được hàm này. Hãy đặt CRON_SECRET và gửi kèm header x-cron-secret trong lịch chạy (docs mục 10.181).');
  }

  const url = new URL(req.url);
  const purpose = url.searchParams.get('purpose') || 'daily-reminders';
  // Chưa đặt CRON_SECRET thì không cho ép chạy ngoài khung giờ 8h–8h15 (tránh bị gọi lặp để gửi tin hàng loạt).
  const force = !!CRON_SECRET && url.searchParams.get('force') === '1';
  const work: Promise<RunOutcome> = runReminders(purpose, force).catch((e: any) => {
    console.error('Lỗi lượt chạy send-due-reminders:', e);
    return { status: 500, body: { ok: false, reason: String(e?.message || e) } };
  });

  const runtime = (globalThis as any).EdgeRuntime;
  if (purpose !== 'monthly-close' && url.searchParams.get('wait') !== '1' && runtime && typeof runtime.waitUntil === 'function') {
    runtime.waitUntil(work);
    return new Response(JSON.stringify({ ok: true, started: true }), { status: 202, headers: JSON_HEADERS });
  }
  const out = await work;
  return new Response(JSON.stringify(out.body), { status: out.status, headers: JSON_HEADERS });
});
