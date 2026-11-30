import { rateIso, rateDayNo } from './rateAdjust.js';

export function parseRateText(text) {
  const t = String(text == null ? '' : text).trim().replace(',', '.');
  if (!/^\d{1,2}(\.\d{1,4})?$/.test(t)) return null;
  const v = Number(t);
  return v > 0 && v < 100 ? v : null;
}

export function parseMonthsText(text) {
  const t = String(text == null ? '' : text).trim();
  if (!/^\d{1,3}$/.test(t)) return null;
  const v = Number(t);
  return v >= 1 && v <= 120 ? v : null;
}

export function viToIso(text) {
  const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(String(text == null ? '' : text).trim());
  if (!m) return '';
  const [d, mo, y] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const dt = new Date(Date.UTC(y, mo - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d) return '';
  return `${String(y).padStart(4, '0')}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

export function isoToVi(iso) {
  return iso ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}` : '';
}

export function rateRowStates(rows, todayIso) {
  const asc = [...rows].sort((a, b) => (a.from < b.from ? -1 : a.from > b.from ? 1 : 0));
  const started = asc.filter((r) => r.from <= todayIso);
  const currentFrom = started.length ? started[started.length - 1].from : '';
  return asc.reverse().map((r) => ({
    ...r,
    state: r.from > todayIso ? 'next' : r.from === currentFrom ? 'now' : 'past',
    daysLeft: r.from > todayIso ? rateDayNo(r.from) - rateDayNo(todayIso) : 0,
  }));
}

export function lockedFrom(rows, todayIso) {
  const started = rows.filter((r) => r.from <= todayIso).map((r) => r.from).sort();
  return started.length ? started[started.length - 1] : '';
}

export function checkRateDraft(draft, rows, { todayIso, originalFrom = '' }) {
  const from = viToIso(draft.from);
  if (!from) return { ok: false, field: 'from', error: 'Nhập ngày áp dụng đúng dạng ngày/tháng/năm.' };
  const secured = parseRateText(draft.secured);
  if (secured == null) return { ok: false, field: 'secured', error: 'Lãi suất Có TSBĐ phải lớn hơn 0 và nhỏ hơn 100.' };
  const unsecured = parseRateText(draft.unsecured);
  if (unsecured == null) return { ok: false, field: 'unsecured', error: 'Lãi suất Không TSBĐ phải lớn hơn 0 và nhỏ hơn 100.' };
  if (rows.some((r) => r.from === from && r.from !== originalFrom)) return { ok: false, field: 'from', error: `Đã có mức áp dụng từ ${isoToVi(from)}.` };
  const locked = lockedFrom(rows, todayIso);
  if (!originalFrom && locked && from < locked) return { ok: false, field: 'from', error: `Ngày áp dụng phải từ ${isoToVi(locked)} trở đi (không thêm vào trước mức đang áp dụng).` };
  return { ok: true, row: { from, secured, unsecured } };
}

export function rowsAfterSave(rows, originalFrom, row) {
  const rest = rows.filter((r) => r.from !== originalFrom);
  return [...rest, row].sort((a, b) => (a.from < b.from ? -1 : a.from > b.from ? 1 : 0));
}

export function rowsAfterDelete(rows, from) {
  return rows.filter((r) => r.from !== from);
}

export function todayIsoOf(date = new Date()) {
  return rateIso(date);
}

export function monthsToStore(chosen, defaultMonths) {
  const n = Number(chosen);
  return Number.isInteger(n) && n >= 1 && n <= 120 && n !== defaultMonths ? n : null;
}

export function nextDayIso(iso) {
  const [y, m, d] = iso.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + 1));
  return `${String(dt.getUTCFullYear()).padStart(4, '0')}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}-${String(dt.getUTCDate()).padStart(2, '0')}`;
}
