-- Lưu nội dung (các ô dữ liệu) của từng tin Zalo đã gửi để xem lại trong Quản lý OA > Lịch sử gửi.
-- Chạy lại nhiều lần không sao. Tin gửi trước khi chạy câu này không có nội dung để xem lại.
alter table public.zalo_send_log add column if not exists template_data jsonb;
