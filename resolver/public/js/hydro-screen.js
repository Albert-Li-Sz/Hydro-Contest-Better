import { sans } from './render/fonts.js';
import { screenPalette } from './render/screen-palette.js';
import { hasScreenPresentation, ScreenPresentation, screenSourceKey } from './render/screen-presentation.js';
import { ResolverAudienceClient } from './resolver-audience-client.js';
import { HydroScreenExtras } from './hydro-screen-extras.js';

const runtime = JSON.parse(document.getElementById('screen-runtime').textContent);
let canvas = document.getElementById('screen');
const content = document.getElementById('screen-content');
const extras = new HydroScreenExtras(content);
const statusEl = document.getElementById('screen-status');
document.body.style.backgroundColor = screenPalette.background;
document.body.style.fontFamily = sans;
document.body.style.fontVariantNumeric = 'tabular-nums';
let type = runtime.type;
let scale = 1;
let pairing = !!runtime.device;
let identifyTimer;
let identifyUntil = 0;
let reloadAt = 0;
const pairPanel = document.getElementById('screen-pair');
const identify = document.getElementById('screen-identify');

let state = null;
let serverTime = Date.now();
let serverSampleAt = performance.now();
let itemKey = '';
let itemStartedAt = performance.now();
const presentation = new ScreenPresentation(new ResolverAudienceClient(canvas, document.getElementById('screen-style-controls'), surface => {
  canvas = surface;
  delete canvas.dataset.page;
  delete canvas.dataset.pages;
  canvas.setAttribute('aria-label', '滚榜观众画面');
}, status));
let failures = 0;
let lastFrame = performance.now();
let nextContentFrame = 0;
let paintedState = null;
// Remote keys from the device row: page offset and pause apply to the current item only.
let pageOffset = 0;
let paused = false;
let pausedElapsed = 0;
let acks = [];
const executed = new Set();
let watching = false;
let thumbAt = 0;
let thumbType = null;
let thumbBusy = false;

function status(text) {
  statusEl.textContent = text || '';
  statusEl.hidden = !text;
}

function sizeCanvas(width, height) {
  const ratio = Math.min(devicePixelRatio || 1, 3, 3840 / Math.max(width, height));
  const w = Math.max(1, Math.round(width * ratio)), h = Math.max(1, Math.round(height * ratio));
  if (canvas.width !== w) canvas.width = w;
  if (canvas.height !== h) canvas.height = h;
}

function resetPaging(key = '') {
  itemKey = key;
  itemStartedAt = performance.now();
  pageOffset = 0;
  paused = false;
  pausedElapsed = 0;
}

function releaseProgram() {
  presentation.release();
  extras.release();
  state = paintedState = null;
  resetPaging();
  canvas.hidden = true;
  for (const key of ['session', 'index', 'revision', 'page', 'pages']) delete canvas.dataset[key];
  canvas.removeAttribute('aria-label');
}
function applyScale(value) {
  scale = value;
  document.documentElement.style.setProperty('--screen-scale', String(scale));
  canvas.dataset.logicalWidth = String(Math.round(1920 / scale));
  presentation.setScale(scale);
  extras.key = '';
  paintedState = null;
}
function switchDevice(data) {
  const device = data.device;
  if (type !== data.type) { releaseProgram(); type = data.type; }
  pairing = false; pairPanel.hidden = true;
  document.body.dataset.program = type;
  if (scale !== device.scale) applyScale(device.scale);
  document.title = device.name;
  if (device.identifyUntil > data.serverTime && identifyUntil !== device.identifyUntil) {
    identifyUntil = device.identifyUntil; identify.textContent = device.name; identify.hidden = false;
    clearTimeout(identifyTimer); identifyTimer = setTimeout(() => { identify.hidden = true; }, 5000);
  }
  const key = 'xcpcio-screen-reload/' + device.id;
  if (device.reloadAt && reloadAt !== device.reloadAt && sessionStorage.getItem(key) !== String(device.reloadAt)) {
    reloadAt = device.reloadAt; sessionStorage.setItem(key, String(reloadAt)); location.reload();
  }
}
async function requestPair() {
  const response = await fetch(runtime.pairUrl, { method: 'POST', headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(10000) });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || '配对失败');
  if (data.paired) { pairing = false; return true; }
  releaseProgram(); type = null;
  identify.hidden = true; pairPanel.hidden = false;
  document.body.dataset.program = 'pair'; document.title = '大屏配对';
  document.getElementById('screen-code').textContent = data.code;
  document.getElementById('screen-site').textContent = location.host;
  status(''); failures = 0;
  return false;
}
function currentElapsed(now = performance.now()) { return paused ? pausedElapsed : Math.max(0, now - itemStartedAt); }

function canvasProgram(data) {
  return !!data && (hasScreenPresentation(data.type) || !!data.notice);
}

async function setProgram(data) {
  const next = { ...data, type: data.type || type };
  const key = canvasProgram(next) ? screenSourceKey(next)
    : JSON.stringify([next.type, next.item, next.type === 'announce' ? next.data?.[0]?.id : undefined]);
  if (key !== itemKey) {
    resetPaging(key);
    canvas.hidden = true;
  }
  if (canvasProgram(next)) {
    if (extras.page) extras.release();
    content.hidden = true;
    state = next;
    await presentation.setState(next);
  } else {
    if (canvasProgram(state)) presentation.release();
    state = next;
    paintedState = null;
    canvas.hidden = true;
  }
}

function remoteState() {
  const page = canvasProgram(state) ? presentation.page : extras.page;
  const paging = type !== 'resolver' && page ? { page: page.current + 1, pages: page.total } : {};
  return { ...paging, paused, fullscreen: !!document.fullscreenElement };
}
async function runCommand(key) {
  if (key === 'prev' || key === 'next') {
    const now = performance.now();
    const direction = key === 'next' ? 1 : -1;
    if (canvasProgram(state)) {
      if (!presentation.step(direction, currentElapsed(now))) return { ok: false, message: '该画面不能翻页' };
    } else {
      if (!(extras.page?.total > 1)) return { ok: false, message: '该画面不能翻页' };
      pageOffset += direction;
      paintedState = null;
    }
    renderProgram(now);
    return { ok: true, message: '' };
  }
  if (key === 'pause') {
    if (type === 'resolver') return { ok: false, message: '滚榜画面跟随主持人' };
    if (paused) { itemStartedAt = performance.now() - pausedElapsed; paused = false; }
    else { pausedElapsed = currentElapsed(); paused = true; }
    paintedState = null;
    return { ok: true, message: paused ? '已暂停' : '已继续' };
  }
  if (key === 'fullscreen') {
    if (document.fullscreenElement) return { ok: true, message: '' };
    try { await document.documentElement.requestFullscreen({ navigationUI: 'hide' }); return { ok: true, message: '' }; }
    catch { return { ok: false, message: '需在大屏上点击一次' }; }
  }
  if (key === 'exit-fullscreen') {
    if (!document.fullscreenElement) return { ok: false, message: '未处于全屏' };
    try { await document.exitFullscreen(); return { ok: true, message: '' }; }
    catch { return { ok: false, message: '浏览器未退出全屏' }; }
  }
  return { ok: false, message: '未知按键' };
}
async function runCommands(commands) {
  let ran = false;
  if (commands.length) renderProgram(performance.now());
  for (const command of commands) {
    if (executed.has(command.id)) continue;
    executed.add(command.id);
    if (executed.size > 64) executed.delete(executed.values().next().value);
    const result = await runCommand(command.key);
    acks.push({ id: command.id, ok: result.ok, message: result.message, state: remoteState() });
    ran = true;
  }
  return ran;
}
// What the manager's device row shows: a frame of the canvas, or the markup of a DOM screen.
function frameData(source, width, height) {
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(width)); c.height = Math.max(1, Math.round(height));
  c.getContext('2d').drawImage(source, 0, 0, c.width, c.height);
  const webp = c.toDataURL('image/webp', 0.6);
  return webp.startsWith('data:image/webp') ? webp : c.toDataURL('image/jpeg', 0.7);
}
function snapshot() {
  const clone = content.cloneNode(true);
  clone.removeAttribute('hidden');
  clone.style.setProperty('--screen-scale', String(scale));
  // Media the manager's browser cannot load (device routes, videos) become small still images.
  const live = [...content.querySelectorAll('video, img')], copies = [...clone.querySelectorAll('video, img')];
  live.forEach((element, i) => {
    const copy = copies[i];
    const local = element.tagName === 'VIDEO' || new URL(element.currentSrc || element.src, location.href).pathname.startsWith('/xcpcio-screen/');
    if (!local) return;
    const width = element.tagName === 'VIDEO' ? element.videoWidth : element.naturalWidth, height = element.tagName === 'VIDEO' ? element.videoHeight : element.naturalHeight;
    let src = '';
    try { if (width && height) src = frameData(element, 320, 320 * height / width); } catch { src = ''; }
    const image = document.createElement('img');
    for (const name of ['class', 'style', 'alt']) if (copy.hasAttribute(name)) image.setAttribute(name, copy.getAttribute(name));
    if (src) image.src = src;
    copy.replaceWith(image);
  });
  for (const element of clone.querySelectorAll('script, iframe, frame, object, embed, form, link, meta, base, portal')) element.remove();
  for (const element of [clone, ...clone.querySelectorAll('*')]) {
    for (const { name, value } of [...element.attributes]) {
      if (/^on/i.test(name) || /^\s*javascript:/i.test(value)) element.removeAttribute(name);
    }
  }
  let html = clone.outerHTML;
  if (html.length > 96 * 1024) {
    const heading = clone.querySelector('.screen-heading');
    clone.replaceChildren(...heading ? [heading] : []);
    html = clone.outerHTML;
  }
  return html;
}
async function sendThumb() {
  if (thumbBusy || pairing || !watching) return;
  thumbBusy = true;
  try {
    let payload = null;
    if (!canvas.hidden && canvas.width) {
      payload = { kind: 'image', data: frameData(canvas, 384, 384 * canvas.height / canvas.width) };
    } else if (!content.hidden) payload = { kind: 'html', data: snapshot() };
    if (!payload) return;
    const response = await fetch(runtime.thumbUrl, { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ ...payload, width: innerWidth, height: innerHeight, type }), signal: AbortSignal.timeout(10000) });
    if (response.ok) { thumbAt = Date.now(); thumbType = type; }
  } catch { /* the next poll tries again */ } finally { thumbBusy = false; }
}
async function poll() {
  let delay = type === 'resolver' ? 1000 : 3000;
  try {
    if (pairing && !await requestPair()) return;
    const url = new URL(runtime.dataUrl, location.href);
    if (runtime.device) url.searchParams.set('client', JSON.stringify({
      width: innerWidth, height: innerHeight, screenWidth: screen.width, screenHeight: screen.height,
      dpr: devicePixelRatio, fullscreen: !!document.fullscreenElement, version: runtime.version,
    }));
    const sent = acks;
    if (sent.length) url.searchParams.set('acks', JSON.stringify(sent));
    if (type === 'resolver') presentation.request(url);
    const response = await fetch(url, { cache: 'no-store', signal: AbortSignal.timeout(10000) });
    if (response.status === 404) {
      releaseProgram();
      await setProgram({ type, notice: '大屏链接已作废' });
      status('');
      delay = 30000;
      return;
    }
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const data = await response.json();
    if (runtime.device) {
      acks = acks.filter(ack => !sent.includes(ack));
      if (!data.paired) { pairing = true; await requestPair(); return; }
      switchDevice(data);
      delay = type === 'resolver' ? 1000 : 3000;
    }
    if (Number.isFinite(data.serverTime)) {
      serverTime = data.serverTime;
      serverSampleAt = performance.now();
    }
    try {
      await setProgram(data);
    } catch (error) {
      if (type !== 'resolver') throw error;
      presentation.release();
      await setProgram({ type, notice: '正在同步滚榜画面' });
      return;
    }
    failures = 0;
    status('');
    if (runtime.device) {
      const ran = await runCommands(data.device.commands || []);
      watching = !!data.device.watch;
      if (watching && (ran || thumbType !== type || Date.now() - thumbAt >= 10000)) setTimeout(sendThumb, ran ? 400 : 0);
    }
  } catch (error) {
    if (pairing) status(error.message);
    // Keep the last picture; only mention the problem when it persists.
    if (++failures >= 3 && !pairing) status('连接中断，保留当前画面并持续重试');
    delay = Math.min(15000, 1000 * 2 ** Math.min(failures, 4));
  } finally {
    setTimeout(poll, delay);
  }
}

function renderProgram(now, dt = 0) {
  if (pairing || !state) return;
  const elapsed = currentElapsed(now);
  if (!canvasProgram(state)) {
    if (paintedState !== state || now >= nextContentFrame) {
      paintedState = state;
      nextContentFrame = now + 250;
      content.hidden = !extras.show(state, elapsed, pageOffset);
    }
    return;
  }
  const width = innerWidth, height = innerHeight;
  const viewport = { width, height, now, dt, elapsed, paused, serverTime: serverTime + Math.max(0, now - serverSampleAt) };
  if (presentation.playingResolver) {
    presentation.render(null, viewport);
    return;
  }
  sizeCanvas(width, height);
  if (presentation.render(canvas.getContext('2d', { alpha: false }), viewport)) canvas.hidden = false;
}

function frame(now) {
  const dt = Math.min(64, Math.max(0, now - lastFrame));
  lastFrame = now;
  requestAnimationFrame(frame);
  try {
    renderProgram(now, dt);
  } catch (error) {
    if (!presentation.playingResolver) throw error;
    presentation.release();
    canvas.hidden = true;
    void setProgram({ type, notice: '正在同步滚榜画面' });
  }
}

// Browsers only allow fullscreen from a user action, so a screen cannot enter it on its own:
// a click on the picture, the button, F or a double-click does. Esc leaves it.
const fullButton = document.getElementById('screen-full');
const hint = document.getElementById('screen-hint');
const supported = !!document.documentElement.requestFullscreen && document.fullscreenEnabled !== false;
function enterFullscreen() {
  if (document.fullscreenElement || !supported) return;
  document.documentElement.requestFullscreen({ navigationUI: 'hide' })
    .catch(() => status('浏览器阻止了全屏，请使用浏览器菜单或 F11'));
}
function toggleFullscreen() {
  if (document.fullscreenElement) document.exitFullscreen?.();
  else enterFullscreen();
}
let idleTimer = 0;
function activity() {
  document.body.classList.remove('idle');
  clearTimeout(idleTimer);
  idleTimer = setTimeout(() => document.body.classList.add('idle'), 3000);
}
function fullscreenChanged() {
  const full = !!document.fullscreenElement;
  document.body.classList.toggle('fullscreen', full);
  fullButton.textContent = full ? '退出全屏' : '全屏';
  fullButton.title = full ? '退出全屏 (Esc)' : '全屏 (F)';
  hint.hidden = full || !supported || window.self !== window.top;
  activity();
}
if (!supported) {
  fullButton.hidden = true;
  status('此浏览器不支持网页全屏，请使用浏览器的全屏或 F11');
}
fullButton.addEventListener('click', (event) => { event.stopPropagation(); toggleFullscreen(); });
document.addEventListener('click', event => { if (event.target === canvas) enterFullscreen(); });
content.addEventListener('click', enterFullscreen);
document.addEventListener('dblclick', (event) => { if (event.target === canvas && document.fullscreenElement) { event.preventDefault(); document.exitFullscreen?.(); } });
window.addEventListener('keydown', (event) => {
  if (event.key.toLowerCase() === 'f' && !event.ctrlKey && !event.metaKey && !event.altKey) toggleFullscreen();
  activity();
});
window.addEventListener('pointermove', activity, { passive: true });
document.addEventListener('fullscreenchange', fullscreenChanged);
window.addEventListener('pagehide', event => { if (!event.persisted) releaseProgram(); });
fullscreenChanged();
poll();
requestAnimationFrame(frame);
