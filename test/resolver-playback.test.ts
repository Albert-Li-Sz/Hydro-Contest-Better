import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ResolverScriptEvent, ResolverScriptGame } from '../lib/resolver-types';
import { buildScript, computeCells } from '../resolver/server/lib/steps.js';
import {
    actionIndicesFor, awardStops, confirmPrevious, fastForwardDelayFor, nextAutomaticAction,
    nextAwardStop, operationsFor, startIndexFor, teamJump,
} from '../resolver/public/js/playback-model.js';
import type { PlaybackCell } from '../resolver/public/js/playback-model.js';
import { PlaybackState } from '../resolver/public/js/render/playback-state.js';
import { RENDERERS, rendererControls, rendererKind, ResolverStage } from '../resolver/public/js/render/renderer.js';

const name = '甲队名字很长，包含不会被拆开的字符 👩🏾‍💻 与中文字符，投影时保留完整可读名称';
const teams = [
    { id: 'a', name, displayName: name, organizationName: '北城大学', unrank: false, logo: 'https://invalid.example/logo.png' },
    { id: 'b', name: 'Beta', displayName: 'Beta', organizationName: '南城大学', unrank: false, logo: '' },
    { id: 'c', name: 'Gamma', displayName: 'Gamma', organizationName: '西城大学', unrank: true, logo: '' },
];
const gold = { id: 'medal-gold', awardType: 'medal', citation: '金奖', displayMode: 'detail', teamIds: ['a', 'b'] } as const;
const medal = { ...gold, teamIds: [...gold.teamIds] };
const list = { id: 'service', awardType: 'other', citation: '团队协作奖', displayMode: 'list', teamIds: ['b', 'a'] } as const;
const listAward = { ...list, teamIds: [...list.teamIds] };
const empty: PlaybackCell = { status: 'unattempted', attempts: 0, time: null, pending: 0, penaltyCount: 0, firstToSolve: false };
const pending: PlaybackCell = { ...empty, status: 'pending', attempts: 2, pending: 1, time: 51 };
const solved: PlaybackCell = { ...empty, status: 'solved', attempts: 1, time: 1, timeSeconds: 60, firstToSolve: true };

function fixture(): ResolverScriptGame {
    const problems = Array.from({ length: 26 }, (_, index) => {
        const label = String.fromCharCode(65 + index);
        return { id: label, label, color: '' };
    });
    const cells = (items: Record<number, PlaybackCell>) => problems.map((_, p) => items[p] || empty);
    return {
        contest: {
            contestId: 'final', name: '城市程序设计竞赛', startTime: '', durationMs: 3600000,
            freezeDurationMs: 600000, scoringMode: 'hydro', penaltyMinutes: 20,
            unofficialFirstSolve: true, firstSolveEnabled: true, teams, problems,
            awards: [medal, listAward], submissions: [],
        },
        options: { rowsPerScreen: 4, autoplay: true, autoplaySpeed: 4, showSchool: true },
        initialState: {
            order: ['a', 'b', 'c'], freezeTimeMs: 3000000,
            results: {
                a: cells({ 0: { ...solved, time: 15, timeSeconds: 903 } }),
                b: cells({ 25: pending }),
                c: cells({ 0: pending }),
            },
        },
        script: [
            { type: 'title' }, { type: 'board' }, { type: 'bottom' },
            { type: 'focus', teamId: 'c', row: 2, auto: true },
            { type: 'reveal', teamId: 'c', problemIndex: 0, cell: solved, fromRow: 2, toRow: 0, auto: true },
            { type: 'focus', teamId: 'b', row: 2, auto: false },
            { type: 'reveal', teamId: 'b', problemIndex: 25, cell: { ...solved, time: 2, timeSeconds: 120 }, fromRow: 2, toRow: 1, auto: false },
            { type: 'focus', teamId: 'a', row: 2, auto: false },
            { type: 'honor', teamId: 'a', row: 2, awards: [medal], page: true, firstSolve: false, auto: false },
            { type: 'focus', teamId: 'b', row: 1, auto: false },
            { type: 'honor', teamId: 'b', row: 1, awards: [medal], page: false, firstSolve: false, auto: false },
            { type: 'roll', award: listAward, teamIds: [...list.teamIds], auto: false },
            { type: 'focus', teamId: 'c', row: 0, auto: false },
            { type: 'finale', podium: [{ place: 0, name: '冠军', teamIds: ['b'] }, { place: 1, name: '亚军', teamIds: ['a'] }] },
        ],
        meta: {
            teamCount: 3, problemCount: 26, pendingCount: 2, totalSubmissions: 5, discardedUnjudged: 0,
            scriptLength: 14, boundary: { row: 2, teamId: 'b' },
        },
    };
}

describe('script timeline', () => {
    it('numbers only operations and separates opening, result, award page and return', () => {
        const game = fixture();
        const operations = operationsFor(game);
        expect(operations.map(op => op.type)).toEqual([
            'title', 'board', 'bottom', 'focus', 'problem', 'reveal', 'focus', 'problem', 'reveal', 'focus',
            'honor', 'teamAward', 'return', 'focus', 'honor', 'roll', 'return', 'focus', 'finale',
        ]);
        expect(startIndexFor(game)).toBe(0);
        expect(actionIndicesFor(game.script)).toEqual(operations.map(op => op.position));
        expect(operations[4]).toEqual({ type: 'problem', position: 4, eventIndex: 4, teamId: 'c', problemIndex: 0 });
        expect(operations[5]).toMatchObject({ eventIndex: 4, cell: { status: 'solved' }, fromRow: 2, toRow: 0 });
        expect(operations[10]).toMatchObject({ awards: [{ teamIds: ['a'] }] });
        expect(operations[14]).toMatchObject({ awards: [{ teamIds: ['b'] }] });
        expect(operations[15]).toMatchObject({ teamIds: ['b', 'a'] });
    });

    it('paces automatic playback through the first manual focus and keeps the finale manual', () => {
        const game = fixture();
        const actions = actionIndicesFor(game.script);
        expect(nextAutomaticAction(game, actions, 0)).toBeNull();
        expect(nextAutomaticAction(game, actions, 1)).toBeNull();
        expect(nextAutomaticAction(game, actions, 2)?.index).toBe(3);
        expect(nextAutomaticAction(game, actions, 5)?.index).toBe(6);
        expect(nextAutomaticAction(game, actions, 6)).toBeNull();
        game.script = [{ type: 'board' }, { type: 'focus', teamId: 'a', row: 0, auto: true }, { type: 'finale', podium: [] }];
        expect(nextAutomaticAction(game, actionIndicesFor(game.script), 1)).toBeNull();
        const delay = (autoplaySpeed: number) => fastForwardDelayFor({ ...game, options: { autoplaySpeed } }, 0, 1);
        expect(delay(1)).toBeGreaterThan(delay(4));
        expect(delay(4)).toBeGreaterThan(delay(8));
        const slowList = fixture();
        const roll = slowList.script.find(event => event.type === 'roll')!;
        roll.teamIds = Array.from({ length: 15 }, () => 'b');
        expect(fastForwardDelayFor(slowList, 15, 16)).toBe(2 * 5600 + 2000);
        expect(confirmPrevious(100, 1600)).toBe(true);
        expect(confirmPrevious(100, 1601)).toBe(false);
    });

    it('stops before the first focus for a team jump or the bottom of an award zone', () => {
        const game = fixture();
        const rows = Array.from({ length: 24 }, (_, index): ResolverScriptEvent => ({
            type: 'focus', teamId: 't' + (23 - index), row: 23 - index, auto: false,
        }));
        game.script = [{ type: 'board' }, { type: 'bottom' }, ...rows, { type: 'finale', podium: [] }];
        game.contest.awards = [
            { ...medal, teamIds: ['t2', 't3'] },
            { ...medal, id: 'medal-bronze', teamIds: ['t8', 't9'] },
            { ...listAward, teamIds: ['t15'] },
            { ...listAward, id: 'first-to-solve-A', awardType: 'first-to-solve', teamIds: ['t12'] },
        ];
        const actions = actionIndicesFor(game.script);
        const at = (row: number) => 2 + 23 - row;
        expect(awardStops(game)).toEqual([at(9) - 1, at(3) - 1]);
        expect(nextAwardStop(game, actions, at(14))).toBe(at(9) - 1);
        expect(nextAwardStop(game, actions, at(9) - 1)).toBe(at(3) - 1);
        expect(teamJump(game, actions, at(18), 10)).toBe(at(8) - 1);
        expect(teamJump(game, actions, at(8), -10)).toBe(at(18) - 1);
        expect(teamJump(game, actions, at(3), 10)).toBe(at(0) - 1);
        expect(teamJump(game, actions, at(20), -10)).toBeNull();
    });
});

describe('shared playback state', () => {
    it('matches a first-phase engine result with tied official ranks and a starred team', () => {
        const game = fixture();
        game.contest.submissions = [
            { id: 'a1', teamId: 'a', problemId: 'A', contestTime: 3060000, status: 'solved', penalty: false },
            { id: 'b1', teamId: 'b', problemId: 'A', contestTime: 3060000, status: 'solved', penalty: false },
            { id: 'c1', teamId: 'c', problemId: 'B', contestTime: 3120000, status: 'failed', penalty: true },
        ];
        const normalized = computeCells(game.contest).contest;
        const built = buildScript(normalized, { startScreen: 'scoreboard', showAwards: true });
        game.script = built.events;
        const { results, order, freezeTimeMs } = built.frozenView;
        game.initialState = { results, order, freezeTimeMs };
        const state = new PlaybackState(game);
        state.seek(operationsFor(game));
        expect(state.order).toEqual(built.finalOrder);
        expect(state.results).toEqual(built.finalView.results);
        expect([...state.standings.values()].sort((a, b) => state.order.indexOf(a.teamId) - state.order.indexOf(b.teamId)))
            .toEqual(built.finalView.standings);
        expect(state.standings.get('a')?.rank).toBe(1);
        expect(state.standings.get('b')?.rank).toBe(1);
        expect(state.standings.get('c')).toMatchObject({ unrank: true, rank: 0 });
    });

    it('recreates the same scene from every prefix and restores concealed cells and awards on rewind', () => {
        const game = fixture();
        const operations = operationsFor(game);
        const advance = new PlaybackState(game, { reducedMotion: true });
        const seek = new PlaybackState(game);
        for (const operation of operations) {
            advance.applyOperation(operation);
            seek.seek(operations.slice(0, operation.position + 1));
            for (const key of ['index', 'screen', 'phase', 'focus', 'order', 'standings', 'results', 'viewport', 'lastReveal',
                'rankChange', 'publishedAwards', 'publishedLists', 'awardPage', 'podium'] as const) {
                expect(advance[key]).toEqual(seek[key]);
            }
        }
        seek.seek(operations, 4);
        expect(seek.results.c[0]).toMatchObject({ status: 'pending', pending: 1 });
        expect(seek.focus).toEqual({ teamId: 'c', problemIndex: 0 });
        expect(seek.publishedAwards.size).toBe(0);
        expect(seek.podium).toEqual([]);
        expect(() => seek.applyOperation(operations[6])).toThrow('滚榜进度不连续');
        expect(() => seek.seek(operations, operations.length)).toThrow('无效的滚榜位置');
        seek.seek(operations, 11);
        expect(seek.awardPage).toMatchObject({ type: 'team', teamId: 'a' });
        seek.applyOperation(operations[12]);
        expect(seek).toMatchObject({ screen: 'board', focus: { teamId: 'a' }, awardPage: null });
        seek.seek(operations, 15);
        expect(seek.awardPage).toMatchObject({ type: 'list', teamIds: ['b', 'a'] });
    });

    it('retargets an already moving row and viewport from the visible positions', () => {
        const game = fixture();
        const operations = operationsFor(game);
        const state = new PlaybackState(game, { rows: 2 });
        state.seek(operations, 4);
        state.applyOperation(operations[5]);
        expect(state.placeOf('c')).toBe(2);
        expect(state.results.c[0].status).toBe('solved');
        expect(state.revealPhase).toBe('result');
        state.update(400);
        const b = state.placeOf('b')!;
        const scroll = state.scrollPosition;
        expect(b).toBeGreaterThan(1);
        expect(b).toBeLessThan(2);
        expect(state.revealPhase).toBe('rising');
        for (const operation of operations.slice(6, 9)) state.applyOperation(operation);
        expect(state.placeOf('b')).toBe(b);
        expect(state.scrollPosition).toBe(scroll);
        state.update(30);
        expect(state.placeOf('b')).toBeLessThan(b);
        state.update(1800);
        expect(state.order).toEqual(['c', 'b', 'a']);
        expect(state.placeOf('b')).toBe(1);
        expect(state.animating).toBe(false);
    });
});

type DrawnText = { label: string; x: number; y: number; font: string; align: CanvasTextAlign; width: number };
class CanvasProbe {
    width = 1920;
    height = 1080;
    dataset: Record<string, string> = { logicalWidth: '1920', resolution: '1080p' };
    attributes = new Map<string, string>();
    drawn: DrawnText[] = [];
    images: string[] = [];
    context: { font: string; textAlign: CanvasTextAlign; measureText(label: string): { width: number } } = new Proxy({
        font: '',
        textAlign: 'left' as CanvasTextAlign,
        globalAlpha: 1,
        measureText: (label: string) => ({ width: Array.from(label).length * (Number(this.context.font.match(/([\d.]+)px/)?.[1]) || 10) * .67 }),
        fillText: (label: string, x: number, y: number, maxWidth = Infinity) => this.drawn.push({
            label, x, y, font: this.context.font, align: this.context.textAlign,
            width: Math.min(maxWidth, this.context.measureText(label).width),
        }),
        drawImage: (img: { src: string }) => this.images.push(img.src),
        createLinearGradient: () => ({ addColorStop() {} }),
    }, {
        get: (target, key) => key in target ? Reflect.get(target, key) : () => {},
    });

    getContext() { return this.context; }
    getAttribute(name: string) { return this.attributes.get(name) ?? null; }
    setAttribute(name: string, value: string) { this.attributes.set(name, value); }
    removeAttribute(name: string) { this.attributes.delete(name); }
    cloneNode() {
        const next = new CanvasProbe();
        next.dataset = { ...this.dataset };
        next.attributes = new Map(this.attributes);
        return next;
    }
    replaceWith() {}
    asCanvas() { return this as unknown as HTMLCanvasElement; }
}

class ImageProbe {
    complete = true;
    naturalWidth = 0;
    naturalHeight = 0;
    private source = '';

    set src(value: string) {
        this.source = value;
        this.naturalWidth = this.naturalHeight = value.split(/[?#]/, 1)[0].endsWith('.svg') ? 96 : 0;
    }

    get src() { return this.source; }
}

class FontProbe {
    constructor(public family: string, public source: string, public descriptors: { featureSettings?: string }) {}
    async load() { return this; }
}

class OptionProbe {
    constructor(public text: string, public value: string) {}
}

function controlsProbe() {
    const options: OptionProbe[] = [];
    const elements = {
        select: {
            value: '',
            add(option: OptionProbe, index = options.length) { options.splice(index, 0, option); },
        },
        input: { checked: false, parentElement: { hidden: true } },
        '[role=status]': { textContent: '' },
    };
    const holder = { querySelector: (selector: keyof typeof elements) => elements[selector] } as unknown as HTMLElement;
    return { holder, options, note: elements['[role=status]'] };
}

afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
});

describe('isolated canvas mounts', () => {
    it('renders and lists only the three built-in styles when used on its own', async () => {
        vi.stubGlobal('Image', ImageProbe);
        vi.stubGlobal('Option', OptionProbe);
        const game = fixture();
        const operations = operationsFor(game);
        const index = 8;
        const { holder, options } = controlsProbe();
        const controls = rendererControls(holder, vi.fn());
        const stage = new ResolverStage(new CanvasProbe().asCanvas(), game, () => ({ operations, index }), controls.mounted);
        expect(RENDERERS).toEqual([['standard', '标准样式'], ['ccpcoj', 'CCPCOJ 一代'], ['ccpcoj2', 'CCPCOJ 二代']]);
        expect(options.map(({ value, text }) => [value, text])).toEqual(RENDERERS);
        expect(rendererKind()).toBe('standard');
        expect(rendererKind('3d')).toBe('ccpcoj2');
        for (const [style] of RENDERERS) {
            await stage.select(style);
            const view = stage.view!;
            await view.ready?.();
            view.update(16);
            view.render();
            expect(stage.canvas.dataset.renderer).toBe(style);
            expect(controls.style.value).toBe(style);
            expect(stage.canvas.dataset.reveal).toBe('result');
            expect(view.debugState?.()).toMatchObject({ index, screen: 'board', order: ['c', 'b', 'a'], standings: { b: { rank: 1 } } });
            expect(stage.canvas.getAttribute('aria-description')).toContain('Z · 通过');
        }
        expect(rendererKind('2d')).toBe('standard');
        await stage.select('2d');
        expect(stage.canvas.dataset.renderer).toBe('standard');
        expect(controls.style.value).toBe('standard');
        expect(stage.view!.debugState?.().index).toBe(index);
        stage.dispose();
    });

    it('keeps official ranks, solved counts and long penalties inside their columns on dense boards', async () => {
        vi.stubGlobal('Image', ImageProbe);
        const game = fixture();
        const samples = [
            { rank: 10, minutes: 273, seconds: 7 },
            { rank: 100, minutes: 1234, seconds: 8 },
            { rank: 1000, minutes: 123456, seconds: 59 },
        ];
        game.contest.teams = Array.from({ length: 1001 }, (_, index) => ({
            ...teams[0], id: 'team-' + (index + 1), unrank: index === 1000,
        }));
        const order = game.contest.teams.map(team => team.id);
        const otherSolved = Array.from({ length: 25 }, () => ({ ...solved, time: 0, timeSeconds: 0, firstToSolve: false }));
        const results = Object.fromEntries(order.map((id, index) => {
            const rank = index + 1;
            const sample = samples.find(item => rank <= item.rank) ?? samples[2];
            const minutes = sample.minutes + rank - sample.rank;
            const penaltyCount = Math.floor(minutes / 20);
            const time = minutes % 20;
            return [id, [...otherSolved, { ...solved, attempts: penaltyCount + 1, penaltyCount, time, timeSeconds: time * 60 + sample.seconds }]];
        }));
        game.initialState = { ...game.initialState, order, results };
        game.script = samples.map(({ rank }) => ({ type: 'focus', teamId: order[rank - 1], row: rank - 1, auto: false }));
        const operations = operationsFor(game);
        const stage = new ResolverStage(new CanvasProbe().asCanvas(), game, () => ({ operations, index: 0 }), () => {});
        await stage.select('standard');
        const view = stage.view!;
        const canvas = stage.canvas as unknown as CanvasProbe;
        for (const [width, height] of [[1920, 1080], [1080, 1920], [600, 1920]]) {
            view.resize({ width, height, resolution: '1080p' });
            for (const [index, sample] of samples.entries()) {
                canvas.drawn.length = 0;
                view.seek(operations, index);
                view.render();
                const column = (label: string) => canvas.drawn.find(entry => entry.label === label)!.x;
                const rank = canvas.drawn.find(entry => entry.x === column('排名') && entry.label === String(sample.rank))!;
                const penalty = sample.minutes + ':' + String(sample.seconds).padStart(2, '0');
                const count = canvas.drawn.find(entry => entry.x === column('过题') && entry.y === rank.y && entry.label === '26')!;
                const time = canvas.drawn.find(entry => entry.x === column('罚时') && entry.y === rank.y && entry.label === penalty)!;
                for (const number of [rank, count, time]) {
                    expect(number.align).toBe('right');
                    expect(number.font).toContain('Resolver Inter Figures');
                }
                expect(rank.x - rank.width).toBeGreaterThan(57);
                expect(rank.x).toBeLessThan(column('队伍'));
                expect(count.x - count.width).toBeGreaterThan(column('队伍'));
                expect(time.x - time.width).toBeGreaterThan(count.x);
                expect(new Set(canvas.drawn.filter(entry => /^[A-Z]$/.test(entry.label)).map(entry => entry.label)))
                    .toEqual(new Set(game.contest.problems.map(problem => problem.label)));
                if (sample.rank === 1000) {
                    expect(canvas.drawn).toEqual(expect.arrayContaining([expect.objectContaining({ label: '★', x: rank.x, align: 'right' })]));
                }
            }
        }
        stage.dispose();
    });

    it('uses the same optional descriptor for the selector and stage', async () => {
        vi.stubGlobal('Option', OptionProbe);
        const game = fixture();
        const operations = operationsFor(game);
        const create = vi.fn(() => ({ seek: vi.fn(), dispose: vi.fn(), applyOperation: vi.fn(), update: vi.fn(), render: vi.fn(), resize: vi.fn() }));
        const additionalRenderer = { kind: 'custom', label: '附加样式 <测试>', create };
        const { holder, options, note } = controlsProbe();
        const change = vi.fn();
        const controls = rendererControls(holder, change, '', additionalRenderer);
        const stage = new ResolverStage(new CanvasProbe().asCanvas(), game, () => ({ operations, index: 11 }), controls.mounted, additionalRenderer);
        expect(options.map(({ value, text }) => [value, text])).toEqual([...RENDERERS, ['custom', '附加样式 <测试>']]);
        expect(rendererKind('custom')).toBe('standard');
        expect(rendererKind('custom', additionalRenderer)).toBe('custom');
        controls.style.value = 'custom';
        holder.onchange?.({ target: controls.style, stopPropagation() {} } as unknown as Event);
        expect(change).toHaveBeenCalledWith('custom');
        await stage.select('custom');
        expect(create).toHaveBeenCalledWith(stage.canvas, game);
        const view = create.mock.results[0].value;
        expect(view.seek).toHaveBeenCalledWith(operations, 11);
        expect(stage.canvas.dataset.renderer).toBe('custom');
        expect(controls.style.value).toBe('custom');

        create.mockImplementationOnce(() => { throw new Error('画面不可用'); });
        await stage.select('custom', true);
        expect(view.dispose).toHaveBeenCalledOnce();
        expect(stage.canvas.dataset.renderer).toBe('standard');
        expect(controls.style.value).toBe('standard');
        expect(note.textContent).toBe('附加样式 <测试>加载失败，已切换到标准样式');
        expect(stage.view!.debugState?.().index).toBe(11);
        stage.dispose();
    });

    it('requests fonts and default marks from the stable asset directory under a versioned module URL', async ({ onTestFinished }) => {
        const published = 'https://resolver.example.test/hydro-resolver/0.9.0/js/render/fonts.js';
        const assets = 'https://resolver.example.test/hydro-resolver/assets/';
        const source = readFileSync(new URL('../resolver/public/js/render/fonts.js', import.meta.url), 'utf8');
        const servedModule = 'data:text/javascript,' + encodeURIComponent(source.replaceAll('import.meta.url', JSON.stringify(published)));
        vi.resetModules();
        vi.doMock('../resolver/public/js/render/fonts.js', () => import(/* @vite-ignore */ servedModule));
        onTestFinished(() => {
            vi.doUnmock('../resolver/public/js/render/fonts.js');
            vi.resetModules();
        });
        vi.stubGlobal('Image', ImageProbe);
        const fonts: FontProbe[] = [];
        vi.stubGlobal('document', { fonts: { add: (font: FontProbe) => fonts.push(font) } });
        vi.stubGlobal('FontFace', FontProbe);
        const { ResolverStage: PublishedStage } = await import('../resolver/public/js/render/renderer.js');
        const game = fixture();
        const operations = operationsFor(game);
        const stage = new PublishedStage(new CanvasProbe().asCanvas(), game, () => ({ operations, index: 0 }), () => {});
        for (const [kind] of RENDERERS) {
            await stage.select(kind);
            const view = stage.view!;
            await view.ready?.();
            view.render();
            const canvas = stage.canvas as unknown as CanvasProbe;
            expect(canvas.drawn.some(({ font }) => font.includes('Resolver Inter'))).toBe(true);
            if (kind === 'standard') {
                expect(canvas.images).toContain(assets + 'img/resolver-contest.svg');
                view.seek(operations, 7);
                view.render();
                expect(canvas.images).toContain(assets + 'img/resolver-school.svg');
            }
        }
        expect(fonts.map(({ source }) => source)).toEqual([
            `url("${assets}font/InterVariable.woff2")`,
            `url("${assets}font/InterVariable.woff2")`,
            `url("${assets}font/NotoSansSC-VF.ttf")`,
        ]);
        stage.dispose();
    });

    it('loads default assets, fits 26 labels and preserves the focused problem and name on a vertical canvas', async () => {
        const base = new URL('../resolver/public/assets/', import.meta.url);
        expect(readFileSync(new URL('font/InterVariable.woff2', base)).subarray(0, 4).toString()).toBe('wOF2');
        expect(readFileSync(new URL('font/Inter-OFL.txt', base), 'utf8')).toContain('SIL OPEN FONT LICENSE');
        for (const file of ['img/resolver-school.svg', 'img/resolver-contest.svg']) {
            expect(readFileSync(new URL(file, base), 'utf8')).toMatch(/<svg/);
        }
        vi.stubGlobal('Image', ImageProbe);
        const fonts: FontProbe[] = [];
        vi.stubGlobal('document', { fonts: { add: (font: FontProbe) => fonts.push(font) } });
        vi.stubGlobal('FontFace', FontProbe);
        const game = fixture();
        (game.initialState.results as Record<string, PlaybackCell[]>).a[2] = { ...empty, status: 'failed', attempts: 1, time: 32 };
        const operations = operationsFor(game);
        const stage = new ResolverStage(new CanvasProbe().asCanvas(), game, () => ({ operations, index: 0 }), () => {});
        await stage.select('standard');
        const view = stage.view!;
        await view.ready?.();
        expect(fonts.map(font => font.family)).toEqual(['Resolver Inter', 'Resolver Inter Figures', 'Resolver Noto Sans SC']);
        expect(fonts[1].descriptors.featureSettings).toBe('"tnum" 1');
        expect(fonts[2].source).toContain('NotoSansSC-VF.ttf');
        const canvas = stage.canvas as unknown as CanvasProbe;
        view.render();
        expect(canvas.drawn.some(({ label }) => label === '城市程序设计竞赛')).toBe(true);
        expect(canvas.images.some(src => src.endsWith('resolver-contest.svg'))).toBe(true);
        view.seek(operations, 7);
        for (const resolution of ['1080p', '2160p'] as const) {
            canvas.drawn.length = 0;
            view.resize({ width: 1920, height: 1080, resolution });
            view.render();
            expect(canvas.height).toBe(resolution === '1080p' ? 1080 : 2160);
            expect(canvas.width).toBe(resolution === '1080p' ? 1920 : 3840);
            expect(canvas.drawn.filter(({ label }) => /^[A-Z]$/.test(label))).toHaveLength(26);
            expect(canvas.drawn.some(({ label, font }) => label === '1' && font.includes('Inter Figures'))).toBe(true);
            expect(canvas.drawn.map(({ label }) => label)).toEqual(expect.arrayContaining(['✓', '×', '?', '首', '★']));
        }
        expect(canvas.images.some(src => src.endsWith('resolver-school.svg'))).toBe(true);
        canvas.drawn.length = 0;
        view.resize({ width: 1080, height: 1920, resolution: '1080p' });
        view.render();
        expect(canvas.width).toBe(608);
        expect(canvas.drawn.some(({ label }) => label === 'Z · 待揭晓')).toBe(true);
        expect(canvas.drawn.some(({ label }) => label.endsWith('…') && label.startsWith('甲队'))).toBe(true);
        view.seek(operations, 11);
        view.render();
        expect(canvas.getAttribute('aria-description')).toContain(name);
        view.seek(operations);
        view.render();
        expect(canvas.getAttribute('aria-description')).toContain('滚榜结束');
        expect(canvas.getAttribute('aria-description')).toContain('冠军 · Beta');
        stage.dispose();
    });

    it('pages a released list in script order and mounts the complete empty script without images', async () => {
        const game = fixture();
        const list = game.script.find(event => event.type === 'roll')!;
        list.teamIds = [...Array.from({ length: 18 }, () => 'b'), 'a'];
        const operations = operationsFor(game);
        const stage = new ResolverStage(new CanvasProbe().asCanvas(), game, () => ({ operations, index: 15 }), () => {});
        await stage.select('standard');
        stage.view!.render();
        expect(stage.canvas.getAttribute('aria-description')).toContain('1 / 2');
        expect(stage.canvas.getAttribute('aria-description')).not.toContain(name);
        stage.view!.update(5600);
        stage.view!.render();
        expect(stage.canvas.getAttribute('aria-description')).toContain(name);
        expect(stage.canvas.getAttribute('aria-description')).toContain('2 / 2');
        stage.dispose();

        game.contest.teams = [];
        game.contest.problems = [];
        game.initialState = { results: {}, order: [], freezeTimeMs: 0 };
        game.script = [{ type: 'board' }, { type: 'finale', podium: [] }];
        const emptyOperations = operationsFor(game);
        const emptyStage = new ResolverStage(new CanvasProbe().asCanvas(), game, () => ({ operations: emptyOperations, index: 0 }), () => {});
        await emptyStage.select('standard');
        emptyStage.view!.render();
        expect(emptyStage.view!.debugState?.()).toMatchObject({ index: 0, order: [], screen: 'board' });
        emptyStage.view!.applyOperation(emptyOperations[1]);
        emptyStage.view!.render();
        expect(emptyStage.canvas.getAttribute('aria-description')).toBe('滚榜结束');
        emptyStage.dispose();
    });
});

const photoA = '/photo/a.svg?grant=one#team';
const photoB = '/photo/b.svg';
const contestLogo = '/marks/contest.svg';
const photoOrigin = 'https://resolver.example.test';

function awardPhotoFixture(otherPhoto = photoB, firstPhoto = photoA) {
    const game = fixture();
    game.contest.logo = contestLogo;
    game.contest.teams = game.contest.teams.map(team => ({
        ...team, logo: '', photo: team.id === 'a' ? firstPhoto : team.id === 'b' ? otherPhoto : undefined,
    }));
    game.script = [
        { type: 'board' },
        { type: 'honor', teamId: 'a', row: 0, awards: [medal], page: true, firstSolve: false, auto: false },
        { type: 'honor', teamId: 'b', row: 1, awards: [medal], page: true, firstSolve: false, auto: false },
    ];
    const operations = operationsFor(game);
    const pageA = operations.findIndex(op => op.type === 'teamAward' && op.teamId === 'a');
    const pageB = operations.findIndex(op => op.type === 'teamAward' && op.teamId === 'b');
    return { game, operations, pageA, pageB };
}

describe('live award photos', () => {
    it.each(RENDERERS.map(([style]) => style))('rechecks only the drawn local award photo and replaces it on 404 in %s', async (style) => {
        vi.useFakeTimers();
        vi.stubGlobal('Image', ImageProbe);
        vi.stubGlobal('location', new URL(photoOrigin + '/contest/screen'));
        const fetch = vi.fn()
            .mockRejectedValueOnce(new TypeError('网络中断'))
            .mockResolvedValueOnce({ status: 503 })
            .mockResolvedValueOnce({ status: 200 })
            .mockResolvedValueOnce({ status: 404 })
            .mockResolvedValue({ status: 200 });
        vi.stubGlobal('fetch', fetch);
        const { game, operations, pageA, pageB } = awardPhotoFixture();
        const stage = new ResolverStage(new CanvasProbe().asCanvas(), game, () => ({ operations, index: 0 }), () => {});
        await stage.select(style);
        const view = stage.view!;
        const canvas = stage.canvas as unknown as CanvasProbe;
        view.render();
        expect(fetch).not.toHaveBeenCalled();
        expect(canvas.images).not.toContain(photoA);
        view.seek(operations, pageA);
        expect(fetch).not.toHaveBeenCalled();
        view.render();
        expect(canvas.images).toContain(photoA);
        expect(fetch).toHaveBeenCalledExactlyOnceWith(photoOrigin + '/photo/a.svg?grant=one&check=1', expect.objectContaining({
            cache: 'no-store', redirect: 'error', signal: expect.any(AbortSignal),
        }));

        const viewport = { width: 1920, height: 1080, resolution: '1080p' } as const;
        for (const requests of [2, 3]) {
            await vi.advanceTimersByTimeAsync(2000);
            expect(fetch).toHaveBeenCalledTimes(requests);
            canvas.images.length = 0;
            view.resize(viewport);
            view.render();
            expect(canvas.images).toContain(photoA);
        }
        canvas.images.length = 0;
        await vi.advanceTimersByTimeAsync(2000);
        view.render();
        expect(fetch).toHaveBeenCalledTimes(4);
        expect(canvas.images).toContain(contestLogo);
        expect(canvas.images).not.toContain(photoA);
        await vi.advanceTimersByTimeAsync(6000);
        expect(fetch).toHaveBeenCalledTimes(4);

        view.seek(operations, pageB);
        view.render();
        expect(canvas.images).toContain(photoB);
        expect(fetch).toHaveBeenLastCalledWith(photoOrigin + photoB + '?check=1', expect.anything());
        stage.dispose();
    });

    it('leaves unreadable and external photos out of the local checks', async () => {
        vi.stubGlobal('Image', ImageProbe);
        vi.stubGlobal('location', new URL(photoOrigin));
        const fetch = vi.fn();
        vi.stubGlobal('fetch', fetch);
        const external = 'https://media.example.test/team.svg';
        const unreadable = '/photo/unreadable.png';
        const { game, operations, pageA, pageB } = awardPhotoFixture(external, unreadable);
        const stage = new ResolverStage(new CanvasProbe().asCanvas(), game, () => ({ operations, index: pageA }), () => {});
        await stage.select('standard');
        const view = stage.view!;
        const canvas = stage.canvas as unknown as CanvasProbe;
        view.render();
        expect(canvas.images).toContain(contestLogo);
        expect(canvas.images).not.toContain(unreadable);
        view.seek(operations, pageB);
        view.render();
        expect(canvas.images).toContain(external);
        expect(fetch).not.toHaveBeenCalled();
        stage.dispose();
    });

    it('aborts obsolete checks and ignores late replies across playback, replacement and disposal', async () => {
        vi.useFakeTimers();
        vi.stubGlobal('Image', ImageProbe);
        vi.stubGlobal('location', new URL(photoOrigin));
        const replies: { signal: AbortSignal; respond(status: number): void }[] = [];
        const fetch = vi.fn((_url: string, { signal }: { signal: AbortSignal }) => new Promise(resolve => {
            replies.push({ signal, respond: status => resolve({ status }) });
        }));
        vi.stubGlobal('fetch', fetch);
        const { game, operations, pageA } = awardPhotoFixture();
        const stage = new ResolverStage(new CanvasProbe().asCanvas(), game, () => ({ operations, index: pageA }), () => {});
        await stage.select('standard');
        const original = stage.view!;
        const originalCanvas = stage.canvas as unknown as CanvasProbe;
        await original.ready?.();
        original.render();
        original.applyOperation(operations[pageA + 1], { instant: true });
        original.render();
        expect(replies[0].signal.aborted).toBe(true);
        original.seek(operations, pageA);
        original.render();
        replies[0].respond(404);
        await vi.advanceTimersByTimeAsync(0);
        originalCanvas.images.length = 0;
        original.resize();
        original.render();
        expect(originalCanvas.images).toContain(photoA);

        await stage.select('ccpcoj2');
        expect(replies[1].signal.aborted).toBe(true);
        const replacement = stage.view!;
        const replacementCanvas = stage.canvas as unknown as CanvasProbe;
        await replacement.ready?.();
        replacement.render();
        replies[1].respond(404);
        await vi.advanceTimersByTimeAsync(0);
        replacementCanvas.images.length = 0;
        replacement.resize();
        replacement.render();
        expect(replacementCanvas.images).toContain(photoA);

        replacement.resize();
        stage.dispose();
        expect(replies[2].signal.aborted).toBe(true);
        replies[2].respond(404);
        await vi.advanceTimersByTimeAsync(8000);
        replacementCanvas.images.length = 0;
        replacement.render();
        expect(replacementCanvas.images).toEqual([]);
        expect(fetch).toHaveBeenCalledTimes(3);
    });
});
