-- Hợp đồng tích "Không tính lãi quá hạn" (docs mục 10.161): bỏ lãi quá hạn (150% lãi suất), lãi chỉ tính đến hết ngày đến hạn.
-- Áp dụng cho ứng dụng, giấy báo in, thông báo đẩy và tin Zalo OA (gửi tay và gửi tự động) của hợp đồng đó.
-- Chạy lại nhiều lần không sao. Chưa chạy câu này thì hợp đồng vẫn dùng bình thường, chỉ chưa tích được ô.
alter table public.contracts add column if not exists no_overdue_interest boolean not null default false;
notify pgrst, 'reload schema';
