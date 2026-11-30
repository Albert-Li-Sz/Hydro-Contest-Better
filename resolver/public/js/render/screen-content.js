import { inkOn, luminance } from '../ink.js';
import { box, chunks, containedImage, contestRange, deck, duration, grid, label, number, rowsIn, schoolImage, timestamp, wrapped } from './screen-layout.js';
import { screenPalette as p } from './screen-palette.js';

const turn = Math.PI * 2;

function timeHero(l, ms, caption, color, { logo, progress, round } = {}) {
  const { ctx, u, body: b } = l;
  const x = b.x + b.w / 2;
  const y = b.y + b.h / 2;
  const ring = progress !== undefined;
  const diameter = Math.min(b.w * .9, b.h * .91, 430 * u);
  let center = y;
  if (ring) {
    ctx.lineCap = 'round';
    ctx.lineWidth = Math.max(2, diameter * .027);
    ctx.strokeStyle = p.border;
    ctx.beginPath();
    ctx.arc(x, y, diameter * .47, 0, turn);
    ctx.stroke();
    if (progress > 0) {
      ctx.strokeStyle = p.accent;
      ctx.beginPath();
      ctx.arc(x, y, diameter * .47, -Math.PI / 2, -Math.PI / 2 + turn * progress);
      ctx.stroke();
    }
  } else if (logo) {
    const size = Math.min(b.w * .22, b.h * .21, 109 * u);
    if (containedImage(l, logo, x - size / 2, y - b.h * .25 - size / 2, size, size)) center += size * .24;
  }
  const maxWidth = ring ? diameter * .76 : b.w * .96;
  const digits = Math.min(ring ? 69 : 130, (ring ? diameter * .19 : b.h * .27) / u);
  number(l, duration(ms, round), x, center - digits * u * .14, maxWidth, digits, { align: 'center', color, weight: 750 });
  label(l, caption, x, center + digits * u * .58, maxWidth, Math.min(27, digits * .42),
    { align: 'center', color: p.secondary, fitSize: true, weight: 600 });
}

export function clockScreen(l, { data }) {
  const { start, end } = contestRange(data);
  if (start === null || end === null || end < start) return deck([], null, '等待比赛时间');
  const plan = deck([null], (_, l, { now }) => {
    const before = now < start, finished = now >= end;
    const caption = before ? '距比赛开始' : finished ? '比赛已结束' : data.frozen ? '已封榜' : '比赛已进行';
    timeHero(l, before ? start - now : Math.min(now, end) - start, caption, before ? p.focus : p.text,
      { logo: data?.contest?.logo, round: before ? Math.ceil : Math.floor });
  });
  return { ...plan, tick: 200 };
}

export function countdownScreen(l, { data, item }) {
  const { start, end } = contestRange(data);
  const target = item?.target || 'end';
  const at = timestamp(item?.targetTime) ?? (target === 'start' ? start : target === 'end' ? end : null);
  if (at === null) return deck([], null, '等待倒计时目标');
  const horizon = end > start && start !== null ? end - start : 3600000;
  const plan = deck([null], (_, l, { now }) => {
    const remaining = Math.max(0, at - now);
    const caption = target === 'start' ? (remaining ? '距比赛开始' : '比赛已开始')
      : target === 'end' ? (remaining ? '距比赛结束' : '比赛已结束') : (remaining ? '剩余时间' : '已到达');
    const progress = item?.variant === 'polar' ? Math.min(1, remaining / horizon) : undefined;
    timeHero(l, remaining, caption, remaining ? p.text : p.accent, { progress, round: Math.ceil });
  });
  return { ...plan, tick: 200 };
}

export function messageScreen(l, { item }) {
  const { u, body: b } = l;
  const content = typeof item?.text === 'string' ? item.text : '';
  if (!content.trim()) return deck([], null, '暂无公告');
  const width = Math.min(b.w, 920 * u);
  const size = Math.min(40, width / u / 5, b.h / u / 2);
  const line = size * u * 1.58;
  const lines = content.replace(/\r\n?/g, '\n').split('\n').flatMap(paragraph => (
    wrapped(l, paragraph, width, size, Infinity, 600).concat(paragraph.trim() ? [] : [''])
  ));
  const pages = chunks(lines, rowsIn(b.h, line));
  return deck(pages, (page, l) => {
    const top = b.y + (b.h - page.length * line) / 2;
    page.forEach((value, i) => label(l, value, b.x + (b.w - width) / 2, top + (i + .5) * line,
      width, size, { weight: 600 }));
  }, '暂无公告', index => Math.max(10000, Math.min(42000, pages[index].join('').length * 165 + 3000)));
}

function schoolCard(l, { name, logo }, { x, y, w, h }, single = false) {
  const { u } = l;
  const size = single ? Math.min(37, h / u / 9) : 17;
  const lines = wrapped(l, name, w - 24 * u, size, single ? 3 : 2, 700);
  const pitch = size * u * 1.4;
  const imageH = Math.min(single ? 164 * u : 66 * u, h - lines.length * pitch - 21 * u);
  if (!single) box(l.ctx, x, y, w, h, p.surface, 8 * u);
  const center = x + w / 2;
  const drawn = imageH > 0 && schoolImage(l, logo, center - (w - 22 * u) / 2,
    y + (h - (imageH + lines.length * pitch + 8 * u)) / 2, w - 22 * u, imageH);
  const start = y + (h - lines.length * pitch) / 2 + (drawn ? (imageH + 8 * u) / 2 : 0);
  lines.forEach((line, i) => label(l, line, center, start + (i + .5) * pitch, w - 24 * u, size,
    { align: 'center', fitSize: true }));
}

function fadeSchools(l, schools) {
  const fade = 650;
  const plan = deck(schools, (school, l, frame) => {
    const { ctx, body } = l;
    const previous = schools[frame.previous];
    if (!previous || frame.reduced || frame.elapsed >= fade) {
      schoolCard(l, school, body, true);
      return;
    }
    const opacity = frame.elapsed / fade;
    ctx.save();
    ctx.globalAlpha = 1 - opacity;
    schoolCard(l, previous, body, true);
    ctx.globalAlpha = opacity;
    schoolCard(l, school, body, true);
    ctx.restore();
  }, '暂无学校', 6800);
  return { ...plan, motion: frame => schools[frame.previous] && !frame.reduced && frame.elapsed < fade };
}

function slideSchools(l, schools) {
  const { body: b, u } = l;
  const interval = 5800, move = 900;
  const vertical = b.h > b.w || b.w < 410 * u;
  const axis = vertical ? b.h : b.w;
  const visible = Math.max(1, Math.min(schools.length, rowsIn(axis, (vertical ? 150 : 215) * u)));
  const stride = axis / visible;
  const gap = 10 * u;
  const plan = deck(schools, (_, l, frame, current) => {
    const { ctx } = l;
    const shift = !frame.reduced && schools.length > 1 ? Math.max(0, (frame.elapsed - interval + move) / move) : 0;
    ctx.save();
    ctx.beginPath();
    ctx.rect(b.x, b.y, b.w, b.h);
    ctx.clip();
    for (let i = 0; i < visible + (shift > 0 ? 1 : 0); i++) {
      const at = (i - shift) * stride;
      const rect = vertical ? { ...b, y: b.y + at, h: stride - gap } : {
        ...b, x: b.x + at, w: stride - gap, y: b.y + b.h * .18, h: b.h * .64,
      };
      schoolCard(l, schools[(current + i) % schools.length], rect);
    }
    ctx.restore();
  }, '暂无学校', interval);
  return { ...plan, motion: frame => schools.length > 1 && !frame.reduced && frame.elapsed >= interval - move };
}

export function logoWallScreen(l, { data, item }) {
  const schools = (data?.contest?.organizations ?? []).filter(school => school.name?.trim());
  if (item?.variant === 'fade') return fadeSchools(l, schools);
  if (item?.variant === 'slide') return slideSchools(l, schools);
  const g = grid(l, 176, 137);
  return deck(chunks(schools, g.capacity), (page, l) => {
    page.forEach((school, i) => schoolCard(l, school, g.at(i)));
  }, '暂无学校');
}

function balloon(l, x, y, size, color, title) {
  const { ctx } = l;
  ctx.lineWidth = Math.max(1, size * .022);
  ctx.strokeStyle = p.secondary;
  ctx.beginPath();
  ctx.moveTo(x, y + size * .42);
  ctx.quadraticCurveTo(x - size * .13, y + size * .52, x + size * .06, y + size * .64);
  ctx.stroke();
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(x, y + size * .31);
  ctx.lineTo(x - size * .10, y + size * .43);
  ctx.lineTo(x + size * .10, y + size * .43);
  ctx.closePath();
  ctx.fill();
  ctx.beginPath();
  ctx.ellipse(x, y, size * .42, size * .46, 0, 0, turn);
  ctx.fill();
  label(l, title, x, y, size * .63, size / l.u * .33, { align: 'center', fitSize: true, color: inkOn(color), weight: 800 });
}

export function colorsScreen(l, { data }) {
  if (data?.perTeam) return deck([], null, '各队独立配色，无统一对照');
  const problems = (data?.problemColors ?? []).filter(row => row.label);
  const g = grid(l, 144, 141);
  return deck(chunks(problems, g.capacity), (page, l) => {
    page.forEach(({ label: problem, color, name }, i) => {
      const { x, y, w, h } = g.at(i);
      const known = luminance(color) !== null;
      const fill = known ? color : p.border;
      const size = Math.min(h * .52, w * .65);
      box(l.ctx, x, y, w, h, p.surface, 8 * l.u);
      const center = x + w / 2;
      balloon(l, center, y + h * .41, size, fill, problem);
      if (name || !known) label(l, known ? name : '未配置', center, y + h * .86, w - 15 * l.u, 14,
        { align: 'center', color: p.secondary });
    });
  }, '等待题号公开');
}
