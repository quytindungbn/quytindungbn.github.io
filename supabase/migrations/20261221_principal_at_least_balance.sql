-- Số tiền vay ban đầu không được nhỏ hơn dư nợ: sửa một lần các hợp đồng đã nhập trước đây (file ghi số tiền vay nhỏ hơn dư nợ).
-- Từ bản này, lần nhập file nào cũng tự giữ số tiền vay = số lớn nhất trong (số trong file, số đã lưu, dư nợ). Docs mục 10.194.
-- Chạy lại nhiều lần được; lần sau không còn hợp đồng nào để sửa. Kết quả hiện danh sách hợp đồng vừa sửa.
with sua as (
  update public.contracts
     set principal = balance
   where balance > coalesce(principal, 0)
  returning code, principal
)
select code as so_hd, principal as so_tien_vay_moi from sua order by code;
