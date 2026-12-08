const MONEY_KEYS = new Set(['SO_DU', 'GOC_PHAI_TRA', 'LAI_PHAI_TRA', 'LAI_TRONG_HAN', 'LAI_QUA_HAN', 'SO_TIEN_CHUYEN_KHOAN']);

const ROWS = {
  lai_hang_thang: [['Số dư nợ gốc', 'SO_DU'], ['Lãi suất', 'LAI_SUAT'], ['Kỳ tính lãi', 'KY_TINH_LAI'], ['Lãi phải trả', 'LAI_PHAI_TRA']],
  gan_den_han: [['Ngày đến hạn', 'NGAY_DAO_HAN'], ['Thời gian còn lại', 'SO_NGAY'], ['Số dư nợ gốc', 'SO_DU'], ['Gốc phải trả', 'GOC_PHAI_TRA'], ['Kỳ tính lãi', 'KY_TINH_LAI'], ['Số tiền lãi', 'LAI_PHAI_TRA'], ['Tổng cần thanh toán', 'SO_TIEN_CHUYEN_KHOAN']],
  qua_han: [['Ngày đến hạn', 'NGAY_DAO_HAN'], ['Số ngày quá hạn', 'SO_NGAY'], ['Số dư nợ gốc', 'SO_DU'], ['Gốc phải trả', 'GOC_PHAI_TRA'], ['Kỳ tính lãi', 'KY_TINH_LAI'], ['Lãi trong hạn', 'LAI_TRONG_HAN'], ['Lãi quá hạn', 'LAI_QUA_HAN'], ['Tổng cần thanh toán', 'SO_TIEN_CHUYEN_KHOAN']],
  den_han: [['Ngày đến hạn', 'NGAY_DAO_HAN'], ['Số dư nợ gốc', 'SO_DU'], ['Gốc phải trả', 'GOC_PHAI_TRA'], ['Lãi tạm tính', 'LAI_PHAI_TRA'], ['Tổng cần thanh toán', 'SO_TIEN_CHUYEN_KHOAN']],
};

export function zaloMoneyText(value) {
  const digits = String(value == null ? '' : value).replace(/\D/g, '').replace(/^0+(?=\d)/, '');
  return digits ? `${digits.replace(/\B(?=(\d{3})+(?!\d))/g, '.')} đ` : '';
}

export function zaloMessageCard(kind, data) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return null;
  const get = (key) => String(data[key] == null ? '' : data[key]).trim();
  const rows = (ROWS[kind] || ROWS.den_han)
    .map(([label, key]) => ({ label, key, value: MONEY_KEYS.has(key) ? zaloMoneyText(get(key)) : get(key) }))
    .filter((row) => row.value);
  const amount = zaloMoneyText(get('SO_TIEN_CHUYEN_KHOAN'));
  return { name: get('TEN_KHACH_HANG'), contract: get('SO_HDTD'), rows, pay: amount ? { amount, content: get('NOI_DUNG_CHUYEN_KHOAN') } : null };
}
