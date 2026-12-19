// 체육대회 실시간 점수판 — 로컬 실행용 Node.js 서버 (외부 패키지 없음)
// · 정적 프론트엔드(public/) 제공
// · JSON 파일 영속화(data/db.json, 원자적 쓰기)
// · REST API + SSE 실시간 푸시(/api/events)
//
// 실행: node server.js   (PORT=3000 기본, DATA_FILE 로 저장 경로 변경 가능)

import http from 'node:http';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import {
  createSeedDb, uid, nowIso, MODES, DEFAULT_PASSWORD,
  modeHasRank, modeHasDirect, classesOfGrade, sortByOrder,
  validateScoreItems, applyScoreItems, buildCsv,
} from './public/js/core.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.join(__dirname, 'public');
const DATA_FILE = process.env.DATA_FILE || path.join(__dirname, 'data', 'db.json');
const PORT = Number(process.env.PORT || 3000);
const HOST = process.env.HOST || '0.0.0.0';

// ---------------- 저장소 ----------------

let db;
function loadDb() {
  try {
    const raw = fs.readFileSync(DATA_FILE, 'utf8');
    const parsed = JSON.parse(raw);
    if (!parsed || !Array.isArray(parsed.grades)) throw new Error('invalid db');
    db = { ...createSeedDb(), ...parsed };
    db.scores = parsed.scores || {};
    db.logs = parsed.logs || [];
  } catch (err) {
    if (err.code !== 'ENOENT') console.warn('[db] 새 데이터로 초기화합니다:', err.message);
    db = createSeedDb();
    saveDb();
  }
}

function saveDb() {
  const dir = path.dirname(DATA_FILE);
  fs.mkdirSync(dir, { recursive: true });
  const tmp = `${DATA_FILE}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(db, null, 2), 'utf8');
  fs.renameSync(tmp, DATA_FILE);
}

function publicState() {
  const s = db.settings || {};
  return {
    version: db.version || 1,
    rev: db.rev || 0,
    settings: {
      schoolName: s.schoolName || '',
      festivalName: s.festivalName || '체육대회',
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

function touch() {
  db.rev = (db.rev || 0) + 1;
  db.settings = { ...db.settings, updatedAt: nowIso() };
}

// ---------------- 세션 ----------------

const sessions = new Map(); // token -> { role, name, teacherId }

function createSession(user) {
  const token = crypto.randomBytes(24).toString('hex');
  sessions.set(token, user);
  return token;
}

function getSession(req) {
  const header = req.headers.authorization || '';
  const m = header.match(/^Bearer\s+(.+)$/i);
  if (!m) return null;
  return sessions.get(m[1]) || null;
}

function requireRole(req, res, roles) {
  const s = getSession(req);
  if (!s) {
    sendJson(res, 401, { ok: false, error: '로그인이 필요합니다.' });
    return null;
  }
  if (roles && !roles.includes(s.role)) {
    sendJson(res, 403, { ok: false, error: '권한이 없습니다.' });
    return null;
  }
  return s;
}

// ---------------- SSE ----------------

const sseClients = new Set();

function sseWrite(res, event, data) {
  res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
}

function broadcast() {
  if (!sseClients.size) return;
  const state = publicState();
  for (const res of [...sseClients]) {
    try {
      sseWrite(res, 'state', state);
    } catch {
      sseClients.delete(res);
    }
  }
}

setInterval(() => {
  for (const res of [...sseClients]) {
    try {
      res.write(': ping\n\n');
    } catch {
      sseClients.delete(res);
    }
  }
}, 15000).unref();

// ---------------- HTTP 도우미 ----------------

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.csv': 'text/csv; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
};

function sendJson(res, status, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'Content-Length': Buffer.byteLength(body),
  });
  res.end(body);
}

async function readJson(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 2 * 1024 * 1024) throw new Error('요청 본문이 너무 큽니다.');
    chunks.push(chunk);
  }
  if (!chunks.length) return {};
  const text = Buffer.concat(chunks).toString('utf8');
  try {
    return JSON.parse(text);
  } catch {
    throw new Error('JSON 형식이 올바르지 않습니다.');
  }
}

function isNonEmptyString(v, max = 60) {
  return typeof v === 'string' && v.trim().length > 0 && v.trim().length <= max;
}

// ---------------- API 처리 ----------------

async function handleApi(req, res, url) {
  const pathname = url.pathname;
  const method = req.method || 'GET';

  // --- 공개 상태 / 실시간 스트림 ---
  if (method === 'GET' && pathname === '/api/state') {
    return sendJson(res, 200, publicState());
  }

  if (method === 'GET' && pathname === '/api/events') {
    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      'Connection': 'keep-alive',
      'X-Accel-Buffering': 'no',
      'Access-Control-Allow-Origin': '*',
    });
    res.write('retry: 2000\n\n');
    sseWrite(res, 'state', publicState());
    sseClients.add(res);
    req.on('close', () => {
      sseClients.delete(res);
    });
    return;
  }

  if (method === 'GET' && pathname === '/api/export.csv') {
    const csv = buildCsv(db);
    const name = (db.settings?.festivalName || '체육대회').replace(/[\\/:*?"<>|]/g, '').trim() || '체육대회';
    res.writeHead(200, {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="scoreboard.csv"; filename*=UTF-8''${encodeURIComponent(name + '_점수.csv')}`,
      'Cache-Control': 'no-store',
    });
    return res.end(csv);
  }

  // --- 로그인 / 로그아웃 ---
  if (method === 'POST' && pathname === '/api/login') {
    const body = await readJson(req);
    const role = body.role === 'admin' ? 'admin' : 'teacher';
    const name = String(body.name || '').trim();
    const password = String(body.password || '');
    if (!name) return sendJson(res, 400, { ok: false, error: '이름을 입력해 주세요.' });
    if (!password) return sendJson(res, 400, { ok: false, error: '비밀번호를 입력해 주세요.' });

    if (role === 'admin') {
      if (name !== db.settings.adminName || password !== db.settings.adminPassword) {
        return sendJson(res, 401, { ok: false, error: '관리자 이름 또는 비밀번호가 올바르지 않습니다.' });
      }
      const token = createSession({ role: 'admin', name });
      return sendJson(res, 200, { ok: true, token, user: { role: 'admin', name } });
    }

    // 교사 로그인: 등록된 교사 또는 새 이름(기본 비밀번호 1234) 자동 등록
    let teacher = (db.teachers || []).find((t) => t.name === name);
    if (!teacher) {
      if (password !== DEFAULT_PASSWORD) {
        return sendJson(res, 401, { ok: false, error: '등록되지 않은 이름입니다. 새 교사는 기본 비밀번호 1234로 등록할 수 있습니다.' });
      }
      teacher = { id: uid('t'), name, password: DEFAULT_PASSWORD, createdAt: nowIso() };
      db.teachers.push(teacher);
      touch();
      saveDb();
      broadcast();
    } else if (teacher.password !== password) {
      return sendJson(res, 401, { ok: false, error: '비밀번호가 올바르지 않습니다.' });
    }
    const token = createSession({ role: 'teacher', name: teacher.name, teacherId: teacher.id });
    return sendJson(res, 200, { ok: true, token, user: { role: 'teacher', name: teacher.name } });
  }

  if (method === 'POST' && pathname === '/api/logout') {
    const header = req.headers.authorization || '';
    const m = header.match(/^Bearer\s+(.+)$/i);
    if (m) sessions.delete(m[1]);
    return sendJson(res, 200, { ok: true });
  }

  // --- 점수 저장 (교사/관리자) ---
  if (method === 'PUT' && pathname === '/api/scores') {
    const session = requireRole(req, res, ['teacher', 'admin']);
    if (!session) return;
    const body = await readJson(req);
    const eventId = String(body.eventId || '');
    const gradeId = String(body.gradeId || '');
    const items = body.items;
    const error = validateScoreItems(db, eventId, gradeId, items);
    if (error) return sendJson(res, 400, { ok: false, error });
    const result = applyScoreItems(db, eventId, gradeId, items, session.name);
    if (result.changed > 0) {
      touch();
      saveDb();
      broadcast();
    }
    return sendJson(res, 200, { ok: true, changed: result.changed, state: publicState() });
  }

  // --- 관리자 전용 ---
  if (pathname.startsWith('/api/admin/')) {
    const session = requireRole(req, res, ['admin']);
    if (!session) return;
    return handleAdmin(req, res, pathname, method);
  }

  return sendJson(res, 404, { ok: false, error: 'API를 찾을 수 없습니다.' });
}

function normalizeEventBody(body, existing = null) {
  const name = String(body.name ?? existing?.name ?? '').trim();
  if (!name || name.length > 40) return { error: '종목명을 1~40자로 입력해 주세요.' };
  const mode = body.mode ?? existing?.mode ?? 'rank_direct';
  if (!MODES[mode]) return { error: '입력 방식이 올바르지 않습니다.' };
  let gradeIds;
  if (Array.isArray(body.gradeIds)) {
    gradeIds = [...new Set(body.gradeIds.map(String))].filter((id) => db.grades.some((g) => g.id === id));
  } else {
    gradeIds = existing?.gradeIds ? [...existing.gradeIds].filter((id) => db.grades.some((g) => g.id === id)) : [];
  }
  let rankPoints;
  if (Array.isArray(body.rankPoints)) {
    rankPoints = body.rankPoints.map(Number);
  } else if (existing?.rankPoints) {
    rankPoints = [...existing.rankPoints];
  } else {
    rankPoints = [10, 8, 6, 4, 2, 1];
  }
  if (modeHasRank(mode)) {
    if (!rankPoints.length) return { error: '순위별 배점을 1개 이상 입력해 주세요.' };
    if (rankPoints.length > 30) return { error: '순위 배점은 최대 30개까지 설정할 수 있습니다.' };
    if (rankPoints.some((n) => !Number.isInteger(n) || n < 0 || n > 999)) {
      return { error: '순위 배점은 0~999 사이 정수로 입력해 주세요.' };
    }
  }
  const directLabel = String(body.directLabel ?? existing?.directLabel ?? '가산점').trim().slice(0, 20) || '가산점';
  return { event: { name, mode, gradeIds, rankPoints, directLabel } };
}

function normalizeTeacherPassword(pw) {
  const s = String(pw ?? '').trim();
  if (!s) return DEFAULT_PASSWORD;
  if (s.length < 4 || s.length > 30) return null;
  return s;
}

async function handleAdmin(req, res, pathname, method) {
  const body = method === 'GET' || method === 'DELETE' ? {} : await readJson(req);

  // 점수 초기화 (점수·기록만 지우고 학년·반·종목·교사 설정은 유지)
  if (pathname === '/api/admin/reset' && method === 'POST') {
    db.scores = {};
    db.logs = [];
    touch();
    saveDb();
    broadcast();
    return sendJson(res, 200, { ok: true, state: publicState() });
  }

  // 대회 설정
  if (pathname === '/api/admin/settings' && method === 'PUT') {
    const s = db.settings;
    if (body.schoolName != null) {
      if (!isNonEmptyString(body.schoolName, 40)) return sendJson(res, 400, { ok: false, error: '학교(대회) 표기를 1~40자로 입력해 주세요.' });
      s.schoolName = body.schoolName.trim();
    }
    if (body.festivalName != null) {
      if (!isNonEmptyString(body.festivalName, 60)) return sendJson(res, 400, { ok: false, error: '대회명을 1~60자로 입력해 주세요.' });
      s.festivalName = body.festivalName.trim();
    }
    if (body.adminName != null) {
      if (!isNonEmptyString(body.adminName, 30)) return sendJson(res, 400, { ok: false, error: '관리자 이름을 1~30자로 입력해 주세요.' });
      s.adminName = body.adminName.trim();
    }
    if (body.adminPassword != null) {
      const pw = String(body.adminPassword).trim();
      if (pw.length < 4 || pw.length > 30) return sendJson(res, 400, { ok: false, error: '관리자 비밀번호는 4~30자로 입력해 주세요.' });
      s.adminPassword = pw;
    }
    touch();
    saveDb();
    broadcast();
    return sendJson(res, 200, { ok: true, state: publicState() });
  }

  const m = pathname.match(/^\/api\/admin\/(grades|classes|events|teachers)(?:\/([^/]+))?$/);
  if (!m) return sendJson(res, 404, { ok: false, error: 'API를 찾을 수 없습니다.' });
  const [, resource, id] = m;

  // ---- 학년 ----
  if (resource === 'grades') {
    if (method === 'POST' && !id) {
      const name = String(body.name || '').trim();
      if (!name || name.length > 20) return sendJson(res, 400, { ok: false, error: '학년 이름을 1~20자로 입력해 주세요.' });
      if (db.grades.some((g) => g.name === name)) return sendJson(res, 400, { ok: false, error: '이미 같은 이름의 학년이 있습니다.' });
      const order = Math.max(0, ...db.grades.map((g) => g.order ?? 0)) + 1;
      const grade = { id: uid('g'), name, order };
      db.grades.push(grade);
      // 새 학년에 기본 반 1개? — 반은 관리자가 추가하도록 비워 둔다
      touch(); saveDb(); broadcast();
      return sendJson(res, 200, { ok: true, id: grade.id, state: publicState() });
    }
    if (id) {
      const grade = db.grades.find((g) => g.id === id);
      if (!grade) return sendJson(res, 404, { ok: false, error: '학년을 찾을 수 없습니다.' });
      if (method === 'PUT') {
        const name = String(body.name || '').trim();
        if (!name || name.length > 20) return sendJson(res, 400, { ok: false, error: '학년 이름을 1~20자로 입력해 주세요.' });
        grade.name = name;
        touch(); saveDb(); broadcast();
        return sendJson(res, 200, { ok: true, state: publicState() });
      }
      if (method === 'DELETE') {
        const classIds = new Set(db.classes.filter((c) => c.gradeId === id).map((c) => c.id));
        db.grades = db.grades.filter((g) => g.id !== id);
        db.classes = db.classes.filter((c) => c.gradeId !== id);
        for (const key of Object.keys(db.scores)) {
          if (classIds.has(db.scores[key].classId)) delete db.scores[key];
        }
        db.events = db.events.map((e) => ({ ...e, gradeIds: (e.gradeIds || []).filter((g) => g !== id) }));
        touch(); saveDb(); broadcast();
        return sendJson(res, 200, { ok: true, state: publicState() });
      }
    }
  }

  // ---- 반 ----
  if (resource === 'classes') {
    if (method === 'POST' && !id) {
      const grade = db.grades.find((g) => g.id === body.gradeId);
      if (!grade) return sendJson(res, 400, { ok: false, error: '학년을 선택해 주세요.' });
      const name = String(body.name || '').trim();
      if (!name || name.length > 20) return sendJson(res, 400, { ok: false, error: '반 이름을 1~20자로 입력해 주세요.' });
      if (db.classes.some((c) => c.gradeId === grade.id && c.name === name)) {
        return sendJson(res, 400, { ok: false, error: '이 학년에 같은 이름의 반이 이미 있습니다.' });
      }
      const order = Math.max(0, ...classesOfGrade(db, grade.id).map((c) => c.order ?? 0)) + 1;
      const cls = { id: uid('c'), gradeId: grade.id, name, order };
      db.classes.push(cls);
      touch(); saveDb(); broadcast();
      return sendJson(res, 200, { ok: true, id: cls.id, state: publicState() });
    }
    if (id) {
      const cls = db.classes.find((c) => c.id === id);
      if (!cls) return sendJson(res, 404, { ok: false, error: '반을 찾을 수 없습니다.' });
      if (method === 'PUT') {
        const name = String(body.name || '').trim();
        if (!name || name.length > 20) return sendJson(res, 400, { ok: false, error: '반 이름을 1~20자로 입력해 주세요.' });
        if (db.classes.some((c) => c.gradeId === cls.gradeId && c.id !== cls.id && c.name === name)) {
          return sendJson(res, 400, { ok: false, error: '이 학년에 같은 이름의 반이 이미 있습니다.' });
        }
        cls.name = name;
        touch(); saveDb(); broadcast();
        return sendJson(res, 200, { ok: true, state: publicState() });
      }
      if (method === 'DELETE') {
        db.classes = db.classes.filter((c) => c.id !== id);
        for (const key of Object.keys(db.scores)) {
          if (db.scores[key].classId === id) delete db.scores[key];
        }
        touch(); saveDb(); broadcast();
        return sendJson(res, 200, { ok: true, state: publicState() });
      }
    }
  }

  // ---- 종목 ----
  if (resource === 'events') {
    if (method === 'POST' && !id) {
      const { error, event } = normalizeEventBody(body);
      if (error) return sendJson(res, 400, { ok: false, error });
      const order = Math.max(0, ...db.events.map((e) => e.order ?? 0)) + 1;
      const created = { id: uid('ev'), ...event, order };
      db.events.push(created);
      touch(); saveDb(); broadcast();
      return sendJson(res, 200, { ok: true, id: created.id, state: publicState() });
    }
    if (id) {
      const ev = db.events.find((e) => e.id === id);
      if (!ev) return sendJson(res, 404, { ok: false, error: '종목을 찾을 수 없습니다.' });
      if (method === 'PUT') {
        const { error, event } = normalizeEventBody(body, ev);
        if (error) return sendJson(res, 400, { ok: false, error });
        Object.assign(ev, event);
        // 대상 학년에서 빠진 학년의 점수 정리 + 모드 변경 시 불필요한 항목 정리
        for (const key of Object.keys(db.scores)) {
          const rec = db.scores[key];
          if (rec.eventId !== ev.id) continue;
          const cls = db.classes.find((c) => c.id === rec.classId);
          if (!cls || !ev.gradeIds.includes(cls.gradeId)) {
            delete db.scores[key];
            continue;
          }
          if (!modeHasRank(ev.mode)) rec.rank = null;
          if (!modeHasDirect(ev.mode)) rec.direct = 0;
          if ((rec.rank == null || rec.rank > ev.rankPoints.length) && !rec.direct) {
            if (!modeHasRank(ev.mode) || rec.rank == null) {
              if (rec.direct === 0) delete db.scores[key];
            } else if (rec.rank > ev.rankPoints.length) {
              rec.rank = null;
              if (rec.direct === 0) delete db.scores[key];
            }
          }
        }
        touch(); saveDb(); broadcast();
        return sendJson(res, 200, { ok: true, state: publicState() });
      }
      if (method === 'DELETE') {
        db.events = db.events.filter((e) => e.id !== id);
        for (const key of Object.keys(db.scores)) {
          if (db.scores[key].eventId === id) delete db.scores[key];
        }
        touch(); saveDb(); broadcast();
        return sendJson(res, 200, { ok: true, state: publicState() });
      }
    }
  }

  // ---- 교사 ----
  if (resource === 'teachers') {
    if (method === 'POST' && !id) {
      const name = String(body.name || '').trim();
      if (!name || name.length > 20) return sendJson(res, 400, { ok: false, error: '교사 이름을 1~20자로 입력해 주세요.' });
      if (db.teachers.some((t) => t.name === name)) return sendJson(res, 400, { ok: false, error: '이미 등록된 교사 이름입니다.' });
      const password = normalizeTeacherPassword(body.password);
      if (!password) return sendJson(res, 400, { ok: false, error: '비밀번호는 4~30자로 입력해 주세요.' });
      const teacher = { id: uid('t'), name, password, createdAt: nowIso() };
      db.teachers.push(teacher);
      touch(); saveDb(); broadcast();
      return sendJson(res, 200, { ok: true, id: teacher.id, state: publicState() });
    }
    if (id) {
      const teacher = db.teachers.find((t) => t.id === id);
      if (!teacher) return sendJson(res, 404, { ok: false, error: '교사를 찾을 수 없습니다.' });
      if (method === 'PUT') {
        if (body.name != null) {
          const name = String(body.name).trim();
          if (!name || name.length > 20) return sendJson(res, 400, { ok: false, error: '교사 이름을 1~20자로 입력해 주세요.' });
          if (db.teachers.some((t) => t.id !== id && t.name === name)) return sendJson(res, 400, { ok: false, error: '이미 등록된 교사 이름입니다.' });
          teacher.name = name;
        }
        if (body.password != null) {
          const password = normalizeTeacherPassword(body.password);
          if (!password) return sendJson(res, 400, { ok: false, error: '비밀번호는 4~30자로 입력해 주세요.' });
          teacher.password = password;
        }
        touch(); saveDb(); broadcast();
        return sendJson(res, 200, { ok: true, state: publicState() });
      }
      if (method === 'DELETE') {
        db.teachers = db.teachers.filter((t) => t.id !== id);
        touch(); saveDb(); broadcast();
        return sendJson(res, 200, { ok: true, state: publicState() });
      }
    }
  }

  return sendJson(res, 405, { ok: false, error: '지원하지 않는 요청입니다.' });
}

// ---------------- 정적 파일 ----------------

async function serveStatic(req, res, url) {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405, { 'Content-Type': 'text/plain; charset=utf-8' });
    return res.end('Method Not Allowed');
  }
  let pathname;
  try {
    pathname = decodeURIComponent(url.pathname);
  } catch {
    pathname = url.pathname;
  }
  if (pathname === '/') pathname = '/index.html';
  const resolved = path.normalize(path.join(PUBLIC_DIR, pathname));
  if (!resolved.startsWith(PUBLIC_DIR)) {
    res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
    return res.end('Forbidden');
  }
  let filePath = resolved;
  try {
    const stat = await fsp.stat(filePath);
    if (stat.isDirectory()) filePath = path.join(filePath, 'index.html');
  } catch {
    // 확장자 없는 경로(해시 라우팅 등)는 index.html로
    if (!path.extname(pathname)) {
      filePath = path.join(PUBLIC_DIR, 'index.html');
    } else {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      return res.end('Not Found');
    }
  }
  try {
    const data = await fsp.readFile(filePath);
    const ext = path.extname(filePath).toLowerCase();
    res.writeHead(200, {
      'Content-Type': MIME[ext] || 'application/octet-stream',
      'Cache-Control': ext === '.html' ? 'no-cache' : 'no-cache',
      'Content-Length': data.length,
    });
    if (req.method === 'HEAD') return res.end();
    res.end(data);
  } catch {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Not Found');
  }
}

// ---------------- 서버 ----------------

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
    if (req.method === 'OPTIONS') {
      res.writeHead(204, {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Methods': 'GET,POST,PUT,DELETE,OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type,Authorization',
      });
      return res.end();
    }
    if (url.pathname.startsWith('/api/')) {
      return await handleApi(req, res, url);
    }
    return await serveStatic(req, res, url);
  } catch (err) {
    console.error('[server] 오류:', err);
    if (!res.headersSent) sendJson(res, 500, { ok: false, error: err.message || '서버 오류가 발생했습니다.' });
    else res.end();
  }
});

loadDb();
server.listen(PORT, HOST, () => {
  console.log(`[sports-festival-scoreboard] http://localhost:${PORT}  (데이터: ${DATA_FILE})`);
});

process.on('SIGTERM', () => server.close(() => process.exit(0)));
process.on('SIGINT', () => server.close(() => process.exit(0)));
