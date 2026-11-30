export interface ScreenState {
    type: string;
    sourceId?: string;
    title?: string;
    item?: {
        type?: string;
        boardId?: string;
        variant?: string;
        text?: string;
        target?: 'start' | 'end' | 'custom';
        targetTime?: number | string | null;
    } | null;
    data?: unknown;
    notice?: string;
    session?: string;
    playback?: { index: number; revision: number };
    renderer?: string;
    game?: unknown;
    delta?: unknown;
}

export interface ScreenAudience {
    readonly active: boolean;
    apply(state: ScreenState, scale: number): Promise<void>;
    request(url: URL): void;
    scale(scale: number): void;
    render(now: number, dt: number): void;
    release(): void;
}

export function hasScreenPresentation(type: string): boolean;
export function screenSourceKey(state: ScreenState): string;

export class ScreenPresentation {
    constructor(audience?: ScreenAudience);
    readonly playingResolver: boolean;
    readonly page: { current: number; total: number } | null;
    setState(state: ScreenState): Promise<void>;
    setScale(scale: number): void;
    resize(width: number, height: number): void;
    request(url: URL): void;
    render(ctx: CanvasRenderingContext2D | null, frame: {
        width: number; height: number; now: number; dt?: number;
        elapsed: number; serverTime: number; paused?: boolean;
    }): boolean;
    step(direction: -1 | 1, elapsed: number): boolean;
    release(): void;
}
