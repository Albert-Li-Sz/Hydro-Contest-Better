import { medalTier, playbackPace, publicInitialState } from '../playback-model.js';
import { sameStanding, scoreStandings, scoreTeam } from '../standings.js';

const clamp = (n, min, max) => Math.max(min, Math.min(max, n));
const ease = t => t * t * (3 - 2 * t);

function positionOf(motion, now) {
  const progress = clamp((now - motion.start) / motion.duration, 0, 1);
  return motion.from + (motion.to - motion.from) * ease(progress);
}

export class PlaybackState {
  constructor(game, { rows = 12, reducedMotion = false } = {}) {
    this.contest = game.contest;
    this.teams = new Map(game.contest.teams.map(team => [team.id, team]));
    this.initial = publicInitialState(game);
    this.pace = playbackPace(game.options?.autoplaySpeed);
    this.reducedMotion = reducedMotion;
    this.windowSize = rows;
    this.reset();
  }

  reset() {
    this.index = -1;
    this.screen = 'board';
    this.phase = 'frozen';
    this.results = Object.fromEntries(Object.entries(this.initial.results).map(([id, cells]) => [id, cells.slice()]));
    const ranked = scoreStandings(this.contest, this.results);
    this.standings = new Map(ranked.map(standing => [standing.teamId, standing]));
    const initialOrder = new Set(this.initial.order);
    this.order = initialOrder.size === this.teams.size ? [...initialOrder] : ranked.map(standing => standing.teamId);
    this.rowByTeam = new Map(this.order.map((id, row) => [id, row]));
    this.refreshRanks();
    this.focus = null;
    this.lastReveal = null;
    this.activeReveal = null;
    this.rankChange = null;
    this.honor = null;
    this.awardPage = null;
    this.publishedAwards = new Map();
    this.publishedLists = [];
    this.podium = [];
    this.viewport = { type: 'top' };
    this.clock = 0;
    this.sceneAt = 0;
    this.positionAt = 0;
    this.enteringScene = false;
    this.rowMotions = new Map();
    this.scrollMotion = null;
  }

  refreshRanks() {
    let previous;
    let official = 0;
    for (const id of this.order) {
      const standing = this.standings.get(id);
      if (standing.unrank) continue;
      official++;
      const rank = previous && sameStanding(this.contest, previous, standing) ? previous.rank : official;
      previous = rank === standing.rank ? standing : { ...standing, rank };
      if (previous !== standing) this.standings.set(id, previous);
    }
  }

  seek(operations, target = operations.length - 1) {
    if (!Number.isInteger(target) || target < -1 || target >= operations.length) {
      throw new RangeError('无效的滚榜位置');
    }
    for (let i = 0; i <= target; i++) {
      if (operations[i]?.position !== i) throw new RangeError('滚榜进度不连续');
    }
    this.reset();
    for (let i = 0; i <= target; i++) this.applyOperation(operations[i], { instant: true });
  }

  publish(teamId, awards) {
    const previous = this.publishedAwards.get(teamId) || [];
    this.publishedAwards.set(teamId, [...previous, ...awards]);
  }

  focusOn(teamId, problemIndex) {
    this.focus = { teamId, problemIndex };
    this.viewport = { type: 'focus', row: this.rowByTeam.get(teamId) };
  }

  reveal(operation, animate) {
    const { teamId, problemIndex, cell, toRow } = operation;
    const fromRow = this.rowByTeam.get(teamId);
    const fromRank = this.standings.get(teamId)?.rank;
    const first = Math.min(fromRow, toRow);
    const last = Math.max(fromRow, toRow);
    const starts = new Map();
    if (animate && fromRow !== toRow) {
      for (let row = first; row <= last; row++) {
        const id = this.order[row];
        const previous = this.rowMotions.get(id);
        const delay = previous && this.clock >= previous.start ? 0 : this.pace.verdict;
        starts.set(id, { from: this.placeOf(id), rank: previous?.rank ?? this.standings.get(id).rank, start: this.clock + delay });
      }
    }
    this.results[teamId][problemIndex] = cell;
    if (fromRow !== toRow) {
      this.order.splice(fromRow, 1);
      this.order.splice(toRow, 0, teamId);
      for (let row = first; row <= last; row++) this.rowByTeam.set(this.order[row], row);
    }
    this.standings.set(teamId, scoreTeam(this.contest, this.teams.get(teamId), this.results[teamId]));
    this.refreshRanks();
    const toRank = this.standings.get(teamId).rank;
    this.rankChange = fromRank && toRank ? { from: fromRank, to: toRank } : null;
    this.activeReveal = this.lastReveal = { ...operation, fromRow, rankChange: this.rankChange };
    this.focusOn(teamId, problemIndex);

    const duration = Math.min(1050, 300 + (last - first) * 26) * this.pace.move;
    for (const [id, start] of starts) this.rowMotions.set(id, { ...start, to: this.rowByTeam.get(id), duration });
    return starts.size ? duration : 0;
  }

  applyOperation(operation, { instant = false } = {}) {
    if (operation?.position !== this.index + 1) throw new RangeError('滚榜进度不连续');
    if (operation.type === 'reveal' && (!this.teams.has(operation.teamId) || !Number.isInteger(operation.toRow)
        || operation.toRow < 0 || operation.toRow >= this.order.length)) throw new RangeError('无效的滚榜行号');
    if (operation.type === 'hold') {
      this.index = operation.position;
      return;
    }
    const animate = !instant && !this.reducedMotion;
    const before = this.screen;
    const scroll = animate ? this.scrollPosition : 0;
    let moveDuration = 0;

    this.activeReveal = null;
    switch (operation.type) {
      case 'title':
        this.screen = 'title';
        this.phase = 'title';
        break;
      case 'board':
        this.screen = 'board';
        this.phase = 'frozen';
        this.viewport = { type: 'top' };
        break;
      case 'bottom':
        this.viewport = { type: 'bottom' };
        break;
      case 'focus':
      case 'problem':
        this.phase = 'reveal';
        this.honor = null;
        this.focusOn(operation.teamId, operation.problemIndex);
        break;
      case 'reveal':
        moveDuration = this.reveal(operation, animate);
        break;
      case 'honor':
        this.focusOn(operation.teamId);
        this.honor = operation;
        this.publish(operation.teamId, operation.awards);
        break;
      case 'teamAward':
        this.screen = 'teamAward';
        this.awardPage = { type: 'team', teamId: operation.teamId, awards: this.honor.awards };
        break;
      case 'roll':
        this.screen = 'teamList';
        this.awardPage = { type: 'list', award: operation.award, teamIds: operation.teamIds };
        this.publishedLists.push(operation.award);
        for (const id of new Set(operation.teamIds)) this.publish(id, [operation.award]);
        break;
      case 'return':
        this.screen = 'board';
        this.awardPage = null;
        break;
      case 'finale':
        this.screen = 'finale';
        this.phase = 'finale';
        this.viewport = { type: 'top' };
        this.focus = this.honor = this.awardPage = null;
        this.podium = operation.podium.slice().sort((a, b) => a.place - b.place);
        break;
      default:
        throw new TypeError('无效的滚榜操作');
    }
    this.index = operation.position;
    this.positionAt = this.clock;
    if (before !== this.screen) {
      this.sceneAt = this.clock;
      this.enteringScene = animate;
    }
    if (!animate) {
      this.rowMotions.clear();
      this.scrollMotion = null;
      return;
    }

    const target = this.scrollTarget();
    if (target !== (this.scrollMotion?.to ?? scroll)) {
      const scrolling = this.scrollMotion && this.clock >= this.scrollMotion.start;
      const delay = moveDuration && !scrolling ? this.pace.verdict : 0;
      this.scrollMotion = { from: scroll, to: target, start: this.clock + delay, duration: moveDuration || 300 * this.pace.move };
    }
  }

  setWindowSize(rows) {
    if (rows === this.windowSize) return;
    this.windowSize = rows;
    this.scrollMotion = null;
  }

  scrollTarget() {
    const last = Math.max(0, this.order.length - this.windowSize);
    if (this.viewport.type === 'bottom') return last;
    if (this.viewport.type !== 'focus') return 0;
    const below = Math.min(2, Math.floor(this.windowSize / 4));
    return clamp(this.viewport.row - this.windowSize + 1 + below, 0, last);
  }

  placeOf(id) {
    const motion = this.rowMotions.get(id);
    return motion ? positionOf(motion, this.clock) : this.rowByTeam.get(id);
  }

  get scrollPosition() {
    return this.scrollMotion ? positionOf(this.scrollMotion, this.clock) : this.scrollTarget();
  }

  get sceneElapsed() {
    return this.clock - this.sceneAt;
  }

  get positionElapsed() {
    return this.clock - this.positionAt;
  }

  get animating() {
    return this.rowMotions.size > 0 || this.scrollMotion !== null;
  }

  get revealPhase() {
    if (!this.activeReveal) return this.focus?.problemIndex === undefined ? '' : 'pending';
    const motion = this.rowMotions.get(this.activeReveal.teamId);
    return motion && this.clock >= motion.start ? 'rising' : 'result';
  }

  update(dt) {
    this.clock += Math.max(0, Number(dt) || 0);
    const wasAnimating = this.animating;
    for (const [id, motion] of this.rowMotions) {
      if (this.clock >= motion.start + motion.duration) this.rowMotions.delete(id);
    }
    if (this.scrollMotion && this.clock >= this.scrollMotion.start + this.scrollMotion.duration) this.scrollMotion = null;
    return wasAnimating;
  }

  frameRows() {
    const scroll = this.scrollPosition;
    const visible = new Set(this.order.slice(Math.floor(scroll), Math.ceil(scroll + this.windowSize)));
    for (const id of this.rowMotions.keys()) visible.add(id);
    const rows = [];
    for (const id of visible) {
      const position = this.placeOf(id) - scroll;
      if (position <= -1 || position >= this.windowSize) continue;
      const score = this.standings.get(id);
      const medal = (this.publishedAwards.get(id) || []).map(medalTier).find(Boolean);
      const judging = this.focus?.teamId === id;
      rows.push({ id, position, index: this.rowByTeam.get(id), score, medal, judging,
        rank: this.rowMotions.get(id)?.rank ?? score.rank, recent: !judging && this.lastReveal?.teamId === id && this.phase === 'reveal',
      });
    }
    return rows.sort((a, b) => Number(a.judging) - Number(b.judging) || a.position - b.position);
  }
}
