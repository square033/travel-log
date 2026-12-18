-- 운영 중인 DB에 보안 보강을 적용하는 마이그레이션
-- Supabase → SQL Editor 에서 한 번 실행하세요. 데이터는 바뀌지 않아요.

-- 1) 업데이트 정책에 WITH CHECK 명시
drop policy if exists "trip update" on trips;
create policy "trip update" on trips for update
  using (owner_id=auth.uid() or is_member(code))
  with check (owner_id=auth.uid() or is_member(code));

-- 2) 컬럼 단위 권한: 앱은 data / updated_at 만 수정 가능
--    (멤버가 owner_id 를 바꿔 여행을 가로채고 삭제하는 것을 막아요)
revoke insert, update on trips from anon, authenticated;
grant insert (code, data) on trips to authenticated;
grant update (data, updated_at) on trips to authenticated;

-- 3) security definer 함수의 search_path 고정
create or replace function is_member(t text) returns boolean
language sql security definer stable
set search_path = public
as $$
  select exists(select 1 from public.trip_members m where m.code=t and m.user_id=auth.uid());
$$;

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
