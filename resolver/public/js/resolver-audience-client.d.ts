import type { ScreenAudience, ScreenState } from './render/screen-presentation.js';

export class ResolverAudienceClient implements ScreenAudience {
    constructor(canvas: HTMLCanvasElement, styleHolder: HTMLElement, mounted: (canvas: HTMLCanvasElement) => void, report: (message: string) => void);
    readonly active: boolean;
    apply(state: ScreenState, scale: number): Promise<void>;
    request(url: URL): void;
    scale(scale: number): void;
    render(now: number, dt: number): void;
    release(): void;
}
