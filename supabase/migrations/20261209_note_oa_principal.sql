-- Ghi chú "Thu gốc hàng tháng": ô tích "Gửi Zalo OA kèm số gốc cần thu" (docs mục 10.158).
-- Ghi chú đã tích thì tin Zalo OA của hợp đồng (gửi tay và gửi tự động) dùng mẫu Gần đến hạn với Gốc phải trả = số cần thu của ghi chú.
-- Chạy lại nhiều lần không sao. Chưa chạy câu này thì ghi chú vẫn dùng bình thường, chỉ chưa tích được ô gửi OA.
alter table public.customer_notes add column if not exists zalo_oa boolean not null default false;
create index if not exists customer_notes_zalo_oa_idx on public.customer_notes (contract_id) where zalo_oa and status = 'open';
notify pgrst, 'reload schema';
