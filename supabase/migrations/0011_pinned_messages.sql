-- 0011_pinned_messages.sql — ghim tin nhắn trong conv
--
-- Bảng riêng (không thêm cột messages): pin là action của BẤT KỲ member nào,
-- trong khi msg_update chỉ cho sender sửa — tách bảng giữ RLS đơn giản.
-- Metadata-only (message_id ref), không chứa content — an toàn server-side.

create table if not exists pinned_messages (
  conversation_id uuid not null references conversations(id) on delete cascade,
  message_id      uuid not null references messages(id) on delete cascade,
  pinned_by       uuid not null references profiles(id),
  pinned_at       timestamptz not null default now(),
  primary key (conversation_id, message_id)
);

create index if not exists pinned_messages_conv_idx
  on pinned_messages (conversation_id, pinned_at);

alter table pinned_messages enable row level security;

-- member conv đọc (parent monitor cũng xem được pin của conv con)
create policy pin_select on pinned_messages
  for select to authenticated
  using (
    is_conv_member(conversation_id)
    or is_parent_of_member(conversation_id)
  );

-- member conv ghim, ghi danh pinned_by
create policy pin_insert on pinned_messages
  for insert to authenticated
  with check (
    is_conv_member(conversation_id)
    and pinned_by = auth.uid()
  );

-- member conv bỏ ghim (DM: ai cũng được; group: mọi member — semantics
-- WhatsApp-family; nếu cần admin-only siết sau)
create policy pin_delete on pinned_messages
  for delete to authenticated
  using (is_conv_member(conversation_id));
