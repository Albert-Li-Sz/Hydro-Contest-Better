import { box, cropImage, hash, penalty, stroke, teamName } from '../ccpcoj/draw.js';
import { readDisplaySettings, RESOLUTIONS } from '../display-preferences.js';
import { awardPageMs } from '../playback-model.js';
import { AwardPhoto } from './award-photo.js';
import { initFonts, mono, resolverAsset, text, wrapText } from './fonts.js';
import { PlaybackState } from './playback-state.js';

const height = 1080;
const contestMark = resolverAsset('img/resolver-contest.svg');
const schoolMark = resolverAsset('img/resolver-school.svg');
const surface = {
  base: '#101d2a', panel: '#17283a', alternate: '#152437', focus: '#213c50',
  line: '#3a5368', ink: '#f5f8fc', secondary: '#b6cadd', accent: '#8df3d7',
};
const stages = { title: '赛后滚榜', frozen: '冻结榜单', reveal: '翻牌揭晓', finale: '滚榜结束' };
const acts = { title: 1, frozen: 2, reveal: 3, finale: 4 };
const medals = { gold: ['金', '#ffdc8a'], silver: ['银', '#dae9f4'], bronze: ['铜', '#ffc3a2'] };
const chips = {
  unattempted: ['—', '#253649', '#bbccdc'],
  pending: ['?', '#5a461e', '#ffdf97'],
  solved: ['✓', '#164a3d', '#c2fbe6'],
  failed: ['×', '#5c303c', '#ffd5dc'],
  first: ['✓', '#20634f', '#d5ffee'],
};

export class ResolverCanvas {
  constructor(canvas, game) {
    this.canvas = canvas;
    this.game = game;
    this.options = game.options || {};
    this.ctx = canvas.getContext('2d', { alpha: false });
    if (!this.ctx) throw new Error('无法初始化滚榜画布');
    this.reduced = globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true;
    this.state = new PlaybackState(game, { reducedMotion: this.reduced });
    this.teamOf = this.state.teams;
    this.problems = game.contest.problems;
    this.title = game.contest.formalName || game.contest.name || '滚榜';
    this.organizations = new Map((game.contest.organizations || []).map(org => [org.id, org]));
    this.images = new Map();
    this.awardPhoto = new AwardPhoto(() => this.markFrame());
    this.onResize = () => this.resize();
    globalThis.window?.addEventListener('resize', this.onResize);
    globalThis.window?.addEventListener('resolver-display', this.onResize);
    this.fonts = initFonts().then(() => this.markFrame());
  }

  ready() {
    return this.fonts;
  }

  seek(operations, index) {
    this.state.seek(operations, index);
    this.awardPhoto.clear();
    this.syncLayout?.();
    this.markFrame();
  }

  applyOperation(operation, options) {
    const previousPage = this.state.awardPage;
    this.state.applyOperation(operation, options);
    if (this.state.screen !== 'teamAward' || this.state.awardPage !== previousPage) this.awardPhoto.clear();
    this.syncLayout?.();
    this.markFrame();
  }

  markFrame() {
    if (!this.disposed) this.dirty = true;
  }

  update(dt) {
    if (this.state.update(dt)) this.markFrame();
  }

  image(src) {
    if (!src || !globalThis.Image) return null;
    let img = this.images.get(src);
    if (!img) {
      if (this.images.size >= 128) {
        const key = this.images.keys().next().value;
        this.images.get(key).onload = this.images.get(key).onerror = null;
        this.images.delete(key);
      }
      img = new Image();
      img.crossOrigin = 'anonymous';
      img.onload = img.onerror = () => this.markFrame();
      img.src = src;
    } else this.images.delete(src);
    this.images.set(src, img);
    return img.complete && img.naturalWidth && img.naturalHeight ? img : null;
  }

  teamLogo(team) {
    const organization = this.organizations.get(team?.organizationId);
    return this.image(team?.logo) || this.image(organization?.logo);
  }

  awardLogo(team, schoolLogo = this.teamLogo(team)) {
    return schoolLogo || this.image(this.game.contest.logo);
  }

  description(parts) {
    this.canvas.dataset.act = String(acts[this.state.phase]);
    this.canvas.dataset.reveal = this.state.revealPhase;
    const label = parts.filter(Boolean).join(' · ');
    if (this.canvas.getAttribute('aria-description') !== label) this.canvas.setAttribute('aria-description', label);
  }

  debugState() {
    const { index, screen, phase, order, standings, results, focus, lastReveal, awardPage, podium } = this.state;
    return { index, screen, phase, order: order.slice(), standings: Object.fromEntries(standings),
      results: Object.fromEntries(Object.entries(results).map(([id, cells]) => [id, cells.slice()])),
      focus, lastReveal, awardPage, podium, act: acts[phase], renderer: this.kind,
    };
  }

  dispose() {
    this.disposed = true;
    this.dirty = false;
    this.awardPhoto.clear();
    globalThis.window?.removeEventListener('resize', this.onResize);
    globalThis.window?.removeEventListener('resolver-display', this.onResize);
    for (const img of this.images.values()) img.onload = img.onerror = null;
    this.images.clear();
  }
}

function layout(width, problemCount, settings, showPodium) {
  const compact = width < 1180;
  const margin = Math.min(64, Math.max(24, Math.round(width * .027)));
  const left = Math.max(margin, (width - 2880) / 2);
  const right = width - left;
  const inner = right - left;
  const rank = left + (compact ? 102 : 116);
  const rankWidth = rank - left - 38;
  const name = rank + (compact ? 54 : 66);
  const solvedWidth = compact ? 38 : 48;
  const timeWidth = compact ? Math.min(112, Math.round(inner * .23)) : 126;
  const solved = compact ? right - 26 - timeWidth : name + Math.min(320, Math.round(inner * .215));
  const time = compact ? right - 14 : solved + timeWidth + 12;
  const nameWidth = solved - solvedWidth - 10 - name;
  const problemLeft = compact ? left + 10 : time + 26;
  const columns = compact ? Math.min(problemCount, Math.max(1, Math.floor((inner - 18) / 40))) : problemCount;
  const bands = Math.max(1, Math.ceil(problemCount / Math.max(1, columns)));
  const column = (right - problemLeft - 8) / Math.max(1, columns);
  const top = compact ? 156 : 170;
  const bottom = height - (showPodium ? compact ? 205 : 170 : 24);
  const available = bottom - top;
  const desired = Math.max(4, Math.min(20, Number(settings.rowsPerScreen) || 12));
  const minPitch = compact ? 48 + bands * 37 : 43;
  const count = Math.max(1, Math.min(Math.floor(desired), Math.floor(available / minPitch)));
  return { width, left, right, inner, compact, rank, rankWidth, name, nameWidth, solved, solvedWidth, time, timeWidth,
    problemLeft, columns, column, bands,
    top, pitch: Math.floor(available / count), count, bottom,
  };
}

function number(ctx, value, x, y, width, size, options = {}) {
  text(ctx, value, x, y, width, size, { color: surface.ink, align: 'right', family: mono, ...options });
}

function rankOf(score) {
  return score?.unrank ? '★' : score?.rank ?? '—';
}

function heading(ctx, value, x, y, width, size, limit = 2) {
  const lines = wrapText(ctx, value, width, size, 800, limit);
  lines.forEach((line, i) => text(ctx, line, x, y + i * size * 1.27, width, size, { weight: 800, color: surface.ink }));
  return y + lines.length * size * 1.27;
}

function placement(pages, page) {
  return pages > 1 ? (page + 1) + ' / ' + pages : '';
}

function focusedResult(state) {
  if (state.focus?.problemIndex === undefined) return '';
  return state.activeReveal ? state.activeReveal.cell.status === 'solved' ? '通过' : '未通过' : '待揭晓';
}

export class ResolverViewStandard extends ResolverCanvas {
  constructor(canvas, game) {
    super(canvas, game);
    this.kind = 'standard';
    this.pages = 1;
    this.resize();
  }

  resize(viewport) {
    if (viewport) this.viewport = viewport;
    const measured = this.viewport || this.canvas.getBoundingClientRect?.();
    const ratio = measured?.height && measured?.width ? measured.width / measured.height : 0;
    const preferred = Number(this.canvas.dataset.logicalWidth) || 0;
    const logical = this.viewport || ratio > 0 && ratio < 1 ? ratio * height : preferred || ratio * height;
    this.width = Math.min(5760, Math.max(400, Math.round(logical || 1920)));
    const resolution = this.viewport?.resolution || this.canvas.dataset.resolution || readDisplaySettings().resolution;
    const scale = Math.min((RESOLUTIONS[resolution] || 1440) / height, 8192 / this.width);
    const w = Math.round(this.width * scale);
    const h = Math.round(height * scale);
    if (this.canvas.width !== w) this.canvas.width = w;
    if (this.canvas.height !== h) this.canvas.height = h;
    this.syncLayout();
    this.markFrame();
  }

  syncLayout() {
    this.L = layout(this.width, this.problems.length, this.options, this.state.podium.some(entry => entry.teamIds.length));
    this.state.setWindowSize(this.L.count);
  }

  update(dt) {
    super.update(dt);
    if (this.pages > 1 && this.pageClock !== Math.floor(this.state.sceneElapsed / awardPageMs)) this.markFrame();
  }

  pageFor(total, perPage) {
    this.pages = Math.max(1, Math.ceil(total / perPage));
    return this.pageClock % this.pages;
  }

  drawContestMark(x, y, size) {
    if (!cropImage(this.ctx, this.image(this.game.contest.logo) || this.image(contestMark), x, y, size, size, false, size / 6)) {
      box(this.ctx, '#214b50', x, y, size, size, size / 6);
      box(this.ctx, surface.accent, x + size * .29, y + size * .47, size * .42, size * .1, size * .04);
    }
  }

  drawAvatar(team, x, y, size, logo = this.teamLogo(team)) {
    const { ctx } = this;
    const hue = hash(team?.organizationName || team?.id) % 360;
    box(ctx, 'hsl(' + hue + ' 27% 38%)', x, y, size, size, size / 6);
    if (cropImage(ctx, logo, x + size * .08, y + size * .08, size * .84, size * .84, false, size / 8)) return;
    if (cropImage(ctx, this.image(schoolMark), x, y, size, size, false, size / 6)) return;
    text(ctx, Array.from(team?.organizationName || team?.name || '队')[0], x + size / 2, y + size / 2, size * .8, size * .46,
      { align: 'center', color: surface.ink });
  }

  drawTitle() {
    const { ctx, L, game } = this;
    const left = L.left + Math.min(120, L.inner * .08);
    const width = L.right - left - (left - L.left);
    this.drawContestMark(left, 165, 104);
    const titleSize = Math.min(110, Math.max(52, width / 12));
    const after = heading(ctx, this.title, left, 350, width, titleSize, 3);
    const top = Math.min(825, Math.max(598, after + 20));
    box(ctx, surface.accent, left, top - 34, 64, 4, 2);
    const labels = [this.teamOf.size + ' 支队伍', this.problems.length + ' 道题目'];
    labels.forEach((label, i) => text(ctx, label, left + i * width / 2, top + 18, width / 2 - 8, Math.min(42, width / 13),
      { color: surface.ink, weight: 700 }));
    const categories = Object.entries(medals).flatMap(([tier, [label]]) => {
      const count = Number(this.options.openingMedalCounts?.[tier]);
      return count > 0 ? [label + '奖 ' + count] : [];
    });
    text(ctx, categories.join('　'), left, top + 88, width, 25, { color: surface.secondary });
    this.description([stages.title, game.contest.formalName || this.title, ...labels, ...categories]);
  }

  drawChip(cell, problem, x, y, w, h, selected, compact) {
    const { ctx } = this;
    const status = cell?.firstToSolve && cell.status === 'solved' ? 'first' : cell?.status;
    const [symbol, fill, ink] = chips[status] || chips.unattempted;
    box(ctx, fill, x, y, w, h, Math.min(8, h / 4));
    if (selected) stroke(ctx, surface.accent, x, y, w, h, Math.min(8, h / 4), 3);

    const center = x + w / 2;
    const details = cell?.attempts ? [
      String(cell.attempts),
      ...(cell.time != null && w >= 40 ? [String(cell.time)] : []),
    ].join('·') : '';
    const marker = status === 'first' ? '首' : cell?.pending ? '+' + cell.pending : '';
    const markerInk = status === 'first' ? medals.gold[1] : ink;
    if (compact) {
      text(ctx, problem.label, center - 4, y + h * .34, w - 14, 15, { align: 'center', color: ink, weight: 700 });
      text(ctx, symbol, x + w - 4, y + h * .34, 14, 13, { align: 'right', color: ink });
      number(ctx, details, center - (marker ? 7 : 0), y + h * .77, w - (marker ? 20 : 6), 12, { align: 'center', color: ink });
      text(ctx, marker, x + w - 3, y + h * .77, 18, 10, { align: 'right', color: markerInk });
      return;
    }
    text(ctx, symbol, center - (marker ? 4 : 0), y + h * (details ? .34 : .5), w - 6, Math.min(22, h * .52), { align: 'center', color: ink, weight: 800 });
    text(ctx, marker, x + w - 3, y + h * .34, 17, 11, { align: 'right', color: markerInk });
    number(ctx, details, center, y + h * .76, w - 5, Math.min(15, h * .38), { align: 'center', color: ink, weight: 600 });
  }

  drawRow(row) {
    const { ctx, L, state } = this;
    const team = this.teamOf.get(row.id);
    const y = L.top + row.position * L.pitch;
    const h = L.pitch - 4;
    box(ctx, row.judging ? surface.focus : row.index % 2 ? surface.alternate : surface.panel, L.left, y, L.inner, h, 8);
    if (row.judging) stroke(ctx, surface.accent, L.left, y, L.inner, h, 8, 2);
    const cy = L.compact ? y + 24 : y + h / 2;
    number(ctx, row.score.unrank ? '★' : row.rank, L.rank, cy, L.rankWidth, Math.min(L.compact ? 26 : 34, h * .46),
      { weight: 800, fitSize: true });
    if (row.medal && !row.score.unrank) {
      const [label, color] = medals[row.medal];
      box(ctx, color, L.left + 10, cy - 12, 23, 24, 6);
      text(ctx, label, L.left + 21.5, cy, 21, 14, { align: 'center', color: surface.base, weight: 800 });
    }

    const badge = Math.min(42, L.compact ? 34 : h - 9);
    this.drawAvatar(team, L.rank + 12, cy - badge / 2, badge);
    const showSchool = this.options.showSchool !== false && !!team?.organizationName;
    const nameSize = Math.min(29, L.compact ? 20 : h * (showSchool ? .4 : .49));
    text(ctx, teamName(team), L.name, cy - (showSchool ? nameSize * .4 : 0), L.nameWidth, nameSize,
      { color: surface.ink, weight: row.judging ? 800 : 700 });
    if (showSchool) text(ctx, team.organizationName, L.name, cy + nameSize * .65, L.nameWidth,
      Math.min(19, nameSize * .72), { color: surface.secondary, weight: 500 });

    number(ctx, row.score.solved, L.solved, cy, L.solvedWidth, Math.min(28, h * .48), { fitSize: true });
    number(ctx, penalty(row.score), L.time, cy, L.timeWidth, Math.min(24, h * .41),
      { color: surface.secondary, weight: 650, fitSize: true });
    const bandHeight = L.compact ? (L.pitch - 48) / L.bands : h - 10;
    const cells = state.results[row.id];
    this.problems.forEach((problem, index) => {
      const col = index % L.columns;
      const band = Math.floor(index / L.columns);
      const selected = row.judging && index === state.focus?.problemIndex;
      this.drawChip(cells[index], problem, L.problemLeft + col * L.column, y + (L.compact ? 44 + band * bandHeight : 5),
        L.column - 4, bandHeight - (L.compact ? 4 : 0), selected, L.compact);
    });
  }

  drawBoard() {
    const { ctx, L, state } = this;
    const stage = stages[state.phase];
    const focus = this.teamOf.get(state.focus?.teamId);
    const problem = this.problems[state.focus?.problemIndex];
    const result = focusedResult(state);
    this.drawContestMark(L.left, 28, 52);
    text(ctx, this.title, L.left + 66, 53, L.inner - 234, L.compact ? 26 : 37, { color: surface.ink, weight: 800 });
    text(ctx, stage, L.right, 53, 152, L.compact ? 23 : 27, { color: surface.accent, align: 'right', weight: 800 });
    const rows = state.frameRows();
    const awardNames = state.honor?.awards.map(award => award.citation) || [];
    if (problem || awardNames.length || focus && !rows.some(row => row.id === focus.id)) {
      const detail = problem ? problem.label + ' · ' + result : awardNames.join(' · ');
      const detailWidth = Math.min(L.inner * .54, problem ? 228 : 450);
      text(ctx, teamName(focus), L.left, 104, L.inner - (detail ? detailWidth + 12 : 0), L.compact ? 22 : 25,
        { color: surface.secondary, weight: 650 });
      text(ctx, detail, L.right, 104, detailWidth, L.compact ? 22 : 25,
        { color: surface.accent, align: 'right', weight: 750 });
    }
    const headY = L.top - 22;
    text(ctx, '排名', L.rank, headY, L.rankWidth, 18, { color: surface.secondary, align: 'right' });
    text(ctx, '队伍', L.name, headY, 60, 18, { color: surface.secondary });
    text(ctx, '过题', L.solved, headY, L.solvedWidth, 18, { color: surface.secondary, align: 'right' });
    text(ctx, '罚时', L.time, headY, L.timeWidth, 18, { color: surface.secondary, align: 'right' });
    if (!L.compact) this.problems.forEach(({ label }, index) => text(ctx, label, L.problemLeft + (index + .5) * L.column - 2,
      headY, L.column - 6, Math.min(22, L.column * .59), { color: surface.secondary, align: 'center', weight: 750 }));
    box(ctx, surface.line, L.left, L.top - 5, L.inner, 1);

    ctx.save();
    ctx.beginPath();
    ctx.rect(L.left, L.top, L.inner, L.count * L.pitch);
    ctx.clip();
    rows.forEach(row => this.drawRow(row));
    ctx.restore();
    const podium = state.screen === 'finale' ? this.drawPodium() : [];
    const visible = rows.filter(row => row.id !== focus?.id).map(row => this.teamOf.get(row.id))
      .map(team => team?.name || team?.displayName);
    this.description([stage, focus?.name || focus?.displayName, problem?.label, result, ...awardNames, ...podium, ...visible]);
  }

  drawPodium() {
    const { ctx, L, state } = this;
    const entries = state.podium.flatMap(entry => entry.teamIds.map(id => ({ ...entry, id })));
    if (!entries.length) return [];
    const count = L.compact ? 2 : 3;
    const page = this.pageFor(entries.length, count);
    const w = L.compact ? L.inner : L.inner / count - 12;
    const shown = entries.slice(page * count, (page + 1) * count);
    const labels = [];
    const startY = L.bottom + 18;
    shown.forEach((entry, index) => {
      const x = L.left + (L.compact ? 0 : index * (w + 12));
      const y = startY + (L.compact ? index * 76 : 0);
      const h = L.compact ? 66 : 114;
      const team = this.teamOf.get(entry.id);
      const color = Object.values(medals)[entry.place]?.[1] || surface.accent;
      box(ctx, surface.panel, x, y, w, h, 8);
      box(ctx, color, x, y + 8, 4, h - 16, 2);
      this.drawAvatar(team, x + 14, y + (h - 42) / 2, 42);
      text(ctx, entry.name, x + 68, y + h * .31, w - 82, L.compact ? 17 : 23, { color });
      text(ctx, teamName(team), x + 68, y + h * .72, w - 82, L.compact ? 23 : 29, { color: surface.ink });
      labels.push(entry.name, team?.name || team?.displayName);
    });
    text(ctx, placement(this.pages, page), L.right, height - 19, 160, 19, { align: 'right', family: mono, color: surface.secondary });
    return labels;
  }

  drawAward() {
    const { ctx, L, state } = this;
    const { teamId, awards } = state.awardPage;
    const team = this.teamOf.get(teamId);
    const score = state.standings.get(teamId);
    const mark = Math.min(L.compact ? 176 : 320, L.inner * .26);
    const x = L.left + 25;
    const y = L.compact ? 78 : 216;
    const photo = this.awardPhoto.get(team?.photo);
    const photoWidth = L.compact || !photo ? mark : Math.min(L.inner * .36, 620);
    const photoHeight = L.compact || !photo ? mark : Math.min(560, photoWidth);
    if (cropImage(ctx, photo, x, y, photoWidth, photoHeight, true, 18)) this.awardPhoto.shown();
    else this.drawAvatar(team, x, y, mark, this.awardLogo(team));
    const nameX = L.compact ? x : x + photoWidth + 56;
    const width = L.right - 25 - nameX;
    const name = teamName(team);
    const after = heading(ctx, name, nameX, L.compact ? y + mark + 67 : y + 20, width, L.compact ? 49 : 68, 3);
    text(ctx, team?.organizationName, nameX, after + 8, width, L.compact ? 24 : 32, { color: surface.secondary, weight: 600 });
    const stats = [score?.unrank ? '打星队' : '第 ' + rankOf(score) + ' 名', (score?.solved ?? 0) + ' 题', '罚时 ' + penalty(score)];
    text(ctx, stats.join('　'), nameX, after + 61, width, L.compact ? 25 : 30, { color: surface.secondary });
    const awardTop = after + 130;
    const perPage = Math.max(1, Math.min(6, Math.floor((height - awardTop - 34) / 56)));
    const page = this.pageFor(awards.length, perPage);
    const shown = awards.slice(page * perPage, (page + 1) * perPage);
    shown.forEach((award, index) => text(ctx, award.citation, nameX, awardTop + index * 56, width, L.compact ? 29 : 37,
      { color: surface.accent, weight: 800 }));
    text(ctx, placement(this.pages, page), L.right, height - 26, 120, 20, { align: 'right', family: mono, color: surface.secondary });
    this.description([team?.name || name, team?.organizationName, ...stats, ...shown.map(award => award.citation)]);
  }

  drawList() {
    const { ctx, L, state } = this;
    const { award, teamIds } = state.awardPage;
    const x = L.left + 20;
    const width = L.inner - 40;
    const after = heading(ctx, award.citation, x, 124, width, L.compact ? 51 : 68);
    const top = Math.max(253, after + 35);
    const columns = L.compact ? 1 : 2;
    const pitch = 100;
    const perPage = Math.floor((height - top - 65) / pitch) * columns;
    const page = this.pageFor(teamIds.length, perPage);
    const column = width / columns;
    const shown = teamIds.slice(page * perPage, (page + 1) * perPage).map(id => this.teamOf.get(id));
    shown.forEach((team, index) => {
      const left = x + index % columns * column;
      const y = top + Math.floor(index / columns) * pitch;
      box(ctx, surface.panel, left, y, column - 12, 86, 9);
      this.drawAvatar(team, left + 12, y + 16, 54);
      text(ctx, teamName(team), left + 80, y + 29, column - 110, L.compact ? 23 : 30, { color: surface.ink });
      text(ctx, team?.organizationName, left + 80, y + 62, column - 110, 20, { color: surface.secondary, weight: 500 });
    });
    const pageLabel = placement(this.pages, page);
    text(ctx, pageLabel, L.right - 20, height - 37, 160, 22, { align: 'right', family: mono, color: surface.secondary });
    this.description([award.citation, ...shown.map(team => team?.name || team?.displayName), pageLabel]);
  }

  render() {
    if (!this.dirty) return;
    this.dirty = false;
    this.pages = 1;
    this.pageClock = Math.floor(this.state.sceneElapsed / awardPageMs);
    const { ctx, canvas, width, state } = this;
    ctx.setTransform(canvas.width / width, 0, 0, canvas.height / height, 0, 0);
    box(ctx, surface.base, 0, 0, width, height);
    if (state.screen === 'title') this.drawTitle();
    else if (state.screen === 'teamAward') this.drawAward();
    else if (state.screen === 'teamList') this.drawList();
    else this.drawBoard();
  }
}
