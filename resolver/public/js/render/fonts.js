const inter = 'Resolver Inter';
const figures = 'Resolver Inter Figures';
const chinese = 'Resolver Noto Sans SC';
const moduleUrl = new URL(import.meta.url);
const publicRoot = '/hydro-resolver/';
const assetBase = new URL(moduleUrl.pathname.startsWith(publicRoot) ? publicRoot + 'assets/' : '../../assets/', moduleUrl);

export const sans = `"${inter}", "${chinese}", "Noto Sans SC", "Microsoft YaHei", "PingFang SC", sans-serif`;
export const mono = `"${figures}", ui-monospace, monospace`;

export function resolverAsset(path) {
  return new URL(path, assetBase).href;
}

const segmenter = new Intl.Segmenter('zh-CN', { granularity: 'grapheme' });
const graphemes = value => Array.from(segmenter.segment(value), item => item.segment);
let ready;
let metrics = new WeakMap();

export function initFonts() {
  if (!globalThis.document?.fonts || !globalThis.FontFace) return Promise.resolve();
  if (!ready) {
    const add = async (family, filename, descriptors) => {
      const url = resolverAsset('font/' + filename);
      const face = new FontFace(family, 'url(' + JSON.stringify(url) + ')', descriptors);
      document.fonts.add(await face.load());
    };
    ready = Promise.allSettled([
      add(inter, 'InterVariable.woff2', { weight: '100 900' }),
      add(figures, 'InterVariable.woff2', { weight: '100 900', featureSettings: '"tnum" 1' }),
      add(chinese, 'NotoSansSC-VF.ttf', { weight: '100 900' }),
    ]).then(() => { metrics = new WeakMap(); });
  }
  return ready;
}

function measure(ctx, font, value) {
  let cache = metrics.get(ctx);
  if (!cache) {
    cache = new Map();
    metrics.set(ctx, cache);
  }
  const key = font + '\n' + value;
  if (cache.has(key)) return cache.get(key);
  const width = ctx.measureText(value).width;
  if (cache.size >= 8192) cache.clear();
  cache.set(key, width);
  return width;
}

function ellipsis(value, width, measureWidth) {
  if (measureWidth('…') > width) return '';
  const chars = graphemes(value);
  let lo = 0;
  let hi = chars.length;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (measureWidth(chars.slice(0, mid).join('') + '…') <= width) lo = mid;
    else hi = mid - 1;
  }
  return chars.slice(0, lo).join('') + '…';
}

export function text(ctx, value, x, y, width, size, {
  color = '#212529', align = 'left', weight = 700, squeeze = 1, family = sans, fitSize = false,
} = {}) {
  if (value == null || value === '' || width <= 0 || size <= 0) return;
  let label = String(value);
  const font = weight + ' ' + size + 'px ' + family;
  ctx.font = font;
  ctx.textBaseline = 'middle';
  ctx.textAlign = align;
  ctx.fillStyle = color;
  const measureWidth = value => measure(ctx, font, value);
  const natural = measureWidth(label);
  if (fitSize && natural > width) {
    ctx.font = weight + ' ' + size * (width / natural) + 'px ' + family;
    ctx.fillText(label, x, y, width);
    return;
  }
  const ratio = natural > width ? Math.max(squeeze, width / natural) : 1;
  if (natural * ratio > width) label = ellipsis(label, width / ratio, measureWidth);
  if (ratio === 1) ctx.fillText(label, x, y);
  else ctx.fillText(label, x, y, measureWidth(label) * ratio);
}

export function wrapText(ctx, value, width, size, weight, limit) {
  const font = weight + ' ' + size + 'px ' + sans;
  ctx.font = font;
  const measureWidth = value => measure(ctx, font, value);
  const lines = [];
  let line = '';
  for (const char of graphemes(String(value))) {
    if (line && measureWidth(line + char) > width) {
      if (lines.length === limit - 1) {
        lines.push(ellipsis(line + char, width, measureWidth));
        return lines;
      }
      lines.push(line.trimEnd());
      line = '';
    }
    if (line || char.trim()) line += char;
  }
  if (line) lines.push(line);
  return lines;
}
