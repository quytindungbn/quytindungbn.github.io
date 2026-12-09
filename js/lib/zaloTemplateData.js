import { rateInterest } from './rateAdjust.js';

// <zalo-core>
const ZALO_DEFAULT_NEAR_DAYS = 15;
const ZALO_DEFAULT_HDTD_MAX = 30;
const ZALO_PERIOD_MAX = 100;
const ZALO_OVERDUE_FACTOR = 1.5;

function zaloText(value) {
  return String(value == null ? '' : value).replace(/\s+/g, ' ').trim();
}

function zaloNumberKey(value) {
  return zaloText(value).replace(/\s/g, '').toLowerCase();
}

function zaloContractNumber(code, agreementCode, maxLen) {
  const main = zaloText(code);
  const agreement = zaloText(agreementCode);
  if (!agreement || zaloNumberKey(agreement) === zaloNumberKey(main)) return main;
  const text = `${main} (khế ước số ${agreement})`;
  return text.length <= maxLen ? text : main;
}

function zaloRateNumber(rate) {
  return String(Number(rate));
}

function zaloViDate(iso) {
  return `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`;
}

function zaloRateText(segments, rateNow) {
  const rates = segments.length ? segments.map((s) => zaloRateNumber(s.rate)) : [zaloRateNumber(rateNow)];
  return `${rates.join('% → ')}%/năm`;
}

function zaloPeriodText(paidUntilIso, asOfIso, segments) {
  const days = segments.reduce((sum, s) => sum + s.days, 0);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(paidUntilIso) || !/^\d{4}-\d{2}-\d{2}$/.test(asOfIso)) return `${days} ngày`;
  const base = `${zaloViDate(paidUntilIso)} – ${zaloViDate(asOfIso)} (${days} ngày)`;
  if (segments.length < 2) return base;
  const text = `${base}: ${segments.map((s) => `${s.days} ngày × ${zaloRateNumber(s.rate)}%`).join(' + ')}`;
  return text.length <= ZALO_PERIOD_MAX ? text : base;
}

function zaloPickTemplate(daysLeft, org) {
  const near = Number(org?.zalo_near_due_days) > 0 ? Number(org.zalo_near_due_days) : ZALO_DEFAULT_NEAR_DAYS;
  const own = (key) => zaloText(org?.[key]);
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

// Ghi chú "Thu gốc hàng tháng" đã tích "Gửi Zalo OA kèm số gốc cần thu" (docs mục 10.158).
// notes: các dòng customer_notes (status, kind, amount, remind_on, zalo_oa) của đúng hợp đồng.
// Trả về số gốc cần thu (không quá dư nợ gốc còn lại) của ghi chú đang mở, kiểu Hàng tháng, đã tích;
// nhiều ghi chú thì lấy ghi chú có ngày nhắc sớm nhất (cùng ngày thì số lớn hơn); null nếu không có.
function zaloNotePick(notes, balance) {
  const bal = Math.max(0, Number(balance) || 0);
  if (!(bal > 0)) return null;
  let best = null;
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
function zaloPickWithNote(daysLeft, org, notes, balance) {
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

// Lời ở ô nội dung chuyển khoản: thu gốc theo ghi chú không phải tất toán.
function zaloPayVerb(picked) {
  return picked.note ? 'TRA GOC VA LAI' : picked.due ? 'TAT TOAN' : 'TRA LAI';
}

function zaloOverdueRate(rate) {
  return Number((Number(rate) * ZALO_OVERDUE_FACTOR).toFixed(6));
}

function zaloInterestParts(input) {
  const total = input.segments.reduce((sum, s) => sum + s.days, 0);
  let left = Math.min(Math.max(0, Math.round(Number(input.overdueDays) || 0)), total);
  const inTerm = [];
  const late = [];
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

function zaloExtraData(input) {
  const max = Number(input.hdtdMax) > 0 ? Number(input.hdtdMax) : ZALO_DEFAULT_HDTD_MAX;
  const data = {
    SO_HDTD: zaloContractNumber(input.code, input.agreementCode, max),
    SO_KHE_UOC: zaloText(input.agreementCode) || zaloText(input.code),
    LAI_SUAT: zaloRateText(input.parts.segments, input.rateNow),
    KY_TINH_LAI: zaloPeriodText(input.paidUntilIso, input.asOfIso, input.parts.segments),
    LAI_TRONG_HAN: String(Math.round(input.parts.inTermInterest)),
    LAI_QUA_HAN: String(Math.round(input.parts.overdueInterest)),
  };
  if (input.due) data.SO_NGAY = `${Math.abs(Math.round(input.daysLeft))} ngày`;
  return data;
}

const ZALO_SHRINK_TRIES = 6;

const ZALO_SHRINK_STEPS = {
  KY_TINH_LAI: [
    (v) => { const i = v.indexOf(': '); return i > 0 ? v.slice(0, i) : v; },
    (v) => v.replace(/^(\d{2}\/\d{2}\/)\d{2}(\d{2}) – (\d{2}\/\d{2}\/)\d{2}(\d{2}) /, '$1$2 – $3$4 '),
    (v) => { const m = /\((\d+ ngày)\)$/.exec(v); return m ? m[1] : v; },
  ],
  SO_HDTD: [
    (v) => { const i = v.indexOf(' (khế ước số'); return i > 0 ? v.slice(0, i) : v; },
  ],
  LAI_SUAT: [
    (v) => { const i = v.lastIndexOf('→'); return i >= 0 ? v.slice(i + 1).trim() : v; },
  ],
};

function zaloFitValue(name, value, level) {
  const steps = ZALO_SHRINK_STEPS[name] || [];
  let out = String(value ?? '');
  for (let i = 0; i < level && i < steps.length; i++) out = steps[i](out);
  return out;
}

function zaloFitData(data, levels) {
  const out = { ...data };
  for (const name of Object.keys(levels)) if (typeof out[name] === 'string') out[name] = zaloFitValue(name, out[name], levels[name]);
  return out;
}

function zaloShrinkNext(data, levels, message) {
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
// </zalo-core>

export { ZALO_DEFAULT_NEAR_DAYS, ZALO_DEFAULT_HDTD_MAX, ZALO_PERIOD_MAX, ZALO_OVERDUE_FACTOR, zaloText, zaloContractNumber, zaloRateText, zaloPeriodText, zaloPickTemplate, zaloNotePick, zaloPickWithNote, zaloPayVerb, zaloOverdueRate, zaloInterestParts, zaloExtraData, ZALO_SHRINK_TRIES, ZALO_SHRINK_STEPS, zaloFitValue, zaloFitData, zaloShrinkNext };
