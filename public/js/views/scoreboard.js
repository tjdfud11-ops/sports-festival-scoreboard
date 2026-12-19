// 실시간 점수판 화면 — 학년 탭, 1·2·3위 강조 카드, 점수 막대 그래프, 종목별 세부 점수표, 최근 입력 로그, 전광판 전체화면
import { esc, ICONS, fmtRelative, fmtClock } from '../ui.js';
import { MODES, computeGradeBoard } from '../core.js';

const GRADE_STORAGE_KEY = 'sf_board_grade';
const MEDALS = ['🥇', '🥈', '🥉'];

export function mount(root, ctx) {
  let state = ctx.getState();
  let selectedGradeId = sessionStorage.getItem(GRADE_STORAGE_KEY) || '';
  let autoRotateTimer = null;
  let autoRotateOn = false;
  let fakeFullscreen = false;

  root.innerHTML = `
    <div class="screen board-screen">
      <header class="topbar">
        <div class="brand">
          <div class="brand-mark">${ICONS.trophy}</div>
          <div class="brand-text">
            <div class="brand-title" id="brand-title">체육대회 실시간 점수판</div>
            <div class="brand-sub" id="brand-sub"></div>
          </div>
        </div>
        <div class="topbar-right">
          <span class="live-pill" id="live-pill"><span class="dot"></span>실시간</span>
          <span class="updated-at" id="updated-at"></span>
          <button type="button" class="btn subtle" id="btn-fullscreen">${ICONS.fullscreen}<span>전광판 전체화면</span></button>
          <span id="account-area" class="account-area"></span>
        </div>
      </header>

      <main class="board-main" id="board-main">
        <div class="board-head">
          <div class="grade-tabs" id="grade-tabs" role="tablist" aria-label="학년 선택"></div>
          <label class="rotate-toggle only-fullscreen">
            <input type="checkbox" id="auto-rotate"> 학년 자동 전환
          </label>
        </div>

        <section class="podium" id="podium" aria-label="상위 3개 반"></section>

        <div class="board-grid">
          <div class="board-col-main">
            <section class="panel chart-panel">
              <div class="panel-head">
                <h2>실시간 점수 현황</h2>
                <span class="panel-sub" id="chart-sub"></span>
              </div>
              <div class="bars" id="bars"></div>
            </section>

            <section class="panel events-panel">
              <div class="panel-head">
                <h2>종목별 점수표</h2>
                <span class="panel-sub">순위 자동배점 + 선생님 직접 입력</span>
              </div>
              <div class="event-grid" id="event-grid"></div>
            </section>
          </div>

          <aside class="board-col-side">
            <section class="panel logs-panel">
              <div class="panel-head">
                <h2>최근 입력</h2>
                <span class="live-mini"><span class="dot"></span>LIVE</span>
              </div>
              <ul class="log-list" id="log-list"></ul>
            </section>
          </aside>
        </div>
      </main>
    </div>`;

  const els = {
    brandTitle: root.querySelector('#brand-title'),
    brandSub: root.querySelector('#brand-sub'),
    updatedAt: root.querySelector('#updated-at'),
    btnFs: root.querySelector('#btn-fullscreen'),
    accountArea: root.querySelector('#account-area'),
    gradeTabs: root.querySelector('#grade-tabs'),
    autoRotate: root.querySelector('#auto-rotate'),
    podium: root.querySelector('#podium'),
    chartSub: root.querySelector('#chart-sub'),
    bars: root.querySelector('#bars'),
    eventGrid: root.querySelector('#event-grid'),
    logList: root.querySelector('#log-list'),
    livePill: root.querySelector('#live-pill'),
  };

  function isFullscreen() {
    return !!document.fullscreenElement || fakeFullscreen;
  }

  function syncFsUi() {
    const on = isFullscreen();
    document.body.classList.toggle('is-fullscreen', on);
    els.btnFs.innerHTML = on
      ? `${ICONS.minimize}<span>전체화면 종료</span>`
      : `${ICONS.fullscreen}<span>전광판 전체화면</span>`;
  }

  async function toggleFullscreen() {
    try {
      if (!document.fullscreenElement) {
        await document.documentElement.requestFullscreen();
        fakeFullscreen = false;
      } else {
        await document.exitFullscreen();
        fakeFullscreen = false;
      }
    } catch {
      // 전체화면 API가 막힌 환경(미리보기 iframe 등)에서는 화면만 전광판 모드로
      fakeFullscreen = !fakeFullscreen;
    }
    syncFsUi();
  }

  function onFsChange() {
    if (!document.fullscreenElement) fakeFullscreen = false;
    syncFsUi();
  }

  function setAutoRotate(on) {
    autoRotateOn = on;
    if (autoRotateTimer) {
      clearInterval(autoRotateTimer);
      autoRotateTimer = null;
    }
    if (on) {
      autoRotateTimer = setInterval(() => {
        const grades = (state?.grades || []);
        if (grades.length < 2) return;
        const idx = grades.findIndex((g) => g.id === selectedGradeId);
        const next = grades[(idx + 1) % grades.length];
        selectedGradeId = next.id;
        sessionStorage.setItem(GRADE_STORAGE_KEY, selectedGradeId);
        paint();
      }, 8000);
    }
  }

  function accountHtml() {
    const session = ctx.getSession();
    if (!session) {
      return `<a class="btn subtle" href="#/login">${ICONS.logout}<span>로그인</span></a>`;
    }
    const target = session.role === 'admin' ? 'admin' : 'teacher';
    const label = session.role === 'admin' ? '관리자 화면' : '점수 입력';
    return `
      <a class="btn primary subtle-primary" href="#/${target}">${esc(session.name)} · ${label}</a>
      <button type="button" class="btn subtle" id="board-logout" title="로그아웃">${ICONS.logout}<span class="hide-sm">로그아웃</span></button>`;
  }

  function paint() {
    if (!state) return;
    const s = state.settings || {};
    const grades = state.grades || [];

    document.title = `${s.festivalName || '체육대회'} 실시간 점수판`;
    els.brandTitle.textContent = s.festivalName || '체육대회 실시간 점수판';
    els.brandSub.textContent = [s.schoolName, ctx.api.mode === 'demo' ? '체험 모드' : '실시간 점수판'].filter(Boolean).join(' · ');
    els.updatedAt.textContent = s.updatedAt ? `업데이트 ${fmtClock(s.updatedAt)}` : '';
    els.livePill.classList.toggle('demo', ctx.api.mode === 'demo');
    els.livePill.lastChild.textContent = ctx.api.mode === 'demo' ? '체험 모드' : '실시간';
    els.accountArea.innerHTML = accountHtml();
    const logoutBtn = root.querySelector('#board-logout');
    if (logoutBtn) logoutBtn.addEventListener('click', () => ctx.logout());

    // 학년 선택 보정
    if (!grades.some((g) => g.id === selectedGradeId)) {
      selectedGradeId = grades[0]?.id || '';
      if (selectedGradeId) sessionStorage.setItem(GRADE_STORAGE_KEY, selectedGradeId);
    }

    els.gradeTabs.innerHTML = grades.map((g) => `
      <button type="button" role="tab" class="grade-tab ${g.id === selectedGradeId ? 'active' : ''}"
        aria-selected="${g.id === selectedGradeId}" data-grade="${esc(g.id)}">${esc(g.name)}</button>`).join('');

    if (!grades.length) {
      els.podium.innerHTML = '';
      els.bars.innerHTML = `<p class="empty">등록된 학년이 없습니다. 관리자 화면에서 학년을 추가해 주세요.</p>`;
      els.eventGrid.innerHTML = '';
      els.logList.innerHTML = `<li class="empty">표시할 기록이 없습니다.</li>`;
      return;
    }

    const board = computeGradeBoard(state, selectedGradeId);
    const gradeName = board.grade?.name || '';
    els.chartSub.textContent = `${gradeName} · ${board.classes.length}개 반 · 종목 ${board.events.length}개`;

    // --- 상위 3개 반 카드 ---
    const top3 = board.ranking.slice(0, 3);
    if (!board.classes.length) {
      els.podium.innerHTML = `<div class="empty podium-empty">${esc(gradeName)}에 등록된 반이 없습니다.</div>`;
    } else {
      els.podium.innerHTML = top3.map((r, i) => `
        <article class="podium-card rank-${i + 1}">
          <div class="podium-medal" aria-hidden="true">${MEDALS[i]}</div>
          <div class="podium-rank">${r.rank}위</div>
          <div class="podium-class">${esc(r.className)}</div>
          <div class="podium-score">${r.total}<span>점</span></div>
          <div class="podium-label">${esc(gradeName)} ${esc(r.className)}</div>
        </article>`).join('');
    }

    // --- 막대 그래프 (순위순) ---
    const maxTotal = Math.max(1, ...board.rows.map((r) => r.total));
    els.bars.innerHTML = board.ranking.map((r) => {
      const pct = r.total > 0 ? Math.max(6, Math.round((r.total / maxTotal) * 100)) : 0;
      const top3Class = r.rank <= 3 ? ` top-${r.rank}` : '';
      return `
        <div class="bar-row${top3Class}">
          <span class="bar-rank">${r.rank}</span>
          <span class="bar-name">${esc(r.className)}</span>
          <div class="bar-track" aria-hidden="true"><div class="bar-fill" style="width:${pct}%"></div></div>
          <span class="bar-score">${r.total}점</span>
        </div>`;
    }).join('');

    // --- 종목별 세부 점수표 ---
    if (!board.events.length) {
      els.eventGrid.innerHTML = `<p class="empty">${esc(gradeName)}에 배정된 종목이 없습니다.</p>`;
    } else {
      els.eventGrid.innerHTML = board.events.map((ev) => {
        const m = MODES[ev.mode] || MODES.rank_direct;
        const head = `<tr><th>반</th>${m.hasRank ? '<th>순위</th><th>배점</th>' : ''}${m.hasDirect ? `<th>${esc(ev.directLabel || '직접')}</th>` : ''}<th>합계</th></tr>`;
        const rows = board.classes.map((cls) => {
          const row = board.rows.find((x) => x.classId === cls.id);
          const sc = row.byEvent[ev.id];
          const directTxt = sc.direct === 0 ? '–' : (sc.direct > 0 ? `+${sc.direct}` : String(sc.direct));
          return `<tr${sc.total ? '' : ' class="zero"'}>
            <td class="cell-class">${esc(cls.name)}</td>
            ${m.hasRank ? `<td>${sc.rank ? `${sc.rank}등` : '–'}</td><td>${sc.rank ? `${sc.rankPts}점` : '–'}</td>` : ''}
            ${m.hasDirect ? `<td>${directTxt}</td>` : ''}
            <td class="cell-total">${sc.total}점</td>
          </tr>`;
        }).join('');
        return `
          <article class="event-card">
            <div class="event-head">
              <h3>${esc(ev.name)}</h3>
              <span class="badge mode-${esc(ev.mode)}">${esc(m.short)}</span>
            </div>
            <div class="table-wrap">
              <table class="score-table">
                <thead>${head}</thead>
                <tbody>${rows}</tbody>
              </table>
            </div>
          </article>`;
      }).join('');
    }

    // --- 최근 입력 로그 (선택한 학년 기준) ---
    const gradeLogs = (state.logs || [])
      .filter((l) => l.gradeId === selectedGradeId || (!l.gradeId && l.gradeName === gradeName))
      .slice(0, 12);
    if (!gradeLogs.length) {
      els.logList.innerHTML = `<li class="empty">아직 입력된 기록이 없습니다.<br>선생님이 점수를 입력하면 여기에 바로 표시됩니다.</li>`;
    } else {
      els.logList.innerHTML = gradeLogs.map((l) => `
        <li class="log-item">
          <div class="log-top">
            <span class="log-time">${esc(fmtRelative(l.at))}</span>
            <span class="log-who">${esc(l.teacherName)} 선생님 입력</span>
          </div>
          <div class="log-detail">
            <strong>${esc(l.eventName)}</strong> · ${esc(l.gradeName || '')} ${esc(l.className)}
            <span class="log-summary">${esc(l.summary || '')}</span>
          </div>
        </li>`).join('');
    }
  }

  // 이벤트 위임
  els.gradeTabs.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-grade]');
    if (!btn) return;
    selectedGradeId = btn.dataset.grade;
    sessionStorage.setItem(GRADE_STORAGE_KEY, selectedGradeId);
    paint();
  });
  els.btnFs.addEventListener('click', toggleFullscreen);
  els.autoRotate.addEventListener('change', () => setAutoRotate(els.autoRotate.checked));
  document.addEventListener('fullscreenchange', onFsChange);

  paint();
  syncFsUi();

  return {
    update(next) { state = next; paint(); },
    destroy() {
      document.removeEventListener('fullscreenchange', onFsChange);
      if (autoRotateTimer) clearInterval(autoRotateTimer);
      document.body.classList.remove('is-fullscreen');
      if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    },
  };
}
