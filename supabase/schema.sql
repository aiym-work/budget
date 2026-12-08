-- Tally household sync, membership, invitations, author audit and optimistic locking.
-- Safe to run in Supabase SQL Editor as the project owner. Existing finance_data rows
-- remain untouched and are returned to the signed-in user for an explicit migration.

create schema if not exists extensions;
create extension if not exists pgcrypto with schema extensions;

-- Keep the earlier personal-cloud table for users who already used the prototype.
create table if not exists public.finance_data (
  user_id uuid primary key references auth.users(id) on delete cascade,
  data jsonb not null,
  updated_at timestamptz not null default now()
);
alter table public.finance_data enable row level security;
revoke all on public.finance_data from public, anon;
grant select, insert, update, delete on public.finance_data to authenticated;
drop policy if exists "Users can read their own finance data" on public.finance_data;
create policy "Users can read their own finance data" on public.finance_data for select to authenticated using ((select auth.uid())=user_id);
drop policy if exists "Users can create their own finance data" on public.finance_data;
create policy "Users can create their own finance data" on public.finance_data for insert to authenticated with check ((select auth.uid())=user_id);
drop policy if exists "Users can update their own finance data" on public.finance_data;
create policy "Users can update their own finance data" on public.finance_data for update to authenticated using ((select auth.uid())=user_id) with check ((select auth.uid())=user_id);
drop policy if exists "Users can delete their own finance data" on public.finance_data;
create policy "Users can delete their own finance data" on public.finance_data for delete to authenticated using ((select auth.uid())=user_id);

create table if not exists public.households (
  id uuid primary key default gen_random_uuid(),
  name text not null default 'Household' check (char_length(name) between 1 and 80),
  created_by uuid not null references auth.users(id) on delete restrict,
  created_at timestamptz not null default now()
);

create table if not exists public.household_members (
  household_id uuid not null references public.households(id) on delete cascade,
  user_id uuid not null unique references auth.users(id) on delete cascade,
  display_name text not null check (char_length(display_name) between 1 and 80),
  role text not null default 'member' check (role in ('owner','member')),
  preferences jsonb not null default '{}'::jsonb check (jsonb_typeof(preferences) = 'object'),
  joined_at timestamptz not null default now(),
  primary key (household_id,user_id)
);

create table if not exists public.household_state (
  household_id uuid primary key references public.households(id) on delete cascade,
  data jsonb not null default '{"profiles":[]}'::jsonb check (jsonb_typeof(data) = 'object'),
  revision bigint not null default 0,
  updated_at timestamptz not null default now(),
  updated_by uuid references auth.users(id) on delete set null
);

create table if not exists public.household_invites (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households(id) on delete cascade,
  invited_email text not null,
  token_hash text not null unique,
  created_by uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  accepted_by uuid references auth.users(id) on delete set null,
  accepted_at timestamptz,
  check (invited_email = lower(trim(invited_email)))
);

create table if not exists public.household_mutations (
  household_id uuid not null references public.households(id) on delete cascade,
  mutation_id uuid not null,
  request_hash text not null,
  result_revision bigint not null,
  created_at timestamptz not null default now(),
  primary key (household_id,mutation_id)
);

alter table public.households enable row level security;
alter table public.household_members enable row level security;
alter table public.household_state enable row level security;
alter table public.household_invites enable row level security;
alter table public.household_mutations enable row level security;

create or replace function public.is_household_member(p_household_id uuid)
returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select exists(select 1 from public.household_members where household_id=p_household_id and user_id=(select auth.uid()));
$$;
revoke all on function public.is_household_member(uuid) from public, anon;
grant execute on function public.is_household_member(uuid) to authenticated;

revoke all on public.households, public.household_members, public.household_state,
  public.household_invites, public.household_mutations from public, anon, authenticated;
grant select on public.households, public.household_members, public.household_state to authenticated;

drop policy if exists "Members can read their household" on public.households;
create policy "Members can read their household" on public.households
  for select to authenticated using (public.is_household_member(id));

drop policy if exists "Members can read household members" on public.household_members;
create policy "Members can read household members" on public.household_members
  for select to authenticated using (public.is_household_member(household_id));

drop policy if exists "Members can read household state" on public.household_state;
create policy "Members can read household state" on public.household_state
  for select to authenticated using (public.is_household_member(household_id));

create or replace function public.get_my_household()
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  v_uid uuid := auth.uid();
  v_hid uuid;
  v_result jsonb;
begin
  if v_uid is null then raise exception 'Sign in is required'; end if;
  select household_id into v_hid from public.household_members where user_id = v_uid;
  if v_hid is null then
    select jsonb_build_object(
      'household', null,
      'members', '[]'::jsonb,
      'state', null,
      'revision', 0,
      'preferences', '{}'::jsonb,
      'legacyData', (select d.data from public.finance_data d where d.user_id = v_uid)
    ) into v_result;
    return v_result;
  end if;
  select jsonb_build_object(
    'household', to_jsonb(h),
    'members', coalesce((select jsonb_agg(jsonb_build_object('userId',m.user_id,'displayName',m.display_name,'role',m.role,'joinedAt',m.joined_at) order by m.joined_at)
      from public.household_members m where m.household_id = v_hid), '[]'::jsonb),
    'state', s.data,
    'revision', s.revision,
    'preferences', mine.preferences,
    'legacyData', null
  ) into v_result
  from public.households h
  join public.household_state s on s.household_id = h.id
  join public.household_members mine on mine.household_id = h.id and mine.user_id = v_uid
  where h.id = v_hid;
  return v_result;
end;
$$;

create or replace function public.create_household(p_name text default 'Household', p_initial_data jsonb default '{"profiles":[]}'::jsonb)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_uid uuid := auth.uid(); v_hid uuid; v_email text; v_name text;
  v_data jsonb; v_profiles jsonb := '[]'::jsonb; v_profile jsonb; v_txn jsonb; v_txs jsonb;
  v_entry jsonb; v_entry_out jsonb; v_trash jsonb; v_now timestamptz := now();
begin
  if v_uid is null then raise exception 'Sign in is required'; end if;
  if exists(select 1 from public.household_members where user_id = v_uid) then raise exception 'This account already belongs to a household'; end if;
  v_email := lower(coalesce(auth.jwt()->>'email','member'));
  v_name := nullif(trim(auth.jwt()->'user_metadata'->>'full_name'),'');
  if v_name is null then v_name := split_part(v_email,'@',1); end if;
  v_data := coalesce(p_initial_data,'{"profiles":[]}');
  if jsonb_typeof(v_data) is distinct from 'object' or jsonb_typeof(v_data->'profiles') is distinct from 'array' then raise exception 'Invalid initial budget data'; end if;
  if exists(select 1 from jsonb_array_elements(v_data->'profiles') as p(value) where p.value->>'id' is null) or
     exists(select p.value->>'id' from jsonb_array_elements(v_data->'profiles') as p(value) group by p.value->>'id' having count(*)>1) then raise exception 'Profiles must have unique ids'; end if;
  if exists(select t.value->>'id' from jsonb_array_elements(v_data->'profiles') as p(value)
       cross join lateral jsonb_array_elements(coalesce(p.value->'transactions','[]'::jsonb)) as t(value)
       where t.value->>'id' is null) or
     exists(select t.value->>'id' from jsonb_array_elements(v_data->'profiles') as p(value)
       cross join lateral jsonb_array_elements(coalesce(p.value->'transactions','[]'::jsonb)) as t(value)
       group by t.value->>'id' having count(*)>1) then raise exception 'Transactions must have unique ids'; end if;
  for v_profile in select value from jsonb_array_elements(v_data->'profiles') loop
    v_txs := '[]'::jsonb;
    if jsonb_typeof(v_profile->'transactions')='array' then
      for v_txn in select value from jsonb_array_elements(v_profile->'transactions') loop
        v_txs := v_txs || jsonb_build_array(v_txn || jsonb_build_object('authorId',v_uid,'authorName',v_name,'createdAt',v_now,'updatedBy',v_uid,'updatedByName',v_name,'updatedAt',v_now));
      end loop;
      v_profile := jsonb_set(v_profile,'{transactions}',v_txs,true);
    end if;
    v_trash := '[]'::jsonb;
    for v_entry in select value from jsonb_array_elements(coalesce(v_profile->'trash','[]'::jsonb)) loop
      v_entry_out := v_entry || jsonb_build_object(
        'deletedAt',coalesce(nullif(v_entry->>'deletedAt','')::timestamptz,v_now),
        'purgeAt',v_now+interval '30 days',
        'deletedById',v_uid,'deletedByName',v_name);
      v_trash := v_trash || jsonb_build_array(v_entry_out);
    end loop;
    v_profile := jsonb_set(v_profile,'{trash}',v_trash,true);
    v_profile := jsonb_set(v_profile,'{deletionLog}',coalesce(v_profile->'deletionLog','[]'::jsonb),true);
    v_profile := v_profile - 'restoreClaims';
    v_profiles := v_profiles || jsonb_build_array(v_profile);
  end loop;
  v_data := jsonb_set(v_data,'{profiles}',v_profiles,true);
  insert into public.households(name,created_by) values (coalesce(nullif(trim(p_name),''),'Household'),v_uid) returning id into v_hid;
  insert into public.household_members(household_id,user_id,display_name,role) values (v_hid,v_uid,v_name,'owner');
  insert into public.household_state(household_id,data) values (v_hid,v_data);
  return jsonb_build_object('householdId',v_hid,'displayName',v_name,'revision',0);
end;
$$;

create or replace function public.create_household_invite(p_invited_email text)
returns text language plpgsql security definer set search_path = public, extensions, pg_temp as $$
declare
  v_uid uuid := auth.uid(); v_hid uuid; v_code text; v_email text;
begin
  if v_uid is null then raise exception 'Sign in is required'; end if;
  select household_id into v_hid from public.household_members where user_id=v_uid and role='owner';
  if v_hid is null then raise exception 'Only the household owner can invite a member'; end if;
  if (select count(*) from public.household_members where household_id=v_hid) >= 2 then raise exception 'This household already has two members'; end if;
  v_email := lower(trim(coalesce(p_invited_email,'')));
  if v_email = '' or position('@' in v_email) < 2 then raise exception 'Enter a valid invitation email'; end if;
  v_code := encode(gen_random_bytes(24),'hex');
  insert into public.household_invites(household_id,invited_email,token_hash,created_by,expires_at)
    values (v_hid,v_email,encode(digest(v_code,'sha256'),'hex'),v_uid,now()+interval '7 days');
  return v_code;
end;
$$;

create or replace function public.preview_household_invite(p_code text)
returns jsonb language plpgsql security definer set search_path = public, extensions, pg_temp as $$
declare v_uid uuid := auth.uid(); v_email text; v_inv public.household_invites%rowtype; v_name text; v_data jsonb;
begin
  if v_uid is null then raise exception 'Sign in is required'; end if;
  v_email := lower(coalesce(auth.jwt()->>'email',''));
  select * into v_inv from public.household_invites
    where token_hash=encode(digest(coalesce(p_code,''),'sha256'),'hex');
  if not found or v_inv.accepted_at is not null or v_inv.expires_at < now() then raise exception 'Invitation is invalid, expired, or already used'; end if;
  if v_inv.invited_email <> v_email then raise exception 'This invitation was issued to a different email address'; end if;
  select h.name,s.data into v_name,v_data from public.households h join public.household_state s on s.household_id=h.id where h.id=v_inv.household_id;
  return jsonb_build_object('householdId',v_inv.household_id,'householdName',v_name,'state',v_data);
end;
$$;

create or replace function public.accept_household_invite(p_code text)
returns jsonb language plpgsql security definer set search_path = public, extensions, pg_temp as $$
declare
  v_uid uuid := auth.uid(); v_email text; v_name text; v_inv public.household_invites%rowtype;
begin
  if v_uid is null then raise exception 'Sign in is required'; end if;
  if exists(select 1 from public.household_members where user_id=v_uid) then raise exception 'This account already belongs to a household'; end if;
  v_email := lower(coalesce(auth.jwt()->>'email',''));
  select * into v_inv from public.household_invites
   where token_hash=encode(digest(coalesce(p_code,''),'sha256'),'hex')
   for update;
  if not found or v_inv.accepted_at is not null or v_inv.expires_at < now() then raise exception 'Invitation is invalid, expired, or already used'; end if;
  if v_inv.invited_email <> v_email then raise exception 'This invitation was issued to a different email address'; end if;
  perform 1 from public.households where id=v_inv.household_id for update;
  if (select count(*) from public.household_members where household_id=v_inv.household_id) >= 2 then raise exception 'This household already has two members'; end if;
  v_name := nullif(trim(auth.jwt()->'user_metadata'->>'full_name'),'');
  if v_name is null then v_name := split_part(v_email,'@',1); end if;
  insert into public.household_members(household_id,user_id,display_name,role) values (v_inv.household_id,v_uid,v_name,'member');
  update public.household_invites set accepted_by=v_uid,accepted_at=now() where id=v_inv.id;
  return jsonb_build_object('householdId',v_inv.household_id,'displayName',v_name);
end;
$$;

create or replace function public.update_my_member_settings(p_display_name text default null, p_preferences jsonb default null)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare v_uid uuid := auth.uid(); v_name text;
begin
  if v_uid is null then raise exception 'Sign in is required'; end if;
  if p_preferences is not null and jsonb_typeof(p_preferences) <> 'object' then raise exception 'Preferences must be an object'; end if;
  update public.household_members set
    display_name=coalesce(nullif(trim(p_display_name),''),display_name),
    preferences=coalesce(p_preferences,preferences)
    where user_id=v_uid returning display_name into v_name;
  if not found then raise exception 'Create or join a household first'; end if;
  return jsonb_build_object('displayName',v_name);
end;
$$;

create or replace function public.save_household_state(p_household_id uuid, p_expected_revision bigint, p_data jsonb, p_mutation_id uuid)
returns jsonb language plpgsql security definer set search_path = public, extensions, pg_temp as $$
declare
  v_uid uuid := auth.uid(); v_member public.household_members%rowtype; v_row public.household_state%rowtype;
  v_old jsonb; v_new jsonb; v_profiles jsonb := '[]'::jsonb; v_profile jsonb; v_transactions jsonb;
  v_tx jsonb; v_old_tx jsonb; v_tx_out jsonb; v_idx integer; v_pidx integer; v_now timestamptz := now();
  v_old_profile jsonb; v_old_entry jsonb; v_entry jsonb; v_entry_out jsonb; v_trash jsonb;
  v_restore_item jsonb; v_deleted_at timestamptz; v_purge_at timestamptz;
  v_hash text; v_mut public.household_mutations%rowtype; v_existing_id text; v_name text;
begin
  if v_uid is null then raise exception 'Sign in is required'; end if;
  if jsonb_typeof(p_data) is distinct from 'object' or jsonb_typeof(p_data->'profiles') is distinct from 'array' or p_mutation_id is null then raise exception 'Invalid budget data or mutation id'; end if;
  if exists(select 1 from jsonb_array_elements(p_data->'profiles') as p(value) where p.value->>'id' is null) or
     exists(select p.value->>'id' from jsonb_array_elements(p_data->'profiles') as p(value) group by p.value->>'id' having count(*)>1) then
    raise exception 'Profiles must have unique ids';
  end if;
  if exists(select 1 from jsonb_array_elements(p_data->'profiles') as p(value)
       cross join lateral jsonb_array_elements(coalesce(p.value->'transactions','[]'::jsonb)) as t(value)
       where t.value->>'id' is null) or
     exists(select t.value->>'id' from jsonb_array_elements(p_data->'profiles') as p(value)
       cross join lateral jsonb_array_elements(coalesce(p.value->'transactions','[]'::jsonb)) as t(value)
       group by t.value->>'id' having count(*)>1) then
    raise exception 'Transactions must have unique ids';
  end if;
  select * into v_member from public.household_members where household_id=p_household_id and user_id=v_uid;
  if not found then raise exception 'You do not have access to this household'; end if;
  select * into v_row from public.household_state where household_id=p_household_id for update;
  if not found then raise exception 'Household state does not exist'; end if;
  v_hash := encode(digest(p_data::text,'sha256'),'hex');
  select * into v_mut from public.household_mutations where household_id=p_household_id and mutation_id=p_mutation_id;
  if found then
    if v_mut.request_hash <> v_hash then raise exception 'Mutation id was already used for different data'; end if;
    return jsonb_build_object('ok',true,'revision',v_row.revision,'data',v_row.data,'duplicate',true);
  end if;
  if v_row.revision <> p_expected_revision then
    return jsonb_build_object('ok',false,'conflict',true,'revision',v_row.revision,'data',v_row.data);
  end if;
  v_old := v_row.data;
  v_name := v_member.display_name;
  if exists (
    select 1 from jsonb_array_elements(coalesce(v_old->'profiles','[]'::jsonb)) as oldp(value)
    where (jsonb_array_length(coalesce(oldp.value->'trash','[]'::jsonb))>0
        or jsonb_array_length(coalesce(oldp.value->'deletionLog','[]'::jsonb))>0)
      and not exists(select 1 from jsonb_array_elements(p_data->'profiles') as newp(value) where newp.value->>'id'=oldp.value->>'id')
  ) then raise exception 'A profile with recoverable Trash cannot be removed'; end if;
  for v_profile, v_pidx in select value, ordinality::integer-1 from jsonb_array_elements(p_data->'profiles') with ordinality loop
    select oldp.value into v_old_profile from jsonb_array_elements(coalesce(v_old->'profiles','[]'::jsonb)) as oldp(value)
      where oldp.value->>'id'=v_profile->>'id' limit 1;
    v_old_profile := coalesce(v_old_profile,'{"trash":[],"deletionLog":[]}'::jsonb);
    if exists (
      select 1 from jsonb_array_elements(coalesce(v_old_profile->'deletionLog','[]'::jsonb)) as log(value)
      where (log.value->>'kind'='category' and exists(select 1 from jsonb_array_elements(coalesce(v_profile->'categories','[]'::jsonb)) as x(value) where x.value->>'id'=log.value->>'id'))
         or (log.value->>'kind'='account' and exists(select 1 from jsonb_array_elements(coalesce(v_profile->'wallets','[]'::jsonb)) as x(value) where x.value->>'id'=log.value->>'id'))
         or (log.value->>'kind'='transaction' and exists(select 1 from jsonb_array_elements(coalesce(v_profile->'transactions','[]'::jsonb)) as x(value) where x.value->>'id'=log.value->>'id'))
    ) then raise exception 'A permanently deleted record cannot be reintroduced from an offline copy'; end if;
    for v_old_entry in
      select oldentry.value from jsonb_array_elements(coalesce(v_old_profile->'trash','[]'::jsonb)) as oldentry(value)
      where not exists(select 1 from jsonb_array_elements(coalesce(v_profile->'trash','[]'::jsonb)) as currententry(value) where currententry.value->>'id'=oldentry.value->>'id')
    loop
      if coalesce(nullif(v_old_entry->>'purgeAt','')::timestamptz,'-infinity'::timestamptz)<=v_now then raise exception 'This Trash item has passed its recovery deadline'; end if;
      if not exists(select 1 from jsonb_array_elements(coalesce(v_profile->'restoreClaims','[]'::jsonb)) as claim(value) where claim.value->>'id'=v_old_entry->>'id') then
        raise exception 'A Trash item can only be removed by an explicit restore';
      end if;
      for v_restore_item in select entry.value from jsonb_array_elements(coalesce(v_old_entry->'items','[]'::jsonb)) as entry(value) loop
        if v_restore_item->>'kind'='category' and not exists(select 1 from jsonb_array_elements(coalesce(v_profile->'categories','[]'::jsonb)) as x(value) where x.value->>'id'=v_restore_item->'item'->>'id') then raise exception 'Restore the complete deleted category group'; end if;
        if v_restore_item->>'kind'='account' and not exists(select 1 from jsonb_array_elements(coalesce(v_profile->'wallets','[]'::jsonb)) as x(value) where x.value->>'id'=v_restore_item->'item'->>'id') then raise exception 'Restore the complete deleted account group'; end if;
        if v_restore_item->>'kind'='transaction' and not exists(select 1 from jsonb_array_elements(coalesce(v_profile->'transactions','[]'::jsonb)) as x(value) where x.value->>'id'=v_restore_item->'item'->>'id') then raise exception 'Restore the complete deleted transaction group'; end if;
      end loop;
    end loop;
    if exists (
      select 1 from jsonb_array_elements(coalesce(v_profile->'trash','[]'::jsonb)) as e(value)
      cross join lateral jsonb_array_elements(coalesce(e.value->'items','[]'::jsonb)) as item(value)
      where (item.value->>'kind'='category' and exists(select 1 from jsonb_array_elements(coalesce(v_profile->'categories','[]'::jsonb)) as x(value) where x.value->>'id'=item.value->'item'->>'id'))
         or (item.value->>'kind'='account' and exists(select 1 from jsonb_array_elements(coalesce(v_profile->'wallets','[]'::jsonb)) as x(value) where x.value->>'id'=item.value->'item'->>'id'))
         or (item.value->>'kind'='transaction' and exists(select 1 from jsonb_array_elements(coalesce(v_profile->'transactions','[]'::jsonb)) as x(value) where x.value->>'id'=item.value->'item'->>'id'))
    ) then raise exception 'A record cannot be active and in Trash at the same time'; end if;
    v_transactions := '[]'::jsonb;
    if jsonb_typeof(v_profile->'transactions')='array' then
      for v_tx, v_idx in select value, ordinality::integer-1 from jsonb_array_elements(v_profile->'transactions') with ordinality loop
        v_existing_id := v_tx->>'id';
        select oldtx.value into v_old_tx from jsonb_array_elements(coalesce((
          select old_profile.value->'transactions' from jsonb_array_elements(v_old->'profiles') as old_profile(value)
          where old_profile.value->>'id'=v_profile->>'id' limit 1
        ),'[]'::jsonb)) as oldtx(value) where oldtx.value->>'id'=v_existing_id limit 1;
        if v_old_tx is null then
          v_tx_out := v_tx || jsonb_build_object('authorId',v_uid,'authorName',v_name,'createdAt',v_now,'updatedBy',v_uid,'updatedByName',v_name,'updatedAt',v_now);
        elsif (v_old_tx - 'authorId' - 'authorName' - 'createdAt' - 'updatedBy' - 'updatedByName' - 'updatedAt') is distinct from
              (v_tx - 'authorId' - 'authorName' - 'createdAt' - 'updatedBy' - 'updatedByName' - 'updatedAt') then
          v_tx_out := v_tx || jsonb_build_object(
            'authorId',coalesce(v_old_tx->'authorId',to_jsonb(v_uid)),
            'authorName',coalesce(v_old_tx->'authorName',to_jsonb(v_name)),
            'createdAt',coalesce(v_old_tx->'createdAt',to_jsonb(v_now)),
            'updatedBy',to_jsonb(v_uid),'updatedByName',to_jsonb(v_name),'updatedAt',to_jsonb(v_now));
        else
          v_tx_out := v_tx || jsonb_build_object(
            'authorId',coalesce(v_old_tx->'authorId',to_jsonb(v_uid)),
            'authorName',coalesce(v_old_tx->'authorName',to_jsonb(v_name)),
            'createdAt',coalesce(v_old_tx->'createdAt',to_jsonb(v_now)),
            'updatedBy',coalesce(v_old_tx->'updatedBy',to_jsonb(v_uid)),
            'updatedByName',coalesce(v_old_tx->'updatedByName',to_jsonb(v_name)),
            'updatedAt',coalesce(v_old_tx->'updatedAt',to_jsonb(v_now)));
        end if;
        v_transactions := v_transactions || jsonb_build_array(v_tx_out);
      end loop;
      v_profile := jsonb_set(v_profile,'{transactions}',v_transactions,true);
    end if;
    v_trash := '[]'::jsonb;
    for v_entry in select entry.value from jsonb_array_elements(coalesce(v_profile->'trash','[]'::jsonb)) as entry(value) loop
      select oldentry.value into v_old_entry from jsonb_array_elements(coalesce(v_old_profile->'trash','[]'::jsonb)) as oldentry(value)
        where oldentry.value->>'id'=v_entry->>'id' limit 1;
      if v_old_entry is not null then
        v_entry_out := v_old_entry;
      else
        v_deleted_at := v_now;
        v_purge_at := v_now+interval '30 days';
        v_entry_out := v_entry || jsonb_build_object('deletedAt',v_deleted_at,'purgeAt',v_purge_at,'deletedById',v_uid,'deletedByName',v_name);
      end if;
      v_trash := v_trash || jsonb_build_array(v_entry_out);
    end loop;
    v_profile := jsonb_set(v_profile,'{trash}',v_trash,true);
    v_profile := jsonb_set(v_profile,'{deletionLog}',coalesce(v_old_profile->'deletionLog','[]'::jsonb),true);
    v_profile := v_profile - 'restoreClaims';
    v_profiles := v_profiles || jsonb_build_array(v_profile);
  end loop;
  v_new := jsonb_set(p_data,'{profiles}',v_profiles,true);
  update public.household_state set data=v_new,revision=revision+1,updated_at=v_now,updated_by=v_uid where household_id=p_household_id returning * into v_row;
  insert into public.household_mutations(household_id,mutation_id,request_hash,result_revision) values (p_household_id,p_mutation_id,v_hash,v_row.revision);
  delete from public.household_mutations where household_id=p_household_id and created_at < now()-interval '30 days';
  return jsonb_build_object('ok',true,'revision',v_row.revision,'data',v_new,'duplicate',false);
end;
$$;

-- Recoverable Trash lives in household_state JSON so existing household rows need
-- no backfill. This job removes expired contents, retains id-only tombstones to
-- prevent stale offline devices from resurrecting purged records, and publishes
-- a new revision so every connected device receives the purge.
create or replace function public.purge_expired_household_trash()
returns integer language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_row public.household_state%rowtype; v_profile jsonb; v_profiles jsonb; v_entry jsonb;
  v_item jsonb; v_trash jsonb; v_log jsonb; v_new_data jsonb; v_now timestamptz := now();
  v_profile_changed boolean; v_state_changed boolean; v_purged integer := 0;
begin
  for v_row in select * from public.household_state for update loop
    v_profiles := '[]'::jsonb; v_state_changed := false;
    for v_profile in select item.value from jsonb_array_elements(coalesce(v_row.data->'profiles','[]'::jsonb)) as item(value) loop
      v_trash := '[]'::jsonb; v_log := coalesce(v_profile->'deletionLog','[]'::jsonb); v_profile_changed := false;
      for v_entry in select item.value from jsonb_array_elements(coalesce(v_profile->'trash','[]'::jsonb)) as item(value) loop
        if coalesce(nullif(v_entry->>'purgeAt','')::timestamptz,'-infinity'::timestamptz)<=v_now then
          for v_item in select item.value from jsonb_array_elements(coalesce(v_entry->'items','[]'::jsonb)) as item(value) loop
            if v_item->'item'->>'id' is not null and v_item->>'kind' in ('category','account','transaction') then
              v_log := v_log || jsonb_build_array(jsonb_build_object('id',v_item->'item'->>'id','kind',v_item->>'kind','profileId',v_profile->>'id','deletedAt',v_entry->>'deletedAt','purgedAt',v_now));
            end if;
          end loop;
          v_profile_changed := true; v_state_changed := true; v_purged := v_purged+1;
        else
          v_trash := v_trash || jsonb_build_array(v_entry);
        end if;
      end loop;
      if v_profile_changed then
        v_profile := jsonb_set(v_profile,'{trash}',v_trash,true);
        v_profile := jsonb_set(v_profile,'{deletionLog}',v_log,true);
      end if;
      v_profiles := v_profiles || jsonb_build_array(v_profile);
    end loop;
    if v_state_changed then
      v_new_data := jsonb_set(v_row.data,'{profiles}',v_profiles,true);
      update public.household_state set data=v_new_data,revision=revision+1,updated_at=v_now,updated_by=null where household_id=v_row.household_id;
    end if;
  end loop;
  return v_purged;
end;
$$;

revoke all on function public.purge_expired_household_trash() from public, anon, authenticated;

-- pg_cron is available on Supabase Free. Replace the named schedule idempotently
-- whenever this schema is rerun.
create extension if not exists pg_cron with schema pg_catalog;
do $$
declare v_job_id bigint;
begin
  select jobid into v_job_id from cron.job where jobname='tally-purge-expired-trash' limit 1;
  if v_job_id is not null then perform cron.unschedule(v_job_id); end if;
  perform cron.schedule('tally-purge-expired-trash','17 * * * *','select public.purge_expired_household_trash();');
end $$;

revoke all on function public.get_my_household() from public, anon;
revoke all on function public.create_household(text,jsonb) from public, anon;
revoke all on function public.create_household_invite(text) from public, anon;
revoke all on function public.preview_household_invite(text) from public, anon;
revoke all on function public.accept_household_invite(text) from public, anon;
revoke all on function public.update_my_member_settings(text,jsonb) from public, anon;
revoke all on function public.save_household_state(uuid,bigint,jsonb,uuid) from public, anon;
grant execute on function public.get_my_household() to authenticated;
grant execute on function public.create_household(text,jsonb) to authenticated;
grant execute on function public.create_household_invite(text) to authenticated;
grant execute on function public.preview_household_invite(text) to authenticated;
grant execute on function public.accept_household_invite(text) to authenticated;
grant execute on function public.update_my_member_settings(text,jsonb) to authenticated;
grant execute on function public.save_household_state(uuid,bigint,jsonb,uuid) to authenticated;

do $$ begin
  if not exists (select 1 from pg_publication_tables where pubname='supabase_realtime' and schemaname='public' and tablename='household_state') then
    alter publication supabase_realtime add table public.household_state;
  end if;
  if not exists (select 1 from pg_publication_tables where pubname='supabase_realtime' and schemaname='public' and tablename='household_members') then
    alter publication supabase_realtime add table public.household_members;
  end if;
exception when duplicate_object then null;
end $$;
