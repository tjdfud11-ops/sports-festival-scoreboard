// 로컬 Node 서버(server.js)용 데이터 레이어 — REST + SSE
import { buildCsv } from './core.js';

export function createLocalApi() {
  let state = null;
  let lastJson = '';
  const listeners = new Set();
  let es = null;
  let pollTimer = null;

  const token = () => localStorage.getItem('sf_token') || '';

  async function request(method, path, body) {
    const headers = { Accept: 'application/json' };
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    if (token()) headers.Authorization = `Bearer ${token()}`;
    let res;
    try {
      res = await fetch(path, {
        method,
        headers,
        cache: 'no-store',
        body: body !== undefined ? JSON.stringify(body) : undefined,
      });
    } catch {
      throw new Error('서버에 연결할 수 없습니다. 잠시 후 다시 시도해 주세요.');
    }
    let data = null;
    const ct = res.headers.get('content-type') || '';
    if (ct.includes('application/json')) data = await res.json().catch(() => null);
    if (!res.ok || (data && data.ok === false)) {
      throw new Error((data && data.error) || `요청 실패 (${res.status})`);
    }
    // 변경 응답에 최신 상태가 함께 오면 즉시 반영 (SSE보다 한 박자 빠르게)
    if (data && data.state && typeof data.state === 'object') setState(data.state);
    return data;
  }

  function setState(next, force = false) {
    if (!next) return state;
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
    const next = await request('GET', '/api/state');
    return setState(next);
  }

  function ensureStream() {
    if (es || typeof EventSource === 'undefined') return;
    es = new EventSource('/api/events');
    es.addEventListener('state', (e) => {
      try { setState(JSON.parse(e.data)); } catch (err) { console.error(err); }
    });
    // EventSource는 끊기면 자동 재연결. 폴링은 만일의 경우를 위한 보조 수단.
    pollTimer = setInterval(() => {
      refresh().catch(() => {});
    }, 3000);
  }

  return {
    mode: 'local',

    async getState() {
      if (state) { ensureStream(); return state; }
      const next = await refresh();
      ensureStream();
      return next;
    },

    subscribe(cb) {
      listeners.add(cb);
      ensureStream();
      if (state) cb(state);
      return () => listeners.delete(cb);
    },

    async login({ name, password, role }) {
      const data = await request('POST', '/api/login', { name, password, role });
      return data; // { ok, token, user }
    },

    async logout() {
      try { await request('POST', '/api/logout', {}); } catch { /* ignore */ }
    },

    saveScores(eventId, gradeId, items) {
      return request('PUT', '/api/scores', { eventId, gradeId, items });
    },

    updateSettings: (patch) => request('PUT', '/api/admin/settings', patch),
    addGrade: (name) => request('POST', '/api/admin/grades', { name }),
    updateGrade: (id, name) => request('PUT', `/api/admin/grades/${encodeURIComponent(id)}`, { name }),
    deleteGrade: (id) => request('DELETE', `/api/admin/grades/${encodeURIComponent(id)}`),
    addClass: (gradeId, name) => request('POST', '/api/admin/classes', { gradeId, name }),
    updateClass: (id, name) => request('PUT', `/api/admin/classes/${encodeURIComponent(id)}`, { name }),
    deleteClass: (id) => request('DELETE', `/api/admin/classes/${encodeURIComponent(id)}`),
    addEvent: (ev) => request('POST', '/api/admin/events', ev),
    updateEvent: (id, ev) => request('PUT', `/api/admin/events/${encodeURIComponent(id)}`, ev),
    deleteEvent: (id) => request('DELETE', `/api/admin/events/${encodeURIComponent(id)}`),
    addTeacher: (name, password) => request('POST', '/api/admin/teachers', { name, password }),
    updateTeacher: (id, patch) => request('PUT', `/api/admin/teachers/${encodeURIComponent(id)}`, patch),
    deleteTeacher: (id) => request('DELETE', `/api/admin/teachers/${encodeURIComponent(id)}`),
    resetScores: () => request('POST', '/api/admin/reset', { scope: 'scores' }),

    async getCsv() {
      const res = await fetch('/api/export.csv', { cache: 'no-store' });
      if (!res.ok) throw new Error('CSV를 내려받지 못했습니다.');
      return res.text();
    },

    // 내부/디버그용
    _state: () => state,
    _buildCsv: () => buildCsv(state),
  };
}
