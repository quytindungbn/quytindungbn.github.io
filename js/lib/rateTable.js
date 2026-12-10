import { rateIso, rateDayNo, rateActive, rateScheduleDates, rateAfter } from './rateAdjust.js';
import { vnNow } from './vnTime.js';
import { escapeHtml, formatVND } from '../utils.js';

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

export function checkRateDraft(draft, rows, { originalFrom = '' } = {}) {
  const from = viToIso(draft.from);
  if (!from) return { ok: false, field: 'from', error: 'Nhập ngày áp dụng đúng dạng ngày/tháng/năm.' };
  const secured = parseRateText(draft.secured);
  if (secured == null) return { ok: false, field: 'secured', error: 'Lãi suất Có TSBĐ phải lớn hơn 0 và nhỏ hơn 100.' };
  const unsecured = parseRateText(draft.unsecured);
  if (unsecured == null) return { ok: false, field: 'unsecured', error: 'Lãi suất Không TSBĐ phải lớn hơn 0 và nhỏ hơn 100.' };
  if (rows.some((r) => r.from === from && r.from !== originalFrom)) return { ok: false, field: 'from', error: `Đã có mức áp dụng từ ${isoToVi(from)}.` };
  return { ok: true, row: { from, secured, unsecured } };
}

export function rateDeleteNote(state) {
  const fallback = 'không còn mức nào thì giữ nguyên lãi suất hiện có của hợp đồng';
  return state === 'next'
    ? `Hợp đồng tới kỳ điều chỉnh sau ngày đó sẽ lấy mức trước đó (${fallback}).`
    : `Mức này đã tới ngày áp dụng: hợp đồng đã điều chỉnh theo mức này sẽ được tính lại theo mức trước đó (${fallback}), nên tiền lãi chưa thanh toán sẽ đổi theo.`;
}

export function rowsAfterSave(rows, originalFrom, row) {
  const rest = rows.filter((r) => r.from !== originalFrom);
  return [...rest, row].sort((a, b) => (a.from < b.from ? -1 : a.from > b.from ? 1 : 0));
}

export function rowsAfterDelete(rows, from) {
  return rows.filter((r) => r.from !== from);
}

export function todayIsoOf(date = vnNow()) {
  return rateIso(date);
}

export function nextDayIso(iso) {
  const [y, m, d] = iso.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + 1));
  return `${String(dt.getUTCFullYear()).padStart(4, '0')}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}-${String(dt.getUTCDate()).padStart(2, '0')}`;
}

// Các kỳ lãi suất của hợp đồng để hiển thị (danh sách trong ô Điều chỉnh, thanh thời hạn trên máy tính): mỗi mốc điều chỉnh chia một kỳ.
// Kỳ đầu từ ngày vay đến hết mốc đầu; các kỳ sau từ ngày sau mốc trước đến hết mốc kế (kỳ cuối đến ngày đến hạn).
// rate = mức hệ thống đang dùng cho kỳ đó (cùng cách tính với "Cách tính lãi"). known = false khi kỳ chưa bắt đầu và Bảng lãi suất
// chưa có dòng nào áp dụng trước mốc đó (mốc ở tương lai, chưa biết mức) — khi đó rate = null và giao diện ghi "?".
export function ratePeriods(contract, cfg, todayIso) {
  const start = rateIso(contract && contract.disbursedDate);
  const due = rateIso(contract && contract.dueDate);
  if (!start || !due || due <= start || !cfg || !rateActive(contract, cfg)) return [];
  const marks = rateScheduleDates(contract, cfg, due);
  const periods = [];
  for (let i = 0; i <= marks.length; i++) {
    const from = i === 0 ? start : nextDayIso(marks[i - 1]);
    const to = i < marks.length ? marks[i] : due;
    const begun = from <= todayIso;
    // mức của kỳ đã biết khi mốc đã tới (Bảng lãi suất đã có dòng áp dụng đến mốc) hoặc khi bảng đã có sẵn dòng sắp áp dụng trước mốc
    const known = i === 0 || marks[i - 1] <= todayIso || cfg.table.some((r) => r.from > todayIso && r.from <= marks[i - 1]);
    periods.push({ from, to, rate: known ? rateAfter(contract, cfg, from, todayIso) : null, known, current: begun && todayIso <= to, mark: i > 0 ? marks[i - 1] : '' });
  }
  return periods;
}

// Danh sách hợp đồng sẽ được điều chỉnh hàng loạt, để xem lại trước khi áp dụng.
// items: { code, customerName, disbursedDate, balance, rate (lãi trong file), secured, months (kỳ điều chỉnh đang dùng), fixed (tháng cố định, 0 = không) }.
export function rateBulkListHtml({ used = [], skipped = [] } = {}, limit = 1000) {
  const kyText = (it) => (it.fixed ? `Cố định ${it.fixed} tháng, sau đó mỗi ${it.months}` : `Mỗi ${it.months} tháng`);
  const head = '<thead><tr><th>Số HĐ</th><th>Khách hàng</th><th>Ngày vay</th><th class="r">Dư nợ</th><th class="r">Lãi file</th><th>TSBĐ</th><th>Kỳ hiện tại</th></tr></thead>';
  const row = (it) => `<tr><td><b>${escapeHtml(it.code || '')}</b></td><td>${escapeHtml(it.customerName || '')}</td><td>${isoToVi(String(it.disbursedDate || '').slice(0, 10))}</td><td class="r">${formatVND(it.balance)}</td><td class="r">${it.rate}%</td><td>${it.secured ? 'Có' : 'Không'}</td><td>${kyText(it)}</td></tr>`;
  const table = (list) => `<div class="rt-m-wrap rt-bl"><table class="rt-m">${head}<tbody>${list.slice(0, limit).map(row).join('')}</tbody></table></div>${list.length > limit ? `<p class="rt-bl-more">… và ${list.length - limit} hợp đồng khác</p>` : ''}`;
  return `${used.length ? table(used) : '<p class="rt-bl-none">Chưa có hợp đồng nào khớp bộ lọc này.</p>'}${skipped.length ? `<p class="rt-bl-sk">Bỏ qua ${skipped.length} hợp đồng đã tắt điều chỉnh:</p>${table(skipped)}` : ''}`;
}
