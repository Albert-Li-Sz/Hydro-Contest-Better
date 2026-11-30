import { ResolverViewStandard } from './resolver-standard.js';

export const RENDERERS = [['standard', '标准样式'], ['ccpcoj', 'CCPCOJ 一代'], ['ccpcoj2', 'CCPCOJ 二代']];

const createStandard = (canvas, game) => new ResolverViewStandard(canvas, game);

function registeredRenderer(renderer) {
  if (typeof renderer?.kind !== 'string' || !renderer.kind.trim()
    || typeof renderer.label !== 'string' || !renderer.label.trim() || typeof renderer.create !== 'function') return;
  if (renderer.kind === '3d' || RENDERERS.some(([kind]) => kind === renderer.kind)) return;
  return renderer;
}

export function rendererKind(value, additionalRenderer) {
  if (value === '3d') return 'ccpcoj2';
  if (RENDERERS.some(([kind]) => kind === value)) return value;
  const registered = registeredRenderer(additionalRenderer);
  return registered && registered.kind === value ? registered.kind : 'standard';
}

export function replaceCanvas(canvas) {
  const next = canvas.cloneNode(false);
  delete next.dataset.renderer;
  delete next.dataset.act;
  delete next.dataset.reveal;
  next.removeAttribute('aria-description');
  canvas.replaceWith(next);
  return next;
}

export class ResolverStage {
  constructor(canvas, game, position, mounted, additionalRenderer) {
    this.canvas = canvas;
    this.game = game;
    this.position = position;
    this.mounted = mounted;
    this.additionalRenderer = registeredRenderer(additionalRenderer);
    this.generation = 0;
  }

  async select(kind, retry = false) {
    const requested = rendererKind(kind, this.additionalRenderer);
    if (this.requested === requested && !retry) return;
    const generation = ++this.generation;
    this.requested = requested;
    const renderer = this.additionalRenderer?.kind === requested ? this.additionalRenderer : undefined;
    let create = renderer ? (canvas, game) => renderer.create(canvas, game) : createStandard;
    let message = '';
    let actual = requested;
    const name = renderer?.label ?? RENDERERS.find(([value]) => value === requested)[1];
    if (requested === 'ccpcoj' || requested === 'ccpcoj2') {
      try {
        const { ResolverViewCcpcoj } = await import('../ccpcoj/resolver-view-ccpcoj.js');
        create = (canvas, game) => new ResolverViewCcpcoj(canvas, game, requested === 'ccpcoj2' ? 2 : 1);
      } catch {
        create = null;
      }
    }
    if (generation !== this.generation) return;
    this.unmount();
    this.canvas = replaceCanvas(this.canvas);
    const { operations, index } = this.position();
    const attach = factory => {
      const view = factory(this.canvas, this.game);
      try {
        view.seek(operations, index);
        return view;
      } catch (error) {
        view.dispose();
        throw error;
      }
    };
    try {
      if (!create) throw new Error('滚榜画面不可用');
      this.view = attach(create);
    } catch (error) {
      if (requested === 'standard') throw error;
      this.canvas = replaceCanvas(this.canvas);
      this.view = attach(createStandard);
      actual = 'standard';
      message = name + '加载失败，已切换到标准样式';
    }
    this.canvas.dataset.renderer = actual;
    this.mounted(this.canvas, this.view, message);
  }

  unmount() {
    this.view?.dispose();
    this.view = null;
  }

  dispose() {
    ++this.generation;
    this.requested = null;
    this.unmount();
    this.canvas = replaceCanvas(this.canvas);
    return this.canvas;
  }
}

export function rendererControls(holder, change, follow = '', additionalRenderer) {
  holder.innerHTML = '<label>滚榜样式<select class="select" aria-label="滚榜样式"></select></label>'
    + '<label hidden><input type="checkbox"> 音效</label><span role="status"></span>';
  const style = holder.querySelector('select');
  const sound = holder.querySelector('input');
  const note = holder.querySelector('[role=status]');
  const registered = registeredRenderer(additionalRenderer);
  for (const [kind, label] of RENDERERS) style.add(new Option(label, kind));
  if (registered) style.add(new Option(registered.label, registered.kind));
  let current;
  if (follow) {
    style.add(new Option(follow, ''), 0);
    style.value = '';
  }
  holder.onchange = event => {
    event.stopPropagation();
    if (event.target === style) change(style.value);
    else current?.setSound?.(sound.checked);
  };
  return { style, mounted(canvas, view, message = '') {
    current = view;
    sound.parentElement.hidden = typeof view.setSound !== 'function';
    if (!follow) style.value = rendererKind(canvas.dataset.renderer, registered);
    note.textContent = message;
    if (sound.checked) view.setSound?.(true);
  } };
}
