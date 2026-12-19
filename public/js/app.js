// 앱 진입점 — 해시 라우터(#/login, #/scoreboard, #/teacher, #/admin)와 전역 상태
import { initApi, authStore } from './api.js';
import { toast } from './ui.js';
import * as loginView from './views/login.js';
import * as scoreboardView from './views/scoreboard.js';
import * as teacherView from './views/teacher.js';
import * as adminView from './views/admin.js';

const root = document.getElementById('app');

const app = {
  api: null,
  state: null,
  session: authStore.getUser(),
  current: null,
};

function parseHash() {
  const raw = location.hash.replace(/^#\/?/, '');
  const [path, qs] = raw.split('?');
  return { path: path || 'login', params: new URLSearchParams(qs || '') };
}

function navigate(path) {
  const next = `#/${path}`;
  if (location.hash === next) render();
  else location.hash = next;
}

const ctx = {
  api: null,
  getState: () => app.state,
  getSession: () => app.session,
  setSession(user, token) {
    app.session = user;
    authStore.set(token || authStore.getToken(), user);
  },
  navigate,
  async logout() {
    try { await ctx.api.logout(); } catch { /* ignore */ }
    authStore.clear();
    app.session = null;
    toast('로그아웃되었습니다.', 'info');
    navigate('login');
  },
};

function render() {
  if (app.current && app.current.view && app.current.view.destroy) {
    try { app.current.view.destroy(); } catch (e) { console.warn(e); }
  }
  app.current = null;
  if (!app.state) return;

  const { path } = parseHash();
  const session = app.session;

  // 라우트 가드
  if (path === 'teacher' && !session) {
    toast('교사 로그인이 필요합니다.', 'info');
    location.hash = '#/login';
    return;
  }
  if (path === 'admin' && (!session || session.role !== 'admin')) {
    toast(session ? '총괄 관리자 계정으로 로그인해 주세요.' : '총괄 관리자 로그인이 필요합니다.', 'info');
    location.hash = '#/login';
    return;
  }

  root.innerHTML = '';
  let view;
  if (path === 'scoreboard') view = scoreboardView.mount(root, ctx);
  else if (path === 'teacher') view = teacherView.mount(root, ctx);
  else if (path === 'admin') view = adminView.mount(root, ctx);
  else view = loginView.mount(root, ctx);

  app.current = { path: path === 'login' || !['scoreboard', 'teacher', 'admin'].includes(path) ? 'login' : path, view };
  window.scrollTo(0, 0);
}

async function boot() {
  try {
    app.api = await initApi();
    ctx.api = app.api;
    app.state = await app.api.getState();
  } catch (err) {
    console.error(err);
    root.innerHTML = `<div class="fatal-error"><h1>화면을 열지 못했습니다</h1><p>${String(err.message || err)}</p></div>`;
    return;
  }

  app.api.subscribe((state) => {
    app.state = state;
    const cur = app.current;
    if (cur && cur.view && cur.view.update) {
      try { cur.view.update(state); } catch (e) { console.error(e); }
    }
  });

  window.addEventListener('hashchange', render);
  document.body.dataset.mode = app.api.mode;

  if (!location.hash) {
    location.hash = '#/login'; // hashchange → render
  } else {
    render();
  }
}

boot();
