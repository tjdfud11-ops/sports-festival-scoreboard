// 핵심 도메인 로직 (브라우저·Node 서버 공용, 외부 의존성 없음)
// - 시드 데이터, 점수 계산, 학년별 순위, CSV 생성, 점수 입력 검증/로그 문구 생성

export const MODES = {
  rank_direct: { label: '순위 + 직접 병행', short: '순위+직접', hasRank: true, hasDirect: true },
  rank: { label: '순위형 (자동배점)', short: '순위형', hasRank: true, hasDirect: false },
  direct: { label: '직접 입력형', short: '직접입력', hasRank: false, hasDirect: true },
};

export const DEFAULT_PASSWORD = '1234';

export function uid(prefix = 'id') {
  const rnd = (typeof crypto !== 'undefined' && crypto.randomUUID)
    ? crypto.randomUUID().slice(0, 8)
    : Math.random().toString(36).slice(2, 10);
  return `${prefix}-${rnd}`;
}

export function nowIso() {
  return new Date().toISOString();
}

export function modeHasRank(mode) {
  return (MODES[mode] || MODES.rank_direct).hasRank;
}

export function modeHasDirect(mode) {
  return (MODES[mode] || MODES.rank_direct).hasDirect;
}

export function createSeedDb() {
  const t = nowIso();
  const grades = [];
  const classes = [];
  for (let g = 1; g <= 3; g++) {
    const gid = `g${g}`;
    grades.push({ id: gid, name: `${g}학년`, order: g });
    for (let c = 1; c <= 6; c++) {
      classes.push({ id: `${gid}-c${c}`, gradeId: gid, name: `${c}반`, order: c });
    }
  }
  const allGrades = grades.map((g) => g.id);
  const events = [
    {
      id: 'ev-50m', name: '50m 달리기', gradeIds: [...allGrades], mode: 'rank_direct',
      rankPoints: [10, 8, 6, 4, 2, 1], directLabel: '가산점', order: 1,
    },
    {
      id: 'ev-jumprope', name: '줄넘기', gradeIds: [...allGrades], mode: 'rank',
      rankPoints: [10, 8, 6, 4, 2, 1], directLabel: '가산점', order: 2,
    },
    {
      id: 'ev-dodgeball', name: '피구', gradeIds: [...allGrades], mode: 'rank_direct',
      rankPoints: [10, 8, 6, 4, 2, 1], directLabel: '가산점', order: 3,
    },
    {
      id: 'ev-relay', name: '이어달리기', gradeIds: [...allGrades], mode: 'rank',
      rankPoints: [10, 8, 6, 4, 2, 1], directLabel: '가산점', order: 4,
    },
    {
      id: 'ev-cheer', name: '응원·질서 점수', gradeIds: [...allGrades], mode: 'direct',
      rankPoints: [10, 8, 6, 4, 2, 1], directLabel: '가점', order: 5,
    },
  ];
  const teachers = ['김민수', '이지영', '박서준', '최유진'].map((name, i) => ({
    id: `t${i + 1}`, name, password: DEFAULT_PASSWORD, createdAt: t,
  }));
  return {
    version: 1,
    rev: 0,
    settings: {
      schoolName: '체육대회',
      festivalName: '2026학년도 체육대회',
      adminName: '최성령',
      adminPassword: '1234',
      updatedAt: t,
    },
    grades,
    classes,
    events,
    teachers,
    scores: {},
    logs: [],
  };
}

// ---------- 조회 도우미 ----------

export function sortByOrder(list) {
  return [...list].sort((a, b) => (a.order ?? 0) - (b.order ?? 0) || String(a.name).localeCompare(String(b.name), 'ko'));
}

export function classesOfGrade(db, gradeId) {
  return sortByOrder(db.classes.filter((c) => c.gradeId === gradeId));
}

export function eventsOfGrade(db, gradeId) {
  return sortByOrder(db.events.filter((e) => (e.gradeIds || []).includes(gradeId)));
}

export function scoreKey(eventId, classId) {
  return `${eventId}::${classId}`;
}

export function rankPointsOf(event, rank) {
  if (!rank || rank < 1) return 0;
  const arr = Array.isArray(event.rankPoints) ? event.rankPoints : [];
  const v = arr[rank - 1];
  return Number.isFinite(Number(v)) ? Number(v) : 0;
}

// 이벤트 모드까지 반영한 한 반의 종목 점수
export function computeEventScore(event, record) {
  const hasRank = modeHasRank(event.mode);
  const hasDirect = modeHasDirect(event.mode);
  const rank = hasRank && record && record.rank ? Number(record.rank) : null;
  const rankPts = hasRank && rank ? rankPointsOf(event, rank) : 0;
  const direct = hasDirect && record ? Number(record.direct) || 0 : 0;
  return { rank, rankPts, direct, total: rankPts + direct };
}

// 학년 하나의 반별 합산·순위
export function computeGradeBoard(db, gradeId) {
  const grade = db.grades.find((g) => g.id === gradeId) || null;
  const classes = classesOfGrade(db, gradeId);
  const events = eventsOfGrade(db, gradeId);
  const rows = classes.map((cls) => {
    const byEvent = {};
    let total = 0;
    for (const ev of events) {
      const rec = db.scores[scoreKey(ev.id, cls.id)];
      const s = computeEventScore(ev, rec);
      byEvent[ev.id] = s;
      total += s.total;
    }
    return { classId: cls.id, className: cls.name, total, byEvent };
  });

  // 총점 내림차순, 동점은 공동 순위(1,1,3)
  const sorted = [...rows].sort((a, b) => b.total - a.total || String(a.className).localeCompare(String(b.className), 'ko', { numeric: true }));
  let prevTotal = null;
  let prevRank = 0;
  const ranking = sorted.map((row, idx) => {
    const rank = prevTotal !== null && row.total === prevTotal ? prevRank : idx + 1;
    prevTotal = row.total;
    prevRank = rank;
    return { rank, classId: row.classId, className: row.className, total: row.total };
  });
  return { grade, classes, events, rows, ranking, maxTotal: Math.max(1, ...rows.map((r) => r.total)) };
}

// ---------- 점수 저장 검증 ----------

export function validateScoreItems(db, eventId, gradeId, items) {
  const event = db.events.find((e) => e.id === eventId);
  if (!event) return '종목을 찾을 수 없습니다.';
  if (!(event.gradeIds || []).includes(gradeId)) return '이 종목은 해당 학년에 배정되지 않았습니다.';
  const classes = classesOfGrade(db, gradeId);
  const classIds = new Set(classes.map((c) => c.id));
  if (!Array.isArray(items)) return '점수 데이터가 올바르지 않습니다.';
  const seen = new Set();
  const ranks = new Set();
  const maxRank = Array.isArray(event.rankPoints) ? event.rankPoints.length : 0;
  for (const it of items) {
    if (!it || !classIds.has(it.classId)) return '이 학년에 속하지 않는 반이 포함되어 있습니다.';
    if (seen.has(it.classId)) return '같은 반이 중복 입력되었습니다.';
    seen.add(it.classId);
    if (modeHasRank(event.mode) && it.rank != null && it.rank !== '') {
      const r = Number(it.rank);
      if (!Number.isInteger(r) || r < 1 || r > maxRank) return `순위는 1등~${maxRank}등 사이에서 선택해야 합니다.`;
      if (ranks.has(r)) return `${r}등이 서로 다른 반에 중복 지정되었습니다.`;
      ranks.add(r);
    }
    if (modeHasDirect(event.mode) && it.direct != null && it.direct !== '') {
      const d = Number(it.direct);
      if (!Number.isFinite(d) || !Number.isInteger(d)) return '직접 점수는 정수로 입력해 주세요.';
      if (d < -99 || d > 99) return '직접 점수는 -99 ~ 99 사이로 입력해 주세요.';
    }
  }
  return null;
}

// 종목·학년 단위로 입력된 items를 DB에 반영하고, 변경분에 대한 로그 목록을 반환
export function applyScoreItems(db, eventId, gradeId, items, teacherName) {
  const event = db.events.find((e) => e.id === eventId);
  const grade = db.grades.find((g) => g.id === gradeId);
  if (!event || !grade) throw new Error('종목 또는 학년을 찾을 수 없습니다.');
  const classes = classesOfGrade(db, gradeId);
  const byClass = new Map(items.map((it) => [it.classId, it]));
  const hasRank = modeHasRank(event.mode);
  const hasDirect = modeHasDirect(event.mode);
  const t = nowIso();
  const logs = [];
  let changed = 0;

  for (const cls of classes) {
    const it = byClass.get(cls.id) || {};
    const prev = db.scores[scoreKey(event.id, cls.id)] || null;
    const rankRaw = hasRank && it.rank != null && it.rank !== '' ? Number(it.rank) : null;
    const directRaw = hasDirect && it.direct != null && it.direct !== '' ? Number(it.direct) || 0 : 0;
    const prevRank = prev && hasRank ? (prev.rank ?? null) : null;
    const prevDirect = prev && hasDirect ? (Number(prev.direct) || 0) : 0;

    const nextEmpty = rankRaw == null && directRaw === 0;
    const prevEmpty = prev == null || (prevRank == null && prevDirect === 0);

    if (nextEmpty && prevEmpty) continue;
    if (rankRaw === prevRank && directRaw === prevDirect) continue;

    changed += 1;
    if (nextEmpty) {
      delete db.scores[scoreKey(event.id, cls.id)];
    } else {
      db.scores[scoreKey(event.id, cls.id)] = {
        eventId: event.id,
        classId: cls.id,
        rank: rankRaw,
        direct: directRaw,
        updatedBy: teacherName,
        updatedAt: t,
      };
    }

    const parts = [];
    if (hasRank) {
      if (rankRaw) parts.push(`${rankRaw}등(${rankPointsOf(event, rankRaw)}점)`);
      else if (prevRank) parts.push('순위 해제');
    }
    if (hasDirect) {
      if (directRaw !== prevDirect) {
        if (prevDirect === 0) parts.push(`${event.directLabel || '직접점수'} ${directRaw > 0 ? '+' : ''}${directRaw}점`);
        else parts.push(`${event.directLabel || '직접점수'} ${prevDirect}→${directRaw}점`);
      } else if (directRaw) {
        parts.push(`${event.directLabel || '직접점수'} ${directRaw > 0 ? '+' : ''}${directRaw}점`);
      }
    }
    let summary = parts.join(' · ');
    if (!summary) summary = nextEmpty ? '입력 취소' : '점수 수정';
    logs.push({
      id: uid('log'),
      at: t,
      teacherName,
      eventId: event.id,
      eventName: event.name,
      gradeId: grade.id,
      gradeName: grade.name,
      classId: cls.id,
      className: cls.name,
      summary,
    });
  }

  if (logs.length) {
    // 최신 로그가 위로 (서버·클라이언트 공통 최대 200건 보관)
    db.logs = [...logs.reverse(), ...(db.logs || [])].slice(0, 200);
  }
  return { changed, logs };
}

// ---------- CSV ----------

function csvCell(v) {
  const s = v == null ? '' : String(v);
  if (/[",\r\n]/.test(s)) return '"' + s.replace(/"/g, '""') + '"';
  return s;
}

export function buildCsv(db) {
  const grades = sortByOrder(db.grades);
  const events = sortByOrder(db.events);
  const header = ['학년', '반', ...events.map((e) => e.name), '총점', '학년 순위'];
  const lines = [header.map(csvCell).join(',')];
  for (const g of grades) {
    const board = computeGradeBoard(db, g.id);
    const rankOf = new Map(board.ranking.map((r) => [r.classId, r.rank]));
    for (const row of board.rows) {
      const cells = [g.name, row.className];
      for (const ev of events) {
        if (!(ev.gradeIds || []).includes(g.id)) {
          cells.push('');
        } else {
          const s = row.byEvent[ev.id];
          // 순위/직접 내역: "10(+2)" 형태 대신 합계 점수만 깔끔하게
          cells.push(s ? s.total : 0);
        }
      }
      cells.push(row.total, rankOf.get(row.classId) ?? '');
      lines.push(cells.map(csvCell).join(','));
    }
  }
  // 상세 시트(종목별 순위·직접점수 내역)를 아래에 별도 블록으로
  lines.push('');
  lines.push(['[상세] 학년', '종목', '반', '순위', '순위점수', '직접점수', '종목합계'].map(csvCell).join(','));
  for (const g of grades) {
    const classes = classesOfGrade(db, g.id);
    for (const ev of eventsOfGrade(db, g.id)) {
      for (const cls of classes) {
        const rec = db.scores[scoreKey(ev.id, cls.id)];
        const s = computeEventScore(ev, rec);
        if (!s.rank && !s.direct) continue;
        lines.push([
          g.name, ev.name, cls.name,
          s.rank ? `${s.rank}등` : '', s.rankPts, s.direct, s.total,
        ].map(csvCell).join(','));
      }
    }
  }
  return '\uFEFF' + lines.join('\r\n');
}

// ---------- 기타 ----------

export function formatNumber(n) {
  const v = Number(n) || 0;
  return Number.isInteger(v) ? String(v) : v.toFixed(1);
}

export function eventsForCsvFilename(db) {
  const name = (db.settings?.festivalName || '체육대회').replace(/[\\/:*?"<>|]/g, '').trim() || '체육대회';
  return `${name}_점수.csv`;
}
