import { escapeHtml } from '../utils.js';

// Chỉ tiêu kế hoạch năm và cách lấy số thực hiện từ bảng cân đối (docs mục 10.220).
export const PLAN_ITEMS = [
  { key: 'assets', label: 'Tổng tài sản', actual: (end) => end?.assets },
  { key: 'grossLoans', label: 'Dư nợ cho vay', actual: (end) => end?.grossLoans },
  { key: 'customerDeposits', label: 'Huy động tiền gửi', actual: (end) => end?.customerDeposits },
  { key: 'charterCapital', label: 'Vốn điều lệ', actual: (end) => end?.equityParts?.charterCapital },
  { key: 'profit', label: 'Lợi nhuận lũy kế', inputLabel: 'Lợi nhuận cả năm', actual: (end) => end?.profit },
];

export function planProgress(targets, end) {
  return PLAN_ITEMS.map((item) => {
    const target = Number(targets?.[item.key]) || 0;
    const raw = item.actual(end);
    const actual = Number.isFinite(raw) ? raw : null;
    const ready = target > 0 && actual !== null;
    return { key: item.key, label: item.label, target, actual,
      pct: ready ? (actual / target) * 100 : null, reached: ready && actual >= target, gap: ready ? actual - target : null };
  });
}

const vi = (n, d) => new Intl.NumberFormat('vi-VN', { minimumFractionDigits: d, maximumFractionDigits: d }).format(n);
export const billion = (v) => vi(v / 1e9, Math.abs(v) < 1e10 ? 2 : 1);
const gapAmount = (v) => (Math.abs(v) < 1e7 ? `${vi(Math.abs(v) / 1e6, 0)} triệu` : `${billion(Math.abs(v))} tỷ`);
// Chưa đạt thì tối đa 99,9%, để 99,96% không hiện thành 100%.
export const percentText = (item) => `${vi(!item.reached && item.pct >= 99.95 ? 99.9 : item.pct, 1)}%`;

const RADIUS = 46;
const LENGTH = 2 * Math.PI * RADIUS;
const CHECK = '<svg viewBox="0 0 16 16" width="12" height="12" aria-hidden="true"><path d="M3 8.5l3.2 3.2L13 4.8" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg>';

function tileHtml(item) {
  const share = item.pct === null ? 0 : Math.min(Math.max(item.pct, 0), 100) / 100;
  const center = item.pct === null ? '—' : percentText(item);
  const figures = `<b>${item.actual === null ? '—' : billion(item.actual)}</b> / ${item.target > 0 ? billion(item.target) : '—'} tỷ`;
  let note = `<span>${item.target > 0 ? 'Chưa có số thực hiện' : 'Chưa nhập kế hoạch'}</span>`;
  if (item.reached) note = `<span class="bs-plan-ok">${CHECK}${item.gap > 0 ? `Đạt · vượt ${gapAmount(item.gap)}` : 'Đạt kế hoạch'}</span>`;
  else if (item.pct !== null) note = `<span>còn thiếu ${gapAmount(item.gap)}</span>`;
  return `<div class="bs-plan-tile${item.reached ? ' is-reached' : ''}" data-plan="${item.key}"><strong class="bs-plan-name">${item.label}</strong>
    <svg class="bs-plan-ring" viewBox="0 0 118 118" role="img" aria-label="${item.label}: ${center}"><circle class="track" cx="59" cy="59" r="${RADIUS}"/>${share > 0 ? `<circle class="fill" cx="59" cy="59" r="${RADIUS}" stroke-dasharray="${(share * LENGTH).toFixed(2)} ${LENGTH.toFixed(2)}" transform="rotate(-90 59 59)"/>` : ''}<text x="59" y="66" text-anchor="middle">${center}</text></svg>
    <div class="bs-plan-fig">${figures}</div><div class="bs-plan-note">${note}</div></div>`;
}

const card = (body, extra = '') => `<div class="card card-pad bs-section bs-plan${extra}" id="bs-sec-plan">${body}</div>`;
const editButton = (label) => `<button type="button" class="btn btn-primary btn-sm" data-plan-edit>${label}</button>`;

// plan: dòng annual_plans của năm đang xem (hoặc null); ready: đã hỏi máy chủ xong; error: thiếu bảng / mất mạng.
export function planSectionHtml({ report, plan, ready, error = '', superAdmin }) {
  if (!report || !ready) return '';
  const year = report.year_month.slice(0, 4);
  const title = `<h3 class="bs-sec-h">Kế hoạch năm ${year}</h3>`;
  const notice = (text, button) => card(`${title}<div class="bs-plan-head"><p>${text}</p>${button}</div>`, ' is-empty');
  if (error) return superAdmin ? notice(escapeHtml(error), '') : '';
  if (!plan) return superAdmin ? notice('Chưa nhập kế hoạch cho năm này.', editButton('Nhập kế hoạch')) : '';
  if (plan.visible === false) return superAdmin ? notice('Đang ẩn: chỉ quản trị toàn quyền thấy dòng này.', editButton('Cài đặt')) : '';
  const items = planProgress(plan.targets, report.figures?.end);
  const planned = items.filter((item) => item.target > 0);
  const [y, m, d] = String(report.period_end || '').split('-');
  const when = d ? `Số liệu đến ${d}/${m}/${y} · đã qua ${Number(m)}/12 tháng` : '';
  return card(`${title}<div class="bs-plan-head"><p>${when}</p>
      <div class="bs-plan-side"><span class="bs-plan-count"><b>${planned.filter((item) => item.reached).length}/${planned.length}</b> chỉ tiêu đã đạt</span>${superAdmin ? editButton('Nhập kế hoạch') : ''}</div></div>
    <div class="bs-plan-tiles">${items.map(tileHtml).join('')}</div>`);
}

const digits = (text) => String(text ?? '').replace(/\D/g, '').replace(/^0+(?=\d)/, '').slice(0, 15);
export const groupDigits = (text) => digits(text).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
export const amountHint = (text) => (digits(text) ? `= ${billion(Number(digits(text)))} tỷ` : '');

export function planFormHtml({ year, plan }) {
  return `<p class="bs-account-period">Nhập số kế hoạch cả năm ${year}, đơn vị đồng. Số thực hiện lấy từ bảng cân đối.</p>
    ${PLAN_ITEMS.map((item) => {
      const value = plan?.targets?.[item.key] ? String(plan.targets[item.key]) : '';
      return `<div class="field bs-plan-field"><label for="plan-${item.key}">${item.inputLabel || item.label}</label><input id="plan-${item.key}" inputmode="numeric" autocomplete="off" data-target="${item.key}" value="${groupDigits(value)}"><small>${amountHint(value)}</small></div>`;
    }).join('')}
    <label class="bs-plan-show"><input type="checkbox" data-visible ${plan?.visible === false ? '' : 'checked'}> Hiện mục Kế hoạch năm ${year}</label>`;
}

export function planTargetsFrom(entries) {
  const targets = {};
  for (const [key, text] of entries) if (Number(digits(text)) > 0) targets[key] = Number(digits(text));
  return targets;
}
