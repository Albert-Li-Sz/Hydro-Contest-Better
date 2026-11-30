import { ResolverStage, rendererControls } from './render/renderer.js';

export class ResolverAudienceClient {
  constructor(canvas, styleHolder, mounted, report) {
    this.canvas = canvas;
    this.styleHolder = styleHolder;
    this.mounted = mounted;
    this.controls = rendererControls(styleHolder, () => {
      if (this.current) this.selectRenderer(this.current, true).catch(error => report(error.message));
    }, '跟随大屏管理');
  }

  get active() { return Boolean(this.current); }

  desiredRenderer(current) {
    return this.controls.style.value || current.configured || current.game.options?.renderer;
  }

  selectRenderer(current, retry = false) {
    return current.stage.select(this.desiredRenderer(current), retry);
  }

  setCanvas(surface) {
    this.canvas = surface;
    this.mounted(surface);
  }

  release() {
    if (this.current) this.setCanvas(this.current.stage.dispose());
    this.current = null;
    this.styleHolder.hidden = true;
  }

  async apply(data, scale) {
    if (!this.current || this.current.session !== data.session) {
      if (!data.game) throw new Error('观众进度不同步');
      this.release();
      const baseRows = data.game.options?.rowsPerScreen || 12;
      const options = { ...data.game.options, rowsPerScreen: Math.max(4, Math.round(baseRows / scale)) };
      const game = { ...data.game, options };
      const current = { game, session: data.session, baseRows, operations: game.operations.slice(), playback: data.playback, configured: data.renderer };
      current.stage = new ResolverStage(this.canvas, game, () => ({ operations: current.operations, index: current.playback.index }),
        (surface, view, message) => {
          this.setCanvas(surface);
          current.view = view;
          surface.hidden = false;
          view.resize();
          this.controls.mounted(surface, view, message);
        });
      this.current = current;
      this.styleHolder.hidden = false;
      await this.selectRenderer(current);
      return;
    }
    const { current } = this;
    current.configured = data.renderer;
    const previous = current.playback;
    if (data.delta) {
      const { from, operations } = data.delta;
      if (from !== previous.index || data.playback.revision !== previous.revision + 1 || operations.length !== data.playback.index - from) {
        throw new Error('观众进度不同步');
      }
      for (const operation of operations) current.operations.push(operation);
      if (current.view) {
        if (operations.length === 1) current.view.applyOperation(operations[0]);
        else current.view.seek(current.operations, data.playback.index);
      }
    } else if (data.game) {
      current.operations = data.game.operations.slice();
      current.view?.seek(current.operations, data.playback.index);
    }
    current.playback = data.playback;
    await this.selectRenderer(current);
  }

  scale(scale) {
    if (!this.current) return;
    const { game, baseRows, view } = this.current;
    game.options.rowsPerScreen = Math.max(4, Math.round(baseRows / scale));
    view?.resize();
  }

  request(url) {
    if (!this.current) return;
    const { session, playback } = this.current;
    url.searchParams.set('revision', playback.revision);
    url.searchParams.set('session', session);
    url.searchParams.set('index', playback.index);

  }

  render(now, dt) {
    if (!this.current?.view) return;
    const { session, playback, view } = this.current;
    this.canvas.hidden = false;
    view.update(dt);
    view.render(now);
    Object.assign(this.canvas.dataset, { session, revision: String(playback.revision), index: String(playback.index) });
  }
}
