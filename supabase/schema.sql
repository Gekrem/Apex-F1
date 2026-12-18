create extension if not exists pgcrypto;
create extension if not exists unaccent;

create or replace function public.online_norm(v text)
returns text language sql immutable parallel safe
as $fn$ select regexp_replace(translate(lower(unaccent(coalesce(v,''))), 'ı', 'i'), '[^a-z0-9]', '', 'g') $fn$;

create table if not exists public.online_rooms (
 id uuid primary key default gen_random_uuid(),
 code text not null unique,
 host_id uuid not null references auth.users(id) on delete cascade,
 status text not null default 'waiting' check(status in ('waiting','playing','finished')),
 current_round int not null default 1 check(current_round between 1 and 10),
 clue_count int not null default 2 check(clue_count between 2 and 10),
 current_clues jsonb not null default '[]'::jsonb,
 winner_id uuid references auth.users(id),
 round_result text,
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now()
);
create table if not exists public.online_room_players (
 room_id uuid not null references public.online_rooms(id) on delete cascade,
 user_id uuid not null references auth.users(id) on delete cascade,
 display_name text not null check(char_length(display_name) between 1 and 20),
 score int not null default 0,
 connected boolean not null default true,
 joined_at timestamptz not null default now(),
 last_seen timestamptz not null default now(),
 primary key(room_id,user_id)
);
create table if not exists public.online_room_rounds (
 room_id uuid not null references public.online_rooms(id) on delete cascade,
 round_no int not null check(round_no between 1 and 10),
 clubs jsonb not null,
 answer_key text not null,
 answer_keys jsonb not null default '[]'::jsonb,
 answer_display text not null,
 primary key(room_id,round_no)
);
alter table public.online_room_rounds add column if not exists answer_keys jsonb not null default '[]'::jsonb;

create table if not exists public.online_room_events (
 id bigint generated always as identity primary key,
 room_id uuid not null references public.online_rooms(id) on delete cascade,
 event_type text not null,
 payload jsonb not null default '{}'::jsonb,
 created_at timestamptz not null default now()
);
alter table public.online_rooms enable row level security;
alter table public.online_room_players enable row level security;
alter table public.online_room_rounds enable row level security;
alter table public.online_room_events enable row level security;

create or replace function public.online_is_member(p_room uuid)
returns boolean language sql stable security definer set search_path=public,auth
as $fn$ select exists(select 1 from public.online_room_players where room_id=p_room and user_id=auth.uid()) $fn$;
drop policy if exists "room members can read rooms" on public.online_rooms;
create policy "room members can read rooms" on public.online_rooms for select to authenticated
using (public.online_is_member(id));
drop policy if exists "room members can read players" on public.online_room_players;
create policy "room members can read players" on public.online_room_players for select to authenticated
using (public.online_is_member(room_id));
drop policy if exists "room members can read events" on public.online_room_events;
create policy "room members can read events" on public.online_room_events for select to authenticated
using (public.online_is_member(room_id));
-- No direct client access to answer keys or writes. All mutations use the RPCs below.

create or replace function public.online_create_room(p_name text,p_rounds jsonb)
returns jsonb language plpgsql security definer set search_path=public,auth
as $fn$
declare v_uid uuid:=auth.uid(); v_room public.online_rooms; v_code text;
begin
 if v_uid is null then raise exception 'Giriş oturumu bulunamadı.'; end if;
 if char_length(trim(coalesce(p_name,''))) not between 1 and 20 then raise exception 'Oyuncu adı 1-20 karakter olmalı.'; end if;
 if jsonb_typeof(p_rounds)<>'array' or jsonb_array_length(p_rounds)<>10 then raise exception 'Oyun tam 10 tur olmalı.'; end if;
 loop
  v_code:=upper(substr(md5(random()::text||clock_timestamp()::text||v_uid::text),1,6));
  exit when not exists(select 1 from public.online_rooms where code=v_code and status<>'finished');
 end loop;
 insert into public.online_rooms(code,host_id) values(v_code,v_uid) returning * into v_room;
 insert into public.online_room_players(room_id,user_id,display_name) values(v_room.id,v_uid,trim(p_name));
 insert into public.online_room_rounds(room_id,round_no,clubs,answer_key,answer_keys,answer_display)
 select v_room.id,(x.ordinality)::int,x.item->'clubs',
        public.online_norm(x.item->>'answer'),
        coalesce((select jsonb_agg(public.online_norm(a.value)) from jsonb_array_elements_text(x.item->'answers') a(value)),jsonb_build_array(public.online_norm(x.item->>'answer'))),
        x.item->>'answer'
 from jsonb_array_elements(p_rounds) with ordinality as x(item,ordinality);
 if exists(select 1 from public.online_room_rounds where room_id=v_room.id and (jsonb_typeof(clubs)<>'array' or jsonb_array_length(clubs)<>2 or jsonb_typeof(answer_keys)<>'array' or jsonb_array_length(answer_keys)<1 or answer_key='')) then
  delete from public.online_rooms where id=v_room.id; raise exception 'Tur verileri geçersiz.';
 end if;
 insert into public.online_room_events(room_id,event_type,payload) values(v_room.id,'room_created',jsonb_build_object('name',trim(p_name)));
 return jsonb_build_object('room_id',v_room.id,'code',v_code);
end $fn$;

create or replace function public.online_join_room(p_code text,p_name text)
returns jsonb language plpgsql security definer set search_path=public,auth
as $fn$
declare v_uid uuid:=auth.uid(); v_room public.online_rooms; v_count int;
begin
 if v_uid is null then raise exception 'Giriş oturumu bulunamadı.'; end if;
 select * into v_room from public.online_rooms where code=upper(trim(p_code)) and status<>'finished' for update;
 if not found then raise exception 'Oda bulunamadı veya oyun tamamlandı.'; end if;
 if char_length(trim(coalesce(p_name,''))) not between 1 and 20 then raise exception 'Oyuncu adı 1-20 karakter olmalı.'; end if;
 select count(*) into v_count from public.online_room_players where room_id=v_room.id;
 if not exists(select 1 from public.online_room_players where room_id=v_room.id and user_id=v_uid) and v_count>=2 then raise exception 'Bu oda dolu.'; end if;
 if v_room.status='playing' and not exists(select 1 from public.online_room_players where room_id=v_room.id and user_id=v_uid) then raise exception 'Oyun başladı; bu odaya yeni oyuncu alınmıyor.'; end if;
 insert into public.online_room_players(room_id,user_id,display_name,connected,last_seen)
 values(v_room.id,v_uid,trim(p_name),true,now())
 on conflict(room_id,user_id) do update set connected=true,last_seen=now();
 insert into public.online_room_events(room_id,event_type,payload) values(v_room.id,'player_joined',jsonb_build_object('name',trim(p_name)));
 return jsonb_build_object('room_id',v_room.id,'code',v_room.code,'status',v_room.status);
end $fn$;

create or replace function public.online_start_room(p_room uuid)
returns jsonb language plpgsql security definer set search_path=public,auth
as $fn$
declare v_room public.online_rooms; v_count int; v_clues jsonb;
begin
 select * into v_room from public.online_rooms where id=p_room for update;
 if not found or v_room.host_id<>auth.uid() then raise exception 'Bu işlemi yalnızca oda sahibi yapabilir.'; end if;
 select count(*) into v_count from public.online_room_players where room_id=p_room;
 if v_count<>2 then raise exception 'Oyunu başlatmak için iki oyuncu da katılmalı.'; end if;
 select clubs into v_clues from public.online_room_rounds where room_id=p_room and round_no=1;
 update public.online_rooms set status='playing',current_round=1,clue_count=2,current_clues=(select jsonb_agg(c.value) from jsonb_array_elements(v_clues) with ordinality as c(value,ordinality) where c.ordinality<=2),winner_id=null,round_result=null,updated_at=now() where id=p_room;
 insert into public.online_room_events(room_id,event_type,payload) values(p_room,'game_started','{}'::jsonb);
 return jsonb_build_object('ok',true);
end $fn$;

create or replace function public.online_submit_answer(p_room uuid,p_answer text)
returns jsonb language plpgsql security definer set search_path=public,auth
as $fn$
declare v_room public.online_rooms; v_round public.online_room_rounds; v_correct boolean; v_points int; v_name text;
begin
 select * into v_room from public.online_rooms where id=p_room for update;
 if not found or v_room.status<>'playing' then raise exception 'Oyun aktif değil.'; end if;
 if not exists(select 1 from public.online_room_players where room_id=p_room and user_id=auth.uid()) then raise exception 'Bu odanın oyuncusu değilsin.'; end if;
 if v_room.winner_id is not null then return jsonb_build_object('correct',false,'finished',true); end if;
 select * into v_round from public.online_room_rounds where room_id=p_room and round_no=v_room.current_round;
 v_correct:=v_round.answer_keys @> jsonb_build_array(public.online_norm(p_answer));
 if not v_correct then return jsonb_build_object('correct',false,'finished',false); end if;
 v_points:=greatest(10,100-(v_room.clue_count-2)*15);
 update public.online_rooms set winner_id=auth.uid(),round_result=v_round.answer_display,updated_at=now() where id=p_room;
 update public.online_room_players set score=score+v_points,last_seen=now() where room_id=p_room and user_id=auth.uid() returning display_name into v_name;
 insert into public.online_room_events(room_id,event_type,payload) values(p_room,'round_won',jsonb_build_object('winner_id',auth.uid(),'winner_name',v_name,'answer',v_round.answer_display,'points',v_points));
 return jsonb_build_object('correct',true,'points',v_points,'answer',v_round.answer_display);
end $fn$;

create or replace function public.online_reveal_clue(p_room uuid)
returns jsonb language plpgsql security definer set search_path=public,auth
as $fn$
declare v_room public.online_rooms; v_clubs jsonb; v_next int; v_clue text;
begin
 select * into v_room from public.online_rooms where id=p_room for update;
 if not found or v_room.status<>'playing' or v_room.winner_id is not null then raise exception 'Bu turda ipucu açılamaz.'; end if;
 if not exists(select 1 from public.online_room_players where room_id=p_room and user_id=auth.uid()) then raise exception 'Bu odanın oyuncusu değilsin.'; end if;
 select clubs into v_clubs from public.online_room_rounds where room_id=p_room and round_no=v_room.current_round;
 v_next:=v_room.clue_count+1;
 if v_next>jsonb_array_length(v_clubs) then raise exception 'Açılabilecek başka takım yok.'; end if;
 v_clue:=v_clubs->>(v_next-1);
 update public.online_rooms set clue_count=v_next,current_clues=current_clues||jsonb_build_array(v_clue),updated_at=now() where id=p_room;
 insert into public.online_room_events(room_id,event_type,payload) values(p_room,'clue_revealed',jsonb_build_object('clue_count',v_next));
 return jsonb_build_object('clue',v_clue,'clue_count',v_next);
end $fn$;

create or replace function public.online_next_round(p_room uuid)
returns jsonb language plpgsql security definer set search_path=public,auth
as $fn$
declare v_room public.online_rooms; v_clues jsonb; v_next int;
begin
 select * into v_room from public.online_rooms where id=p_room for update;
 if not found or v_room.host_id<>auth.uid() then raise exception 'Sonraki turu yalnızca oda sahibi başlatabilir.'; end if;
 if v_room.winner_id is null and v_room.round_result is null then raise exception 'Önce tur tamamlanmalı.'; end if;
 v_next:=v_room.current_round+1;
 if v_next>10 then
  update public.online_rooms set status='finished',updated_at=now() where id=p_room;
  insert into public.online_room_events(room_id,event_type,payload) values(p_room,'game_finished','{}'::jsonb);
  return jsonb_build_object('finished',true);
 end if;
 select clubs into v_clues from public.online_room_rounds where room_id=p_room and round_no=v_next;
 update public.online_rooms set current_round=v_next,clue_count=2,current_clues=(select jsonb_agg(value) from jsonb_array_elements(v_clues) with ordinality where ordinality<=2),winner_id=null,round_result=null,updated_at=now() where id=p_room;
 insert into public.online_room_events(room_id,event_type,payload) values(p_room,'next_round',jsonb_build_object('round',v_next));
 return jsonb_build_object('finished',false,'round',v_next);
end $fn$;

create or replace function public.online_pass_round(p_room uuid)
returns jsonb language plpgsql security definer set search_path=public,auth
as $fn$
declare v_room public.online_rooms; v_round public.online_room_rounds;
begin
 select * into v_room from public.online_rooms where id=p_room for update;
 if not found or v_room.status<>'playing' or v_room.winner_id is not null or v_room.round_result is not null then raise exception 'Bu tur zaten tamamlandı.'; end if;
 if not public.online_is_member(p_room) then raise exception 'Bu odanın oyuncusu değilsin.'; end if;
 select * into v_round from public.online_room_rounds where room_id=p_room and round_no=v_room.current_round;
 update public.online_rooms set round_result='PAS GEÇİLDİ · '||v_round.answer_display,updated_at=now() where id=p_room;
 insert into public.online_room_events(room_id,event_type,payload) values(p_room,'round_passed',jsonb_build_object('answer',v_round.answer_display));
 return jsonb_build_object('ok',true,'answer',v_round.answer_display);
end $fn$;

create or replace function public.online_ping_room(p_room uuid)
returns jsonb language plpgsql security definer set search_path=public,auth
as $fn$
begin
 update public.online_room_players set connected=true,last_seen=now()
 where room_id=p_room and user_id=auth.uid();
 if not found then raise exception 'Bu odanın oyuncusu değilsin.'; end if;
 return jsonb_build_object('ok',true);
end $fn$;

create or replace function public.online_leave_room(p_room uuid)
returns jsonb language plpgsql security definer set search_path=public,auth
as $fn$
declare v_status text;
begin
 select status into v_status from public.online_rooms where id=p_room;
 if v_status='waiting' then
  delete from public.online_room_players where room_id=p_room and user_id=auth.uid();
 else
  update public.online_room_players set connected=false,last_seen=now() where room_id=p_room and user_id=auth.uid();
 end if;
 insert into public.online_room_events(room_id,event_type,payload) values(p_room,'player_left',jsonb_build_object('user_id',auth.uid()));
 return jsonb_build_object('ok',true);
end $fn$;

revoke all on function public.online_create_room(text,jsonb) from public, anon;
revoke all on function public.online_join_room(text,text) from public, anon;
revoke all on function public.online_start_room(uuid) from public, anon;
revoke all on function public.online_submit_answer(uuid,text) from public, anon;
revoke all on function public.online_reveal_clue(uuid) from public, anon;
revoke all on function public.online_next_round(uuid) from public, anon;
revoke all on function public.online_leave_room(uuid) from public, anon;
revoke all on function public.online_pass_round(uuid) from public, anon;
revoke all on function public.online_ping_room(uuid) from public, anon;
revoke all on function public.online_is_member(uuid) from public, anon;
grant execute on function public.online_is_member(uuid) to authenticated;
grant execute on function public.online_create_room(text,jsonb) to authenticated;
grant execute on function public.online_join_room(text,text) to authenticated;
grant execute on function public.online_start_room(uuid) to authenticated;
grant execute on function public.online_submit_answer(uuid,text) to authenticated;
grant execute on function public.online_reveal_clue(uuid) to authenticated;
grant execute on function public.online_next_round(uuid) to authenticated;
grant execute on function public.online_leave_room(uuid) to authenticated;
grant execute on function public.online_pass_round(uuid) to authenticated;
grant execute on function public.online_ping_room(uuid) to authenticated;
grant select on public.online_rooms,public.online_room_players,public.online_room_events to authenticated;

do $do$ begin
 alter publication supabase_realtime add table public.online_rooms;
exception when duplicate_object then null;
end $do$;
do $do$ begin
 alter publication supabase_realtime add table public.online_room_players;
exception when duplicate_object then null;
end $do$;
do $do$ begin
 alter publication supabase_realtime add table public.online_room_events;
exception when duplicate_object then null;
end $do$;
