-- ============================================================================
-- 체육대회 실시간 점수판 — Supabase 스키마 (무료 플랜 기준)
-- Supabase 대시보드 → SQL Editor 에서 이 파일 전체를 실행하세요.
-- 여러 번 실행해도 안전하도록(idempotent) 작성했습니다.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. 테이블
-- ----------------------------------------------------------------------------

create table if not exists public.settings (
  id integer primary key default 1 check (id = 1),
  school_name text not null default '체육대회',
  festival_name text not null default '2026학년도 체육대회',
  admin_name text not null default '최성령',
  admin_password text not null default '1234',
  updated_at timestamptz not null default now()
);

create table if not exists public.grades (
  id text primary key,
  name text not null,
  sort_order integer not null default 0,
  created_at timestamptz not null default now()
);

create table if not exists public.classes (
  id text primary key,
  grade_id text not null references public.grades(id) on delete cascade,
  name text not null,
  sort_order integer not null default 0,
  created_at timestamptz not null default now()
);

create table if not exists public.events (
  id text primary key,
  name text not null,
  grade_ids text[] not null default '{}',
  mode text not null default 'rank_direct' check (mode in ('rank_direct', 'rank', 'direct')),
  rank_points integer[] not null default '{10,8,6,4,2,1}',
  direct_label text not null default '가산점',
  sort_order integer not null default 0,
  created_at timestamptz not null default now()
);

-- 교사 계정: 비밀번호가 들어 있으므로 익명 키로 직접 조회할 수 없다 (아래 RLS + RPC 참고)
create table if not exists public.teachers (
  id text primary key,
  name text not null unique,
  password text not null default '1234',
  created_at timestamptz not null default now()
);

create table if not exists public.scores (
  event_id text not null references public.events(id) on delete cascade,
  class_id text not null references public.classes(id) on delete cascade,
  rank integer,
  direct integer not null default 0,
  updated_by text,
  updated_at timestamptz not null default now(),
  primary key (event_id, class_id)
);

create table if not exists public.logs (
  id text primary key,
  at timestamptz not null default now(),
  teacher_name text,
  event_id text,
  event_name text,
  grade_id text,
  grade_name text,
  class_id text,
  class_name text,
  summary text
);

create index if not exists logs_at_idx on public.logs (at desc);

-- ----------------------------------------------------------------------------
-- 2. Row Level Security
--    · 점수판 공개 데이터(설정 일부·학년·반·종목·점수·기록)는 익명 키로 읽기/쓰기 허용
--    · settings(관리자 비밀번호 포함)와 teachers(비밀번호 포함)는 직접 접근 차단
--      → 공개 뷰(settings_public, teachers_public)와 RPC 함수로만 접근
-- ----------------------------------------------------------------------------

alter table public.settings enable row level security;
alter table public.grades enable row level security;
alter table public.classes enable row level security;
alter table public.events enable row level security;
alter table public.teachers enable row level security;
alter table public.scores enable row level security;
alter table public.logs enable row level security;

do $$
declare
  t text;
begin
  foreach t in array array['grades', 'classes', 'events', 'scores', 'logs'] loop
    execute format('drop policy if exists "public_all_%s" on public.%I', t, t);
    execute format(
      'create policy "public_all_%s" on public.%I for all to anon, authenticated using (true) with check (true)',
      t, t
    );
  end loop;
end $$;

-- settings / teachers 는 정책 없음(= 익명 접근 불가). 아래 보안 정의(superuser 소유) 뷰·함수로만 노출된다.

-- ----------------------------------------------------------------------------
-- 3. 공개 뷰 (비밀번호 컬럼 제외)
-- ----------------------------------------------------------------------------

create or replace view public.settings_public as
  select id, school_name, festival_name, admin_name, updated_at from public.settings;

create or replace view public.teachers_public as
  select id, name, created_at from public.teachers;

grant select on public.settings_public to anon, authenticated;
grant select on public.teachers_public to anon, authenticated;

-- ----------------------------------------------------------------------------
-- 4. RPC 함수 (로그인·관리자 작업) — security definer
-- ----------------------------------------------------------------------------

create or replace function public.app_login(p_name text, p_password text, p_role text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  s record;
  t record;
  new_id text;
  nm text := btrim(coalesce(p_name, ''));
  pw text := coalesce(p_password, '');
begin
  if nm = '' then
    return jsonb_build_object('ok', false, 'error', '이름을 입력해 주세요.');
  end if;
  if pw = '' then
    return jsonb_build_object('ok', false, 'error', '비밀번호를 입력해 주세요.');
  end if;

  if coalesce(p_role, 'teacher') = 'admin' then
    select * into s from settings where id = 1;
    if s.admin_name = nm and s.admin_password = pw then
      return jsonb_build_object('ok', true, 'user', jsonb_build_object('role', 'admin', 'name', nm));
    end if;
    return jsonb_build_object('ok', false, 'error', '관리자 이름 또는 비밀번호가 올바르지 않습니다.');
  end if;

  select * into t from teachers where name = nm;
  if not found then
    if pw <> '1234' then
      return jsonb_build_object('ok', false, 'error', '등록되지 않은 이름입니다. 새 교사는 기본 비밀번호 1234로 등록할 수 있습니다.');
    end if;
    new_id := 't-' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 8);
    insert into teachers (id, name, password) values (new_id, nm, '1234');
    return jsonb_build_object('ok', true, 'user', jsonb_build_object('role', 'teacher', 'name', nm, 'id', new_id));
  end if;

  if t.password = pw then
    return jsonb_build_object('ok', true, 'user', jsonb_build_object('role', 'teacher', 'name', t.name, 'id', t.id));
  end if;
  return jsonb_build_object('ok', false, 'error', '비밀번호가 올바르지 않습니다.');
end;
$$;

create or replace function public.app_teacher_save(
  p_admin_password text, p_id text, p_name text, p_password text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  s record;
  nm text := nullif(btrim(coalesce(p_name, '')), '');
  pw text := nullif(btrim(coalesce(p_password, '')), '');
  new_id text;
begin
  select * into s from settings where id = 1;
  if s.admin_password is distinct from coalesce(p_admin_password, '') then
    return jsonb_build_object('ok', false, 'error', '관리자 비밀번호가 올바르지 않습니다.');
  end if;

  if p_id is null or p_id = '' then
    if nm is null then
      return jsonb_build_object('ok', false, 'error', '교사 이름을 입력해 주세요.');
    end if;
    if length(nm) > 20 then
      return jsonb_build_object('ok', false, 'error', '교사 이름은 20자 이내로 입력해 주세요.');
    end if;
    if pw is not null and length(pw) < 4 then
      return jsonb_build_object('ok', false, 'error', '비밀번호는 4자 이상이어야 합니다.');
    end if;
    new_id := 't-' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 8);
    begin
      insert into teachers (id, name, password) values (new_id, nm, coalesce(pw, '1234'));
    exception when unique_violation then
      return jsonb_build_object('ok', false, 'error', '이미 등록된 교사 이름입니다.');
    end;
    return jsonb_build_object('ok', true, 'id', new_id);
  end if;

  if nm is not null then
    if length(nm) > 20 then
      return jsonb_build_object('ok', false, 'error', '교사 이름은 20자 이내로 입력해 주세요.');
    end if;
    begin
      update teachers set name = nm where id = p_id;
    exception when unique_violation then
      return jsonb_build_object('ok', false, 'error', '이미 등록된 교사 이름입니다.');
    end;
  end if;
  if pw is not null then
    if length(pw) < 4 then
      return jsonb_build_object('ok', false, 'error', '비밀번호는 4자 이상이어야 합니다.');
    end if;
    update teachers set password = pw where id = p_id;
  end if;
  if not exists (select 1 from teachers where id = p_id) then
    return jsonb_build_object('ok', false, 'error', '교사를 찾을 수 없습니다.');
  end if;
  return jsonb_build_object('ok', true);
end;
$$;

create or replace function public.app_teacher_delete(p_admin_password text, p_id text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare s record;
begin
  select * into s from settings where id = 1;
  if s.admin_password is distinct from coalesce(p_admin_password, '') then
    return jsonb_build_object('ok', false, 'error', '관리자 비밀번호가 올바르지 않습니다.');
  end if;
  delete from teachers where id = p_id;
  return jsonb_build_object('ok', true);
end;
$$;

create or replace function public.app_admin_update_settings(
  p_admin_password text,
  p_school_name text,
  p_festival_name text,
  p_admin_name text,
  p_new_admin_password text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare s record;
begin
  select * into s from settings where id = 1;
  if s.admin_password is distinct from coalesce(p_admin_password, '') then
    return jsonb_build_object('ok', false, 'error', '관리자 비밀번호가 올바르지 않습니다.');
  end if;
  if p_school_name is not null and length(btrim(p_school_name)) > 0 then
    update settings set school_name = left(btrim(p_school_name), 40) where id = 1;
  end if;
  if p_festival_name is not null and length(btrim(p_festival_name)) > 0 then
    update settings set festival_name = left(btrim(p_festival_name), 60) where id = 1;
  end if;
  if p_admin_name is not null and length(btrim(p_admin_name)) > 0 then
    update settings set admin_name = left(btrim(p_admin_name), 30) where id = 1;
  end if;
  if p_new_admin_password is not null and length(btrim(p_new_admin_password)) > 0 then
    if length(btrim(p_new_admin_password)) < 4 then
      return jsonb_build_object('ok', false, 'error', '관리자 비밀번호는 4자 이상이어야 합니다.');
    end if;
    update settings set admin_password = btrim(p_new_admin_password) where id = 1;
  end if;
  update settings set updated_at = now() where id = 1;
  return jsonb_build_object('ok', true);
end;
$$;

grant execute on function public.app_login(text, text, text) to anon, authenticated;
grant execute on function public.app_teacher_save(text, text, text, text) to anon, authenticated;
grant execute on function public.app_teacher_delete(text, text) to anon, authenticated;
grant execute on function public.app_admin_update_settings(text, text, text, text, text) to anon, authenticated;

-- ----------------------------------------------------------------------------
-- 5. 실시간(Realtime) 발행에 테이블 추가
-- ----------------------------------------------------------------------------

do $$
declare
  t text;
begin
  foreach t in array array['settings', 'grades', 'classes', 'events', 'scores', 'logs'] loop
    if not exists (
      select 1 from pg_publication_tables
      where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = t
    ) then
      execute format('alter publication supabase_realtime add table public.%I', t);
    end if;
  end loop;
exception when others then
  raise notice 'Realtime publication 설정을 건너뜁니다: %', sqlerrm;
end $$;

-- ----------------------------------------------------------------------------
-- 6. 기본 시드 데이터 (로컬 모드와 동일한 기본값)
--    · 1~3학년 각 6반, 종목 5개, 교사 4명(기본 비밀번호 1234), 관리자 최성령/1234
-- ----------------------------------------------------------------------------

insert into public.settings (id, school_name, festival_name, admin_name, admin_password)
values (1, '체육대회', '2026학년도 체육대회', '최성령', '1234')
on conflict (id) do nothing;

insert into public.grades (id, name, sort_order) values
  ('g1', '1학년', 1), ('g2', '2학년', 2), ('g3', '3학년', 3)
on conflict (id) do nothing;

insert into public.classes (id, grade_id, name, sort_order) values
  ('g1-c1', 'g1', '1반', 1), ('g1-c2', 'g1', '2반', 2), ('g1-c3', 'g1', '3반', 3),
  ('g1-c4', 'g1', '4반', 4), ('g1-c5', 'g1', '5반', 5), ('g1-c6', 'g1', '6반', 6),
  ('g2-c1', 'g2', '1반', 1), ('g2-c2', 'g2', '2반', 2), ('g2-c3', 'g2', '3반', 3),
  ('g2-c4', 'g2', '4반', 4), ('g2-c5', 'g2', '5반', 5), ('g2-c6', 'g2', '6반', 6),
  ('g3-c1', 'g3', '1반', 1), ('g3-c2', 'g3', '2반', 2), ('g3-c3', 'g3', '3반', 3),
  ('g3-c4', 'g3', '4반', 4), ('g3-c5', 'g3', '5반', 5), ('g3-c6', 'g3', '6반', 6)
on conflict (id) do nothing;

insert into public.events (id, name, grade_ids, mode, rank_points, direct_label, sort_order) values
  ('ev-50m', '50m 달리기', '{g1,g2,g3}', 'rank_direct', '{10,8,6,4,2,1}', '가산점', 1),
  ('ev-jumprope', '줄넘기', '{g1,g2,g3}', 'rank', '{10,8,6,4,2,1}', '가산점', 2),
  ('ev-dodgeball', '피구', '{g1,g2,g3}', 'rank_direct', '{10,8,6,4,2,1}', '가산점', 3),
  ('ev-relay', '이어달리기', '{g1,g2,g3}', 'rank', '{10,8,6,4,2,1}', '가산점', 4),
  ('ev-cheer', '응원·질서 점수', '{g1,g2,g3}', 'direct', '{10,8,6,4,2,1}', '가점', 5)
on conflict (id) do nothing;

insert into public.teachers (id, name, password) values
  ('t1', '김민수', '1234'), ('t2', '이지영', '1234'),
  ('t3', '박서준', '1234'), ('t4', '최유진', '1234')
on conflict (id) do nothing;

-- ============================================================================
-- (선택) 운영 전 꼭 바꿔 두면 좋은 것
--   · 관리자 비밀번호: 앱의 [관리자 → 점수 초기화·설정] 화면에서 변경하거나
--     update public.settings set admin_password = '새비밀번호' where id = 1;
--   · 익명 사용자의 점수 쓰기를 막고 싶다면 README의 '보안 참고'를 보세요.
-- ============================================================================
