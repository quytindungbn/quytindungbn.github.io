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
  ['SO_DU', 'Dư nợ gốc, gửi chữ số thuần (VD 3000000): chọn ô loại số / tiền của Zalo, Zalo tự chấm nghìn và đã có chữ đ trong mẫu'],
  ['LAI_SUAT', 'Lãi suất đang tính, ghi theo tháng (lãi năm × 30 ÷ 365, làm tròn 2 số lẻ), VD 10.34%/năm ghi 0.85%/tháng; đổi lãi trong kỳ ghi cả các mức kèm ngày áp mức mới: 0.85% → 0.90%/tháng (từ 13/08/2026). Mẫu Báo lãi dùng ô 200 ký tự để ghi đủ; ô ngắn hơn thì hệ thống tự bỏ phần (từ …), rồi chỉ ghi mức đang tính'],
  ['KY_TINH_LAI', 'VD 12/10/2026 – 07/12/2026 (56 ngày); đổi lãi hoặc quá hạn có thêm cách tính: … : 44 ngày × 10.34% + 12 ngày × 15.51%. Mẫu Báo lãi dùng ô 200 ký tự để ghi đủ cách tính; mẫu Gần đến hạn / Quá hạn gửi sẵn dạng ngắn 12/10/26 – 07/12/26 (56 ngày), không kèm cách tính. Ô trong mẫu ngắn hơn thì Zalo báo quá dài và hệ thống tự rút gọn (bỏ cách tính, rồi năm 2 số, rồi chỉ số ngày) rồi gửi lại'],
  ['LAI_PHAI_TRA', 'Tổng lãi tạm tính đến ngày gửi (đã gồm lãi quá hạn nếu có), chỉ chữ số'],
  ['LAI_TRONG_HAN', 'Lãi trong hạn tạm tính đến ngày gửi, chỉ chữ số (chưa quá hạn thì bằng tổng lãi)'],
  ['LAI_QUA_HAN', 'Lãi quá hạn = 1,5 lần lãi trong hạn, tính từ ngày sau ngày đến hạn, chỉ chữ số (chưa quá hạn: 0)'],
  ['GOC_PHAI_TRA', 'Gốc phải trả (của kỳ gần nhất nếu trả nợ theo kỳ); mẫu Báo lãi là 0'],
  ['SO_TIEN_CHUYEN_KHOAN', 'Số tiền khách cần chuyển (gốc phải trả + tổng lãi), chỉ chữ số'],
  ['NOI_DUNG_CHUYEN_KHOAN', 'Nội dung chuyển khoản, không dấu'],
  ['NGAY_DAO_HAN', 'Ngày đến hạn của hợp đồng (hoặc của kỳ trả nợ gần nhất)'],
  ['NGAY_KE_HOACH', 'Ngày tính lãi đến (ngày gửi tin)'],
  ['SO_NGAY', 'Chỉ mẫu Gần đến hạn / Quá hạn: số ngày còn lại hoặc đã quá hạn, VD 6 ngày (đã có chữ "ngày")'],
];
