create table if not exists public.finance_data (
  user_id uuid primary key references auth.users (id) on delete cascade,
  data jsonb not null,
  updated_at timestamptz not null default now()
);

alter table public.finance_data enable row level security;
revoke all on table public.finance_data from public, anon;
grant select, insert, update, delete on table public.finance_data to authenticated;

drop policy if exists "Users can read their own finance data" on public.finance_data;
create policy "Users can read their own finance data"
  on public.finance_data for select to authenticated
  using ((select auth.uid()) = user_id);

drop policy if exists "Users can create their own finance data" on public.finance_data;
create policy "Users can create their own finance data"
  on public.finance_data for insert to authenticated
  with check ((select auth.uid()) = user_id);

drop policy if exists "Users can update their own finance data" on public.finance_data;
create policy "Users can update their own finance data"
  on public.finance_data for update to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

drop policy if exists "Users can delete their own finance data" on public.finance_data;
create policy "Users can delete their own finance data"
  on public.finance_data for delete to authenticated
  using ((select auth.uid()) = user_id);

do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'finance_data'
  ) then
    execute 'alter publication supabase_realtime add table public.finance_data';
  end if;
end
$$;
