// 교사 점수 입력 화면 — 학년 → 종목 선택 → 순위 자동배점 + 직접 점수 입력 → 저장
import { esc, ICONS, toast, confirmDialog, fmtClock } from '../ui.js';
import { MODES, classesOfGrade, eventsOfGrade, scoreKey, rankPointsOf, computeEventScore } from '../core.js';

const RANK_LABEL = (r) => `${r}등`;

export function mount(root, ctx) {
  const session = ctx.getSession() || { name: '교사', role: 'teacher' };
  let state = ctx.getState();
  let selectedGradeId = state.grades?.[0]?.id || '';
  let selectedEventId = '';
  let draft = { ranks: {}, directs: {} };
  let savedSnapshot = '';
  let formDirty = false;

  root.innerHTML = `
    <div class="screen app-screen">
      <header class="topbar">
        <div class="brand">
          <a class="btn subtle icon-only" href="#/scoreboard" aria-label="점수판으로">${ICONS.back}</a>
          <div class="brand-text">
            <div class="brand-title" id="t-title">점수 입력</div>
            <div class="brand-sub" id="t-sub"></div>
          </div>
        </div>
        <div class="topbar-right">
          <span class="user-chip">${esc(session.name)} 선생님</span>
          <a class="btn subtle" href="#/scoreboard">실시간 점수판</a>
          <button type="button" class="btn subtle" id="t-logout" title="로그아웃">${ICONS.logout}<span class="hide-sm">로그아웃</span></button>
        </div>
      </header>
      <main class="teacher-main" id="teacher-main"></main>
    </div>`;

  const els = {
    title: root.querySelector('#t-title'),
    sub: root.querySelector('#t-sub'),
    main: root.querySelector('#teacher-main'),
  };

  root.querySelector('#t-logout').addEventListener('click', () => ctx.logout());

  function eventsOfSelectedGrade() {
    return eventsOfGrade(state, selectedGradeId);
  }
  function currentEvent() {
    return (state.events || []).find((e) => e.id === selectedEventId) || null;
  }
  function currentClasses() {
    return classesOfGrade(state, selectedGradeId);
  }

  function ensureSelection() {
    const grades = state.grades || [];
    if (!grades.some((g) => g.id === selectedGradeId)) selectedGradeId = grades[0]?.id || '';
    const evs = eventsOfSelectedGrade();
    if (!evs.some((e) => e.id === selectedEventId)) selectedEventId = evs[0]?.id || '';
  }

  function loadDraftFromState() {
    const ev = currentEvent();
    const cls = currentClasses();
    const ranks = {};
    const directs = {};
    for (const c of cls) {
      const rec = ev ? state.scores?.[scoreKey(ev.id, c.id)] : null;
      ranks[c.id] = rec?.rank ?? null;
      directs[c.id] = rec?.direct ?? 0;
    }
    draft = { ranks, directs };
    savedSnapshot = JSON.stringify(draft);
    formDirty = false;
  }

  function changedCount() {
    try {
      const saved = JSON.parse(savedSnapshot || '{}');
      let n = 0;
      for (const c of currentClasses()) {
        if ((saved.ranks?.[c.id] ?? null) !== (draft.ranks[c.id] ?? null)) n++;
        else if ((saved.directs?.[c.id] ?? 0) !== (draft.directs[c.id] ?? 0)) n++;
      }
      return n;
    } catch { return 0; }
  }

  function saveBarHtml() {
    const n = changedCount();
    return `
      <div class="save-bar ${n ? 'dirty' : ''}" id="save-bar">
        <div class="save-info">
          ${n ? `<strong>${n}개 반</strong> 변경 사항이 저장되지 않았습니다.` : '모든 변경 사항이 저장되었습니다.'}
        </div>
        <div class="save-actions">
          <a class="btn ghost" href="#/scoreboard">점수판 보기</a>
          <button type="button" class="btn primary" id="save-btn" ${n ? '' : 'disabled'}>저장하기</button>
        </div>
      </div>`;
  }

  function updateSaveBar() {
    const bar = els.main.querySelector('#save-bar');
    if (!bar) return;
    bar.outerHTML = saveBarHtml();
    bindSaveBar();
  }

  function bindSaveBar() {
    const btn = els.main.querySelector('#save-btn');
    if (btn) btn.addEventListener('click', saveCurrent);
  }

  async function saveCurrent() {
    if (!formDirty) return;
    const ev = currentEvent();
    if (!ev) return;
    const m = MODES[ev.mode] || MODES.rank_direct;
    const items = currentClasses().map((c) => ({
      classId: c.id,
      rank: m.hasRank ? (draft.ranks[c.id] ?? null) : null,
      direct: m.hasDirect ? (Number(draft.directs[c.id]) || 0) : 0,
    }));
    const btn = els.main.querySelector('#save-btn');
    if (btn) { btn.disabled = true; btn.textContent = '저장 중…'; }
    try {
      const res = await ctx.api.saveScores(ev.id, selectedGradeId, items);
      if (res && res.state) state = res.state;
      toast('저장 완료! 실시간 점수판에 바로 반영됩니다.', 'success');
      loadDraftFromState();
      paint();
    } catch (err) {
      toast(err.message || '저장에 실패했습니다.', 'error');
      if (btn) { btn.disabled = false; btn.textContent = '저장하기'; }
    }
  }

  async function confirmDiscard() {
    if (!formDirty) return true;
    return confirmDialog({
      title: '저장하지 않은 입력',
      message: '저장하지 않은 입력이 있습니다. 저장하지 않고 이동할까요?',
      confirmText: '이동하기',
      cancelText: '취소',
      danger: true,
    });
  }

  function paint() {
    if (!state) return;
    ensureSelection();
    if (!formDirty) loadDraftFromState();
    const s = state.settings || {};
    document.title = `${s.festivalName || '체육대회'} · 점수 입력`;
    els.title.textContent = s.festivalName || '체육대회 점수 입력';
    els.sub.textContent = `${session.name} 선생님 · 실시간 점수 입력`;

    const grades = state.grades || [];
    const evs = eventsOfSelectedGrade();
    const ev = currentEvent();
    const cls = currentClasses();

    if (!grades.length) {
      els.main.innerHTML = `<div class="panel empty-panel">등록된 학년이 없습니다. 관리자 화면에서 학년과 종목을 먼저 설정해 주세요.</div>`;
      return;
    }

    const gradeTabs = grades.map((g) => `
      <button type="button" class="grade-tab ${g.id === selectedGradeId ? 'active' : ''}" data-grade="${esc(g.id)}"
        aria-pressed="${g.id === selectedGradeId}">${esc(g.name)}</button>`).join('');

    const eventChips = evs.length ? evs.map((e) => {
      const m = MODES[e.mode] || MODES.rank_direct;
      return `<button type="button" class="event-chip ${e.id === selectedEventId ? 'active' : ''}" data-event="${esc(e.id)}"
        aria-pressed="${e.id === selectedEventId}">
        <span class="event-chip-name">${esc(e.name)}</span>
        <span class="badge mode-${esc(e.mode)}">${esc(m.short)}</span>
      </button>`;
    }).join('') : `<p class="empty">이 학년에 배정된 종목이 없습니다. 관리자에게 종목 배정을 요청하세요.</p>`;

    let inputHtml = '';
    if (!ev) {
      inputHtml = `<div class="panel empty-panel">입력할 종목이 없습니다.</div>`;
    } else {
      const m = MODES[ev.mode] || MODES.rank_direct;
      const maxRank = Array.isArray(ev.rankPoints) ? ev.rankPoints.length : 0;

      let rankHtml = '';
      if (m.hasRank) {
        const rankRows = [];
        for (let r = 1; r <= maxRank; r++) {
          const selectedClass = cls.find((c) => draft.ranks[c.id] === r)?.id || '';
          const options = [`<option value="">반 선택</option>`]
            .concat(cls.map((c) => {
              const other = draft.ranks[c.id];
              const suffix = other && other !== r ? ` (${other}등)` : '';
              return `<option value="${esc(c.id)}" ${selectedClass === c.id ? 'selected' : ''}>${esc(c.name)}${suffix}</option>`;
            })).join('');
          rankRows.push(`
            <label class="rank-row ${r <= 3 ? 'rank-high' : ''}">
              <span class="rank-badge rank-${r}">${RANK_LABEL(r)}</span>
              <select class="rank-select" data-rank="${r}" aria-label="${r}등 반 선택">${options}</select>
              <span class="rank-points">${rankPointsOf(ev, r)}점</span>
            </label>`);
        }
        rankHtml = `
          <section class="input-section">
            <div class="input-section-head">
              <h3>순위 입력 <span class="hint-inline">반을 고르면 배점표대로 점수가 자동 계산됩니다</span></h3>
            </div>
            <div class="rank-list">${rankRows.join('')}</div>
            <div class="points-strip">
              ${ev.rankPoints.map((p, i) => `<span class="points-chip"><b>${i + 1}등</b> ${p}점</span>`).join('')}
            </div>
          </section>`;
      }

      let directHtml = '';
      if (m.hasDirect) {
        const directRows = cls.map((c) => {
          const val = Number(draft.directs[c.id]) || 0;
          const rec = state.scores?.[scoreKey(ev.id, c.id)];
          const saved = computeEventScore(ev, rec);
          return `
            <div class="direct-row" data-class="${esc(c.id)}">
              <span class="direct-class">${esc(c.name)}</span>
              <div class="stepper">
                <button type="button" class="step-btn" data-step="-1" data-class="${esc(c.id)}" aria-label="${esc(c.name)} 1점 빼기">${ICONS.minus}</button>
                <input type="number" class="direct-input" data-direct="${esc(c.id)}" inputmode="numeric"
                  min="-99" max="99" step="1" value="${val}" aria-label="${esc(c.name)} ${esc(ev.directLabel || '직접 점수')}">
                <button type="button" class="step-btn" data-step="1" data-class="${esc(c.id)}" aria-label="${esc(c.name)} 1점 더하기">${ICONS.plus}</button>
              </div>
              <span class="direct-now">${esc(ev.directLabel || '직접 점수')} · 현재 저장 ${saved.direct > 0 ? '+' : ''}${saved.direct}점</span>
            </div>`;
        }).join('');
        directHtml = `
          <section class="input-section">
            <div class="input-section-head">
              <h3>${esc(ev.directLabel || '직접 점수')} 입력 <span class="hint-inline">− / + 버튼 또는 숫자를 직접 입력</span></h3>
            </div>
            <div class="direct-list">${directRows}</div>
          </section>`;
      }

      inputHtml = `
        <section class="panel input-panel">
          <div class="input-panel-head">
            <div>
              <h2 class="input-title">${esc(ev.name)}</h2>
              <p class="input-desc">${esc(state.grades.find((g) => g.id === selectedGradeId)?.name || '')} · ${esc(m.label)}</p>
            </div>
            <span class="badge mode-${esc(ev.mode)}">${esc(m.short)}</span>
          </div>
          ${rankHtml}
          ${directHtml}
          ${(!m.hasRank && !m.hasDirect) ? '<p class="empty">입력 방식이 설정되지 않았습니다.</p>' : ''}
          ${cls.length ? '' : '<p class="empty">이 학년에 등록된 반이 없습니다.</p>'}
        </section>`;
    }

    const gradeName = grades.find((g) => g.id === selectedGradeId)?.name || '';
    els.main.innerHTML = `
      <div class="teacher-wrap">
        <section class="step-block">
          <div class="step-label"><span class="step-num">1</span> 학년 선택</div>
          <div class="grade-tabs">${gradeTabs}</div>
        </section>

        <section class="step-block">
          <div class="step-label"><span class="step-num">2</span> 종목 선택 <span class="step-sub">${esc(gradeName)}</span></div>
          <div class="event-chips">${eventChips}</div>
        </section>

        ${inputHtml}
      </div>
      ${saveBarHtml()}`;
    bindSaveBar();
  }

  // ---------- 위임 이벤트 ----------

  els.main.addEventListener('click', async (e) => {
    const gradeBtn = e.target.closest('[data-grade]');
    if (gradeBtn) {
      const gid = gradeBtn.dataset.grade;
      if (gid === selectedGradeId) return;
      if (!(await confirmDiscard())) return;
      selectedGradeId = gid;
      selectedEventId = '';
      formDirty = false;
      paint();
      return;
    }
    const eventBtn = e.target.closest('[data-event]');
    if (eventBtn) {
      const eid = eventBtn.dataset.event;
      if (eid === selectedEventId) return;
      if (!(await confirmDiscard())) return;
      selectedEventId = eid;
      formDirty = false;
      paint();
      return;
    }
    const stepBtn = e.target.closest('[data-step]');
    if (stepBtn) {
      const classId = stepBtn.dataset.class;
      const step = Number(stepBtn.dataset.step) || 0;
      const next = Math.max(-99, Math.min(99, (Number(draft.directs[classId]) || 0) + step));
      draft.directs[classId] = next;
      formDirty = JSON.stringify(draft) !== savedSnapshot;
      paint();
      return;
    }
  });

  els.main.addEventListener('change', (e) => {
    const sel = e.target.closest('select[data-rank]');
    if (sel) {
      const rank = Number(sel.dataset.rank);
      const classId = sel.value || null;
      // 같은 순위를 다른 반이 갖고 있었다면 해제
      for (const cid of Object.keys(draft.ranks)) {
        if (draft.ranks[cid] === rank) draft.ranks[cid] = null;
      }
      if (classId) draft.ranks[classId] = rank; // 다른 순위에 있던 반이면 자동 이동
      formDirty = JSON.stringify(draft) !== savedSnapshot;
      paint();
      return;
    }
    const input = e.target.closest('input[data-direct]');
    if (input) {
      // 숫자 입력을 마친 뒤(blur)에는 
      // 화면을 다시 그리지 않고 값만 정리한다. (다음 클릭이 사라지지 않도록)
      const classId = input.dataset.direct;
      const n = Math.max(-99, Math.min(99, Math.trunc(Number(input.value) || 0)));
      draft.directs[classId] = n;
      input.value = String(n);
      formDirty = JSON.stringify(draft) !== savedSnapshot;
      updateSaveBar();
    }
  });

  els.main.addEventListener('input', (e) => {
    const input = e.target.closest('input[data-direct]');
    if (!input) return;
    const classId = input.dataset.direct;
    const raw = input.value.trim();
    const n = raw === '' ? 0 : Math.max(-99, Math.min(99, Math.trunc(Number(raw) || 0)));
    draft.directs[classId] = n;
    formDirty = JSON.stringify(draft) !== savedSnapshot;
    updateSaveBar();
  });

  // 초기 렌더
  loadDraftFromState();
  paint();

  return {
    update(next) {
      state = next;
      // 입력 중(저장 전)에는 폼을 건드리지 않고, 선택한 학년·종목이 사라졌을 때만 다시 그린다.
      if (formDirty) {
        const stillOk = (state.grades || []).some((g) => g.id === selectedGradeId)
          && eventsOfSelectedGrade().some((e) => e.id === selectedEventId);
        if (!stillOk) { formDirty = false; paint(); }
        return;
      }
      paint();
    },
    destroy() {},
  };
}
