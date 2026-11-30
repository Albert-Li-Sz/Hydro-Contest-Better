import { afterEach, describe, expect, it, vi } from 'vitest';
import type { BoardData } from '../lib/board';
import { hideProblemLabels } from '../lib/ccpc-board';
import type { ResolverScriptGame } from '../lib/resolver-types';
import { defaultScreenConfig, presentationItem, screenData, screenProblemColors, screenProjection, type ScreenType } from '../lib/screens-data';
import { publicInitialState, publicOperationsFor } from '../resolver/public/js/playback-model.js';
import { ScreenPresentation, hasScreenPresentation, type ScreenState } from '../resolver/public/js/render/screen-presentation.js';
import { ResolverAudienceClient } from '../resolver/public/js/resolver-audience-client.js';

// The unrelated problem-list projection uses these helpers from a module whose contest routing is isolated.
vi.mock('../lib/ccs/source', () => ({ timeLimitMs: vi.fn(), memoryLimitMb: vi.fn() }));

const start = Date.UTC(2026, 10, 30, 3);
const end = start + 600000;
const liveTime = start + 530000;
const config = defaultScreenConfig();
const rules = {
    locked: false, firstSolve: true, unofficialFirstSolve: false, logoNames: { 北城大学: 'abcd12345678' },
};

function fixture(): BoardData {
    return {
        contest: {
            contest_name: '校际程序设计竞赛', start_time: start / 1000, end_time: end / 1000, frozen_time: 120, problem_quantity: 3,
            problem_id: ['A', '隐藏题B', 'C'],
            balloon_color: [
                { background_color: '#fff3a0', hydro_unset: false, name: '浅黄' },
                { background_color: '#135abc', hydro_unset: false, name: '隐藏颜色' },
                { background_color: '#e2e8f0', hydro_unset: true },
            ],
        },
        teams: [
            { team_id: '1', name: 'Zulu', organization: '北城大学', group: [], members: ['Private Player'] },
            { team_id: '2', name: 'Alpha', organization: '南城大学', group: [] },
            { team_id: '3', name: 'Alpha', organization: '北城大学', group: ['unofficial'] },
            { team_id: '4', name: 'Delta', organization: '海滨学院', group: [] },
            { team_id: '5', name: 'Echo', organization: '山城大学', group: [] },
        ],
        submissions: [
            { submission_id: 'early-star', team_id: '3', problem_id: 0, timestamp: 30000, status: 'CORRECT' },
            { submission_id: 'tie-b', team_id: '1', problem_id: 0, timestamp: 120000, status: 'CORRECT' },
            { submission_id: 'tie-a', team_id: '2', problem_id: 0, timestamp: 120000, status: 'CORRECT' },
            { submission_id: 'recent-fail', team_id: '1', problem_id: 2, timestamp: 460000, status: 'WRONG_ANSWER' },
            { submission_id: 'unknown-b', team_id: '4', problem_id: 1, timestamp: 475000, status: 'RUNNING' },
            { submission_id: 'frozen-c', team_id: '5', problem_id: 2, timestamp: 500000, status: 'CORRECT', score: 999999 },
            { submission_id: 'frozen-b', team_id: '2', problem_id: 1, timestamp: 510000, status: 'CORRECT' },
        ],
    };
}

function program(type: ScreenType, variant = '', board = fixture(), locked = false, boardId = 'all'): ScreenState {
    const item = { ...config.items[type], variant, boardId, text: '欢迎参加比赛\n遵守赛场秩序' };
    const data = type === 'problem-colors' ? screenProblemColors(board)
        : screenProjection(type, item, screenData(board, null, { ...rules, locked }));
    return { type, item: presentationItem(type, item, board), data };
}

class CanvasProbe {
    width = 1280;
    height = 720;
    hidden = false;
    dataset: Record<string, string> = { resolution: '1080p' };
    attributes = new Map<string, string>();
    drawn: { text: string; x: number; y: number; font: string; color: string; alpha: number }[] = [];
    arcs: number[][] = [];
    images: string[] = [];
    lastTransform: number[] = [];

    ctx = new Proxy({
        canvas: this, font: '', globalAlpha: 1, fillStyle: '',
        measureText: (text: string) => {
            const size = Number(this.ctx.font.match(/([\d.]+)px/)?.[1]) || 10;
            return { width: [...text].reduce((w, ch) => w + (ch.codePointAt(0)! > 255 ? size : size * .6), 0) };
        },
        fillText: (text: string, x: number, y: number) => {
            this.drawn.push({ text, x, y, font: this.ctx.font, color: String(this.ctx.fillStyle), alpha: this.ctx.globalAlpha });
        },
        arc: (...args: number[]) => this.arcs.push(args),
        drawImage: (image: { src: string }) => this.images.push(image.src),
        setTransform: (...args: number[]) => { this.lastTransform = args; },
        save() {},
        restore: () => { this.ctx.globalAlpha = 1; },
        createLinearGradient: () => ({ addColorStop() {} }),
    } as unknown as CanvasRenderingContext2D, {
        get: (target, key) => key in target ? Reflect.get(target, key) : () => {},
    });

    get texts() { return this.drawn.map(({ text }) => text); }
    getContext() { return this.ctx; }
    getAttribute(key: string) { return this.attributes.get(key) ?? null; }
    setAttribute(key: string, value: string) { this.attributes.set(key, value); }
    removeAttribute(key: string) { this.attributes.delete(key); }
    cloneNode() {
        const next = new CanvasProbe();
        next.dataset = { ...this.dataset };
        next.attributes = new Map(this.attributes);
        return next;
    }
    replaceWith() {}
    asCanvas() { return this as unknown as HTMLCanvasElement; }
}

function draw(screen: ScreenPresentation, canvas: CanvasProbe, elapsed = 0, serverTime = liveTime, width = 1280, height = 720, paused = false) {
    canvas.drawn = [];
    canvas.arcs = [];
    canvas.images = [];
    screen.render(canvas.ctx, { width, height, now: elapsed, elapsed, serverTime, paused });
    return canvas.texts;
}

afterEach(() => vi.unstubAllGlobals());

describe('screen layouts', () => {
    it.each([
        ['scoreboard', '', '实时榜单', '名次'],
        ['leaders', '', '领先队伍榜', '罚时'],
        ['first-solves', '', '首解列表', '用时'],
        ['tiles', 'standings', '方块榜', '通过'],
        ['tiles', 'rank', '方块榜', '通过 2 题'],
        ['tiles', 'list', '方块榜', 'Alpha'],
        ['queue', 'queue', '判题队列', '状态'],
        ['queue', 'teams', '判题队列', '00:08:30'],
        ['clock', '', '比赛时钟', '00:08:50'],
        ['countdown', 'digital', '倒计时', '00:01:10'],
        ['countdown', 'polar', '倒计时', '00:01:10'],
        ['message', '', '文字公告', '欢迎参加比赛'],
        ['problem-stats', 'chart', '题目通过统计', '待公开'],
        ['problem-stats', 'summary', '题目通过统计', '待公开'],
        ['logo-wall', 'wall', '学校标志墙', '北城大学'],
        ['logo-wall', 'fade', '学校标志墙', '北城大学'],
        ['logo-wall', 'slide', '学校标志墙', '北城大学'],
        ['problem-colors', '', '题目与气球颜色', '浅黄'],
    ] as const)('draws %s %s in both orientations and at device zoom', async (type, variant, title, field) => {
        const screen = new ScreenPresentation(), canvas = new CanvasProbe();
        expect(hasScreenPresentation(type)).toBe(true);
        await screen.setState(program(type, variant));
        for (const [width, height, scale] of [[1920, 1080, 1], [1280, 720, 2], [540, 960, 2]]) {
            screen.setScale(scale);
            const texts = draw(screen, canvas, 0, liveTime, width, height);
            expect(texts).toContain(title);
            expect(texts).toContain(field);
            expect(canvas.drawn.every(({ x, y }) => x >= 0 && x <= width && y >= 0 && y <= height)).toBe(true);
        }
    });

    it.each([
        ['scoreboard', '暂无榜单'], ['leaders', '暂无榜单'], ['first-solves', '暂无首解'], ['tiles', '暂无参赛队伍'],
        ['queue', '暂无近期提交'], ['clock', '等待比赛时间'], ['countdown', '等待倒计时目标'], ['message', '暂无公告'],
        ['problem-stats', '等待题号公开'], ['logo-wall', '暂无学校'], ['problem-colors', '等待题号公开'], ['resolver', '等待主持人投屏'],
    ])('shows the empty state for %s', async (type, fallback) => {
        const screen = new ScreenPresentation(), canvas = new CanvasProbe();
        expect(hasScreenPresentation(type)).toBe(true);
        await screen.setState({ type, data: null });
        expect(draw(screen, canvas)).toContain(fallback);
        expect(screen.step(1, 0)).toBe(false);
    });

    it('cycles manually and automatically, preserves a live page, clamps it, and resets on a different source', async () => {
        const board = fixture();
        board.teams.push(...Array.from({ length: 36 }, (_, i) => ({ team_id: 't' + i, name: '队伍' + i, group: [] })));
        const screen = new ScreenPresentation(), canvas = new CanvasProbe();
        const state = program('scoreboard', '', board);
        await screen.setState(state);
        const first = draw(screen, canvas, 0, liveTime, 1280, 720);
        const total = screen.page!.total;
        expect(total).toBeGreaterThan(2);
        expect(screen.step(-1, 250)).toBe(true);
        expect(screen.page!.current).toBe(total - 1);
        expect(draw(screen, canvas, 30000)).toEqual(first);
        expect(screen.page!.current).toBe(0);
        screen.step(1, 31000);
        draw(screen, canvas, 70000, liveTime, 1280, 720, true);
        expect(canvas.dataset.page).toBe('2');
        expect(canvas.dataset.pages).toBe(String(total));
        board.teams[0].name = '更新队名';
        await screen.setState(program('scoreboard', '', board, true));
        draw(screen, canvas, 31000);
        expect(screen.page!.current).toBe(1);
        screen.setScale(2);
        draw(screen, canvas, 31000);
        expect(screen.page!.total).toBeGreaterThan(total);
        expect(screen.page!.current).toBe(1);
        await screen.setState({ ...state, sourceId: 'next-contest' });
        draw(screen, canvas, 0);
        expect(screen.page!.current).toBe(0);

        screen.step(-1, 0);
        const smaller = fixture();
        await screen.setState({ ...program('scoreboard', '', smaller), sourceId: 'next-contest' });
        draw(screen, canvas, 0);
        expect(screen.page!.current).toBe(screen.page!.total - 1);
        await screen.setState({ ...program('scoreboard', '', smaller, false, 'rookies'), sourceId: 'next-contest' });
        draw(screen, canvas, 0);
        expect(screen.page!.current).toBe(0);
        await screen.setState({ type: 'leaders', notice: '比赛尚未开始' });
        expect(draw(screen, canvas)).toEqual(['领先队伍榜', '比赛尚未开始']);
        await screen.setState({ type: 'message', item: { text: '临时公告' } });
        expect(draw(screen, canvas)).toEqual(['文字公告', '临时公告']);
    });

    it('includes ties at the leaders cutoff and preserves roster order for same-name tiles', async () => {
        const board = fixture();
        board.submissions = [];
        board.teams.push(...Array.from({ length: 12 }, (_, i) => ({ team_id: 'more' + i, name: 'Team' + i, group: [] })));
        const screen = new ScreenPresentation(), canvas = new CanvasProbe();
        await screen.setState(program('leaders', '', board));
        let seen = draw(screen, canvas, 0, liveTime, 1280, 720);
        for (let i = 1; i < screen.page!.total; i++) {
            screen.step(1, i);
            seen = seen.concat(draw(screen, canvas, i));
        }
        expect(seen).toContain('Team11');
        expect(seen).not.toContain('★');
        await screen.setState(program('tiles', 'list'));
        const tiles = draw(screen, canvas);
        expect(tiles.filter(text => ['南城大学', '北城大学'].includes(text)).slice(0, 2)).toEqual(['南城大学', '北城大学']);
    });

    it.each(['scoreboard', 'tiles'] as const)('paginates many problem columns on %s without losing the last one', async type => {
        const raw = fixture(), count = 30;
        raw.contest.problem_quantity = count;
        raw.contest.problem_id = Array.from({ length: count }, (_, i) => 'Q' + (i + 1));
        const screen = new ScreenPresentation(), canvas = new CanvasProbe();
        screen.setScale(2);
        await screen.setState(program(type, '', raw));
        let seen = draw(screen, canvas, 0, liveTime, 300, 520);
        const total = screen.page!.total;
        expect(total).toBeGreaterThan(2);
        for (let i = 1; i < total; i++) {
            screen.step(1, i);
            seen = seen.concat(draw(screen, canvas, i, liveTime, 300, 520));
        }
        expect(seen).toContain('Q30');
        expect(seen).toContain('Zulu');
    });

    it('wraps literal announcement text, preserves blank lines and displays every part at 2×', async () => {
        const canvas = new CanvasProbe(), screen = new ScreenPresentation();
        const token = '长公告中文'.repeat(50) + 'AB'.repeat(60);
        screen.setScale(2);
        await screen.setState({ type: 'message', item: { text: '<script>\r\n\r\n公告\n' + token } });
        let lines = draw(screen, canvas, 0, liveTime, 420, 760);
        expect(lines).toContain('<script>');
        const [first, next, wrapped] = canvas.drawn.filter(row => row.text !== '文字公告' && !row.text.includes(' / '));
        expect(next.y - first.y).toBeCloseTo(2 * (wrapped.y - next.y));
        for (let i = 1; i < screen.page!.total; i++) {
            screen.step(1, i);
            lines = lines.concat(draw(screen, canvas, i, liveTime, 420, 760));
        }
        expect(lines.filter(text => text !== '文字公告' && !text.includes(' / ')).join('')).toBe('<script>公告' + token);
    });

    it('advances the server clock through the frozen interval and stops at the end', async () => {
        const screen = new ScreenPresentation(), canvas = new CanvasProbe();
        await screen.setState(program('clock'));
        expect(draw(screen, canvas, 0, start - 2050)).toEqual(['比赛时钟', '00:00:03', '距比赛开始']);
        expect(draw(screen, canvas, 500, start + 9000)).toEqual(['比赛时钟', '00:00:09', '比赛已进行']);
        await screen.setState(program('clock', '', fixture(), true));
        expect(draw(screen, canvas, 900, start + 540000)).toEqual(['比赛时钟', '00:09:00', '已封榜']);
        expect(draw(screen, canvas, 1300, end + 1000)).toEqual(['比赛时钟', '00:10:00', '比赛已结束']);
        expect(canvas.drawn.find(row => row.text === '00:10:00')?.font).toContain('Inter Figures');
    });

    it('uses start, end and custom countdown targets and removes the polar arc at zero', async () => {
        const screen = new ScreenPresentation(), canvas = new CanvasProbe();
        const board = fixture();
        const item = { ...config.items.countdown, target: 'start' as const, variant: 'digital' };
        const data = program('countdown', '', board, true).data;
        await screen.setState({ type: 'countdown', item: presentationItem('countdown', item, board), data });
        expect(draw(screen, canvas, 0, start - 1000)).toContain('00:00:01');
        expect(draw(screen, canvas, 500, start)).toContain('比赛已开始');
        await screen.setState(program('countdown', 'polar', board, true));
        expect(draw(screen, canvas, 0, end - 300000)).toContain('00:05:00');
        expect(canvas.arcs[1][4] - canvas.arcs[1][3]).toBeCloseTo(Math.PI);
        expect(draw(screen, canvas, 400, end)).toEqual(['倒计时', '00:00:00', '比赛已结束']);
        expect(canvas.arcs).toHaveLength(1);
        const custom = { ...item, target: 'custom' as const, targetTime: new Date(start + 79300).toISOString() };
        await screen.setState({ type: 'countdown', item: presentationItem('countdown', custom, board), data });
        expect(draw(screen, canvas, 0, start + 79000)).toContain('00:00:01');
        expect(draw(screen, canvas, 300, start + 79300)).toContain('已到达');
    });

    it('fades and scrolls schools in roster order, including schools with no image', async () => {
        const screen = new ScreenPresentation(), canvas = new CanvasProbe();
        await screen.setState(program('logo-wall', 'fade'));
        expect(draw(screen, canvas)).toContain('北城大学');
        screen.step(1, 100);
        draw(screen, canvas, 425);
        expect(canvas.drawn.find(({ text }) => text === '北城大学')?.alpha).toBeCloseTo(.5);
        expect(canvas.drawn.find(({ text }) => text === '南城大学')?.alpha).toBeCloseTo(.5);
        expect(draw(screen, canvas, 900)).not.toContain('北城大学');
        await screen.setState(program('logo-wall', 'slide'));
        const initial = draw(screen, canvas);
        expect(initial.slice(2, 4)).toEqual(['北城大学', '南城大学']);
        draw(screen, canvas, 5400);
        expect(canvas.drawn.find(({ text }) => text === '北城大学')?.x).toBeLessThan(200);
        const next = draw(screen, canvas, 5801);
        expect(next.slice(2, 4)).toEqual(['南城大学', '海滨学院']);
        expect(next).toContain('北城大学');
    });
});

describe('public screen data', () => {
    it('keeps ties and starred marks, masks frozen results, and removes private and anonymous identity fields', async () => {
        const board = fixture();
        board.hiddenFrom = 1;
        const frozen = program('scoreboard', '', board, true);
        expect(frozen.data).toMatchObject({
            contest: { problems: [{ id: '0', label: 'A' }, { id: '', label: '' }, { id: '', label: '' }] },
            standings: expect.arrayContaining([{ teamId: '1', rank: 1, solved: 1, time: 2, timeSeconds: 120, unrank: undefined },
                { teamId: '2', rank: 1, solved: 1, time: 2, timeSeconds: 120, unrank: undefined },
                expect.objectContaining({ teamId: '3', rank: '*' })]),
            results: { '5': [expect.anything(), expect.anything(), expect.objectContaining({ status: 'pending', firstToSolve: false })] },
        });
        expect(JSON.stringify(frozen.data)).not.toMatch(/隐藏题B|"label":"C"|Private Player|999999|submission_id|frozen-c|#135abc/);
        const queue = program('queue', 'queue', board, true);
        expect(queue.data).toMatchObject({ recentSubmissions: expect.arrayContaining([
            { teamId: '4', contestTime: 475000, status: 'pending' },
            { teamId: '5', contestTime: 500000, status: 'pending' },
        ]) });
        expect(JSON.stringify(queue.data)).not.toMatch(/隐藏题B|"label":"C"|Private Player|999999|frozen-c|"problemId":"[12]"/);
        const screen = new ScreenPresentation(), canvas = new CanvasProbe();
        await screen.setState(frozen);
        expect(draw(screen, canvas)).toEqual(expect.arrayContaining(['已封榜', '★', '…1']));
        await screen.setState(queue);
        expect(draw(screen, canvas).filter(text => text === '待公开')).toHaveLength(3);
        await screen.setState(program('queue', 'queue'));
        expect(draw(screen, canvas)).toEqual(expect.arrayContaining(['C', '通过', '未通过', '待公开']));
        const ageing = draw(screen, canvas, 181000, liveTime + 181000);
        expect(ageing).toEqual(expect.arrayContaining(['Delta', '待公开']));
        expect(ageing).not.toContain('未通过');
    });

    it('keeps judged failures through the freeze cutoff and masks later results', () => {
        const board = fixture();
        const freezeAt = (board.contest.end_time - board.contest.start_time - Number(board.contest.frozen_time)) * 1000;
        board.submissions = [
            { submission_id: 'unknown-result', team_id: '4', problem_id: 1, timestamp: freezeAt - 3000, status: 'UNRECOGNIZED' },
            { submission_id: 'unjudged', team_id: '4', problem_id: 1, timestamp: freezeAt - 2000, status: 'RUNNING' },
            { submission_id: 'before-cutoff', team_id: '1', problem_id: 0, timestamp: freezeAt - 1000, status: 'WRONG_ANSWER' },
            { submission_id: 'at-cutoff', team_id: '2', problem_id: 2, timestamp: freezeAt, status: 'INCORRECT' },
            { submission_id: 'after-cutoff', team_id: '5', problem_id: 2, timestamp: freezeAt + 1000, status: 'CORRECT' },
        ];

        const frozen = screenData(board, null, { ...rules, locked: true });
        expect(screenProjection('queue', config.items.queue, frozen)).toMatchObject({
            recentSubmissions: [
                { teamId: '4', problemId: '1', contestTime: freezeAt - 3000, status: 'pending' },
                { teamId: '4', problemId: '1', contestTime: freezeAt - 2000, status: 'pending' },
                { teamId: '1', problemId: '0', contestTime: freezeAt - 1000, status: 'failed' },
                { teamId: '2', problemId: '2', contestTime: freezeAt, status: 'failed' },
                { teamId: '5', problemId: '2', contestTime: freezeAt + 1000, status: 'pending' },
            ],
        });
        expect(screenProjection('problem-stats', config.items['problem-stats'], frozen)).toMatchObject({
            problemStats: [
                { problemId: '0', submissions: 1, solved: 0, failed: 1, pending: 0 },
                { problemId: '1', submissions: 2, solved: 0, failed: 0, pending: 2 },
                { problemId: '2', submissions: 2, solved: 0, failed: 1, pending: 1 },
            ],
        });
        expect(frozen.contest.submissions).toContainEqual({
            id: 'at-cutoff', teamId: '2', problemId: '2', contestTime: freezeAt, status: 'failed', penalty: true,
        });
        expect(frozen.results['2'][2].status).toBe(frozen.results['1'][0].status);
        expect(frozen.results['5'][2].status).toBe('pending');

        const open = screenData(board, null, rules);
        expect(screenProjection('first-solves', config.items['first-solves'], open)).toMatchObject({
            firstSolves: [{ teamId: '5', problemId: '2', contestTime: freezeAt + 1000 }],
        });
    });

    it('counts the public projection and updates all statistics after the label threshold and unfreeze', async () => {
        const raw = fixture();
        const hidden = hideProblemLabels(raw, { revealBasis: 'count', reveal: 4 });
        const partial = hideProblemLabels(raw, { revealBasis: 'count', reveal: 2 });
        const screen = new ScreenPresentation(), canvas = new CanvasProbe();
        for (const variant of ['chart', 'summary']) {
            await screen.setState(program('problem-stats', variant, hidden));
            expect(draw(screen, canvas)).toContain('等待题号公开');
            const exposed = program('problem-stats', variant, partial);
            expect(exposed.data).toMatchObject({
                problemStats: [{ problemId: '0', label: 'A', submissions: 3, solved: 3, failed: 0, pending: 0 }],
            });
            await screen.setState(exposed);
            expect(draw(screen, canvas)).toContain('A');
            const frozen = program('problem-stats', variant, raw, true);
            expect(frozen.data).toMatchObject({ problemStats: [
                { label: 'A', submissions: 3, solved: 3, failed: 0, pending: 0 },
                { label: '隐藏题B', submissions: 2, solved: 0, failed: 0, pending: 2 },
                { label: 'C', submissions: 2, solved: 0, failed: 1, pending: 1 },
            ] });
            await screen.setState(frozen);
            expect(draw(screen, canvas)).toContain('已封榜');
            const unsealed = program('problem-stats', variant, raw);
            expect(unsealed.data).toMatchObject({
                problemStats: expect.arrayContaining([
                    expect.objectContaining({ label: 'C', solved: 1, failed: 1, pending: 0 }),
                    expect.objectContaining({ label: '隐藏题B', solved: 1, failed: 0, pending: 1 }),
                ]),
            });
            await screen.setState(unsealed);
            expect(draw(screen, canvas)).not.toContain('已封榜');
        }
    });

    it('confirms first solves only for eligible teams with no unresolved earlier run', () => {
        const raw = fixture();
        expect(program('first-solves', '', raw).data).toMatchObject({ firstSolves: [
            { teamId: '2', problemId: '0', contestTime: 120000 },
            { teamId: '5', problemId: '2', contestTime: 500000 },
        ] });
        expect(program('first-solves', '', raw, true).data).toMatchObject({ firstSolves: [
            { teamId: '2', problemId: '0', contestTime: 120000 },
        ] });
        const open = screenData(raw, new Set(['3', '4']), { ...rules, unofficialFirstSolve: true });
        expect(screenProjection('first-solves', config.items['first-solves'], open)).toMatchObject({
            firstSolves: [{ teamId: '3', problemId: '0', contestTime: 30000 }],
        });
    });

    it('selects the same schools when frozen and applies the public color range even to a custom mapping', async () => {
        const board = fixture();
        board.teams.push({ team_id: '6', name: 'West', organization: '  ＡＢＣ学院 ', group: [] },
            { team_id: '7', name: 'East', organization: 'abc学院', group: [] });
        const frozen = program('logo-wall', 'wall', board, true);
        expect(frozen.data).toEqual(program('logo-wall', 'wall', board).data);
        expect(frozen.data).toMatchObject({ contest: { organizations: [
            { name: '北城大学', logo: '/hydro-resolver/logos/abcd12345678.webp' },
            { name: '南城大学', logo: null }, { name: '海滨学院' }, { name: '山城大学' }, { name: 'ＡＢＣ学院' },
        ] } });
        const colors = new Map([['A', { color: '#333', name: '炭灰' }], ['隐藏题B', { color: '#aff', name: '隐藏颜色' }]]);
        board.hiddenFrom = 1;
        const projected = screenProblemColors(board, { colors });
        expect(projected).toEqual({ perTeam: false, problemColors: [{ label: 'A', color: '#333333', name: '炭灰' }] });
        const screen = new ScreenPresentation(), canvas = new CanvasProbe();
        await screen.setState({ type: 'problem-colors', data: projected });
        expect(draw(screen, canvas)).toEqual(['题目与气球颜色', 'A', '炭灰']);
        expect(canvas.drawn.find(row => row.text === 'A')?.color).toBe('#ffffff');
        await screen.setState({ type: 'problem-colors', data: screenProblemColors(board, { perTeam: true, colors }) });
        expect(draw(screen, canvas)).toContain('各队独立配色，无统一对照');
    });
});

describe('resolver audience lifecycle', () => {
    it('keeps the public playback position across audience styles, reveals, rewinds, resize, and reconnect', async () => {
        class OptionProbe { constructor(public text: string, public value: string) {} }
        vi.stubGlobal('Option', OptionProbe);
        vi.stubGlobal('Image', class { complete = false; });
        const options: OptionProbe[] = [];
        const style = { value: '', add(option: OptionProbe, index = options.length) { options.splice(index, 0, option); } };
        const elements = { select: style, input: { parentElement: { hidden: true } }, '[role=status]': { textContent: '' } };
        const holder = {
            hidden: true,
            querySelector: (selector: keyof typeof elements) => elements[selector],
            onchange: (_event: { target: typeof style; stopPropagation(): void }) => {},
        };
        let canvas = new CanvasProbe();
        const report = vi.fn();
        const client = new ResolverAudienceClient(canvas.asCanvas(), holder as unknown as HTMLElement, next => {
            canvas = next as unknown as CanvasProbe;
        }, report);
        const screen = new ScreenPresentation(client);
        const game: ResolverScriptGame = {
            contest: {
                contestId: 'hall', name: '测试会场', startTime: '', durationMs: 600000, freezeDurationMs: 120000, scoringMode: 'hydro',
                penaltyMinutes: 20, unofficialFirstSolve: false, firstSolveEnabled: true,
                teams: [{ id: 'a', name: '甲队', displayName: '甲队', organizationName: '北城大学', unrank: false, logo: '' }],
                problems: [{ id: 'A', label: 'A', color: '' }], awards: [], submissions: [],
            },
            options: { renderer: 'standard', rowsPerScreen: 8 },
            initialState: { order: ['a'], results: { a: [{ status: 'pending', attempts: 1, time: null, pending: 1 }] } },
            script: [
                { type: 'board' }, { type: 'bottom' }, { type: 'focus', teamId: 'a', row: 0, auto: false },
                { type: 'reveal', teamId: 'a', problemIndex: 0, cell: { status: 'solved', attempts: 1, time: 8, pending: 0, penaltyCount: 0, firstToSolve: false },
                    fromRow: 0, toRow: 0, auto: false },
                { type: 'finale', podium: [] },
            ],
            meta: { teamCount: 1, problemCount: 1, pendingCount: 1, totalSubmissions: 1, discardedUnjudged: 0, scriptLength: 5,
                boundary: { row: null, teamId: null } },
        };
        const operations = publicOperationsFor(game);
        const index = operations.findIndex(op => op.type === 'problem');
        const payload = { type: 'resolver', session: 'hall', renderer: 'ccpcoj2' };
        const choices = ['standard', 'ccpcoj2', 'ccpcoj', ''];
        const initialState = publicInitialState(game);
        let viewport = { width: 1920, height: 1080 };
        let playback = { index, revision: 9 };

        const open = (position: typeof playback, session = payload.session) => screen.setState({
            ...payload, session, playback: position,
            game: { contest: game.contest, options: game.options, initialState, operations: operations.slice(0, position.index + 1) },
        });
        const requestPosition = () => {
            const url = new URL('https://example.test/data');
            screen.request(url);
            return {
                session: url.searchParams.get('session'),
                revision: url.searchParams.get('revision'),
                index: url.searchParams.get('index'),
            };
        };
        const expectFrame = (renderer: string, position: typeof playback, verdict: '待揭晓' | '通过', session = payload.session) => {
            canvas.drawn = [];
            expect(screen.render(null, { ...viewport, now: 100, dt: 16, elapsed: 100, serverTime: liveTime })).toBe(true);
            const expectedPosition = { session, index: String(position.index), revision: String(position.revision) };
            expect(canvas.dataset).toMatchObject({ ...expectedPosition, renderer });
            expect(requestPosition()).toEqual(expectedPosition);
            expect(canvas.getAttribute('aria-description')?.split(' · ')).toContain(verdict);
            expect(canvas.texts.join('\n')).toContain('甲队');
            expect(canvas.texts.includes('8:00'), `${renderer} ${verdict}`).toBe(verdict === '通过');
        };

        await open(playback);
        expect(options.map(option => option.value)).toEqual(expect.arrayContaining(choices));
        expect(holder.hidden).toBe(false);
        expect(style.value).toBe('');
        expectFrame(payload.renderer, playback, '待揭晓');

        for (const choice of choices) {
            const renderer = choice || payload.renderer;
            style.value = choice;
            holder.onchange({ target: style, stopPropagation() {} });
            await vi.waitFor(() => expect(canvas.dataset.renderer).toBe(renderer));
            expectFrame(renderer, playback, '待揭晓');

            playback = { index: index + 1, revision: playback.revision + 1 };
            await screen.setState({ ...payload, playback, delta: { from: index, operations: [operations[playback.index]] } });
            expectFrame(renderer, playback, '通过');

            playback = { index, revision: playback.revision + 1 };
            await open(playback);
            expectFrame(renderer, playback, '待揭晓');
        }

        screen.setScale(2);
        const originalWidth = canvas.width;
        viewport = { width: 900, height: 900 };
        canvas.dataset.logicalWidth = '1080';
        screen.resize(viewport.width, viewport.height);
        expectFrame(payload.renderer, playback, '待揭晓');
        expect(canvas.width).toBeLessThan(originalWidth);

        const reconnect = { index: index + 1, revision: 0 };
        await open(reconnect, 'other-hall');
        expectFrame(payload.renderer, reconnect, '通过', 'other-hall');
        expect(report).not.toHaveBeenCalled();

        await screen.setState({ type: 'resolver', notice: '滚榜会话已结束' });
        expect(screen.playingResolver).toBe(false);
        expect(holder.hidden).toBe(true);
        expect(requestPosition()).toEqual({ session: null, revision: null, index: null });
        expect(draw(screen, canvas, 0, liveTime, viewport.width, viewport.height)).toEqual(['滚榜观众画面', '滚榜会话已结束']);
        screen.release();
        expect(screen.page).toBeNull();
    });
});
