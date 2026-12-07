-- Mẫu Zalo OA riêng cho "Gần đến hạn" và "Quá hạn" + số ký tự tối đa của ô số hợp đồng (docs mục 10.149). Chạy lại không sao.
alter table public.orgs add column if not exists zalo_template_near_due_id text;
alter table public.orgs add column if not exists zalo_template_overdue_id text;
alter table public.orgs add column if not exists zalo_hdtd_max_len integer;
