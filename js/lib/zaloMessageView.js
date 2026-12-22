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

// Ô tìm kiếm Lịch sử gửi: chuỗi chỉ gồm số tiền ("1.350.000", "1,350,000 đ", "1350000") → các chữ số, không phải số tiền → '' (docs 10.197).
export function zaloAmountQuery(raw) {
  const text = String(raw == null ? '' : raw).trim().replace(/\s*(đồng|vnđ|vnd|đ|₫)$/i, '');
  if (!/^\d{1,3}([.,\s]\d{3})+$|^\d{3,}$/.test(text)) return '';
  return text.replace(/\D/g, '').replace(/^0+(?=\d)/, '');
}

// Tin đã gửi có số tiền này ở bất kỳ ô tiền nào (dư nợ, gốc, lãi, tổng cần thanh toán) không.
export function zaloDataHasAmount(data, digits) {
  if (!digits || !data || typeof data !== 'object' || Array.isArray(data)) return false;
  return [...MONEY_KEYS].some((key) => String(data[key] == null ? '' : data[key]).replace(/\D/g, '').replace(/^0+(?=\d)/, '') === digits);
}

export const ZALO_BANK = { name: 'Ngân hàng Hợp tác xã Việt Nam (COOPBANK)', bin: '970446', account: '5200000000825012', holder: 'QUỸ TÍN DỤNG NHÂN DÂN BÌNH NGUYÊN' };

// Mẫu Zalo đã duyệt (docs mục 10.177): chữ cố định, thứ tự dòng, dấu câu đúng như bản xem trước của Zalo; {KEY} là ô dữ liệu (in đậm).
const TEMPLATES = {
  lai_hang_thang: {
    intro: 'Kính gửi Quý khách {TEN_KHACH_HANG}, xin thông báo lãi vay của hợp đồng tín dụng số {SO_HDTD} như sau:',
    rows: [['Số dư nợ gốc:', 'SO_DU', ' đ'], ['Lãi suất:', 'LAI_SUAT'], ['Kỳ tính lãi:', 'KY_TINH_LAI'], ['Lãi phải trả:', 'LAI_PHAI_TRA', ' đ']],
    outro: 'Quý khách vui lòng thanh toán lãi đúng hạn. Nếu đã thanh toán, xin Quý khách bỏ qua thông báo này.',
    box: 'qr',
    buttons: ['Thanh toán ngay', 'Liên hệ'],
  },
  gan_den_han: {
    intro: 'Kính gửi Quý khách {TEN_KHACH_HANG}, Hợp đồng tín dụng số {SO_HDTD} của Quý khách sắp đến hạn:',
    rows: [['Ngày đến hạn:', 'NGAY_DAO_HAN'], ['Thời gian còn lại:', 'SO_NGAY'], ['Số dư nợ gốc:', 'SO_DU', ' đ.'], ['Gốc phải trả:', 'GOC_PHAI_TRA', ' đ.'], ['Kỳ tính lãi:', 'KY_TINH_LAI'], ['Số tiền lãi:', 'LAI_PHAI_TRA', ' đ.'], ['Tổng cần thanh toán:', 'SO_TIEN_CHUYEN_KHOAN', ' đ.']],
    outro: 'Quý khách vui lòng thanh toán gốc và lãi trước ngày {NGAY_DAO_HAN} để hợp đồng không bị chuyển sang nợ quá hạn và không phát sinh lãi quá hạn. Nếu đã thanh toán, xin bỏ qua thông báo này.',
    box: 'line',
    buttons: ['Thanh toán ngay', 'Liên hệ OA'],
  },
  qua_han: {
    intro: 'Kính gửi Quý khách {TEN_KHACH_HANG}, Hợp đồng tín dụng số {SO_HDTD} hiện ĐÃ QUÁ HẠN thanh toán:',
    rows: [['Ngày đến hạn:', 'NGAY_DAO_HAN'], ['Số ngày quá hạn:', 'SO_NGAY'], ['Dư nợ gốc:', 'SO_DU', ' đ'], ['Gốc phải trả:', 'GOC_PHAI_TRA', ' đ.'], ['Kỳ tính lãi:', 'KY_TINH_LAI'], ['Lãi trong hạn:', 'LAI_TRONG_HAN', ' đ.'], ['Lãi quá hạn:', 'LAI_QUA_HAN', ' đ.'], ['Tổng cần thanh toán:', 'SO_TIEN_CHUYEN_KHOAN', ' đ.']],
    outro: 'Khoản vay đã chuyển sang NỢ QUÁ HẠN. Quý khách phải chịu lãi suất quá hạn (bằng 150% lãi suất trong hạn), các khoản phí phạt phát sinh và các biện pháp xử lý theo hợp đồng, điều lệ của Quỹ và quy định của pháp luật. Yêu cầu Quý khách thanh toán NGAY số tiền trên, hoặc liên hệ Quỹ trong hôm nay để được hướng dẫn.',
    box: 'line',
    buttons: ['Thanh toán ngay', 'Liên hệ'],
  },
};

export function zaloNumberText(value) {
  const digits = String(value == null ? '' : value).replace(/\D/g, '').replace(/^0+(?=\d)/, '');
  return digits.replace(/\B(?=(\d{3})+(?!\d))/g, '.');
}

function templateOf(kind, get) {
  const t = TEMPLATES[kind];
  if (!t) return null;
  const fill = (text) => text.split(/\{([A-Z_]+)\}/).map((part, i) => (i % 2 ? { v: get(part) || '—' } : { t: part })).filter((part) => part.t !== '');
  const rows = t.rows
    .map(([label, key, suffix = '']) => ({ label, value: MONEY_KEYS.has(key) ? (zaloNumberText(get(key)) ? `${zaloNumberText(get(key))}${suffix}` : '') : get(key) }))
    .filter((row) => row.value);
  const amount = zaloNumberText(get('SO_TIEN_CHUYEN_KHOAN'));
  const box = amount ? {
    layout: t.box,
    amount: t.box === 'qr' ? amount : `${amount}đ`,
    bank: ZALO_BANK,
    qr: t.box === 'qr' ? { bin: ZALO_BANK.bin, accountNo: ZALO_BANK.account, amount: Number(amount.replace(/\./g, '')), content: get('NOI_DUNG_CHUYEN_KHOAN') } : null,
  } : null;
  return { title: 'QTDND Bình Nguyên thông báo:', intro: fill(t.intro), rows, outro: fill(t.outro), box, buttons: t.buttons };
}

export function zaloMessageCard(kind, data) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return null;
  const get = (key) => String(data[key] == null ? '' : data[key]).trim();
  const rows = (ROWS[kind] || ROWS.den_han)
    .map(([label, key]) => ({ label, key, value: MONEY_KEYS.has(key) ? zaloMoneyText(get(key)) : get(key) }))
    .filter((row) => row.value);
  const amount = zaloMoneyText(get('SO_TIEN_CHUYEN_KHOAN'));
  return { name: get('TEN_KHACH_HANG'), contract: get('SO_HDTD'), rows, pay: amount ? { amount, content: get('NOI_DUNG_CHUYEN_KHOAN') } : null, tpl: templateOf(kind, get) };
}
