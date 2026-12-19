// 로컬 서버 스모크 테스트 — 서버를 임시 데이터 파일로 띄워 API·SSE·영속화를 검증하고 종료한다.
// 실행: npm test   (또는 node scripts/smoke-test.mjs)
import { spawn } from 'node:child_process';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { computeGradeBoard, scoreKey, buildCsv } from '../public/js/core.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '..');
const PORT = Number(process.env.TEST_PORT || 3999);
const BASE = `http://127.0.0.1:${PORT}`;
const DATA_FILE = path.join(root, 'data', `test-db-${process.pid}.json`);

let passed = 0;
let failed = 0;
const failures = [];

function check(cond, msg, extra) {
  if (cond) {
    passed++;
    console.log(`  ✓ ${msg}`);
  } else {
    failed++;
    failures.push(msg);
    console.log(`  ✗ ${msg}${extra ? ` — ${typeof extra === 'string' ? extra : JSON.stringify(extra)}` : ''}`);
  }
}

function eq(a, b, msg) { check(a === b, msg, `expected ${JSON.stringify(b)}, got ${JSON.stringify(a)}`); }

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let child = null;
async function startServer() {
  child = spawn(process.execPath, ['server.js'], {
    cwd: root,
    env: { ...process.env, PORT: String(PORT), HOST: '127.0.0.1', DATA_FILE },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  child.stdout.on('data', (d) => process.env.SMOKE_VERBOSE && process.stdout.write(`[server] ${d}`));
  child.stderr.on('data', (d) => process.stderr.write(`[server:err] ${d}`));
  for (let i = 0; i < 60; i++) {
    try {
      const r = await fetch(`${BASE}/api/state`);
      if (r.ok) return;
    } catch { /* not ready */ }
    await sleep(100);
  }
  throw new Error('서버가 시작되지 않았습니다.');
}
async function stopServer() {
  if (!child) return;
  const c = child;
  child = null;
  await new Promise((resolve) => {
    c.once('exit', resolve);
    c.kill('SIGTERM');
    setTimeout(() => { try { c.kill('SIGKILL'); } catch {} resolve(); }, 1500);
  });
}

async function api(method, p, body, token) {
  const headers = { Accept: 'application/json' };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(`${BASE}${p}`, {
    method, headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  let data = null;
  try { data = await res.json(); } catch { /* non-json */ }
  return { status: res.status, data, res };
}

async function main() {
  try { fs.unlinkSync(DATA_FILE); } catch {}
  await startServer();
  console.log(`\n[1] 초기 시드 상태 확인 (${BASE})`);
  let r = await api('GET', '/api/state');
  eq(r.status, 200, 'GET /api/state 200');
  let state = r.data;
  eq(state.grades.length, 3, '기본 학년 3개');
  eq(state.classes.length, 18, '기본 반 18개 (3학년 × 6반)');
  eq(state.events.length, 5, '기본 종목 5개');
  eq(state.teachers.length, 4, '기본 교사 4명');
  check(!('adminPassword' in (state.settings || {})), '공개 상태에 관리자 비밀번호가 없음');
  check(!('password' in (state.teachers?.[0] || {})), '공개 상태에 교사 비밀번호가 없음');
  eq(Object.keys(state.scores || {}).length, 0, '초기 점수 없음');
  eq((await fetch(`${BASE}/`)).status, 200, '정적 index.html 200');
  const html = await (await fetch(`${BASE}/`)).text();
  check(html.includes('체육대회 실시간 점수판'), 'index.html 제목 포함');

  console.log('\n[2] 로그인 / 권한');
  r = await api('POST', '/api/login', { name: '최성령', password: '0000', role: 'admin' });
  eq(r.status, 401, '관리자 잘못된 비밀번호 401');
  r = await api('POST', '/api/login', { name: '아무개', password: '1234', role: 'admin' });
  eq(r.status, 401, '관리자 아닌 이름 401');
  r = await api('POST', '/api/login', { name: '최성령', password: '1234', role: 'admin' });
  eq(r.status, 200, '관리자(최성령/1234) 로그인 성공');
  const adminToken = r.data.token;
  eq(r.data.user.role, 'admin', '관리자 role');

  r = await api('POST', '/api/login', { name: '김민수', password: '1234', role: 'teacher' });
  eq(r.status, 200, '교사(김민수/1234) 로그인 성공');
  const teacherToken = r.data.token;
  eq(r.data.user.role, 'teacher', '교사 role');

  r = await api('POST', '/api/login', { name: '김민수', password: '9999', role: 'teacher' });
  eq(r.status, 401, '교사 잘못된 비밀번호 401');

  r = await api('POST', '/api/login', { name: '신규선생님', password: '1234', role: 'teacher' });
  eq(r.status, 200, '새 이름 + 1234 → 자동 등록 로그인');
  r = await api('GET', '/api/state');
  check(r.data.teachers.some((t) => t.name === '신규선생님'), '새 교사가 명단에 자동 등록됨');
  r = await api('POST', '/api/login', { name: '또다른이름', password: '5678', role: 'teacher' });
  eq(r.status, 401, '새 이름 + 1234 외 비밀번호 401');

  r = await api('PUT', '/api/scores', { eventId: 'ev-50m', gradeId: 'g1', items: [] }, null);
  eq(r.status, 401, '토큰 없이 점수 저장 401');
  r = await api('PUT', '/api/scores', { eventId: 'ev-50m', gradeId: 'g1', items: [] }, teacherToken);
  check([200, 400].includes(r.status) && r.status !== 401 && r.status !== 403, '교사 토큰으로 점수 API 접근 가능');
  r = await api('POST', '/api/admin/grades', { name: '테스트학년' }, teacherToken);
  eq(r.status, 403, '교사 토큰으로 관리자 API 403');

  console.log('\n[3] SSE 실시간 스트림');
  const sseEvents = [];
  const sseReq = http.get(`${BASE}/api/events`, (res) => {
    res.setEncoding('utf8');
    let buf = '';
    res.on('data', (chunk) => {
      buf += chunk;
      let idx;
      while ((idx = buf.indexOf('\n\n')) >= 0) {
        const raw = buf.slice(0, idx);
        buf = buf.slice(idx + 2);
        const ev = raw.match(/^event: (.+)$/m)?.[1];
        const dataLine = raw.match(/^data: (.+)$/m)?.[1];
        if (ev === 'state' && dataLine) {
          try { sseEvents.push(JSON.parse(dataLine)); } catch {}
        }
      }
    });
  });
  await sleep(350);
  check(sseEvents.length >= 1, 'SSE 연결 직후 초기 state 이벤트 수신');

  console.log('\n[4] 교사 점수 입력 (순위 + 직접)');
  const g1Items = [
    { classId: 'g1-c1', rank: 1, direct: 2 },
    { classId: 'g1-c2', rank: 2, direct: 0 },
    { classId: 'g1-c3', rank: 3, direct: -1 },
    { classId: 'g1-c4', rank: null, direct: 0 },
    { classId: 'g1-c5', rank: null, direct: 0 },
    { classId: 'g1-c6', rank: null, direct: 0 },
  ];
  r = await api('PUT', '/api/scores', { eventId: 'ev-50m', gradeId: 'g1', items: g1Items }, teacherToken);
  eq(r.status, 200, '50m 달리기 1학년 순위+직접 저장 200');
  eq(r.data.changed, 3, '변경된 반 3개');
  state = r.data.state;
  const s1 = state.scores[scoreKey('ev-50m', 'g1-c1')];
  eq(s1.rank, 1, '1반 1등 저장');
  eq(s1.direct, 2, '1반 직접 +2 저장');
  eq(s1.updatedBy, '김민수', '입력자 기록');
  eq(state.scores[scoreKey('ev-50m', 'g1-c3')].direct, -1, '3반 직접 -1 저장');
  eq(state.logs.length, 3, '로그 3건 추가');
  check(state.logs[0].teacherName === '김민수' && state.logs.some((l) => l.summary.includes('1등(10점)') && l.summary.includes('가산점 +2점')), '로그에 입력자·요약 포함', state.logs[0]);
  await sleep(300);
  check(sseEvents.length >= 2, '점수 저장 후 SSE state 푸시 수신');
  const lastSse = sseEvents[sseEvents.length - 1];
  check(lastSse.scores?.[scoreKey('ev-50m', 'g1-c1')]?.rank === 1, 'SSE로 받은 상태에 저장된 순위 반영');

  // 검증 오류
  r = await api('PUT', '/api/scores', {
    eventId: 'ev-50m', gradeId: 'g1',
    items: [{ classId: 'g1-c1', rank: 1, direct: 0 }, { classId: 'g1-c2', rank: 1, direct: 0 }],
  }, teacherToken);
  eq(r.status, 400, '순위 중복 → 400');
  r = await api('PUT', '/api/scores', {
    eventId: 'ev-50m', gradeId: 'g1', items: [{ classId: 'g1-c1', rank: 7, direct: 0 }],
  }, teacherToken);
  eq(r.status, 400, '배점표에 없는 순위(7등) → 400');
  r = await api('PUT', '/api/scores', {
    eventId: 'ev-50m', gradeId: 'g1', items: [{ classId: 'g1-c1', rank: 1, direct: 100 }],
  }, teacherToken);
  eq(r.status, 400, '직접 점수 범위 초과(100) → 400');
  r = await api('PUT', '/api/scores', {
    eventId: 'ev-50m', gradeId: 'g2', items: [{ classId: 'g1-c1', rank: 1, direct: 0 }],
  }, teacherToken);
  eq(r.status, 400, '다른 학년 반 → 400');

  // 직접입력형 종목 + 순위형 종목
  r = await api('PUT', '/api/scores', {
    eventId: 'ev-cheer', gradeId: 'g1',
    items: [{ classId: 'g1-c1', direct: 5 }, { classId: 'g1-c2', direct: 3 }],
  }, teacherToken);
  eq(r.status, 200, '응원·질서 점수(직접입력형) 저장');
  r = await api('PUT', '/api/scores', {
    eventId: 'ev-jumprope', gradeId: 'g1',
    items: [{ classId: 'g1-c4', rank: 1 }],
  }, teacherToken);
  eq(r.status, 200, '줄넘기(순위형) 저장');

  console.log('\n[5] 학년별 합산·순위 계산');
  state = (await api('GET', '/api/state')).data;
  const board = computeGradeBoard(state, 'g1');
  const row1 = board.rows.find((x) => x.classId === 'g1-c1');
  const row2 = board.rows.find((x) => x.classId === 'g1-c2');
  const row3 = board.rows.find((x) => x.classId === 'g1-c3');
  const row4 = board.rows.find((x) => x.classId === 'g1-c4');
  eq(row1.total, 17, '1반 합계 = 50m(10+2) + 응원(5) = 17');
  eq(row2.total, 11, '2반 합계 = 50m(8) + 응원(3) = 11');
  eq(row3.total, 5, '3반 합계 = 50m(6-1) = 5');
  eq(row4.total, 10, '4반 합계 = 줄넘기 1등 10 = 10');
  const rankOf = Object.fromEntries(board.ranking.map((x) => [x.classId, x.rank]));
  eq(rankOf['g1-c1'], 1, '1반 1위');
  eq(rankOf['g1-c2'], 2, '2반 2위');
  eq(rankOf['g1-c4'], 3, '4반 3위');
  eq(rankOf['g1-c3'], 4, '3반 4위');
  const g2Board = computeGradeBoard(state, 'g2');
  eq(g2Board.rows.every((x) => x.total === 0), true, '2학년은 아직 0점');

  console.log('\n[6] 관리자: 학년·반·종목·교사 관리');
  r = await api('POST', '/api/admin/grades', { name: '4학년' }, adminToken);
  eq(r.status, 200, '학년 추가');
  const newGradeId = r.data.id;
  r = await api('POST', '/api/admin/classes', { gradeId: newGradeId, name: '1반' }, adminToken);
  eq(r.status, 200, '반 추가');
  const newClassId = r.data.id;
  r = await api('PUT', `/api/admin/classes/${newClassId}`, { name: 'A반' }, adminToken);
  eq(r.status, 200, '반 이름 변경');
  state = r.data.state;
  check(state.classes.some((c) => c.id === newClassId && c.name === 'A반'), '변경된 반 이름 반영');
  r = await api('PUT', `/api/admin/grades/${newGradeId}`, { name: '4학년(수정)' }, adminToken);
  eq(r.status, 200, '학년 이름 변경');
  r = await api('DELETE', `/api/admin/grades/${newGradeId}`, undefined, adminToken);
  eq(r.status, 200, '학년 삭제');
  state = r.data.state;
  check(!state.grades.some((g) => g.id === newGradeId) && !state.classes.some((c) => c.id === newClassId), '학년 삭제 시 소속 반도 삭제');

  r = await api('POST', '/api/admin/events', {
    name: '새 종목 퀴즈', gradeIds: ['g1'], mode: 'direct', rankPoints: [5, 3, 1], directLabel: '참여점수',
  }, adminToken);
  eq(r.status, 200, '종목 추가');
  const newEventId = r.data.id;
  r = await api('PUT', `/api/admin/events/${newEventId}`, { name: '새 종목 퀴즈(수정)', directLabel: '보너스' }, adminToken);
  eq(r.status, 200, '종목 수정');
  state = r.data.state;
  check(state.events.some((e) => e.id === newEventId && e.name === '새 종목 퀴즈(수정)' && e.directLabel === '보너스'), '종목 수정 반영');
  r = await api('DELETE', `/api/admin/events/${newEventId}`, undefined, adminToken);
  eq(r.status, 200, '종목 삭제');

  r = await api('POST', '/api/admin/teachers', { name: '박교사' }, adminToken);
  eq(r.status, 200, '교사 추가(기본 비밀번호)');
  const newTeacherId = r.data.id;
  r = await api('POST', '/api/login', { name: '박교사', password: '1234', role: 'teacher' });
  eq(r.status, 200, '추가한 교사 1234 로그인');
  r = await api('PUT', `/api/admin/teachers/${newTeacherId}`, { password: '5678' }, adminToken);
  eq(r.status, 200, '교사 비밀번호 변경');
  eq((await api('POST', '/api/login', { name: '박교사', password: '1234', role: 'teacher' })).status, 401, '변경 후 옛 비밀번호 401');
  eq((await api('POST', '/api/login', { name: '박교사', password: '5678', role: 'teacher' })).status, 200, '변경 후 새 비밀번호 로그인');
  r = await api('DELETE', `/api/admin/teachers/${newTeacherId}`, undefined, adminToken);
  eq(r.status, 200, '교사 삭제');

  r = await api('PUT', '/api/admin/settings', { festivalName: '2026 가을 체육대회', schoolName: '예시초등학교' }, adminToken);
  eq(r.status, 200, '대회 설정 변경');
  r = await api('POST', '/api/admin/grades', { name: '' }, adminToken);
  eq(r.status, 400, '빈 학년 이름 400');

  console.log('\n[7] CSV 내보내기');
  const csvRes = await fetch(`${BASE}/api/export.csv`);
  const csvBuf = Buffer.from(await csvRes.arrayBuffer());
  const csv = csvBuf.toString('utf8');
  check(csvRes.headers.get('content-type')?.includes('text/csv'), 'CSV Content-Type');
  check(csv.includes('학년,반,50m 달리기'), 'CSV 헤더에 학년·반·종목');
  check(csv.includes('1학년,1반,12,0,0,0,5,17,1'), 'CSV 1학년 1반 행(총점 17, 1위)', csv.split('\n')[1]);
  check(csvBuf[0] === 0xef && csvBuf[1] === 0xbb && csvBuf[2] === 0xbf, 'CSV에 UTF-8 BOM 포함');
  const csv2 = buildCsv(state);
  check(csv2.includes('1학년,1반'), 'core.buildCsv 동일 동작');

  console.log('\n[8] JSON 파일 영속화 (서버 재시작)');
  sseReq.destroy();
  await stopServer();
  check(fs.existsSync(DATA_FILE), 'data 파일 생성됨');
  await startServer();
  state = (await api('GET', '/api/state')).data;
  eq(state.settings.festivalName, '2026 가을 체육대회', '재시작 후 대회 설정 유지');
  eq(state.scores[scoreKey('ev-50m', 'g1-c1')]?.rank, 1, '재시작 후 점수 유지');
  eq(state.logs.length > 0, true, '재시작 후 로그 유지');

  console.log('\n[9] 점수 초기화');
  r = await api('POST', '/api/login', { name: '최성령', password: '1234', role: 'admin' });
  const adminToken2 = r.data.token;
  r = await api('POST', '/api/admin/reset', { scope: 'scores' }, adminToken2);
  eq(r.status, 200, '점수 초기화');
  eq(Object.keys(r.data.state.scores).length, 0, '초기화 후 점수 0건');
  eq(r.data.state.logs.length, 0, '초기화 후 로그 0건');
  eq(r.data.state.events.length, 5, '초기화 후 종목 설정 유지');

  console.log('\n[10] 정적 파일 / SPA');
  eq((await fetch(`${BASE}/css/styles.css`)).status, 200, 'CSS 200');
  eq((await fetch(`${BASE}/js/app.js`)).status, 200, 'app.js 200');
  eq((await fetch(`${BASE}/vendor/supabase.js`)).status, 200, 'vendor/supabase.js 200');
  eq((await fetch(`${BASE}/nonexistent-path`)).status, 200, '확장자 없는 경로는 index.html 폴백');
  eq((await fetch(`${BASE}/js/does-not-exist.js`)).status, 404, '없는 JS 파일 404');

  await stopServer();
  try { fs.unlinkSync(DATA_FILE); } catch {}

  console.log(`\n===== 결과: ${passed} 통과, ${failed} 실패 =====`);
  if (failed) {
    console.log('실패 항목:', failures);
    process.exitCode = 1;
  }
}

main().catch(async (err) => {
  console.error('테스트 중 예외:', err);
  await stopServer();
  try { fs.unlinkSync(DATA_FILE); } catch {}
  process.exitCode = 1;
});
