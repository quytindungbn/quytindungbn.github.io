-- Ghi chú của hợp đồng đã tất toán không hiển thị nữa (docs mục 10.236). Chạy trong SQL Editor, chạy lại vẫn an toàn.
-- Nhập file sẽ XÓA hợp đồng đã tất toán; trước đây ghi chú mất liên kết và thành ghi chú chung của khách nên vẫn nhắc.
alter table public.customer_notes add column if not exists closed_contract_code text;

-- Hợp đồng sắp bị xóa: nhớ Số HĐ trên ghi chú để ứng dụng ẩn đi (ghi chú không bị xóa).
create or replace function public.customer_notes_close_contract() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  update public.customer_notes set closed_contract_code = old.code where contract_id = old.id;
  return old;
end $$;

drop trigger if exists contracts_close_notes on public.contracts;
create trigger contracts_close_notes before delete on public.contracts
  for each row execute function public.customer_notes_close_contract();

-- Hợp đồng có lại (hoàn tác lần nhập, hoặc file sau đưa vào lại): gắn ghi chú trở lại.
create or replace function public.customer_notes_reopen_contract() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  update public.customer_notes set contract_id = new.id, closed_contract_code = null
   where customer_id = new.customer_id and closed_contract_code = new.code and contract_id is null;
  return new;
end $$;

drop trigger if exists contracts_reopen_notes on public.contracts;
create trigger contracts_reopen_notes after insert on public.contracts
  for each row execute function public.customer_notes_reopen_contract();

-- Ghi chú đã lỡ mất liên kết từ trước: nhận lại được nhờ lịch sử Đã thu / Hoãn (lịch sử còn giữ mã hợp đồng cũ).
update public.customer_notes n set closed_contract_code = '(đã tất toán)'
 where n.contract_id is null and n.closed_contract_code is null
   and exists (select 1 from public.customer_note_log l
                where l.note_id = n.id and l.contract_id is not null
                  and not exists (select 1 from public.contracts c where c.id = l.contract_id));

notify pgrst, 'reload schema';

select count(*) as ghi_chu_dang_an from public.customer_notes where closed_contract_code is not null;
