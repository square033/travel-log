-- 새로 만든 Supabase 프로젝트에서 "permission denied for table trips" 가 날 때 실행하세요.
-- 앱(로그인한 사용자 = authenticated 역할)에 필요한 최소 권한만 줘요. 실제 접근 범위는 RLS 정책이 제한해요.
grant usage on schema public to authenticated;
revoke all on trips, trip_members from anon;
revoke insert, update on trips from authenticated;
grant select, delete on trips to authenticated;
grant insert (code, data) on trips to authenticated;
grant update (data, updated_at) on trips to authenticated;
grant select, delete on trip_members to authenticated;
grant execute on function is_member(text) to authenticated;
grant execute on function join_trip(text,text) to authenticated;
