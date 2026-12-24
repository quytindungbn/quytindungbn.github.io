import { escapeHtml } from '../utils.js';

// Chỉ tiêu kế hoạch năm và cách lấy số thực hiện từ bảng cân đối (docs mục 10.220).
export const PLAN_ITEMS = [
  { key: 'assets', label: 'Tổng tài sản', actual: (end) => end?.assets },
  { key: 'grossLoans', label: 'Dư nợ cho vay', actual: (end) => end?.grossLoans },
  { key: 'customerDeposits', label: 'Huy động tiền gửi', actual: (end) => end?.customerDeposits },
  { key: 'charterCapital', label: 'Vốn điều lệ', actual: (end) => end?.equityParts?.charterCapital },
  { key: 'profit', label: 'Lợi nhuận lũy kế', inputLabel: 'Lợi nhuận cả năm', flow: true, actual: (end) => end?.profit },
];

const num = (v) => (Number.isFinite(v) ? v : null);

// Số cuối năm trước của một chỉ tiêu: lấy nguồn đầu tiên có số (cuối tháng 12, rồi đầu kỳ tháng 01).
export function planBase(item, sources = []) {
  for (const figures of sources) { const value = num(item.actual(figures)); if (value !== null) return value; }
  return null;
}

// Lợi nhuận: lũy kế chia kế hoạch năm. Còn lại: phần đã tăng so cuối năm trước chia phần kế hoạch tăng.
export function planProgress(targets, end, sources = []) {
  return PLAN_ITEMS.map((item) => {
    const target = Number(targets?.[item.key]) || 0;
    const actual = num(item.actual(end));
    const flow = !!item.flow;
    const base = flow ? 0 : planBase(item, sources);
    const out = { key: item.key, label: item.label, flow, target, actual, base, done: null, need: null, pct: null, reached: false, gap: null };
    if (actual === null || base === null) return out;
    out.done = actual - base;
    if (!(target > 0)) return out;
    out.need = target - base;
    out.reached = out.need < 0 ? actual <= target : actual >= target;
    out.pct = out.need === 0 ? (out.reached ? 100 : 0) : (out.done / out.need) * 100;
    out.gap = Math.abs(actual - target);
    return out;
  });
}

const vi = (n, d) => new Intl.NumberFormat('vi-VN', { minimumFractionDigits: d, maximumFractionDigits: d }).format(n);
// Bỏ số 0 thừa sau dấu phẩy: 45,0 → 45; 7,30 → 7,3.
const round = (n, d) => vi(n, d).replace(/(,\d*?)0+$/, '$1').replace(/,$/, '');
export const billion = (v) => round(v / 1e9, Math.abs(v) < 1e10 ? 2 : 1);
const gapAmount = (v) => (Math.abs(v) < 1e7 ? `${vi(Math.abs(v) / 1e6, 0)} triệu` : `${billion(Math.abs(v))} tỷ`);
// Chưa đạt thì tối đa 99,9%, để 99,96% không hiện thành 100%.
export const percentText = (item) => `${vi(!item.reached && item.pct >= 99.95 ? 99.9 : item.pct, 1)}%`;

const RADIUS = 46;
const LENGTH = 2 * Math.PI * RADIUS;
const CHECK = '<svg viewBox="0 0 16 16" width="12" height="12" aria-hidden="true"><path d="M3 8.5l3.2 3.2L13 4.8" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg>';

const exact = (v) => round(Math.abs(v) / 1e9, 2);
const verb = (v) => (v < 0 ? 'Giảm' : 'Tăng');
// Tam giác xanh / đỏ thay chữ Tăng / Giảm.
const arrow = (v) => (Math.abs(v) < 5e6 ? '' : `<i class="bs-plan-arrow ${v < 0 ? 'down' : 'up'}" role="img" aria-label="${verb(v)}">${v < 0 ? '▼' : '▲'}</i>`);

// Ba thanh so sánh: cuối năm trước, hiện tại, kế hoạch; số lớn nhất dài hết ô.
function barsHtml(item, year) {
  const change = item.flow || item.done === null || !arrow(item.done) ? '' : ` ${arrow(item.done)}${exact(item.done)}`;
  // Sau chữ "Kế hoạch": (% tăng: số tiền tăng) so với cuối năm trước.
  const ask = item.flow || item.need === null || !(item.base > 0) ? ''
    : ` <small>(${round((item.need / item.base) * 100, 1)}%: ${item.need < 0 ? '-' : ''}${exact(item.need)} tỷ)</small>`;
  const rows = [
    !item.flow && item.base !== null && { tone: 'base', label: `Cuối ${year - 1}`, value: item.base },
    { tone: item.pct === null ? 'now' : item.reached ? 'ok' : 'miss', label: `Hiện tại${change}`, value: item.actual },
    item.target > 0 && { tone: 'plan', label: `Kế hoạch${ask}`, value: item.target },
  ].filter(Boolean);
  const top = Math.max(...rows.map((row) => row.value ?? 0));
  const width = (v) => (v > 0 ? ((v / top) * 100).toFixed(1) : 0);
  const value = (row) => (row.value === null ? '—' : `${billion(row.value)} tỷ`);
  // --n: số ký tự của hàng, để hàng dài tự thu chữ cho vừa một dòng.
  const chars = (row) => row.label.replace(/<[^>]+>/g, '').length + value(row).length;
  return `<div class="bs-plan-bars">${rows.map((row) => `<div><p style="--n:${chars(row)}"><span>${row.label}</span><b>${value(row)}</b></p><em class="${row.tone}" style="width:${width(row.value)}%"></em></div>`).join('')}</div>`;
}

function statusHtml(item, year) {
  if (!(item.target > 0)) return 'Chưa nhập kế hoạch';
  if (item.reached) return `<span class="bs-plan-ok">${CHECK}${item.gap > 0 ? `Đạt · vượt ${gapAmount(item.gap)}` : 'Đạt kế hoạch'}</span>`;
  if (item.pct !== null) return `<span class="bs-plan-miss">Còn thiếu ${gapAmount(item.gap)}</span>`;
  return item.actual === null ? '' : `Chưa có số cuối năm ${year - 1}`;
}

function tileHtml(item, year) {
  const share = item.pct === null ? 0 : Math.min(Math.max(item.pct, 0), 100) / 100;
  const center = item.pct === null ? '—' : percentText(item);
  return `<div class="bs-plan-tile${item.reached ? ' is-reached' : ''}" data-plan="${item.key}"><strong class="bs-plan-name">${item.label}</strong>
    <svg class="bs-plan-ring" viewBox="0 0 118 118" role="img" aria-label="${item.label}: ${center}"><circle class="track" cx="59" cy="59" r="${RADIUS}"/>${share > 0 ? `<circle class="fill" cx="59" cy="59" r="${RADIUS}" stroke-dasharray="${(share * LENGTH).toFixed(2)} ${LENGTH.toFixed(2)}" transform="rotate(-90 59 59)"/>` : ''}<text x="59" y="66" text-anchor="middle">${center}</text></svg>
    ${barsHtml(item, year)}<div class="bs-plan-note">${statusHtml(item, year)}</div></div>`;
}

const card = (body, extra = '') => `<div class="card card-pad bs-section bs-plan${extra}" id="bs-sec-plan">${body}</div>`;
const editButton = (label) => `<button type="button" class="btn btn-primary btn-sm" data-plan-edit>${label}</button>`;

// plan: dòng annual_plans của năm đang xem (hoặc null); ready: đã hỏi máy chủ xong; error: thiếu bảng / mất mạng.
export function planSectionHtml({ report, sources = [], plan, ready, error = '', superAdmin }) {
  if (!report || !ready) return '';
  const year = report.year_month.slice(0, 4);
  const title = `<h3 class="bs-sec-h">Chỉ tiêu kế hoạch năm ${year}</h3>`;
  const notice = (text, button) => card(`${title}<div class="bs-plan-head"><p>${text}</p>${button}</div>`, ' is-empty');
  if (error) return superAdmin ? notice(escapeHtml(error), '') : '';
  if (!plan) return superAdmin ? notice('Chưa nhập kế hoạch cho năm này.', editButton('Nhập kế hoạch')) : '';
  if (plan.visible === false) return superAdmin ? notice('Đang ẩn: chỉ quản trị toàn quyền thấy dòng này.', editButton('Cài đặt')) : '';
  const items = planProgress(plan.targets, report.figures?.end, sources);
  const planned = items.filter((item) => item.target > 0);
  const [y, m, d] = String(report.period_end || '').split('-');
  const when = d ? `Số liệu đến ${d}/${m}/${y} · mức tăng so với cuối năm ${year - 1}` : '';
  return card(`${title}<div class="bs-plan-head"><p>${when}</p>
      <div class="bs-plan-side"><span class="bs-plan-count"><b>${planned.filter((item) => item.reached).length}/${planned.length}</b> chỉ tiêu đã đạt</span>${superAdmin ? editButton('Nhập kế hoạch') : ''}</div></div>
    <div class="bs-plan-tiles">${items.map((item) => tileHtml(item, Number(year))).join('')}</div>`);
}

const digits = (text) => String(text ?? '').replace(/\D/g, '').replace(/^0+(?=\d)/, '').slice(0, 15);
export const groupDigits = (text) => digits(text).replace(/\B(?=(\d{3})+(?!\d))/g, '.');

// Dòng nhỏ dưới ô nhập: đổi ra tỷ, kèm mức tăng so với cuối năm trước.
export function amountHint(text, base = null, year = '') {
  if (!digits(text)) return base === null ? '' : `Cuối năm ${year - 1}: ${billion(base)} tỷ`;
  const target = Number(digits(text));
  const hint = `= ${billion(target)} tỷ`;
  if (base === null) return hint;
  const need = target - base;
  const rate = base > 0 ? ` (${vi(Math.abs(need) / base * 100, 1)}%)` : '';
  return `${hint} · ${verb(need).toLowerCase()} ${billion(Math.abs(need))} tỷ${rate} so với ${billion(base)} tỷ cuối ${year - 1}`;
}

export function planFormHtml({ year, plan, sources = [] }) {
  return `<p class="bs-account-period">Nhập mức kế hoạch phải đạt đến cuối năm ${year}, đơn vị đồng. Số thực hiện lấy từ bảng cân đối.</p>
    ${PLAN_ITEMS.map((item) => {
      const value = plan?.targets?.[item.key] ? String(plan.targets[item.key]) : '';
      const base = item.flow ? null : planBase(item, sources);
      return `<div class="field bs-plan-field"><label for="plan-${item.key}">${item.inputLabel || item.label}</label><input id="plan-${item.key}" inputmode="numeric" autocomplete="off" data-target="${item.key}" value="${groupDigits(value)}"><small>${amountHint(value, base, Number(year))}</small></div>`;
    }).join('')}
    <label class="bs-plan-show"><input type="checkbox" data-visible ${plan?.visible === false ? '' : 'checked'}> Hiện mục Chỉ tiêu kế hoạch năm ${year}</label>`;
}

export function planTargetsFrom(entries) {
  const targets = {};
  for (const [key, text] of entries) if (Number(digits(text)) > 0) targets[key] = Number(digits(text));
  return targets;
}
