begin;

create table if not exists public.custom_topics (
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  id uuid not null,
  title text not null check (char_length(btrim(title)) between 1 and 40),
  description text not null default '' check (char_length(description) <= 100),
  created_at timestamptz not null default now(),
  revision integer not null default 0,
  primary key (user_id, id)
);

alter table public.custom_topics enable row level security;
revoke all on public.custom_topics from anon;
grant select, insert, update, delete on public.custom_topics to authenticated;

do $migration$
begin
  if not exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'custom_topics' and policyname = 'Own custom topics'
  ) then
    create policy "Own custom topics"
      on public.custom_topics for all to authenticated
      using (user_id = (select auth.uid()))
      with check (user_id = (select auth.uid()));
  end if;
end
$migration$;

commit;
