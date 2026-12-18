-- 트립로그 Supabase 스키마 (새 프로젝트용 전체 실행 스크립트)
-- 이미 운영 중인 DB라면 migrations/001_security.sql 만 실행하세요.

create extension if not exists pgcrypto;

create table trips (
  code text primary key,
  data jsonb default '{}'::jsonb,
  owner_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  join_secret text not null default encode(gen_random_bytes(8),'hex'),
  updated_at timestamptz default now()
);
create table trip_members (
  code text not null references trips(code) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  primary key (code, user_id)
);
alter table trips enable row level security;
alter table trip_members enable row level security;

create or replace function is_member(t text) returns boolean
language sql security definer stable
set search_path = public
as $$
  select exists(select 1 from public.trip_members m where m.code=t and m.user_id=auth.uid());
$$;

create policy "trip read"   on trips for select using (owner_id=auth.uid() or is_member(code));
create policy "trip insert" on trips for insert with check (owner_id=auth.uid());
create policy "trip update" on trips for update
  using (owner_id=auth.uid() or is_member(code))
  with check (owner_id=auth.uid() or is_member(code));
create policy "trip delete" on trips for delete using (owner_id=auth.uid());
create policy "mem read"    on trip_members for select using (user_id=auth.uid());
create policy "mem leave"   on trip_members for delete using (user_id=auth.uid());

-- 앱에서는 data / updated_at 만 바꿀 수 있어요.
-- (멤버가 owner_id 를 자기 것으로 바꿔 여행을 가로채거나, code·join_secret 을 바꾸는 것을 막아요)
-- 최근 Supabase 프로젝트는 API 역할에 테이블 권한을 자동으로 주지 않아서 명시적으로 줘요.
-- (없으면 앱에서 "permission denied for table trips" 로 불러오기가 실패해요)
grant usage on schema public to authenticated;
revoke all on trips, trip_members from anon;
revoke insert, update on trips from authenticated;
grant select, delete on trips to authenticated;
grant insert (code, data) on trips to authenticated;
grant update (data, updated_at) on trips to authenticated;
grant select, delete on trip_members to authenticated;
grant execute on function is_member(text) to authenticated;

create or replace function join_trip(p_code text, p_secret text) returns boolean
language plpgsql security definer
set search_path = public
as $$
begin
  if auth.uid() is null then
    return false;
  end if;
  if not exists(select 1 from public.trips where code=p_code and join_secret=p_secret) then
    return false;
  end if;
  insert into public.trip_members(code,user_id) values(p_code,auth.uid()) on conflict do nothing;
  return true;
end; $$;

revoke execute on function join_trip(text,text) from anon;
grant execute on function join_trip(text,text) to authenticated;
