create extension if not exists "pgcrypto";

create table if not exists public.groups (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(trim(name)) > 0),
  created_by uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now()
);

create table if not exists public.group_members (
  id uuid primary key default gen_random_uuid(),
  group_id uuid not null references public.groups(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  email text,
  role text not null check (role in ('leader', 'member')),
  created_at timestamptz not null default now(),
  unique (group_id, user_id)
);

create table if not exists public.member_invites (
  id uuid primary key default gen_random_uuid(),
  group_id uuid not null references public.groups(id) on delete cascade,
  email text not null,
  status text not null default 'pending' check (status in ('pending', 'accepted')),
  invited_by uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  unique (group_id, email)
);

create table if not exists public.tasks (
  id uuid primary key default gen_random_uuid(),
  group_id uuid not null references public.groups(id) on delete cascade,
  title text not null check (char_length(trim(title)) > 0),
  description text,
  task_date date not null,
  due_time time,
  assignee_id uuid references auth.users(id) on delete set null,
  completed boolean not null default false,
  created_by uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.resources (
  id uuid primary key default gen_random_uuid(),
  group_id uuid not null references public.groups(id) on delete cascade,
  name text not null check (char_length(trim(name)) > 0),
  file_path text not null,
  file_type text,
  file_size bigint,
  uploaded_by uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now()
);

create index if not exists group_members_user_id_idx on public.group_members(user_id);
create index if not exists member_invites_email_idx on public.member_invites(lower(email));
create index if not exists tasks_group_date_idx on public.tasks(group_id, task_date);
create index if not exists tasks_assignee_idx on public.tasks(assignee_id);
create index if not exists resources_group_created_idx on public.resources(group_id, created_at desc);

create or replace function public.set_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists tasks_set_updated_at on public.tasks;
create trigger tasks_set_updated_at
before update on public.tasks
for each row execute function public.set_updated_at();

create or replace function public.is_group_member(p_group_id uuid, p_user_id uuid)
returns boolean
language sql
security definer
set search_path = public
stable
as $$
  select exists (
    select 1 from public.group_members gm
    where gm.group_id = p_group_id and gm.user_id = p_user_id
  );
$$;

create or replace function public.is_group_leader(p_group_id uuid, p_user_id uuid)
returns boolean
language sql
security definer
set search_path = public
stable
as $$
  select exists (
    select 1 from public.group_members gm
    where gm.group_id = p_group_id and gm.user_id = p_user_id and gm.role = 'leader'
  );
$$;

create or replace function public.is_group_creator(p_group_id uuid, p_user_id uuid)
returns boolean
language sql
security definer
set search_path = public
stable
as $$
  select exists (
    select 1 from public.groups g
    where g.id = p_group_id and g.created_by = p_user_id
  );
$$;

create or replace function public.has_pending_invite(p_group_id uuid, p_email text)
returns boolean
language sql
security definer
set search_path = public
stable
as $$
  select exists (
    select 1 from public.member_invites mi
    where mi.group_id = p_group_id
      and lower(mi.email) = lower(coalesce(p_email, ''))
      and mi.status = 'pending'
  );
$$;

alter table public.groups enable row level security;
alter table public.group_members enable row level security;
alter table public.member_invites enable row level security;
alter table public.tasks enable row level security;
alter table public.resources enable row level security;

drop policy if exists "Users can create groups" on public.groups;
create policy "Users can create groups"
on public.groups for insert
to authenticated
with check (created_by = auth.uid());

drop policy if exists "Members can view their groups" on public.groups;
create policy "Members can view their groups"
on public.groups for select
to authenticated
using (public.is_group_member(groups.id, auth.uid()));

drop policy if exists "Leaders can update their groups" on public.groups;
create policy "Leaders can update their groups"
on public.groups for update
to authenticated
using (public.is_group_leader(groups.id, auth.uid()))
with check (public.is_group_leader(groups.id, auth.uid()));

drop policy if exists "Members can view memberships" on public.group_members;
create policy "Members can view memberships"
on public.group_members for select
to authenticated
using (user_id = auth.uid() or public.is_group_member(group_members.group_id, auth.uid()));

drop policy if exists "Creator can become leader" on public.group_members;
create policy "Creator can become leader"
on public.group_members for insert
to authenticated
with check (user_id = auth.uid() and role = 'leader' and public.is_group_creator(group_members.group_id, auth.uid()));

drop policy if exists "Invited users can join groups" on public.group_members;
create policy "Invited users can join groups"
on public.group_members for insert
to authenticated
with check (
  user_id = auth.uid()
  and role = 'member'
  and public.has_pending_invite(group_members.group_id, auth.jwt() ->> 'email')
);

drop policy if exists "Leaders can view invites" on public.member_invites;
create policy "Leaders can view invites"
on public.member_invites for select
to authenticated
using (
  lower(email) = lower(coalesce(auth.jwt() ->> 'email', ''))
  or public.is_group_leader(member_invites.group_id, auth.uid())
);

drop policy if exists "Leaders can create invites" on public.member_invites;
create policy "Leaders can create invites"
on public.member_invites for insert
to authenticated
with check (
  invited_by = auth.uid()
  and public.is_group_leader(member_invites.group_id, auth.uid())
);

drop policy if exists "Invited users can accept invites" on public.member_invites;
create policy "Invited users can accept invites"
on public.member_invites for update
to authenticated
using (lower(email) = lower(coalesce(auth.jwt() ->> 'email', '')))
with check (
  lower(email) = lower(coalesce(auth.jwt() ->> 'email', ''))
  and status = 'accepted'
);

drop policy if exists "Group members can view tasks" on public.tasks;
create policy "Group members can view tasks"
on public.tasks for select
to authenticated
using (public.is_group_member(tasks.group_id, auth.uid()));

drop policy if exists "Leaders can create tasks" on public.tasks;
create policy "Leaders can create tasks"
on public.tasks for insert
to authenticated
with check (
  created_by = auth.uid()
  and public.is_group_leader(tasks.group_id, auth.uid())
);

drop policy if exists "Leaders can update tasks" on public.tasks;
create policy "Leaders can update tasks"
on public.tasks for update
to authenticated
using (public.is_group_leader(tasks.group_id, auth.uid()))
with check (public.is_group_leader(tasks.group_id, auth.uid()));

drop policy if exists "Group members can view resources" on public.resources;
create policy "Group members can view resources"
on public.resources for select
to authenticated
using (public.is_group_member(resources.group_id, auth.uid()));

drop policy if exists "Group members can create resources" on public.resources;
create policy "Group members can create resources"
on public.resources for insert
to authenticated
with check (
  uploaded_by = auth.uid()
  and public.is_group_member(resources.group_id, auth.uid())
);

create or replace view public.tasks_with_assignee
with (security_invoker = true)
as
select
  t.*,
  gm.email as assignee_email
from public.tasks t
left join public.group_members gm
  on gm.group_id = t.group_id and gm.user_id = t.assignee_id;

create or replace view public.resources_with_uploader
with (security_invoker = true)
as
select
  r.*,
  gm.email as uploader_email
from public.resources r
left join public.group_members gm
  on gm.group_id = r.group_id and gm.user_id = r.uploaded_by;

create or replace function public.claim_task(p_task_id uuid, p_user_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  changed_count integer;
begin
  if p_user_id <> auth.uid() then
    raise exception 'Cannot claim tasks for another user.';
  end if;

  update public.tasks t
  set assignee_id = auth.uid()
  where t.id = p_task_id
    and t.assignee_id is null
    and exists (
      select 1 from public.group_members gm
      where gm.group_id = t.group_id and gm.user_id = auth.uid()
    );

  get diagnostics changed_count = row_count;
  if changed_count = 0 then
    raise exception 'Task is no longer available.';
  end if;
end;
$$;

create or replace function public.set_task_completed(p_task_id uuid, p_completed boolean)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  changed_count integer;
begin
  update public.tasks
  set completed = p_completed
  where id = p_task_id and assignee_id = auth.uid();

  get diagnostics changed_count = row_count;
  if changed_count = 0 then
    raise exception 'Only the assigned member can update completion.';
  end if;
end;
$$;

grant usage on schema public to anon, authenticated;
grant select, insert, update on public.groups to authenticated;
grant select, insert on public.group_members to authenticated;
grant select, insert, update on public.member_invites to authenticated;
grant select, insert, update on public.tasks to authenticated;
grant select, insert on public.resources to authenticated;
grant select on public.tasks_with_assignee to authenticated;
grant select on public.resources_with_uploader to authenticated;
grant execute on function public.claim_task(uuid, uuid) to authenticated;
grant execute on function public.set_task_completed(uuid, boolean) to authenticated;
grant execute on function public.is_group_member(uuid, uuid) to authenticated;
grant execute on function public.is_group_leader(uuid, uuid) to authenticated;
grant execute on function public.is_group_creator(uuid, uuid) to authenticated;
grant execute on function public.has_pending_invite(uuid, text) to authenticated;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'team-resources',
  'team-resources',
  false,
  52428800,
  null
)
on conflict (id) do update set
  public = excluded.public,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "Group members can upload shared resources" on storage.objects;
create policy "Group members can upload shared resources"
on storage.objects for insert
to authenticated
with check (
  bucket_id = 'team-resources'
  and public.is_group_member((storage.foldername(name))[1]::uuid, auth.uid())
);

drop policy if exists "Group members can read shared resources" on storage.objects;
create policy "Group members can read shared resources"
on storage.objects for select
to authenticated
using (
  bucket_id = 'team-resources'
  and public.is_group_member((storage.foldername(name))[1]::uuid, auth.uid())
);
