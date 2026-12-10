import { escapeHtml } from '../utils.js';
import { buildVietQrPayload, vietQrSvg } from './vietQrLocal.js';

const TICKET = '<svg class="zt-ticket" viewBox="0 0 40 48" aria-hidden="true"><path d="M4 2h32v40l-4-3-4 3-4-3-4 3-4-3-4 3-4-3-4 3z" fill="currentColor"/><rect x="11" y="14" width="18" height="4" rx="2" fill="#f1f8ff"/><rect x="11" y="24" width="12" height="4" rx="2" fill="#f1f8ff"/></svg>';

const parts = (list) => list.map((p) => (p.v !== undefined ? `<b>${escapeHtml(p.v)}</b>` : escapeHtml(p.t))).join('');

function qrHtml(qr) {
  try {
    return `<div class="zt-qr">${vietQrSvg(buildVietQrPayload(qr), { label: 'Mã QR thanh toán' }).replace(/ style="[^"]*"/, '')}</div>`;
  } catch { return ''; }
}

function boxHtml(box) {
  const { amount, bank } = box;
  if (box.layout === 'qr') {
    return `<div class="zt-box is-qr"><div class="zt-main"><small>Số tiền chuyển khoản (VNĐ)</small><strong>${escapeHtml(amount)}</strong><b class="zt-bank">${escapeHtml(bank.name)}</b><span>${escapeHtml(bank.holder)}</span><span>${escapeHtml(bank.account)}</span></div>${qrHtml(box.qr)}</div>`;
  }
  return `<div class="zt-box"><div class="zt-main"><small>Số tiền chuyển khoản (VNĐ)</small><strong>${escapeHtml(amount)}</strong><span>${escapeHtml(bank.name)}</span><span>Tài khoản: ${escapeHtml(bank.account)} - ${escapeHtml(bank.holder)}</span></div>${TICKET}</div>`;
}

export function zaloTemplateCardHtml(tpl, logoSrc = 'icons/logo-zns-header.png') {
  return `<div class="zt">
    <img class="zt-logo" src="${escapeHtml(logoSrc)}" alt="Quỹ tín dụng nhân dân Bình Nguyên">
    <p class="zt-title">${escapeHtml(tpl.title)}</p>
    <p class="zt-p">${parts(tpl.intro)}</p>
    <div class="zt-rows">${tpl.rows.map((r) => `<div class="zt-row"><span>${escapeHtml(r.label)}</span><b>${escapeHtml(r.value)}</b></div>`).join('')}</div>
    <p class="zt-p">${parts(tpl.outro)}</p>
    ${tpl.box ? boxHtml(tpl.box) : ''}
    <div class="zt-btns"><span class="zt-btn is-main">${escapeHtml(tpl.buttons[0])}</span><span class="zt-btn">${escapeHtml(tpl.buttons[1])}</span></div>
  </div>`;
}
