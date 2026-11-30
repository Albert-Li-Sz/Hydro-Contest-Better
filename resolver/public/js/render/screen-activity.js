import { box, chunks, contestRange, deck, duration, grid, label, number, rowsIn, teamName } from './screen-layout.js';
import { screenPalette as p, screenResult } from './screen-palette.js';

const judgedWindow = 180000;

function activeSubmissions(data, now) {
  const { start } = contestRange(data);
  let expiresAt = Infinity;
  const rows = (data?.recentSubmissions ?? []).flatMap((row, index) => {
    if (!Number.isFinite(row.contestTime) || row.contestTime < 0) return [];
    const status = row.status === 'solved' || row.status === 'failed' ? row.status : 'pending';
    if (status !== 'pending' && start !== null) {
      const expires = start + row.contestTime + judgedWindow;
      if (now >= expires) return [];
      expiresAt = Math.min(expiresAt, expires);
    }
    return [{ ...row, status, index }];
  }).sort(recentFirst);
  return { rows, expiresAt };
}

function recentFirst(a, b) {
  return b.contestTime - a.contestTime || a.index - b.index;
}

function queueTable(l, teams, problems, rows) {
  const { body: b, u } = l;
  const timeW = Math.min(119 * u, b.w * .31), stateW = Math.min(117 * u, b.w * .29);
  const problemColumn = problems.size > 0 && b.w >= 320 * u;
  const problemW = problemColumn ? Math.min(68 * u, b.w * .16) : 0;
  const stateX = b.x + b.w - timeW - stateW / 2, timeX = b.x + b.w - timeW / 2;
  const problemX = stateX - (stateW + problemW) / 2;
  const nameW = b.w - timeW - stateW - problemW - 12 * u;
  const head = 28 * u, rowHeight = 50 * u;
  const perPage = rowsIn(b.h - head, rowHeight);
  const pending = [], judged = [];
  for (const row of rows) (row.status === 'pending' ? pending : judged).push(row);
  const pages = chunks(pending.concat(judged), perPage).map(page => page.sort(recentFirst));
  return deck(pages, (page, l) => {
    const headings = { align: 'center', color: p.secondary, fitSize: true };
    label(l, '队伍', b.x + 8 * u, b.y + 10 * u, nameW, 13, { ...headings, align: 'left' });
    if (problemColumn) label(l, '题号', problemX, b.y + 10 * u, problemW, 13, headings);
    label(l, '状态', stateX, b.y + 10 * u, stateW, 13, headings);
    label(l, '时间', timeX, b.y + 10 * u, timeW, 13, headings);
    box(l.ctx, b.x, b.y + head - 3 * u, b.w, u, p.border);
    page.forEach(({ teamId, problemId, contestTime, status }, i) => {
      const y = b.y + head + i * rowHeight, mid = y + rowHeight / 2;
      const result = screenResult[status];
      const problem = problems.get(problemId);
      const belowName = problem && !problemColumn;
      box(l.ctx, b.x, y, b.w, rowHeight - 3 * u, i % 2 ? p.background : p.surface, 6 * u);
      teamName(l, teams.get(teamId), b.x + 8 * u, mid - (belowName ? 8 * u : 0), nameW, rowHeight, { logo: false, school: b.w >= 410 * u });
      if (belowName) label(l, problem, b.x + 8 * u, mid + 12 * u, nameW, 12, { color: p.secondary });
      else label(l, problem, problemX, mid, problemW - 4 * u, 18, { align: 'center', fitSize: true });
      label(l, result.label, stateX, mid, stateW - 7 * u, 16, { align: 'center', color: result.color, fitSize: true });
      number(l, duration(contestTime), timeX, mid, timeW - 8 * u, 17, { align: 'center' });
    });
  }, '暂无近期提交', Math.max(10000, Math.min(24000, perPage * 1700)));
}

function queueTeams(l, teams, problems, rows) {
  const { body: b, u } = l;
  const entries = new Map();
  for (const row of rows) {
    if (!entries.has(row.teamId)) entries.set(row.teamId, []);
    entries.get(row.teamId).push(row);
  }
  const gap = 5 * u, inner = b.w - 16 * u;
  const cols = rowsIn(inner + gap, 126 * u);
  const w = (inner - (cols - 1) * gap) / cols;
  const pitch = 27 * u, top = 45 * u;
  const maxLines = Math.min(2, rowsIn(b.h - top - 6 * u, pitch));
  const strips = [...entries].flatMap(([teamId, list]) => chunks(list, cols * maxLines).map(items => ({ teamId, items })));
  const lineCount = Math.max(1, ...strips.map(({ items }) => Math.ceil(items.length / cols)));
  const rowHeight = top + lineCount * pitch + 6 * u;
  const perPage = rowsIn(b.h, rowHeight);
  return deck(chunks(strips, perPage), (page, l) => {
    page.forEach(({ teamId, items }, i) => {
      const y = b.y + i * rowHeight;
      box(l.ctx, b.x, y, b.w, rowHeight - 5 * u, p.surface, 7 * u);
      teamName(l, teams.get(teamId), b.x + 8 * u, y + 22 * u, inner, top, { logo: false, school: false });
      items.forEach(({ problemId, contestTime, status }, j) => {
        const x = b.x + 8 * u + j % cols * (w + gap), ty = y + top + Math.floor(j / cols) * pitch;
        const result = screenResult[status], problem = problems.get(problemId);
        const problemW = problem ? w * .2 : 0;
        box(l.ctx, x, ty, w, pitch - 4 * u, p.surfaceAlt, 4 * u);
        label(l, problem, x + 4 * u, ty + 11 * u, problemW, 12, { fitSize: true });
        number(l, duration(contestTime), x + problemW + 5 * u, ty + 11 * u, w - problemW - 27 * u, 13);
        label(l, result.mark, x + w - 7 * u, ty + 11 * u, 17 * u, 16, { align: 'right', color: result.color });
      });
    });
  }, '暂无近期提交', Math.max(10000, Math.min(24000, perPage * 2000)));
}

export function queueScreen(l, { data, item }, now) {
  const teams = new Map((data?.contest?.teams ?? []).map(team => [team.id, team]));
  const problems = new Map((data?.contest?.problems ?? []).slice(0, data?.hiddenFrom ?? Infinity)
    .filter(({ label }) => label).map(({ id, label }) => [id, label]));
  const { rows, expiresAt } = activeSubmissions(data, now);
  const selected = item?.variant === 'teams' ? queueTeams : queueTable;
  return { ...selected(l, teams, problems, rows.filter(({ teamId }) => teams.has(teamId))), expiresAt };
}

const metrics = [
  { key: 'submissions', title: '提交', color: p.series[0] },
  { key: 'solved', title: '通过', color: p.passed },
  { key: 'pending', title: '待公开', color: p.pending },
];

function summary(l, rows) {
  const g = grid(l, 213, 122);
  return deck(chunks(rows, g.capacity), (page, l) => {
    page.forEach((row, i) => {
      const { x, y, w, h } = g.at(i);
      const { u } = l;
      box(l.ctx, x, y, w, h, p.surface, 7 * u);
      label(l, row.label, x + 13 * u, y + 26 * u, w - 26 * u, 25, { fitSize: true });
      box(l.ctx, x + 12 * u, y + 50 * u, w - 24 * u, u, p.border);
      const col = (w - 22 * u) / metrics.length;
      metrics.forEach(({ key, title, color }, j) => {
        const mid = x + 11 * u + (j + .5) * col;
        label(l, title, mid, y + 66 * u, col, 12, { align: 'center', color: p.secondary });
        number(l, row[key], mid, y + 92 * u, col - 8 * u, 25, { align: 'center', color });
      });
    });
  }, '等待题号公开');
}

function chartLegend(l) {
  const { ctx, u, body: b } = l;
  const stride = Math.min(65 * u, b.w / metrics.length);
  metrics.forEach(({ title, color }, i) => {
    const x = b.x + i * stride;
    box(ctx, x, b.y + 9 * u, 9 * u, 9 * u, color, 2 * u);
    label(l, title, x + 15 * u, b.y + 13 * u, stride - 17 * u, 13, { color: p.secondary, fitSize: true });
  });
}

function horizontalChart(l, rows, max) {
  const { u, body: b } = l;
  const rowHeight = 56 * u;
  const perPage = rowsIn(b.h - 30 * u, rowHeight);
  return deck(chunks(rows, perPage), (page, l) => {
    chartLegend(l);
    const issueW = Math.min(56 * u, b.w * .19);
    const countW = Math.min(46 * u, b.w * .16);
    const x0 = b.x + issueW, track = b.w - issueW - countW * 2 - 15 * u;
    page.forEach((row, i) => {
      const y = b.y + 30 * u + i * rowHeight;
      box(l.ctx, b.x, y, b.w, rowHeight - 5 * u, p.surface, 5 * u);
      label(l, row.label, b.x + issueW / 2, y + 25 * u, issueW - 5 * u, 20, { align: 'center', fitSize: true });
      metrics.slice(0, 2).forEach(({ key, color }, j) => {
        const py = y + (13 + j * 22) * u;
        box(l.ctx, x0, py - 4 * u, track, 8 * u, p.surfaceAlt, 4 * u);
        box(l.ctx, x0, py - 4 * u, track * row[key] / max, 8 * u, color, 4 * u);
        number(l, row[key], x0 + track + countW, py, countW - 5 * u, 15, { align: 'right', color });
      });
      number(l, row.pending, b.x + b.w - 8 * u, y + 25 * u, countW - 8 * u, 16, { align: 'right', color: p.pending });
    });
  }, '等待题号公开');
}

function verticalChart(l, rows, total) {
  const { ctx, u, body: b } = l;
  const axis = 41 * u;
  const plotW = b.w - axis;
  const perPage = rowsIn(plotW, 100 * u);
  const step = Math.max(1, Math.ceil(total / 4));
  const ticks = total >= 4 ? 4 : Math.max(1, total);
  const max = ticks * step;
  return deck(chunks(rows, perPage), (page, l) => {
    chartLegend(l);
    const x = b.x + axis;
    const y0 = b.y + 51 * u, y1 = b.y + b.h - 56 * u;
    const height = y1 - y0;
    for (let i = 0; i <= ticks; i++) {
      const y = y1 - i / ticks * height;
      box(ctx, x, y, plotW, u, p.border);
      number(l, i * step, x - 7 * u, y, axis - 11 * u, 13, { align: 'right', color: p.secondary });
    }
    const group = plotW / Math.min(perPage, rows.length);
    const bar = Math.min(group * .26, 39 * u);
    page.forEach((row, i) => {
      const mid = x + (i + .5) * group;
      metrics.slice(0, 2).forEach(({ key, color }, j) => {
        const bx = mid - bar * (j === 0 ? 1.2 : -.2);
        const h = height * row[key] / max;
        box(ctx, bx, y1 - h, bar, h, color, 3 * u);
        number(l, row[key], bx + bar / 2, y1 - h - 11 * u, group * .34, 14, { align: 'center', color: p.text });
      });
      label(l, row.label, mid, y1 + 19 * u, group - 6 * u, 18, { align: 'center', fitSize: true });
      number(l, row.pending, mid, y1 + 40 * u, group - 6 * u, 14, { align: 'center', color: p.pending });
    });
  }, '等待题号公开');
}

export function problemStatsScreen(l, { data, item }) {
  const rows = (data?.problemStats ?? []).filter(row => row.label);
  if (item?.variant === 'summary') return summary(l, rows);
  const max = Math.max(1, ...rows.map(row => row.submissions));
  return l.body.w < Math.max(l.body.h, 500 * l.u) || l.body.h < 153 * l.u
    ? horizontalChart(l, rows, max) : verticalChart(l, rows, max);
}
