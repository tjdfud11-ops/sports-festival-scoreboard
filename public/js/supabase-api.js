// Supabase 데이터 레이어 — Vercel 등 정적 호스팅 + Supabase 무료 플랜 배포용
// public/vendor/supabase.js (supabase-js v2 UMD)를 필요할 때만 불러온다.
import {
  DEFAULT_PASSWORD, modeHasRank, modeHasDirect, classesOfGrade,
  validateScoreItems, applyScoreItems, buildCsv,
} from './core.js';

let scriptPromise = null;
function loadSupabaseScript() {
  if (window.supabase && window.supabase.createClient) return Promise.resolve();
  if (scriptPromise) return scriptPromise;
  scriptPromise = new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = new URL('../vendor/supabase.js', import.meta.url).href;
    s.onload = () => resolve();
    s.onerror = () => reject(new Error('Supabase 라이브러리를 불러오지 못했습니다.'));
    document.head.appendChild(s);
  });
  return scriptPromise;
}

function hashString(str) {
  let h = 5381;
  for (let i = 0; i < str.length; i++) h = ((h << 5) + h + str.charCodeAt(i)) >>> 0;
  return String(h);
}

function rowToEvent(r) {
  return {
    id: r.id,
    name: r.name,
    gradeIds: r.grade_ids || [],
    mode: r.mode,
    rankPoints: r.rank_points || [],
    directLabel: r.direct_label || '가산점',
    order: r.sort_order ?? 0,
  };
}

export async function createSupabaseApi(cfg) {
  await loadSupabaseScript();
  const sb = window.supabase.createClient(cfg.supabaseUrl, cfg.supabaseAnonKey);
  let state = null;
  let lastJson = '';
  const listeners = new Set();
  let realtimeChannel = null;
  let pollTimer = null;
  let refreshTimer = null;
  // 로그인 상태는 localStorage(sf_user)에 저장되므로 새로고침 후에도 이어진다.
  let session = (() => {
    try {
      const u = JSON.parse(localStorage.getItem('sf_user') || 'null');
      if (u && u.role && u.name) return { role: u.role, name: u.name };
    } catch { /* ignore */ }
    return null;
  })(); // { role, name }

  const adminPassword = () => sessionStorage.getItem('sf_admin_pw') || '';

  async function getState() {
    const [settingsRes, gradesRes, classesRes, eventsRes, teachersRes, scoresRes, logsRes] = await Promise.all([
      sb.from('settings_public').select('id,school_name,festival_name,admin_name,updated_at').eq('id', 1).maybeSingle(),
      sb.from('grades').select('*').order('sort_order'),
      sb.from('classes').select('*').order('sort_order'),
      sb.from('events').select('*').order('sort_order'),
      sb.from('teachers_public').select('*').order('created_at'),
      sb.from('scores').select('*'),
      sb.from('logs').select('*').order('at', { ascending: false }).limit(200),
    ]);
    for (const r of [settingsRes, gradesRes, classesRes, eventsRes, teachersRes, scoresRes, logsRes]) {
      if (r.error) throw new Error(`Supabase 조회 실패: ${r.error.message}`);
    }
    const s = settingsRes.data || {};
    const scores = {};
    for (const row of scoresRes.data || []) {
      scores[`${row.event_id}::${row.class_id}`] = {
        eventId: row.event_id,
        classId: row.class_id,
        rank: row.rank ?? null,
        direct: row.direct ?? 0,
        updatedBy: row.updated_by || '',
        updatedAt: row.updated_at || null,
      };
    }
    const next = {
      version: 1,
      rev: '0',
      settings: {
        schoolName: s.school_name || '',
        festivalName: s.festival_name || '',
        adminName: s.admin_name || '',
        updatedAt: s.updated_at || null,
      },
      grades: (gradesRes.data || []).map((r) => ({ id: r.id, name: r.name, order: r.sort_order ?? 0 })),
      classes: (classesRes.data || []).map((r) => ({ id: r.id, gradeId: r.grade_id, name: r.name, order: r.sort_order ?? 0 })),
      events: (eventsRes.data || []).map(rowToEvent),
      teachers: (teachersRes.data || []).map((r) => ({ id: r.id, name: r.name, createdAt: r.created_at || null })),
      scores,
      logs: (logsRes.data || []).map((r) => ({
        id: r.id, at: r.at, teacherName: r.teacher_name, eventId: r.event_id, eventName: r.event_name,
        gradeId: r.grade_id, gradeName: r.grade_name, classId: r.class_id, className: r.class_name, summary: r.summary,
      })),
    };
    next.rev = hashString(JSON.stringify({ ...next, rev: undefined }));
    return next;
  }

  function setState(next, force = false) {
    const json = JSON.stringify(next);
    if (!force && json === lastJson) return state;
    lastJson = json;
    state = next;
    for (const cb of listeners) {
      try { cb(state); } catch (e) { console.error(e); }
    }
    return state;
  }

  async function refresh() {
    const next = await getState();
    return setState(next);
  }

  function setupRealtime() {
    if (realtimeChannel) return;
    try {
      realtimeChannel = sb
        .channel('sports-festival-scoreboard')
        .on('postgres_changes', { event: '*', schema: 'public' }, () => {
          clearTimeout(refreshTimer);
          refreshTimer = setTimeout(() => { refresh().catch((e) => console.warn(e)); }, 300);
        })
        .subscribe();
    } catch (e) {
      console.warn('Realtime 구독 실패 — 폴링으로 동작합니다.', e);
    }
    pollTimer = setInterval(() => { refresh().catch(() => {}); }, 3000);
  }

  async function rpc(name, params) {
    const { data, error } = await sb.rpc(name, params);
    if (error) throw new Error(error.message);
    if (data && data.ok === false) throw new Error(data.error || '요청을 처리하지 못했습니다.');
    return data;
  }

  async function requireAdmin() {
    if (!session || session.role !== 'admin') throw new Error('관리자 로그인이 필요합니다.');
    if (!adminPassword()) throw new Error('관리자 비밀번호가 세션에 없습니다. 다시 로그인해 주세요.');
  }

  function nextOrder(list) {
    return Math.max(0, ...list.map((x) => x.order ?? x.sort_order ?? 0)) + 1;
  }

  function normalizeEventPayload(body, existing = null) {
    const name = String(body.name ?? existing?.name ?? '').trim();
    if (!name || name.length > 40) throw new Error('종목명을 1~40자로 입력해 주세요.');
    const mode = body.mode ?? existing?.mode ?? 'rank_direct';
    if (!['rank_direct', 'rank', 'direct'].includes(mode)) throw new Error('입력 방식이 올바르지 않습니다.');
    let gradeIds;
    if (Array.isArray(body.gradeIds)) {
      gradeIds = [...new Set(body.gradeIds.map(String))].filter((id) => state.grades.some((g) => g.id === id));
    } else {
      gradeIds = existing?.gradeIds ? [...existing.gradeIds].filter((id) => state.grades.some((g) => g.id === id)) : [];
    }
    let rankPoints;
    if (Array.isArray(body.rankPoints)) rankPoints = body.rankPoints.map(Number);
    else if (existing?.rankPoints) rankPoints = [...existing.rankPoints];
    else rankPoints = [10, 8, 6, 4, 2, 1];
    if (modeHasRank(mode)) {
      if (!rankPoints.length) throw new Error('순위별 배점을 1개 이상 입력해 주세요.');
      if (rankPoints.some((n) => !Number.isInteger(n) || n < 0 || n > 999)) throw new Error('순위 배점은 0~999 사이 정수로 입력해 주세요.');
    }
    const directLabel = String(body.directLabel ?? existing?.directLabel ?? '가산점').trim().slice(0, 20) || '가산점';
    return { name, mode, gradeIds, rankPoints, directLabel };
  }

  (async () => {
    try {
      const res = await refresh();
      state = res;
    } catch (e) {
      console.warn(e);
    }
  })();

  return {
    mode: 'supabase',

    async getState() {
      setupRealtime();
      if (state) return state;
      return refresh();
    },

    subscribe(cb) {
      setupRealtime();
      listeners.add(cb);
      if (state) cb(state);
      else refresh().catch(() => {});
      return () => listeners.delete(cb);
    },

    async login({ name, password, role }) {
      const data = await rpc('app_login', {
        p_name: String(name || '').trim(),
        p_password: String(password || ''),
        p_role: role === 'admin' ? 'admin' : 'teacher',
      });
      session = { role: data.user.role, name: data.user.name };
      if (data.user.role === 'admin') sessionStorage.setItem('sf_admin_pw', String(password || ''));
      await refresh();
      return { ok: true, token: `sb-${data.user.role}`, user: data.user };
    },

    async logout() {
      session = null;
      sessionStorage.removeItem('sf_admin_pw');
    },

    async saveScores(eventId, gradeId, items) {
      if (!session) throw new Error('로그인이 필요합니다.');
      const draft = JSON.parse(JSON.stringify(state));
      const error = validateScoreItems(draft, eventId, gradeId, items);
      if (error) throw new Error(error);
      const result = applyScoreItems(draft, eventId, gradeId, items, session.name);
      if (result.changed > 0) {
        const classes = classesOfGrade(draft, gradeId);
        const upserts = [];
        const deletes = [];
        for (const cls of classes) {
          const key = `${eventId}::${cls.id}`;
          const rec = draft.scores[key];
          const prev = state.scores[key];
          if (rec) {
            if (!prev || prev.rank !== rec.rank || prev.direct !== rec.direct) {
              upserts.push({
                event_id: eventId, class_id: cls.id,
                rank: rec.rank ?? null, direct: rec.direct ?? 0,
                updated_by: session.name, updated_at: new Date().toISOString(),
              });
            }
          } else if (prev) {
            deletes.push(cls.id);
          }
        }
        if (upserts.length) {
          const { error: e } = await sb.from('scores').upsert(upserts, { onConflict: 'event_id,class_id' });
          if (e) throw new Error(`점수 저장 실패: ${e.message}`);
        }
        if (deletes.length) {
          const { error: e } = await sb.from('scores').delete().eq('event_id', eventId).in('class_id', deletes);
          if (e) throw new Error(`점수 정리 실패: ${e.message}`);
        }
        if (result.logs.length) {
          const rows = result.logs.map((l) => ({
            id: l.id, at: l.at, teacher_name: l.teacherName, event_id: l.eventId, event_name: l.eventName,
            grade_id: l.gradeId, grade_name: l.gradeName, class_id: l.classId, class_name: l.className, summary: l.summary,
          }));
          const { error: e } = await sb.from('logs').insert(rows);
          if (e) throw new Error(`기록 저장 실패: ${e.message}`);
        }
      }
      await refresh();
      return { ok: true, changed: result.changed, state };
    },

    async updateSettings(patch) {
      await requireAdmin();
      await rpc('app_admin_update_settings', {
        p_admin_password: adminPassword(),
        p_school_name: patch.schoolName ?? null,
        p_festival_name: patch.festivalName ?? null,
        p_admin_name: patch.adminName ?? null,
        p_new_admin_password: patch.adminPassword ?? null,
      });
      if (patch.adminPassword) sessionStorage.setItem('sf_admin_pw', String(patch.adminPassword).trim());
      await refresh();
      return { ok: true, state };
    },

    async addGrade(name) {
      await requireAdmin();
      const nm = String(name || '').trim();
      if (!nm) throw new Error('학년 이름을 입력해 주세요.');
      if (state.grades.some((g) => g.name === nm)) throw new Error('이미 같은 이름의 학년이 있습니다.');
      const { error } = await sb.from('grades').insert({ id: `g-${Math.random().toString(36).slice(2, 10)}`, name: nm, sort_order: nextOrder(state.grades) });
      if (error) throw new Error(error.message);
      await refresh();
      return { ok: true, state };
    },

    async updateGrade(id, name) {
      await requireAdmin();
      const nm = String(name || '').trim();
      if (!nm) throw new Error('학년 이름을 입력해 주세요.');
      const { error } = await sb.from('grades').update({ name: nm }).eq('id', id);
      if (error) throw new Error(error.message);
      await refresh();
      return { ok: true, state };
    },

    async deleteGrade(id) {
      await requireAdmin();
      // 학년 삭제 → classes/scores는 외래키 CASCADE, events.grade_ids에서 제거
      const { error } = await sb.from('grades').delete().eq('id', id);
      if (error) throw new Error(error.message);
      const affected = state.events.filter((e) => (e.gradeIds || []).includes(id));
      for (const ev of affected) {
        const gradeIds = ev.gradeIds.filter((g) => g !== id);
        await sb.from('events').update({ grade_ids: gradeIds }).eq('id', ev.id);
      }
      await refresh();
      return { ok: true, state };
    },

    async addClass(gradeId, name) {
      await requireAdmin();
      const nm = String(name || '').trim();
      if (!nm) throw new Error('반 이름을 입력해 주세요.');
      if (state.classes.some((c) => c.gradeId === gradeId && c.name === nm)) throw new Error('이 학년에 같은 이름의 반이 이미 있습니다.');
      const order = Math.max(0, ...state.classes.filter((c) => c.gradeId === gradeId).map((c) => c.order ?? 0)) + 1;
      const { error } = await sb.from('classes').insert({ id: `c-${Math.random().toString(36).slice(2, 10)}`, grade_id: gradeId, name: nm, sort_order: order });
      if (error) throw new Error(error.message);
      await refresh();
      return { ok: true, state };
    },

    async updateClass(id, name) {
      await requireAdmin();
      const nm = String(name || '').trim();
      if (!nm) throw new Error('반 이름을 입력해 주세요.');
      const { error } = await sb.from('classes').update({ name: nm }).eq('id', id);
      if (error) throw new Error(error.message);
      await refresh();
      return { ok: true, state };
    },

    async deleteClass(id) {
      await requireAdmin();
      const { error } = await sb.from('classes').delete().eq('id', id);
      if (error) throw new Error(error.message);
      await refresh();
      return { ok: true, state };
    },

    async addEvent(body) {
      await requireAdmin();
      const ev = normalizeEventPayload(body);
      const row = {
        id: `ev-${Math.random().toString(36).slice(2, 10)}`, name: ev.name, grade_ids: ev.gradeIds,
        mode: ev.mode, rank_points: ev.rankPoints, direct_label: ev.directLabel, sort_order: nextOrder(state.events),
      };
      const { error } = await sb.from('events').insert(row);
      if (error) throw new Error(error.message);
      await refresh();
      return { ok: true, id: row.id, state };
    },

    async updateEvent(id, body) {
      await requireAdmin();
      const ev = normalizeEventPayload(body);
      const { error } = await sb.from('events').update({
        name: ev.name, grade_ids: ev.gradeIds, mode: ev.mode, rank_points: ev.rankPoints, direct_label: ev.directLabel,
      }).eq('id', id);
      if (error) throw new Error(error.message);
      await refresh();
      return { ok: true, state };
    },

    async deleteEvent(id) {
      await requireAdmin();
      const { error } = await sb.from('events').delete().eq('id', id);
      if (error) throw new Error(error.message);
      await refresh();
      return { ok: true, state };
    },

    async addTeacher(name, password) {
      await requireAdmin();
      await rpc('app_teacher_save', {
        p_admin_password: adminPassword(), p_id: null,
        p_name: String(name || '').trim(), p_password: String(password || '').trim() || DEFAULT_PASSWORD,
      });
      await refresh();
      return { ok: true, state };
    },

    async updateTeacher(id, patch) {
      await requireAdmin();
      await rpc('app_teacher_save', {
        p_admin_password: adminPassword(), p_id: id,
        p_name: patch.name ?? null, p_password: patch.password != null ? (String(patch.password).trim() || DEFAULT_PASSWORD) : null,
      });
      await refresh();
      return { ok: true, state };
    },

    async deleteTeacher(id) {
      await requireAdmin();
      await rpc('app_teacher_delete', { p_admin_password: adminPassword(), p_id: id });
      await refresh();
      return { ok: true, state };
    },

    async resetScores() {
      await requireAdmin();
      const { error: e1 } = await sb.from('scores').delete().gte('direct', -1000);
      if (e1) throw new Error(e1.message);
      const { error: e2 } = await sb.from('logs').delete().not('id', 'is', null);
      if (e2) throw new Error(e2.message);
      await refresh();
      return { ok: true, state };
    },

    async getCsv() {
      return buildCsv(state);
    },
  };
}
