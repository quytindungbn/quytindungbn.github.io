// <zalo-core>
const ZALO_DEFAULT_NEAR_DAYS = 15;
const ZALO_DEFAULT_HDTD_MAX = 30;
const ZALO_PERIOD_MAX = 100;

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
  if (!(daysLeft <= near)) {
    return { kind: 'lai_hang_thang', logKind: 'lai_hang_thang', templateId: own('zalo_template_interest_id') || null, label: 'Báo lãi', due: false };
  }
  const over = daysLeft < 0;
  const kind = over ? 'qua_han' : 'gan_den_han';
  const specific = own(over ? 'zalo_template_overdue_id' : 'zalo_template_near_due_id');
  const legacy = own('zalo_template_due_id');
  return { kind, logKind: !specific && legacy ? 'den_han' : kind, templateId: specific || legacy || null, label: over ? 'Quá hạn' : 'Gần đến hạn', due: true };
}

function zaloExtraData(input) {
  const max = Number(input.hdtdMax) > 0 ? Number(input.hdtdMax) : ZALO_DEFAULT_HDTD_MAX;
  const data = {
    SO_HDTD: zaloContractNumber(input.code, input.agreementCode, max),
    SO_KHE_UOC: zaloText(input.agreementCode) || zaloText(input.code),
    LAI_SUAT: zaloRateText(input.segments, input.rateNow),
    KY_TINH_LAI: zaloPeriodText(input.paidUntilIso, input.asOfIso, input.segments),
  };
  if (input.due) data.SO_NGAY = `${Math.abs(Math.round(input.daysLeft))} ngày`;
  return data;
}
// </zalo-core>

export { ZALO_DEFAULT_NEAR_DAYS, ZALO_DEFAULT_HDTD_MAX, ZALO_PERIOD_MAX, zaloText, zaloContractNumber, zaloRateText, zaloPeriodText, zaloPickTemplate, zaloExtraData };
