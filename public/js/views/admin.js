// 총괄 관리자 화면 — 학년·반 관리 / 종목 관리 / 교사 관리 / 설정·초기화·CSV
import { esc, ICONS, toast, openModal, confirmDialog, downloadTextFile } from '../ui.js';
import { MODES, DEFAULT_PASSWORD, sortByOrder, classesOfGrade, eventsForCsvFilename } from '../core.js';

const TABS = [
  { id: 'grades', label: '학년·반 관리' },
  { id: 'events', label: '종목 관리' },
  { id: 'teachers', label: '교사 관리' },
  { id: 'data', label: '설정·초기화·CSV' },
];

export function mount(root, ctx) {
  const session = ctx.getSession() || { name: '관리자', role: 'admin' };
  let state = ctx.getState();
  let activeTab = 'grades';

  root.innerHTML = `
    <div class="screen app-screen">
      <header class="topbar">
        <div class="brand">
          <a class="btn subtle icon-only" href="#/scoreboard" aria-label="점수판으로">${ICONS.back}</a>
          <div class="brand-text">
            <div class="brand-title" id="a-title">총괄 관리자</div>
            <div class="brand-sub" id="a-sub"></div>
          </div>
        </div>
        <div class="topbar-right">
          <span class="user-chip admin">${esc(session.name)} · 총괄 관리자</span>
          <a class="btn subtle" href="#/scoreboard">실시간 점수판</a>
          <button type="button" class="btn subtle" id="a-logout" title="로그아웃">${ICONS.logout}<span class="hide-sm">로그아웃</span></button>
        </div>
      </header>

      <main class="admin-wrap">
        <nav class="admin-tabs" id="admin-tabs" role="tablist" aria-label="관리자 메뉴"></nav>
        <div class="admin-panel" id="admin-panel"></div>
      </main>
    </div>`;

  const els = {
    title: root.querySelector('#a-title'),
    sub: root.querySelector('#a-sub'),
    tabs: root.querySelector('#admin-tabs'),
    panel: root.querySelector('#admin-panel'),
  };
  root.querySelector('#a-logout').addEventListener('click', () => ctx.logout());

  // ---------- 입력 모달 도우미 ----------

  function promptModal({ title, label, value = '', placeholder = '', hint = '', confirmText = '저장', type = 'text' }) {
    return new Promise((resolve) => {
      const wrap = document.createElement('div');
      wrap.innerHTML = `
        <div class="field"><label>${esc(label)}</label>
          <input class="modal-input" type="${type}" value="${esc(value)}" placeholder="${esc(placeholder)}" autocomplete="off"></div>
        ${hint ? `<p class="form-hint">${esc(hint)}</p>` : ''}
        <div class="form-error" hidden></div>
        <div class="modal-actions">
          <button type="button" class="btn ghost" data-act="cancel">취소</button>
          <button type="button" class="btn primary" data-act="ok">${esc(confirmText)}</button>
        </div>`;
      const modal = openModal({ title, body: wrap, size: 'sm' });
      let settled = false;
      const done = (v) => { if (settled) return; settled = true; resolve(v); modal.close(); };
      modal.el.addEventListener('modal:close', () => { if (!settled) { settled = true; resolve(null); } });
      const input = wrap.querySelector('.modal-input');
      wrap.querySelector('[data-act="cancel"]').addEventListener('click', () => done(null));
      wrap.querySelector('[data-act="ok"]').addEventListener('click', () => done(input.value.trim()));
      input.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') { e.preventDefault(); wrap.querySelector('[data-act="ok"]').click(); }
      });
    });
  }

  // ---------- 종목 추가/수정 모달 ----------

  function openEventModal(existing = null) {
    const isEdit = !!existing;
    const grades = sortByOrder(state.grades || []);
    const wrap = document.createElement('div');
    wrap.className = 'event-form';
    wrap.innerHTML = `
      <div class="field">
        <label for="ev-name">종목명</label>
        <input id="ev-name" type="text" maxlength="40" placeholder="예: 50m 달리기" value="${esc(existing?.name || '')}">
      </div>
      <div class="field">
        <label>대상 학년 <span class="label-sub">여러 학년 선택 가능</span></label>
        <div class="check-chips">
          ${grades.map((g) => `
            <label class="check-chip"><input type="checkbox" name="ev-grade" value="${esc(g.id)}"
              ${!existing || (existing.gradeIds || []).includes(g.id) ? 'checked' : ''}> ${esc(g.name)}</label>`).join('')}
        </div>
      </div>
      <div class="field">
        <label>입력 방식</label>
        <div class="mode-options">
          ${Object.entries(MODES).map(([key, m]) => `
            <label class="mode-option">
              <input type="radio" name="ev-mode" value="${key}" ${(existing?.mode || 'rank_direct') === key ? 'checked' : ''}>
              <span class="mode-option-body"><strong>${esc(m.label)}</strong>
                <span>${key === 'rank_direct' ? '순위 배점 + 직접 가감점을 함께 기록' : key === 'rank' ? '반을 1등~N등으로 고르면 배점 자동 계산' : '반별 점수를 숫자로 직접 입력'}</span>
              </span>
            </label>`).join('')}
        </div>
      </div>
      <div class="field" id="ev-rank-block">
        <label>순위별 배점표 <span class="label-sub">왼쪽부터 1등, 2등 … 순서</span></label>
        <div class="rp-rows" id="ev-rp-rows"></div>
        <button type="button" class="btn small ghost" id="ev-rp-add">+ 순위 배점 추가</button>
      </div>
      <div class="field" id="ev-direct-block">
        <label for="ev-direct-label">직접 점수 이름</label>
        <input id="ev-direct-label" type="text" maxlength="20" placeholder="예: 가산점, 참여점수" value="${esc(existing?.directLabel || '가산점')}">
        <p class="form-hint">선생님이 반별로 직접 더하거나 뺄 점수의 이름입니다. (예: 가산점 +2)</p>
      </div>
      <div class="form-error" hidden></div>
      <div class="modal-actions">
        <button type="button" class="btn ghost" data-act="cancel">취소</button>
        <button type="button" class="btn primary" data-act="save">${isEdit ? '수정 저장' : '종목 추가'}</button>
      </div>`;

    const modal = openModal({ title: isEdit ? '종목 수정' : '종목 추가', body: wrap, size: 'md' });
    const rowsEl = wrap.querySelector('#ev-rp-rows');
    const rankBlock = wrap.querySelector('#ev-rank-block');
    const directBlock = wrap.querySelector('#ev-direct-block');
    const directLabel = wrap.querySelector('#ev-direct-label');
    const errEl = wrap.querySelector('.form-error');

    function addRpRow(value) {
      const idx = rowsEl.children.length + 1;
      const row = document.createElement('div');
      row.className = 'rp-row';
      row.innerHTML = `<span class="rp-label">${idx}등</span>
        <input type="number" inputmode="numeric" min="0" max="999" step="1" value="${Number(value) || 0}" data-rp>
        <span class="rp-unit">점</span>
        <button type="button" class="icon-btn rp-remove" aria-label="${idx}등 배점 빼기">${ICONS.x}</button>`;
      row.querySelector('.rp-remove').addEventListener('click', () => {
        if (rowsEl.children.length <= 1) { toast('배점은 1개 이상 있어야 합니다.', 'info'); return; }
        row.remove();
        renumberRp();
      });
      rowsEl.appendChild(row);
    }
    function renumberRp() {
      [...rowsEl.children].forEach((row, i) => {
        row.querySelector('.rp-label').textContent = `${i + 1}등`;
      });
    }
    const initialPoints = existing?.rankPoints?.length ? existing.rankPoints : [10, 8, 6, 4, 2, 1];
    initialPoints.forEach((p) => addRpRow(p));
    wrap.querySelector('#ev-rp-add').addEventListener('click', () => addRpRow(0));

    function syncMode() {
      const mode = wrap.querySelector('input[name="ev-mode"]:checked')?.value || 'rank_direct';
      const m = MODES[mode] || MODES.rank_direct;
      rankBlock.style.display = m.hasRank ? '' : 'none';
      directBlock.style.display = m.hasDirect ? '' : 'none';
      directLabel.disabled = !m.hasDirect;
    }
    wrap.querySelectorAll('input[name="ev-mode"]').forEach((r) => r.addEventListener('change', syncMode));
    syncMode();

    wrap.querySelector('[data-act="cancel"]').addEventListener('click', () => modal.close());

    wrap.querySelector('[data-act="save"]').addEventListener('click', async () => {
      const name = wrap.querySelector('#ev-name').value.trim();
      const mode = wrap.querySelector('input[name="ev-mode"]:checked')?.value || 'rank_direct';
      const m = MODES[mode];
      const gradeIds = [...wrap.querySelectorAll('input[name="ev-grade"]:checked')].map((i) => i.value);
      const rankPoints = [...wrap.querySelectorAll('[data-rp]')].map((i) => Number(i.value));
      const dLabel = directLabel.value.trim() || '가산점';
      errEl.hidden = true;
      if (!name) { errEl.textContent = '종목명을 입력해 주세요.'; errEl.hidden = false; return; }
      if (!gradeIds.length) { errEl.textContent = '대상 학년을 1개 이상 선택해 주세요.'; errEl.hidden = false; return; }
      if (m.hasRank) {
        if (!rankPoints.length) { errEl.textContent = '순위 배점을 1개 이상 입력해 주세요.'; errEl.hidden = false; return; }
        if (rankPoints.some((n) => !Number.isInteger(n) || n < 0 || n > 999)) {
          errEl.textContent = '배점은 0~999 사이 정수로 입력해 주세요.'; errEl.hidden = false; return;
        }
      }
      try {
        const payload = { name, gradeIds, mode, rankPoints, directLabel: dLabel };
        if (isEdit) await ctx.api.updateEvent(existing.id, payload);
        else await ctx.api.addEvent(payload);
        toast(isEdit ? '종목을 수정했습니다.' : '종목을 추가했습니다.', 'success');
        modal.close();
      } catch (err) {
        errEl.textContent = err.message || '저장에 실패했습니다.';
        errEl.hidden = false;
      }
    });
  }

  // ---------- 탭별 HTML ----------

  function gradesHtml() {
    const grades = sortByOrder(state.grades || []);
    return `
      <div class="admin-note">기본값은 1~3학년 각 6반입니다. 학년과 반을 자유롭게 추가·이름 변경·삭제할 수 있습니다.</div>
      <div class="admin-actions"><button type="button" class="btn primary" data-act="add-grade">${ICONS.plus} 학년 추가</button></div>
      <div class="admin-card-list">
        ${grades.map((g) => {
          const cls = classesOfGrade(state, g.id);
          return `
            <article class="admin-card">
              <div class="admin-card-head">
                <div><h3>${esc(g.name)}</h3><span class="muted">${cls.length}개 반</span></div>
                <div class="card-actions">
                  <button type="button" class="btn small ghost" data-act="rename-grade" data-id="${esc(g.id)}">${ICONS.edit} 이름 변경</button>
                  <button type="button" class="btn small ghost danger-text" data-act="delete-grade" data-id="${esc(g.id)}" data-name="${esc(g.name)}">${ICONS.trash} 학년 삭제</button>
                </div>
              </div>
              <div class="class-chips">
                ${cls.map((c) => `
                  <span class="class-chip">${esc(c.name)}
                    <button type="button" class="chip-btn" data-act="rename-class" data-id="${esc(c.id)}" data-grade="${esc(g.id)}" data-name="${esc(c.name)}" title="이름 변경" aria-label="${esc(c.name)} 이름 변경">${ICONS.edit}</button>
                    <button type="button" class="chip-btn danger" data-act="delete-class" data-id="${esc(c.id)}" data-grade="${esc(g.id)}" data-name="${esc(g.name)} ${esc(c.name)}" title="삭제" aria-label="${esc(c.name)} 삭제">${ICONS.trash}</button>
                  </span>`).join('')}
                <button type="button" class="class-chip add" data-act="add-class" data-grade="${esc(g.id)}" data-gradename="${esc(g.name)}">${ICONS.plus} 반 추가</button>
              </div>
            </article>`;
        }).join('')}
        ${grades.length ? '' : `<div class="admin-card empty-panel">등록된 학년이 없습니다. [+ 학년 추가]로 시작해 보세요.</div>`}
      </div>`;
  }

  function eventsHtml() {
    const events = sortByOrder(state.events || []);
    const gradeName = (id) => state.grades.find((g) => g.id === id)?.name || id;
    return `
      <div class="admin-note">종목마다 대상 학년과 입력 방식(순위+직접 / 순위형 / 직접입력형), 순위별 배점표를 설정합니다.</div>
      <div class="admin-actions"><button type="button" class="btn primary" data-act="add-event">${ICONS.plus} 종목 추가</button></div>
      <div class="admin-card-list">
        ${events.map((ev) => {
          const m = MODES[ev.mode] || MODES.rank_direct;
          return `
            <article class="admin-card">
              <div class="admin-card-head">
                <div>
                  <h3>${esc(ev.name)} <span class="badge mode-${esc(ev.mode)}">${esc(m.label)}</span></h3>
                  <div class="muted">대상: ${(ev.gradeIds || []).length ? ev.gradeIds.map(gradeName).map(esc).join(', ') : '미지정'}
                    ${m.hasDirect ? ` · 직접 점수 이름: ${esc(ev.directLabel || '가산점')}` : ''}</div>
                </div>
                <div class="card-actions">
                  <button type="button" class="btn small ghost" data-act="edit-event" data-id="${esc(ev.id)}">${ICONS.edit} 수정</button>
                  <button type="button" class="btn small ghost danger-text" data-act="delete-event" data-id="${esc(ev.id)}" data-name="${esc(ev.name)}">${ICONS.trash} 삭제</button>
                </div>
              </div>
              ${m.hasRank ? `<div class="points-strip">${(ev.rankPoints || []).map((p, i) => `<span class="points-chip"><b>${i + 1}등</b> ${p}점</span>`).join('')}</div>` : ''}
            </article>`;
        }).join('')}
        ${events.length ? '' : `<div class="admin-card empty-panel">등록된 종목이 없습니다.</div>`}
      </div>`;
  }

  function teachersHtml() {
    const teachers = state.teachers || [];
    return `
      <div class="admin-note">교사는 <b>이름 + 비밀번호</b>로 로그인합니다. 기본 비밀번호는 <b>${DEFAULT_PASSWORD}</b>이며, 등록되지 않은 새 이름으로 로그인해도 ${DEFAULT_PASSWORD}로 자동 등록됩니다.</div>
      <div class="admin-actions"><button type="button" class="btn primary" data-act="add-teacher">${ICONS.plus} 교사 추가</button></div>
      <div class="admin-card">
        ${teachers.length ? teachers.map((t) => `
          <div class="teacher-row">
            <span class="avatar" aria-hidden="true">${esc((t.name || '?').slice(0, 1))}</span>
            <span class="teacher-name">${esc(t.name)}</span>
            <div class="card-actions">
              <button type="button" class="btn small ghost" data-act="rename-teacher" data-id="${esc(t.id)}" data-name="${esc(t.name)}">${ICONS.edit} 이름 변경</button>
              <button type="button" class="btn small ghost" data-act="reset-teacher-pw" data-id="${esc(t.id)}" data-name="${esc(t.name)}">비밀번호 ${DEFAULT_PASSWORD}로 초기화</button>
              <button type="button" class="btn small ghost danger-text" data-act="delete-teacher" data-id="${esc(t.id)}" data-name="${esc(t.name)}">${ICONS.trash} 삭제</button>
            </div>
          </div>`).join('') : `<div class="empty-panel">등록된 교사가 없습니다.</div>`}
      </div>`;
  }

  function dataHtml() {
    const s = state.settings || {};
    return `
      <article class="admin-card">
        <h3>대회 설정</h3>
        <form id="settings-form" class="settings-form" autocomplete="off">
          <div class="field">
            <label for="set-festival">대회명</label>
            <input id="set-festival" type="text" maxlength="60" value="${esc(s.festivalName || '')}">
          </div>
          <div class="field">
            <label for="set-school">학교·표기</label>
            <input id="set-school" type="text" maxlength="40" value="${esc(s.schoolName || '')}">
          </div>
          <div class="settings-row">
            <div class="field">
              <label for="set-admin">관리자 이름</label>
              <input id="set-admin" type="text" maxlength="30" value="${esc(s.adminName || '')}">
            </div>
            <div class="field">
              <label for="set-admin-pw">새 관리자 비밀번호 <span class="label-sub">변경할 때만 입력</span></label>
              <input id="set-admin-pw" type="password" maxlength="30" placeholder="변경하지 않으면 비워 두세요" autocomplete="new-password">
            </div>
          </div>
          <button type="submit" class="btn primary">설정 저장</button>
        </form>
      </article>

      <article class="admin-card">
        <h3>점수 초기화</h3>
        <p class="muted">모든 종목의 점수와 최근 입력 기록을 지웁니다. 학년·반·종목·교사 설정은 그대로 유지됩니다.</p>
        <button type="button" class="btn danger" data-act="reset-scores">${ICONS.trash} 전체 점수 초기화</button>
      </article>

      <article class="admin-card">
        <h3>CSV 내보내기</h3>
        <p class="muted">학년·반별 종목 점수와 총점·순위를 엑셀에서 바로 열 수 있는 CSV 파일로 내려받습니다.</p>
        <button type="button" class="btn primary" data-act="download-csv">${ICONS.download} CSV 다운로드</button>
      </article>`;
  }

  function paint() {
    if (!state) return;
    const s = state.settings || {};
    document.title = `${s.festivalName || '체육대회'} · 관리자`;
    els.title.textContent = s.festivalName || '총괄 관리자';
    els.sub.textContent = `${session.name} · 학년·반·종목·교사 관리`;

    els.tabs.innerHTML = TABS.map((t) => `
      <button type="button" role="tab" class="admin-tab ${t.id === activeTab ? 'active' : ''}"
        aria-selected="${t.id === activeTab}" data-tab="${t.id}">${esc(t.label)}</button>`).join('');

    els.panel.innerHTML = activeTab === 'grades' ? gradesHtml()
      : activeTab === 'events' ? eventsHtml()
      : activeTab === 'teachers' ? teachersHtml()
      : dataHtml();
  }

  // ---------- 이벤트 ----------

  els.tabs.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-tab]');
    if (!btn) return;
    activeTab = btn.dataset.tab;
    paint();
  });

  els.panel.addEventListener('submit', async (e) => {
    if (e.target.id !== 'settings-form') return;
    e.preventDefault();
    const festivalName = els.panel.querySelector('#set-festival').value.trim();
    const schoolName = els.panel.querySelector('#set-school').value.trim();
    const adminName = els.panel.querySelector('#set-admin').value.trim();
    const adminPassword = els.panel.querySelector('#set-admin-pw').value.trim();
    const patch = { festivalName, schoolName, adminName };
    if (adminPassword) patch.adminPassword = adminPassword;
    try {
      await ctx.api.updateSettings(patch);
      toast('대회 설정을 저장했습니다.', 'success');
      if (adminPassword) els.panel.querySelector('#set-admin-pw').value = '';
      paint();
    } catch (err) {
      toast(err.message || '설정 저장에 실패했습니다.', 'error');
    }
  });

  els.panel.addEventListener('click', async (e) => {
    const btn = e.target.closest('[data-act]');
    if (!btn) return;
    const act = btn.dataset.act;
    const id = btn.dataset.id;
    const name = btn.dataset.name || '';

    try {
      switch (act) {
        case 'add-grade': {
          const value = await promptModal({ title: '학년 추가', label: '학년 이름', placeholder: '예: 4학년' });
          if (value == null) return;
          await ctx.api.addGrade(value);
          toast(`'${value}' 학년을 추가했습니다.`, 'success');
          paint();
          break;
        }
        case 'rename-grade': {
          const cur = state.grades.find((g) => g.id === id)?.name || '';
          const value = await promptModal({ title: '학년 이름 변경', label: '학년 이름', value: cur });
          if (value == null) return;
          await ctx.api.updateGrade(id, value);
          toast('학년 이름을 변경했습니다.', 'success');
          paint();
          break;
        }
        case 'delete-grade': {
          const ok = await confirmDialog({
            title: '학년 삭제', message: `'${name}' 학년과 소속 반·점수가 모두 삭제됩니다. 계속할까요?`,
            confirmText: '삭제', danger: true,
          });
          if (!ok) return;
          await ctx.api.deleteGrade(id);
          toast('학년을 삭제했습니다.', 'success');
          paint();
          break;
        }
        case 'add-class': {
          const gradeId = btn.dataset.grade;
          const gradeName = btn.dataset.gradename || '';
          const count = classesOfGrade(state, gradeId).length;
          const value = await promptModal({
            title: `${gradeName} 반 추가`, label: '반 이름', value: `${count + 1}반`, placeholder: '예: 7반',
          });
          if (value == null) return;
          await ctx.api.addClass(gradeId, value);
          toast(`'${gradeName} ${value}'을 추가했습니다.`, 'success');
          paint();
          break;
        }
        case 'rename-class': {
          const value = await promptModal({ title: '반 이름 변경', label: '반 이름', value: name });
          if (value == null) return;
          await ctx.api.updateClass(id, value);
          toast('반 이름을 변경했습니다.', 'success');
          paint();
          break;
        }
        case 'delete-class': {
          const ok = await confirmDialog({
            title: '반 삭제', message: `'${name}' 반과 이 반의 점수가 모두 삭제됩니다. 계속할까요?`,
            confirmText: '삭제', danger: true,
          });
          if (!ok) return;
          await ctx.api.deleteClass(id);
          toast('반을 삭제했습니다.', 'success');
          paint();
          break;
        }
        case 'add-event': {
          openEventModal(null);
          break;
        }
        case 'edit-event': {
          const ev = state.events.find((x) => x.id === id);
          if (ev) openEventModal(ev);
          break;
        }
        case 'delete-event': {
          const ok = await confirmDialog({
            title: '종목 삭제', message: `'${name}' 종목과 이 종목의 모든 점수가 삭제됩니다. 계속할까요?`,
            confirmText: '삭제', danger: true,
          });
          if (!ok) return;
          await ctx.api.deleteEvent(id);
          toast('종목을 삭제했습니다.', 'success');
          paint();
          break;
        }
        case 'add-teacher': {
          const value = await promptModal({
            title: '교사 추가', label: '교사 이름', placeholder: '예: 홍길동',
            hint: `비밀번호는 기본 ${DEFAULT_PASSWORD}로 등록됩니다.`,
          });
          if (value == null) return;
          await ctx.api.addTeacher(value, DEFAULT_PASSWORD);
          toast(`'${value}' 선생님을 추가했습니다. (기본 비밀번호 ${DEFAULT_PASSWORD})`, 'success');
          paint();
          break;
        }
        case 'rename-teacher': {
          const value = await promptModal({ title: '교사 이름 변경', label: '교사 이름', value: name });
          if (value == null) return;
          await ctx.api.updateTeacher(id, { name: value });
          toast('교사 이름을 변경했습니다.', 'success');
          paint();
          break;
        }
        case 'reset-teacher-pw': {
          const ok = await confirmDialog({
            title: '비밀번호 초기화', message: `'${name}' 선생님의 비밀번호를 ${DEFAULT_PASSWORD}로 되돌릴까요?`,
            confirmText: '초기화',
          });
          if (!ok) return;
          await ctx.api.updateTeacher(id, { password: DEFAULT_PASSWORD });
          toast(`${name} 선생님의 비밀번호를 ${DEFAULT_PASSWORD}로 초기화했습니다.`, 'success');
          break;
        }
        case 'delete-teacher': {
          const ok = await confirmDialog({
            title: '교사 삭제', message: `'${name}' 선생님 계정을 삭제할까요? (이미 입력된 점수와 기록은 유지됩니다)`,
            confirmText: '삭제', danger: true,
          });
          if (!ok) return;
          await ctx.api.deleteTeacher(id);
          toast('교사 계정을 삭제했습니다.', 'success');
          paint();
          break;
        }
        case 'reset-scores': {
          const ok = await confirmDialog({
            title: '전체 점수 초기화', message: '모든 종목의 점수와 최근 입력 기록을 지웁니다. 되돌릴 수 없습니다. 계속할까요?',
            confirmText: '초기화', danger: true,
          });
          if (!ok) return;
          await ctx.api.resetScores();
          toast('모든 점수를 초기화했습니다.', 'success');
          paint();
          break;
        }
        case 'download-csv': {
          const csv = await ctx.api.getCsv();
          downloadTextFile(eventsForCsvFilename(state), csv);
          toast('CSV 파일을 내려받았습니다.', 'success');
          break;
        }
        default: break;
      }
    } catch (err) {
      toast(err.message || '작업에 실패했습니다.', 'error');
    }
  });

  paint();

  return {
    update(next) {
      state = next;
      // 설정 입력 중에는 폼을 덮어쓰지 않는다.
      const focus = document.activeElement;
      if (activeTab === 'data' && focus && els.panel.contains(focus) && els.panel.querySelector('#settings-form')?.contains(focus)) {
        return;
      }
      paint();
    },
    destroy() {},
  };
}
