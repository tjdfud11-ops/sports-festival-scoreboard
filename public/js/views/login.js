// 로그인 화면 — 교사 로그인 / 총괄 관리자 로그인 / 로그인 없이 점수판 보기
import { esc, ICONS, toast } from '../ui.js';
import { DEFAULT_PASSWORD } from '../core.js';

export function mount(root, ctx) {
  let role = 'teacher';
  let state = ctx.getState();
  let busy = false;

  root.innerHTML = `
    <div class="login-screen">
      <div class="login-card">
        <div class="login-brand">
          <div class="brand-badge">${ICONS.trophy}</div>
          <h1 class="login-title">체육대회 실시간 점수판</h1>
          <p class="login-sub" id="login-sub"></p>
        </div>

        <div class="login-tabs" role="tablist" aria-label="로그인 유형">
          <button type="button" class="login-tab active" role="tab" aria-selected="true" data-role="teacher">교사 로그인</button>
          <button type="button" class="login-tab" role="tab" aria-selected="false" data-role="admin">총괄 관리자</button>
        </div>

        <form id="login-form" class="login-form" autocomplete="off" novalidate>
          <div class="field">
            <label for="login-name">이름</label>
            <input id="login-name" name="name" type="text" inputmode="text" autocomplete="username" placeholder="예: 김민수" required>
            <datalist id="teacher-list"></datalist>
          </div>
          <div class="field">
            <label for="login-password">비밀번호</label>
            <input id="login-password" name="password" type="password" inputmode="numeric" autocomplete="current-password" placeholder="비밀번호" required>
          </div>
          <p class="form-hint" id="login-hint"></p>
          <div class="form-error" id="login-error" role="alert" hidden></div>
          <button type="submit" class="btn primary block-btn" id="login-submit">로그인</button>
        </form>

        <div class="login-divider"><span>또는</span></div>

        <a class="btn ghost block-btn board-link" href="#/scoreboard" id="go-scoreboard">
          로그인 없이 실시간 점수판 보기
          <span aria-hidden="true">→</span>
        </a>

        <div class="login-foot">
          <span id="login-mode-note"></span>
        </div>
      </div>
      <p class="login-copyright">학년·반 대결 순위 · 종목별 순위 자동배점 + 직접 점수 입력</p>
    </div>`;

  const els = {
    sub: root.querySelector('#login-sub'),
    tabs: [...root.querySelectorAll('.login-tab')],
    form: root.querySelector('#login-form'),
    name: root.querySelector('#login-name'),
    password: root.querySelector('#login-password'),
    datalist: root.querySelector('#teacher-list'),
    hint: root.querySelector('#login-hint'),
    error: root.querySelector('#login-error'),
    submit: root.querySelector('#login-submit'),
    modeNote: root.querySelector('#login-mode-note'),
  };

  function refresh(stateNow) {
    state = stateNow || state;
    if (!state) return;
    const s = state.settings || {};
    els.sub.textContent = s.festivalName ? `${s.festivalName} · 실시간 점수 입력과 순위 확인` : '실시간 점수 입력과 순위 확인';
    document.title = `${s.festivalName || '체육대회'} 실시간 점수판`;
    els.datalist.innerHTML = (state.teachers || [])
      .map((t) => `<option value="${esc(t.name)}"></option>`).join('');
    applyRole();
    if (ctx.api.mode === 'demo') {
      els.modeNote.textContent = '체험(미리보기) 모드 — 이 브라우저에만 저장됩니다.';
    } else if (ctx.api.mode === 'local') {
      els.modeNote.textContent = `로컬 서버 연결됨 · ${s.schoolName || ''}`.trim();
    } else {
      els.modeNote.textContent = 'Supabase 실시간 연결';
    }
  }

  function applyRole() {
    els.tabs.forEach((tab) => {
      const active = tab.dataset.role === role;
      tab.classList.toggle('active', active);
      tab.setAttribute('aria-selected', active ? 'true' : 'false');
    });
    const adminName = (state && state.settings && state.settings.adminName) || '최성령';
    if (role === 'teacher') {
      els.name.placeholder = '예: 김민수';
      els.name.setAttribute('list', 'teacher-list');
      els.hint.textContent = `등록된 교사 이름 또는 새 이름 + 비밀번호 ${DEFAULT_PASSWORD} (새 이름은 ${DEFAULT_PASSWORD}로 자동 등록됩니다)`;
    } else {
      els.name.placeholder = adminName;
      els.name.removeAttribute('list');
      els.hint.textContent = `총괄 관리자(${adminName}) 이름과 비밀번호로 로그인합니다.`;
    }
    els.error.hidden = true;
  }

  function showError(msg) {
    els.error.textContent = msg;
    els.error.hidden = false;
  }

  els.tabs.forEach((tab) => tab.addEventListener('click', () => {
    role = tab.dataset.role;
    applyRole();
    els.name.focus();
  }));

  els.form.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (busy) return;
    const name = els.name.value.trim();
    const password = els.password.value;
    if (!name) { showError('이름을 입력해 주세요.'); els.name.focus(); return; }
    if (!password) { showError('비밀번호를 입력해 주세요.'); els.password.focus(); return; }
    busy = true;
    els.submit.disabled = true;
    els.submit.textContent = '로그인 중…';
    els.error.hidden = true;
    try {
      const res = await ctx.api.login({ name, password, role });
      const user = res.user || { role, name };
      ctx.setSession(user, res.token);
      toast(`${user.name}${user.role === 'admin' ? ' 관리자' : ' 선생님'}, 환영합니다!`, 'success');
      ctx.navigate(user.role === 'admin' ? 'admin' : 'teacher');
    } catch (err) {
      showError(err.message || '로그인에 실패했습니다.');
      els.password.select();
    } finally {
      busy = false;
      els.submit.disabled = false;
      els.submit.textContent = '로그인';
    }
  });

  refresh();
  // 이미 로그인된 상태면 안내 배너
  const session = ctx.getSession();
  if (session) {
    const banner = document.createElement('div');
    banner.className = 'login-session-banner';
    banner.innerHTML = `현재 <strong>${esc(session.name)}</strong>${session.role === 'admin' ? ' 관리자' : ' 선생님'}으로 로그인되어 있습니다.
      <a href="#/${session.role === 'admin' ? 'admin' : 'teacher'}" class="btn small primary">계속하기</a>`;
    els.form.after(banner);
  }

  return {
    update(next) { refresh(next); },
    destroy() {},
  };
}
