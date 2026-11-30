import type { ResolverScriptGame } from '../../../../lib/resolver-types';
import type { PlaybackOperation } from '../playback-model.js';
import type { PlaybackScreen, PlaybackState } from './playback-state.js';

type BuiltInRenderer = 'standard' | 'ccpcoj' | 'ccpcoj2';
type CanvasGame = Pick<ResolverScriptGame, 'options' | 'initialState'> & { contest: PlaybackState['contest'] };
type CanvasViewport = { width: number; height: number; resolution?: '1080p' | '1440p' | '2160p' };
type Position = { operations: readonly PlaybackOperation[]; index: number };
interface CanvasView {
    seek(operations: Position['operations'], index?: number): void;
    applyOperation(operation: PlaybackOperation, options?: { instant?: boolean }): void;
    update(dt: number): void;
    render(): void;
    resize(viewport?: CanvasViewport): void;
    dispose(): void;
    ready?(): Promise<void>;
    setSound?(enabled: boolean): void;
    debugState?(): {
        index: number;
        screen: PlaybackScreen;
        phase: PlaybackState['phase'];
        order: string[];
        results: PlaybackState['results'];
        standings: Record<string, PlaybackState['standings'] extends Map<string, infer Standing> ? Standing : never>;
        focus: PlaybackState['focus'];
        lastReveal: PlaybackState['lastReveal'];
        awardPage: PlaybackState['awardPage'];
        podium: PlaybackState['podium'];
        act: number;
        renderer: string;
    };
}

export interface ResolverRenderer<Kind extends string = string> {
    kind: Kind;
    label: string;
    create(canvas: HTMLCanvasElement, game: CanvasGame): CanvasView;
}

export const RENDERERS: readonly (readonly [BuiltInRenderer, string])[];
export function rendererKind<Kind extends string = never>(value?: unknown, additionalRenderer?: ResolverRenderer<Kind>): BuiltInRenderer | Kind;
export function replaceCanvas(canvas: HTMLCanvasElement): HTMLCanvasElement;
export class ResolverStage {
    constructor(canvas: HTMLCanvasElement, game: CanvasGame, position: () => Position,
        mounted: (canvas: HTMLCanvasElement, view: CanvasView, message: string) => void,
        additionalRenderer?: ResolverRenderer);
    readonly canvas: HTMLCanvasElement;
    readonly view: CanvasView | null;
    select(kind?: unknown, retry?: boolean): Promise<void>;
    unmount(): void;
    dispose(): HTMLCanvasElement;
}

export function rendererControls(holder: HTMLElement, change: (style: string) => void, follow?: string, additionalRenderer?: ResolverRenderer): {
    style: HTMLSelectElement;
    mounted(canvas: HTMLCanvasElement, view: CanvasView, message?: string): void;
};
