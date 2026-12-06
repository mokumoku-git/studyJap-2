create table if not exists public.practice_sessions (
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  id text not null,
  topic text not null,
  scene jsonb not null,
  messages jsonb not null check (jsonb_typeof(messages) = 'array'),
  analysis jsonb,
  status text not null check (status in ('in_progress', 'completed')),
  mode text not null check (mode in ('demo', 'personal')),
  created_at timestamptz not null,
  completed_at timestamptz,
  updated_at timestamptz not null default now(),
  revision integer not null default 0,
  primary key (user_id, id)
);

create index if not exists practice_sessions_user_date
  on public.practice_sessions (user_id, created_at desc, id);

alter table public.practice_sessions enable row level security;
revoke all on public.practice_sessions from anon;
grant select, insert, update, delete on public.practice_sessions to authenticated;

drop policy if exists "Own practice sessions" on public.practice_sessions;
create policy "Own practice sessions"
  on public.practice_sessions for all to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));
