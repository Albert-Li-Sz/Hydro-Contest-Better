import { initFonts } from './fonts.js';
import { problemStatsScreen, queueScreen } from './screen-activity.js';
import { clockScreen, colorsScreen, countdownScreen, logoWallScreen, messageScreen } from './screen-content.js';
import { box, deck, empty, label, layoutFor, number } from './screen-layout.js';
import { screenPalette as p } from './screen-palette.js';
import { firstSolvesScreen, standingsScreen, tilesScreen } from './screen-standings.js';

const programs = {
  scoreboard: ['实时榜单', standingsScreen],
  leaders: ['领先队伍榜', standingsScreen],
  'first-solves': ['首解列表', firstSolvesScreen],
  tiles: ['方块榜', tilesScreen],
  queue: ['判题队列', queueScreen],
  clock: ['比赛时钟', clockScreen],
  countdown: ['倒计时', countdownScreen],
  message: ['文字公告', messageScreen],
  'problem-stats': ['题目通过统计', problemStatsScreen],
  'logo-wall': ['学校标志墙', logoWallScreen],
  'problem-colors': ['题目与气球颜色', colorsScreen],
  resolver: ['滚榜观众画面', () => deck([], null, '等待主持人投屏')],
};
const cachedImages = 128;

export const hasScreenPresentation = type => Object.hasOwn(programs, type);

export function screenSourceKey({ type, item, data, sourceId, title, session, notice }) {
  const source = sourceId ?? data?.timing?.startTime ?? data?.contest?.startTime ?? title;
  return JSON.stringify([type, item?.boardId, item?.variant, source, session, Boolean(notice)]);
}

function frameChrome(l, title, page, frozen) {
  const { ctx, u, body: b, margin } = l;
  const titleW = b.w - (frozen ? 73 * u : 0);
  box(ctx, 0, 0, l.width, l.height, p.background);
  label(l, title, b.x, margin + 18 * u, titleW, 30, { weight: 800, fitSize: true });
  if (frozen) label(l, '已封榜', l.width - margin, margin + 18 * u, 68 * u, 17, { align: 'right', color: p.pending });
  box(ctx, b.x, b.y - 9 * u, b.w, Math.max(1, u), p.border);
  if (page.total > 1) {
    number(l, (page.current + 1) + ' / ' + page.total, l.width - margin, b.y + b.h + 15 * u, b.w, 15,
      { align: 'right', color: p.secondary, weight: 600 });
  }
}

export class ScreenPresentation {
  constructor(audience) {
    this.audience = audience;
    this.scale = 1;
    this.images = new Map();
    this.reduced = globalThis.matchMedia?.('(prefers-reduced-motion: reduce)');
    this.resetPages();
    void initFonts().then(() => { this.plan = null; });
  }

  get playingResolver() {
    return this.state?.type === 'resolver' && !this.state.notice && !!this.audience?.active;
  }

  resetPages() {
    for (const image of this.images.values()) image.onload = image.onerror = null;
    this.images.clear();
    this.page = null;
    this.previous = null;
    this.pageSince = null;
    this.plan = null;
  }

  async setState(state) {
    const source = screenSourceKey(state);
    if (source !== this.source) this.resetPages();
    this.source = source;
    this.state = state;
    this.plan = null;
    if (state.type === 'resolver' && state.session && !state.notice) {
      this.page = null;
      await this.audience?.apply(state, this.scale);
    } else if (this.audience?.active) this.audience.release();
  }

  request(url) {
    if (this.playingResolver) this.audience.request(url);
  }

  setScale(scale) {
    if (scale === this.scale) return;
    this.scale = scale;
    this.plan = null;
    if (this.playingResolver) this.audience.scale(scale);
  }

  resize(width, height) {
    if (width === this.width && height === this.height) return;
    this.width = width;
    this.height = height;
    this.plan = null;
    if (this.playingResolver) this.audience.scale(this.scale);
  }

  release() {
    if (this.audience?.active) this.audience.release();
    this.source = this.state = null;
    this.resetPages();
    this.layout = null;
  }

  image(src) {
    if (typeof globalThis.Image !== 'function') return null;
    let image = this.images.get(src);
    if (image) {
      this.images.delete(src);
      this.images.set(src, image);
    } else {
      if (this.images.size >= cachedImages) {
        const first = this.images.keys().next().value;
        this.images.get(first).onload = this.images.get(first).onerror = null;
        this.images.delete(first);
      }
      image = new Image();
      image.crossOrigin = 'anonymous';
      image.onload = image.onerror = () => { if (this.images.get(src) === image) this.dirty = true; };
      this.images.set(src, image);
      image.src = src;
    }
    return image.complete && image.naturalWidth ? image : null;
  }

  step(direction, elapsed) {
    const { current, total } = this.page ?? {};
    if (!(total > 1)) return false;
    this.previous = current;
    this.page = { current: (current + direction + total) % total, total };
    this.pageSince = elapsed;
    this.dirty = true;
    return true;
  }

  prepare(ctx, now, elapsed) {
    if (this.plan && this.layout?.ctx === ctx && now < (this.plan.expiresAt ?? Infinity)) return;
    const { width, height, state } = this;
    const l = layoutFor(ctx, width, height, this.scale, src => this.image(src));
    const program = hasScreenPresentation(state.type) ? programs[state.type][1] : null;
    this.plan = state.notice || !program
      ? deck([state.notice || '等待画面'], (notice, l) => empty(l, notice))
      : program(l, state, now);
    this.layout = l;
    const total = this.plan.total;
    const current = Math.min(total - 1, this.page?.current ?? 0);
    if (!this.page || current !== this.page.current || (this.page.total === 1 && total > 1)) {
      this.previous = null;
      this.pageSince = elapsed;
    }
    this.page = { current, total };
    this.dirty = true;
  }

  render(ctx, { width, height, now, dt = 0, elapsed, serverTime, paused = false }) {
    this.resize(width, height);
    if (this.playingResolver) {
      this.audience.render(now, dt);
      return true;
    }
    if (!ctx || !this.state || !(width > 0 && height > 0)) return false;
    this.prepare(ctx, serverTime, elapsed);
    const { plan, layout: l, state } = this;
    const interval = typeof plan.interval === 'function' ? plan.interval(this.page.current) : plan.interval;
    if (!paused && this.page.total > 1 && elapsed - this.pageSince >= interval) this.step(1, elapsed);
    const frame = { now: serverTime, elapsed: Math.max(0, elapsed - this.pageSince), previous: this.previous, reduced: !!this.reduced?.matches };
    const moving = !paused && !!plan.motion?.(frame);
    const pixels = ctx.canvas.width + 'x' + ctx.canvas.height;
    const redraw = this.dirty || moving || this.wasMoving || this.pixels !== pixels
      || (plan.tick && now - this.lastPaint >= plan.tick);
    if (redraw) {
      this.wasMoving = moving;
      this.lastPaint = now;
      this.pixels = pixels;
      const title = hasScreenPresentation(state.type) ? programs[state.type][0] : '';
      ctx.setTransform(ctx.canvas.width / width, 0, 0, ctx.canvas.height / height, 0, 0);
      frameChrome(l, title, this.page, state.type !== 'clock' && state.type !== 'countdown' && !!state.data?.frozen);
      plan.paint(this.page.current, frame, l);
      ctx.canvas.setAttribute('aria-label', state.notice || title);
      ctx.canvas.dataset.page = String(this.page.current + 1);
      ctx.canvas.dataset.pages = String(this.page.total);
      this.dirty = false;
    }
    return true;
  }
}
