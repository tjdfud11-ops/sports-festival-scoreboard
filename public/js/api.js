// 데이터 레이어 파사드 — 모드 자동 감지 후 알맞은 어댑터(local / supabase / demo)를 골라 준다.
import { createLocalApi } from './local-api.js';
import { createDemoApi } from './demo-api.js';
import { createSupabaseApi } from './supabase-api.js';

const TOKEN_KEY = 'sf_token';
const USER_KEY = 'sf_user';

export const authStore = {
  getToken() { return localStorage.getItem(TOKEN_KEY) || ''; },
  getUser() {
    try { return JSON.parse(localStorage.getItem(USER_KEY) || 'null'); } catch { return null; }
  },
  set(token, user) {
    if (token) localStorage.setItem(TOKEN_KEY, token);
    if (user) localStorage.setItem(USER_KEY, JSON.stringify(user));
  },
  clear() {
    localStorage.removeItem(TOKEN_KEY);
    localStorage.removeItem(USER_KEY);
    sessionStorage.removeItem('sf_admin_pw');
  },
};

let impl = null;
let initPromise = null;

async function detectMode() {
  const cfg = window.APP_CONFIG || {};
  if (cfg.dataMode && cfg.dataMode !== 'auto') return cfg.dataMode;
  if (cfg.supabaseUrl && cfg.supabaseAnonKey) return 'supabase';
  try {
    const res = await fetch('/api/state', { headers: { Accept: 'application/json' }, cache: 'no-store' });
    const ct = res.headers.get('content-type') || '';
    if (res.ok && ct.includes('application/json')) return 'local';
  } catch { /* 정적 호스팅 등 서버 없음 */ }
  return 'demo';
}

export function initApi() {
  if (initPromise) return initPromise;
  initPromise = (async () => {
    const cfg = window.APP_CONFIG || {};
    let mode = await detectMode();
    try {
      if (mode === 'local') impl = createLocalApi();
      else if (mode === 'supabase') impl = await createSupabaseApi(cfg);
      else { mode = 'demo'; impl = createDemoApi(); }
    } catch (err) {
      console.warn('요청한 데이터 모드를 시작하지 못해 체험 모드로 엽니다.', err);
      mode = 'demo';
      impl = createDemoApi();
    }
    impl.mode = mode;
    return impl;
  })();
  return initPromise;
}

export function getApi() {
  if (!impl) throw new Error('API가 아직 준비되지 않았습니다.');
  return impl;
}
