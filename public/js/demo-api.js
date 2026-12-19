// 체험(데모) 데이터 레이어 — 서버 없이 브라우저 localStorage + BroadcastChannel로 동작
// · 정적 미리보기(예: ship.page, 로컬 파일 서버)에서 UI를 그대로 체험할 수 있게 해 준다.
// · 실제 학교 운영에는 로컬 서버(local) 또는 Supabase 모드를 사용한다.
import {
  createSeedDb, uid, nowIso, DEFAULT_PASSWORD, modeHasRank, modeHasDirect,
  sortByOrder, classesOfGrade, validateScoreItems, applyScoreItems, buildCsv,
} from './core.js';

const STORAGE_KEY = 'sf_demo_db_v1';
const CHANNEL_NAME = 'sf-demo-sync';

function publicState(db) {
  const s = db.settings || {};
  return {
    version: db.version || 1,
    rev: db.rev || 0,
    settings: {
      schoolName: s.schoolName || '',
      festivalName: s.festivalName || '',
      adminName: s.adminName || '',
      updatedAt: s.updatedAt || null,
    },
    grades: sortByOrder(db.grades),
    classes: [...db.classes].sort((a, b) => (a.order ?? 0) - (b.order ?? 0)),
    events: sortByOrder(db.events),
    teachers: (db.teachers || []).map((t) => ({ id: t.id, name: t.name, createdAt: t.createdAt || null })),
    scores: db.scores || {},
    logs: db.logs || [],
  };
}

export function createDemoApi() {
  let db = load();
  const listeners = new Set();
  let channel = null;
  let pollTimer = null;
  let lastJson = '';
  // 로그인 상태는 localStorage(sf_user)에 저장되므로 새 탭·새로고침 후에도 이어서 사용한다.
  let session = loadSession(); // { role, name, password? }

  function loadSession() {
    try {
      const u = JSON.parse(localStorage.getItem('sf_user') || 'null');
      if (u && u.role && u.name) return { role: u.role, name: u.name };
    } catch { /* ignore */ }
    return null;
  }

  function load() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && Array.isArray(parsed.grades)) {
          return { ...createSeedDb(), ...parsed, scores: parsed.scores || {}, logs: parsed.logs || [] };
        }
      }
    } catch (e) { console.warn('데모 데이터를 읽지 못했습니다.', e); }
    const seed = createSeedDb();
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(seed)); } catch {}
    return seed;
  }

  function persist(broadcast = true) {
    db.rev = (db.rev || 0) + 1;
    db.settings = { ...db.settings, updatedAt: nowIso() };
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(db)); } catch {}
    if (broadcast && channel) {
      try { channel.postMessage({ type: 'changed' }); } catch {}
    }
    emit(true);
  }

  function emit(force = false) {
    const st = publicState(db);
    const json = JSON.stringify(st);
    if (!force && json === lastJson) return;
    lastJson = json;
    for (const cb of listeners) {
      try { cb(st); } catch (e) { console.error(e); }
    }
  }

  function reloadFromStorage() {
    db = load();
    emit(true);
  }

  function setupSync() {
    if (channel) return;
    if (typeof BroadcastChannel !== 'undefined') {
      channel = new BroadcastChannel(CHANNEL_NAME);
      channel.onmessage = () => reloadFromStorage();
    }
    window.addEventListener('storage', (e) => {
      if (e.key === STORAGE_KEY) reloadFromStorage();
    });
    pollTimer = setInterval(() => {
      const fresh = load();
      if ((fresh.rev || 0) !== (db.rev || 0)) {
        db = fresh;
        emit(true);
      }
    }, 2500);
  }

  function touchAndSave() {
    persist(true);
  }

  function requireAdmin() {
    if (!session || session.role !== 'admin') throw new Error('관리자 로그인이 필요합니다.');
  }

  function requireTeacher() {
    if (!session || !['teacher', 'admin'].includes(session.role)) throw new Error('로그인이 필요합니다.');
  }

  function normalizeEventBody(body, existing = null) {
    const name = String(body.name ?? existing?.name ?? '').trim();
    if (!name || name.length > 40) throw new Error('종목명을 1~40자로 입력해 주세요.');
    const mode = body.mode ?? existing?.mode ?? 'rank_direct';
    if (!['rank_direct', 'rank', 'direct'].includes(mode)) throw new Error('입력 방식이 올바르지 않습니다.');
    let gradeIds;
    if (Array.isArray(body.gradeIds)) {
      gradeIds = [...new Set(body.gradeIds.map(String))].filter((id) => db.grades.some((g) => g.id === id));
    } else {
      gradeIds = existing?.gradeIds ? [...existing.gradeIds].filter((id) => db.grades.some((g) => g.id === id)) : [];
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

  const api = {
    mode: 'demo',

    async getState() {
      setupSync();
      emit(true);
      return publicState(db);
    },

    subscribe(cb) {
      setupSync();
      listeners.add(cb);
      cb(publicState(db));
      return () => listeners.delete(cb);
    },

    async login({ name, password, role }) {
      const nm = String(name || '').trim();
      const pw = String(password || '');
      if (!nm) throw new Error('이름을 입력해 주세요.');
      if (role === 'admin') {
        if (nm !== db.settings.adminName || pw !== db.settings.adminPassword) {
          throw new Error('관리자 이름 또는 비밀번호가 올바르지 않습니다.');
        }
        session = { role: 'admin', name: nm, password: pw };
        return { ok: true, token: 'demo-admin', user: { role: 'admin', name: nm } };
      }
      let teacher = (db.teachers || []).find((t) => t.name === nm);
      if (!teacher) {
        if (pw !== DEFAULT_PASSWORD) throw new Error('등록되지 않은 이름입니다. 새 교사는 기본 비밀번호 1234로 등록할 수 있습니다.');
        teacher = { id: uid('t'), name: nm, password: DEFAULT_PASSWORD, createdAt: nowIso() };
        db.teachers.push(teacher);
        touchAndSave();
      } else if (teacher.password !== pw) {
        throw new Error('비밀번호가 올바르지 않습니다.');
      }
      session = { role: 'teacher', name: teacher.name };
      return { ok: true, token: 'demo-teacher', user: { role: 'teacher', name: teacher.name } };
    },

    async logout() {
      session = null;
    },

    async saveScores(eventId, gradeId, items) {
      requireTeacher();
      const error = validateScoreItems(db, eventId, gradeId, items);
      if (error) throw new Error(error);
      const result = applyScoreItems(db, eventId, gradeId, items, session.name);
      if (result.changed > 0) touchAndSave();
      return { ok: true, changed: result.changed, state: publicState(db) };
    },

    async updateSettings(patch) {
      requireAdmin();
      const s = db.settings;
      if (patch.schoolName != null) s.schoolName = String(patch.schoolName).trim().slice(0, 40) || s.schoolName;
      if (patch.festivalName != null) s.festivalName = String(patch.festivalName).trim().slice(0, 60) || s.festivalName;
      if (patch.adminName != null) s.adminName = String(patch.adminName).trim().slice(0, 30) || s.adminName;
      if (patch.adminPassword != null) {
        const pw = String(patch.adminPassword).trim();
        if (pw.length < 4) throw new Error('관리자 비밀번호는 4자 이상이어야 합니다.');
        s.adminPassword = pw;
        if (session) session.password = pw;
      }
      touchAndSave();
      return { ok: true, state: publicState(db) };
    },

    async addGrade(name) {
      requireAdmin();
      const nm = String(name || '').trim();
      if (!nm) throw new Error('학년 이름을 입력해 주세요.');
      if (db.grades.some((g) => g.name === nm)) throw new Error('이미 같은 이름의 학년이 있습니다.');
      const order = Math.max(0, ...db.grades.map((g) => g.order ?? 0)) + 1;
      const grade = { id: uid('g'), name: nm, order };
      db.grades.push(grade);
      touchAndSave();
      return { ok: true, id: grade.id, state: publicState(db) };
    },

    async updateGrade(id, name) {
      requireAdmin();
      const grade = db.grades.find((g) => g.id === id);
      if (!grade) throw new Error('학년을 찾을 수 없습니다.');
      const nm = String(name || '').trim();
      if (!nm) throw new Error('학년 이름을 입력해 주세요.');
      grade.name = nm;
      touchAndSave();
      return { ok: true, state: publicState(db) };
    },

    async deleteGrade(id) {
      requireAdmin();
      const classIds = new Set(db.classes.filter((c) => c.gradeId === id).map((c) => c.id));
      db.grades = db.grades.filter((g) => g.id !== id);
      db.classes = db.classes.filter((c) => c.gradeId !== id);
      for (const key of Object.keys(db.scores)) {
        if (classIds.has(db.scores[key].classId)) delete db.scores[key];
      }
      db.events = db.events.map((e) => ({ ...e, gradeIds: (e.gradeIds || []).filter((g) => g !== id) }));
      touchAndSave();
      return { ok: true, state: publicState(db) };
    },

    async addClass(gradeId, name) {
      requireAdmin();
      const grade = db.grades.find((g) => g.id === gradeId);
      if (!grade) throw new Error('학년을 선택해 주세요.');
      const nm = String(name || '').trim();
      if (!nm) throw new Error('반 이름을 입력해 주세요.');
      if (db.classes.some((c) => c.gradeId === gradeId && c.name === nm)) throw new Error('이 학년에 같은 이름의 반이 이미 있습니다.');
      const order = Math.max(0, ...classesOfGrade(db, gradeId).map((c) => c.order ?? 0)) + 1;
      const cls = { id: uid('c'), gradeId, name: nm, order };
      db.classes.push(cls);
      touchAndSave();
      return { ok: true, id: cls.id, state: publicState(db) };
    },

    async updateClass(id, name) {
      requireAdmin();
      const cls = db.classes.find((c) => c.id === id);
      if (!cls) throw new Error('반을 찾을 수 없습니다.');
      const nm = String(name || '').trim();
      if (!nm) throw new Error('반 이름을 입력해 주세요.');
      cls.name = nm;
      touchAndSave();
      return { ok: true, state: publicState(db) };
    },

    async deleteClass(id) {
      requireAdmin();
      db.classes = db.classes.filter((c) => c.id !== id);
      for (const key of Object.keys(db.scores)) {
        if (db.scores[key].classId === id) delete db.scores[key];
      }
      touchAndSave();
      return { ok: true, state: publicState(db) };
    },

    async addEvent(body) {
      requireAdmin();
      const ev = normalizeEventBody(body);
      const order = Math.max(0, ...db.events.map((e) => e.order ?? 0)) + 1;
      const created = { id: uid('ev'), ...ev, order };
      db.events.push(created);
      touchAndSave();
      return { ok: true, id: created.id, state: publicState(db) };
    },

    async updateEvent(id, body) {
      requireAdmin();
      const ev = db.events.find((e) => e.id === id);
      if (!ev) throw new Error('종목을 찾을 수 없습니다.');
      Object.assign(ev, normalizeEventBody(body, ev));
      for (const key of Object.keys(db.scores)) {
        const rec = db.scores[key];
        if (rec.eventId !== id) continue;
        const cls = db.classes.find((c) => c.id === rec.classId);
        if (!cls || !ev.gradeIds.includes(cls.gradeId)) { delete db.scores[key]; continue; }
        if (!modeHasRank(ev.mode)) rec.rank = null;
        if (!modeHasDirect(ev.mode)) rec.direct = 0;
        if (!rec.rank && !rec.direct) delete db.scores[key];
      }
      touchAndSave();
      return { ok: true, state: publicState(db) };
    },

    async deleteEvent(id) {
      requireAdmin();
      db.events = db.events.filter((e) => e.id !== id);
      for (const key of Object.keys(db.scores)) {
        if (db.scores[key].eventId === id) delete db.scores[key];
      }
      touchAndSave();
      return { ok: true, state: publicState(db) };
    },

    async addTeacher(name, password) {
      requireAdmin();
      const nm = String(name || '').trim();
      if (!nm) throw new Error('교사 이름을 입력해 주세요.');
      if (db.teachers.some((t) => t.name === nm)) throw new Error('이미 등록된 교사 이름입니다.');
      const pw = String(password || '').trim() || DEFAULT_PASSWORD;
      if (pw.length < 4) throw new Error('비밀번호는 4자 이상이어야 합니다.');
      const teacher = { id: uid('t'), name: nm, password: pw, createdAt: nowIso() };
      db.teachers.push(teacher);
      touchAndSave();
      return { ok: true, id: teacher.id, state: publicState(db) };
    },

    async updateTeacher(id, patch) {
      requireAdmin();
      const teacher = db.teachers.find((t) => t.id === id);
      if (!teacher) throw new Error('교사를 찾을 수 없습니다.');
      if (patch.name != null) {
        const nm = String(patch.name).trim();
        if (!nm) throw new Error('교사 이름을 입력해 주세요.');
        if (db.teachers.some((t) => t.id !== id && t.name === nm)) throw new Error('이미 등록된 교사 이름입니다.');
        teacher.name = nm;
      }
      if (patch.password != null) {
        const pw = String(patch.password).trim() || DEFAULT_PASSWORD;
        if (pw.length < 4) throw new Error('비밀번호는 4자 이상이어야 합니다.');
        teacher.password = pw;
      }
      touchAndSave();
      return { ok: true, state: publicState(db) };
    },

    async deleteTeacher(id) {
      requireAdmin();
      db.teachers = db.teachers.filter((t) => t.id !== id);
      touchAndSave();
      return { ok: true, state: publicState(db) };
    },

    async resetScores() {
      requireAdmin();
      db.scores = {};
      db.logs = [];
      touchAndSave();
      return { ok: true, state: publicState(db) };
    },

    async getCsv() {
      return buildCsv(db);
    },
  };

  return api;
}
