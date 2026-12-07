const own = (value) => String(value == null ? '' : value).trim();

export function zaloTemplateStatus(org) {
  const legacy = own(org?.zaloTemplateDueId);
  const interest = !!own(org?.zaloTemplateInterestId);
  const nearOwn = !!own(org?.zaloTemplateNearDueId);
  const overOwn = !!own(org?.zaloTemplateOverdueId);
  const nearDue = nearOwn || !!legacy;
  const overdue = overOwn || !!legacy;
  const missing = [];
  if (!interest) missing.push('Báo lãi');
  if (!nearDue) missing.push('Gần đến hạn');
  if (!overdue) missing.push('Quá hạn');
  return { interest, nearDue, overdue, nearOwn, overOwn, legacyInUse: !!legacy && (!nearOwn || !overOwn), missing, complete: !missing.length };
}

export function joinVi(items) {
  const list = (items || []).filter(Boolean);
  if (list.length <= 1) return list.join('');
  return `${list.slice(0, -1).join(', ')} và ${list[list.length - 1]}`;
}

export const ZALO_TEMPLATE_PARAMS = [
  ['TEN_KHACH_HANG', 'Tên khách hàng'],
  ['SO_HDTD', 'Số hợp đồng tín dụng; nếu số khế ước khác số hợp đồng thì ghi thêm "(khế ước số …)" ngay sau'],
  ['SO_KHE_UOC', 'Số khế ước (chưa có thì lấy số hợp đồng)'],
  ['SO_DU', 'Dư nợ gốc, chỉ chữ số'],
  ['LAI_SUAT', 'Lãi suất đang tính, VD 10.34%/năm; đổi lãi trong kỳ ghi cả hai mức: 6.69% → 10.34%/năm'],
  ['KY_TINH_LAI', 'VD 12/10/2026 – 07/12/2026 (56 ngày); đổi lãi trong kỳ có thêm cách tính: … : 48 ngày × 6.69% + 8 ngày × 10.34%'],
  ['LAI_PHAI_TRA', 'Lãi tạm tính đến ngày gửi, chỉ chữ số'],
  ['GOC_PHAI_TRA', 'Gốc phải trả (của kỳ gần nhất nếu trả nợ theo kỳ); mẫu Báo lãi là 0'],
  ['SO_TIEN_CHUYEN_KHOAN', 'Số tiền khách cần chuyển, chỉ chữ số'],
  ['NOI_DUNG_CHUYEN_KHOAN', 'Nội dung chuyển khoản, không dấu'],
  ['NGAY_DAO_HAN', 'Ngày đến hạn của hợp đồng (hoặc của kỳ trả nợ gần nhất)'],
  ['NGAY_KE_HOACH', 'Ngày tính lãi đến (ngày gửi tin)'],
  ['SO_NGAY', 'Chỉ mẫu Gần đến hạn / Quá hạn: số ngày còn lại hoặc đã quá hạn, VD 6 ngày (đã có chữ "ngày")'],
];
