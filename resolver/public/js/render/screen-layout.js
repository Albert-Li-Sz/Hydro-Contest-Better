import { mono, resolverAsset, text, wrapText } from './fonts.js';
import { screenPalette as p, screenResult } from './screen-palette.js';

export function layoutFor(ctx, width, height, scale, image) {
  const unit = Math.min(1.8, Math.max(.5, Math.min(width / 1024, height / 600))) * scale;
  const u = Math.min(unit, width / 216, height / 270);
  const margin = Math.min(32 * u, width * .08);
  const header = 54 * u;
  const footer = 26 * u;
  return {
    ctx, width, height, u, image, margin, header, footer,
    body: { x: margin, y: margin + header, w: width - 2 * margin, h: height - 2 * margin - header - footer },
  };
}

export function box(ctx, x, y, w, h, fill, radius = 0) {
  if (w <= 0 || h <= 0) return;
  ctx.fillStyle = fill;
  if (!radius) { ctx.fillRect(x, y, w, h); return; }
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, Math.min(w / 2, h / 2, radius));
  ctx.fill();
}

export function label(l, value, x, y, width, size, options) {
  text(l.ctx, value, x, y, width, size * l.u, { color: p.text, ...options });
}

export function number(l, value, x, y, width, size, options) {
  label(l, value, x, y, width, size, { family: mono, fitSize: true, ...options });
}

export function wrapped(l, value, width, size, limit = Infinity, weight = 700) {
  return wrapText(l.ctx, value, width, size * l.u, weight, limit);
}

export function empty(l, value) {
  const { x, y, w, h } = l.body;
  label(l, value, x + w / 2, y + h / 2, w, 25, { color: p.secondary, align: 'center', fitSize: true });
}

export function chunks(items, size) {
  return Array.from({ length: Math.ceil(items.length / size) }, (_, i) => items.slice(i * size, (i + 1) * size));
}

export function deck(pages, paint, fallback = '暂无数据', interval = 10000) {
  return {
    total: Math.max(1, pages.length), interval,
    paint(index, frame, l) {
      if (pages.length) paint(pages[index], l, frame, index);
      else empty(l, fallback);
    },
  };
}

export function rowsIn(height, stride) {
  return Math.max(1, Math.floor(height / stride));
}

export function grid(l, minWidth, minHeight, region = l.body) {
  const gap = 10 * l.u;
  const cols = rowsIn(region.w + gap, minWidth * l.u + gap);
  const rowHeight = Math.min(region.h, minHeight * l.u);
  const rows = rowsIn(region.h + gap, rowHeight + gap);
  const w = (region.w - (cols - 1) * gap) / cols;
  return {
    cols, capacity: cols * rows, w, h: rowHeight,
    at(i) {
      return { x: region.x + (i % cols) * (w + gap), y: region.y + Math.floor(i / cols) * (rowHeight + gap), w, h: rowHeight };
    },
  };
}

const schoolMark = resolverAsset('img/resolver-school.svg');

export function containedImage(l, src, x, y, w, h, placeholder) {
  const image = (src && l.image(src)) || (placeholder && l.image(placeholder));
  if (!image?.naturalWidth || !image.naturalHeight || w <= 0 || h <= 0) return false;
  const ratio = Math.min(w / image.naturalWidth, h / image.naturalHeight);
  const iw = image.naturalWidth * ratio, ih = image.naturalHeight * ratio;
  l.ctx.drawImage(image, x + (w - iw) / 2, y + (h - ih) / 2, iw, ih);
  return true;
}

export function schoolImage(l, src, x, y, w, h) {
  return containedImage(l, src, x, y, w, h, schoolMark);
}

export function teamName(l, team, x, y, width, height, { logo = true, school = true } = {}) {
  const { u } = l;
  const schoolName = school ? team?.organizationName : '';
  if (logo && width >= 125 * u && team?.logo) {
    const size = Math.min(32 * u, height * .74);
    schoolImage(l, team.logo, x, y - size / 2, size, size);
    x += size + 9 * u;
    width -= size + 9 * u;
  }
  const name = team?.displayName || team?.name || '—';
  label(l, name, x, y - (schoolName ? 9 * u : 0), width, 20, { weight: 750 });
  if (schoolName) label(l, schoolName, x, y + 12 * u, width, 13, { color: p.secondary, weight: 550 });
}

export function cellMark(l, value, problemLabel, x, y, w, h, showLabel = true) {
  const { ctx, u } = l;
  const result = (problemLabel && value?.firstToSolve ? screenResult.first : screenResult[value?.status]) || screenResult.unattempted;
  box(ctx, x, y, w, h, p.surfaceAlt, 5 * u);
  if (showLabel && problemLabel) {
    label(l, problemLabel, x + 4 * u, y + h / 2, w * .43, 11, { color: p.secondary, fitSize: true });
  }
  const detail = value?.attempts > 0 && w >= (showLabel && problemLabel ? 52 : 31) * u ? String(value.attempts) : '';
  const center = showLabel && problemLabel ? .71 : .5;
  number(l, result.mark + detail, x + w * center, y + h / 2, w * (showLabel && problemLabel ? .52 : .9),
    14, { align: 'center', color: result.color });
}

export function problemLabelAt(data, index) {
  if (data?.hiddenFrom != null && index >= data.hiddenFrom) return '';
  return data?.contest?.problems?.[index]?.label || '';
}

export function timestamp(value) {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  const date = typeof value === 'string' ? Date.parse(value) : NaN;
  return Number.isFinite(date) ? date : null;
}

export function contestRange(data) {
  const start = timestamp(data?.timing?.startTime ?? data?.contest?.startTime);
  const duration = data?.contest?.durationMs;
  const end = timestamp(data?.timing?.endTime) ?? (start !== null && Number.isFinite(duration) ? start + duration : null);
  return { start, end };
}

export function duration(ms, round = Math.floor) {
  const s = Math.max(0, round(ms / 1000));
  return [Math.floor(s / 3600), Math.floor(s / 60) % 60, s % 60].map(n => String(n).padStart(2, '0')).join(':');
}
