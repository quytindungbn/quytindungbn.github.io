// Giờ Việt Nam (UTC+7) cho mọi phép tính ngày trên web, không phụ thuộc múi giờ của máy (docs mục 10.175).
const VN_OFFSET_MIN = 420;

// Date có các trường địa phương (getDate, getHours...) đúng bằng giờ Việt Nam của thời điểm `at`.
export function vnWall(at) {
  const t = at instanceof Date ? at : new Date(at);
  return new Date(t.getTime() + (t.getTimezoneOffset() + VN_OFFSET_MIN) * 60000);
}

export function vnNow() { return vnWall(new Date()); }

export function vnTodayIso() {
  const d = vnNow();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
