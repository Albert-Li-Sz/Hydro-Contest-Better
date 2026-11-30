import { formatSeconds } from '../standings.js';
import { box, cellMark, chunks, deck, duration, grid, label, number, problemLabelAt, rowsIn, teamName } from './screen-layout.js';
import { screenPalette as p } from './screen-palette.js';

const leaderLimit = 10;
const names = new Intl.Collator('zh-CN');
const isStarred = row => row.unrank || row.rank === '*';
const rank = row => isStarred(row) ? '★' : row.rank;
const penalty = row => {
  const seconds = row.timeSeconds ?? (row.time * 60);
  return Number.isFinite(seconds) ? formatSeconds(seconds) : '—';
};

function records(data) {
  const teams = new Map((data?.contest?.teams ?? []).map((team, index) => [team.id, { team, index }]));
  return (data?.standings ?? []).map(row => ({
    row, team: teams.get(row.teamId)?.team ?? { displayName: row.displayName }, index: teams.get(row.teamId)?.index ?? Infinity,
  }));
}

function tableColumns(l, w) {
  const { u, body } = l;
  const rankW = Math.min(60 * u, w * .17);
  const solvedW = Math.min(66 * u, w * .18);
  const penaltyW = Math.min(94 * u, w * .25);
  return {
    rank: body.x + rankW / 2, rankW,
    name: body.x + rankW + 4 * u, nameW: w - rankW - solvedW - penaltyW - 10 * u,
    solved: body.x + w - penaltyW - solvedW / 2, solvedW,
    penalty: body.x + w - penaltyW / 2, penaltyW,
  };
}

function tableHeading(l, c, y) {
  const labels = { color: p.secondary, fitSize: true };
  label(l, '名次', c.rank, y, c.rankW, 13, { ...labels, align: 'center' });
  label(l, '队伍', c.name, y, c.nameW, 13, labels);
  label(l, '通过', c.solved, y, c.solvedW, 13, { ...labels, align: 'center' });
  label(l, '罚时', c.penalty, y, c.penaltyW, 13, { ...labels, align: 'center' });
}

function tableEntry(l, row, team, c, y, leaders) {
  if (isStarred(row)) label(l, rank(row), c.rank, y, c.rankW, 21, { align: 'center', color: p.focus });
  else number(l, rank(row), c.rank, y, c.rankW - 4 * l.u, leaders ? 25 : 22, { align: 'center', color: leaders ? p.accent : p.text });
  teamName(l, team, c.name, y, c.nameW, 44 * l.u);
  number(l, row.solved, c.solved, y, c.solvedW - 4 * l.u, 22, { align: 'center', color: p.accent });
  number(l, penalty(row), c.penalty, y, c.penaltyW - 6 * l.u, 17, { align: 'center' });
}

function markGrid(l, data, teamId, start, end, x, y, cols, stride) {
  const cells = data?.results?.[teamId];
  for (let i = start; i < end; i++) {
    const at = i - start;
    cellMark(l, cells?.[i], problemLabelAt(data, i), x + at % cols * stride,
      y + Math.floor(at / cols) * 24 * l.u, stride - 3 * l.u, 21 * l.u);
  }
}

export function standingsScreen(l, state) {
  const { data, type } = state;
  const { body: b, u } = l;
  const leaders = type === 'leaders';
  const all = records(data);
  const rows = leaders ? all.filter(({ row }) => !isStarred(row) && row.rank > 0 && row.rank <= leaderLimit) : all;
  const problemCount = leaders ? 0 : data?.contest?.problems?.length ?? 0;
  const inline = problemCount > 0 && b.w >= 656 * u && problemCount * 34 * u <= b.w * .52;
  const inlineStride = inline ? Math.min(53 * u, b.w * .52 / problemCount) : 0;
  const identityWidth = b.w - problemCount * inlineStride;
  const c = tableColumns(l, identityWidth);
  const head = 28 * u;
  const rowBase = (leaders ? 60 : 48) * u;
  const cols = rowsIn(b.w - 14 * u, 43 * u);
  const stride = (b.w - 14 * u) / cols;
  const maxLines = Math.min(3, rowsIn(b.h - head - rowBase - 4 * u, 24 * u));
  const slotsPerPage = inline ? problemCount : cols * maxLines;
  const lines = inline ? 0 : Math.ceil(Math.min(problemCount, slotsPerPage) / cols);
  const rowHeight = rowBase + lines * 24 * u;
  const perPage = rowsIn(b.h - head, rowHeight);
  const strips = Math.max(1, Math.ceil(problemCount / slotsPerPage));
  const pages = chunks(rows, perPage).flatMap(entries => Array.from({ length: strips }, (_, strip) => ({
    entries, start: strip * slotsPerPage, end: Math.min(problemCount, (strip + 1) * slotsPerPage),
  })));
  return deck(pages, ({ entries, start, end }, l) => {
    tableHeading(l, c, b.y + 10 * u);
    box(l.ctx, b.x, b.y + head - 3 * u, b.w, u, p.border);
    const cellsX = b.x + identityWidth;
    if (inline) for (let i = start; i < end; i++) {
      label(l, problemLabelAt(data, i), cellsX + (i + .5) * inlineStride, b.y + 10 * u, inlineStride - 5 * u, 14,
        { align: 'center', color: p.secondary, fitSize: true });
    }
    entries.forEach(({ row, team }, i) => {
      const y = b.y + head + i * rowHeight;
      box(l.ctx, b.x, y, b.w, rowHeight - 3 * u, i % 2 ? p.background : p.surface, 6 * u);
      tableEntry(l, row, team, c, y + rowBase / 2, leaders);
      if (inline) {
        const cells = data?.results?.[row.teamId];
        for (let j = start; j < end; j++) {
          cellMark(l, cells?.[j], problemLabelAt(data, j), cellsX + j * inlineStride + 2 * u, y + 9 * u,
            inlineStride - 4 * u, rowBase - 21 * u, false);
        }
      } else if (lines) {
        markGrid(l, data, row.teamId, start, end, b.x + 7 * u, y + rowBase - 3 * u, cols, stride);
      }
    });
  }, '暂无榜单', Math.max(10000, Math.min(26000, perPage * 1800)));
}

export function firstSolvesScreen(l, { data }) {
  const { body: b, u } = l;
  const teams = new Map((data?.contest?.teams ?? []).map(team => [team.id, team]));
  const problems = new Map((data?.contest?.problems ?? []).slice(0, data?.hiddenFrom ?? Infinity).map(problem => [problem.id, problem.label]));
  const entries = (data?.firstSolves ?? []).filter(row => teams.has(row.teamId) && problems.get(row.problemId))
    .slice().sort((a, b) => a.contestTime - b.contestTime);
  const problemW = Math.min(72 * u, b.w * .19), timeW = Math.min(123 * u, b.w * .31);
  const nameX = b.x + problemW + timeW;
  const nameW = b.w - problemW - timeW - 8 * u;
  const rowHeight = 59 * u, head = 28 * u;
  const perPage = rowsIn(b.h - head, rowHeight);
  return deck(chunks(entries, perPage), (page, l) => {
    label(l, '题号', b.x + problemW / 2, b.y + 10 * u, problemW, 13, { align: 'center', color: p.secondary });
    label(l, '用时', b.x + problemW + timeW / 2, b.y + 10 * u, timeW, 13, { align: 'center', color: p.secondary });
    label(l, '队伍', nameX, b.y + 10 * u, nameW, 13, { color: p.secondary });
    box(l.ctx, b.x, b.y + head - 3 * u, b.w, u, p.border);
    page.forEach(({ problemId, teamId, contestTime }, i) => {
      const y = b.y + head + i * rowHeight, mid = y + rowHeight / 2;
      box(l.ctx, b.x, y, b.w, rowHeight - 4 * u, i % 2 ? p.background : p.surface, 6 * u);
      label(l, problems.get(problemId), b.x + problemW / 2, mid, problemW - 8 * u, 25, { align: 'center', color: p.firstSolve, fitSize: true });
      number(l, duration(contestTime), b.x + problemW + timeW / 2, mid, timeW - 10 * u, 17, { align: 'center' });
      teamName(l, teams.get(teamId), nameX, mid, nameW, rowHeight);
    });
  }, '暂无首解', Math.max(10000, perPage * 1700));
}

export function tilesScreen(l, { data, item }) {
  const { body: b, u } = l;
  const rows = records(data);
  const variant = item?.variant;
  const groups = new Map();
  if (variant === 'list') rows.sort((a, b) => (
    names.compare(a.team.displayName ?? '', b.team.displayName ?? '') || a.index - b.index
  ));
  if (variant === 'rank') {
    for (const entry of rows) {
      const solved = entry.row.solved;
      if (!groups.has(solved)) groups.set(solved, []);
      groups.get(solved).push(entry);
    }
  } else groups.set(null, rows);
  const header = variant === 'rank' ? 28 * u : 0;
  const region = { ...b, y: b.y + header, h: b.h - header };
  const cols = grid(l, 245, 90, region).cols;
  const tileWidth = (region.w - (cols - 1) * 10 * u) / cols;
  const marksPerRow = rowsIn(tileWidth - 20 * u, 42 * u);
  const stride = (tileWidth - 20 * u) / marksPerRow;
  const problemCount = data?.contest?.problems?.length ?? 0;
  const maxLines = Math.min(3, rowsIn(region.h - 84 * u, 24 * u));
  const slotsPerPage = marksPerRow * maxLines;
  const lines = Math.ceil(Math.min(problemCount, slotsPerPage) / marksPerRow);
  const tiles = grid(l, 245, 83 + lines * 24, region);
  const strips = Math.max(1, Math.ceil(problemCount / slotsPerPage));
  const pages = [...groups].sort(([a], [b]) => b - a).flatMap(([solved, entries]) => (
    chunks(entries, tiles.capacity).flatMap(page => Array.from({ length: strips }, (_, strip) => ({
      solved, page, start: strip * slotsPerPage, end: Math.min(problemCount, (strip + 1) * slotsPerPage),
    })))
  ));
  return deck(pages, ({ solved, page, start, end }, l) => {
    if (solved !== null) label(l, '通过 ' + solved + ' 题', b.x, b.y + 12 * u, b.w, 18, { color: p.accent });
    page.forEach(({ row, team }, i) => {
      const { x, y, w, h } = tiles.at(i);
      box(l.ctx, x, y, w, h, p.surface, 8 * u);
      const rankW = 40 * u;
      const tx = x + 10 * u, tw = w - 20 * u;
      teamName(l, team, tx, y + 29 * u, tw - rankW, 40 * u);
      if (isStarred(row)) label(l, rank(row), x + w - 10 * u, y + 21 * u, rankW, 20, { align: 'right', color: p.focus });
      else number(l, rank(row), x + w - 10 * u, y + 21 * u, rankW, 20, { align: 'right', color: p.accent });
      label(l, '通过', tx, y + 61 * u, tw * .24, 13, { color: p.secondary });
      number(l, row.solved, tx + 32 * u, y + 61 * u, tw * .24, 19, { color: p.accent });
      label(l, '罚时', tx + tw / 2, y + 61 * u, tw * .17, 13, { color: p.secondary, align: 'right' });
      number(l, penalty(row), tx + tw, y + 61 * u, tw * .45, 17, { align: 'right' });
      markGrid(l, data, row.teamId, start, end, tx, y + 76 * u, marksPerRow, stride);
    });
  }, '暂无参赛队伍', Math.max(10000, Math.min(22000, tiles.capacity * 1700)));
}
