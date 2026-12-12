update storage.buckets
set file_size_limit = 5242880,
    allowed_mime_types = array['image/jpeg', 'image/png', 'image/webp']
where id = 'images';

update storage.buckets
set file_size_limit = 5242880,
    allowed_mime_types = array['image/jpeg', 'image/png']
where id = 'payment-proofs';

-- The app routes upload verified bytes with the service role.
drop policy if exists "authenticated upload images" on storage.objects;
drop policy if exists "Users upload payment proofs" on storage.objects;
drop policy if exists support_files_upload on storage.objects;

create or replace function private.support_finish_file(p_id uuid, p_cancel boolean)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  a public.support_attachments;
begin
  select * into a from public.support_attachments where id = p_id for update;
  if not found or a.uploaded_by <> auth.uid() or not private.support_can_read(a.ticket_id)
    or a.state = 'linked' then
    raise insufficient_privilege;
  end if;

  if coalesce(p_cancel, false) then
    update public.support_attachments set state = 'cancelled' where id = a.id;
    return true;
  end if;

  if a.state <> 'reserved' or a.created_at < now() - interval '15 minutes' or not exists (
    select 1 from storage.objects
    where bucket_id = 'support-files' and name = a.path
      and metadata->>'mimetype' = a.mime and metadata->>'size' = a.bytes::text
  ) then
    raise exception 'SUPPORT_ATTACHMENT_INVALID';
  end if;

  update public.support_attachments set state = 'ready' where id = a.id;
  return true;
end;
$$;

-- New image keys include the uploader ID because service-created objects
-- do not carry the end user's Storage owner_id.
alter policy "Owners and media admins delete images" on storage.objects
using (
  bucket_id = 'images'
  and (
    owner_id = (select auth.uid())::text
    or (
      split_part(name, '/', 1) in ('profiles', 'teachers')
      and split_part(name, '/', 2) = (select auth.uid())::text
      and name ~ '^[^/]+/[^/]+/[0-9a-f-]{36}\.(png|jpg|webp)$'
    )
    or private.admin_has_any_permission(array['manage_courses', 'manage_teachers']::text[])
  )
);
