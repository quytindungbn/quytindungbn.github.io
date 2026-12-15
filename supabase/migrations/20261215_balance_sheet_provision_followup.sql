-- Cân đối kế toán: chốt kết quả đối chiếu dự phòng tháng trước đến hết ngày 07 (docs mục 10.185).
-- Chạy sau khi web bản 1.0.97 đã lên. Chưa chạy thì web vẫn dùng bình thường nhưng chưa chốt được (vẫn tính lại theo số liệu mới nhất như trước).
-- Chạy lại nhiều lần được. Cột chỉ do quản trị toàn quyền ghi khi nạp file (policy sẵn có của bảng), không đổi dữ liệu cũ.
alter table public.balance_sheet_reports add column if not exists provision_followup jsonb;

notify pgrst, 'reload schema';

-- Kết quả (phải ra 1 dòng, co_cot_provision_followup = true):
select exists (
  select 1 from information_schema.columns
   where table_schema = 'public' and table_name = 'balance_sheet_reports' and column_name = 'provision_followup'
) as co_cot_provision_followup;
