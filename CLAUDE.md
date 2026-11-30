# Quy ước viết mã

- Không viết chú thích diễn giải dài trong mã (js, css, Edge Function, tests). Cần thì tối đa 1 dòng ngắn; mô tả chi tiết đặt trong `docs/supabase-migration.md`.
- Sau khi sửa `index.html`, `css/` hoặc `js/` và trước khi commit: chạy `npm run stamp` (đóng dấu phiên bản cho tính năng tự cập nhật); `tests/version.test.mjs` báo lỗi nếu quên.

# Gửi code cho chủ quỹ sao chép

- Khi chủ quỹ cần code để tự sao chép và dán (Edge Function, SQL, cấu hình…): đăng thành trang Artifact có nút "Sao chép toàn bộ code" (mở ở khung bên cạnh) và LUÔN đưa đường link mở trang trong câu trả lời. Không dán khối code dài vào khung chat, không gửi tệp đính kèm, không chỉ mở tệp ở khung bên — chủ quỹ đã dặn.
- Tạo trang bằng `node tools/code-copy-page.mjs <tệp trong repo> <tên> <tệp .html ra>` (đọc thẳng tệp nên không gõ lại tay, không sai chữ), rồi đăng bằng công cụ Artifact với icon `code`.
