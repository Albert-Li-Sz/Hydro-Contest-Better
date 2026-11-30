import { operationsFor } from '../resolver/public/js/playback-model.js';
import { buildScriptGame } from '../resolver/server/lib/game.js';
import { resolverGameOptions } from './resolver-data';
import { ResolverError } from './resolver-error';
import type { ResolverSession } from './resolver-sessions';
import { currentResolverArtwork, savedResolverRenderer } from './resolver-presentation';
import type { ResolverConfig, ResolverScriptGame, ResolverScriptPayload } from './resolver-types';

interface LegacyResolverGame {
    id?: string;
    options: Record<string, unknown>;
    initialState: Record<string, unknown>;
    steps: { type: string; screen?: string; role?: string; teamId?: string; problemIndex?: number }[];
}

interface LegacyResolverPayload extends Omit<ResolverScriptPayload, 'config' | 'game'> {
    config: Omit<ResolverConfig, 'renderer'> & { renderer?: string };
    game: LegacyResolverGame;
}

type FrozenCells = Readonly<Record<string, readonly { pending?: number }[]>>;

function hiddenSubmissions(game: { initialState: ResolverScriptGame['initialState'] }, team: string, problem: number) {
    const results = game.initialState.results as FrozenCells | undefined;
    const pending = results?.[team]?.[problem]?.pending;
    return typeof pending === 'number' && Number.isSafeInteger(pending) && pending >= 0 ? pending : 1;
}

export function legacyRevealedSubmissions(game: LegacyResolverGame, position: number): number {
    let revealed = 0;
    const seen = new Map<string, Set<number>>();
    for (const step of game.steps.slice(0, Math.max(0, position + 1))) {
        if (step.type !== 'resolve' || typeof step.teamId !== 'string' || typeof step.problemIndex !== 'number') continue;
        let problems = seen.get(step.teamId);
        if (!problems) seen.set(step.teamId, problems = new Set());
        if (problems.has(step.problemIndex)) continue;
        problems.add(step.problemIndex);
        revealed += hiddenSubmissions(game, step.teamId, step.problemIndex);
    }
    return revealed;
}

export function scriptRevealedSubmissions(game: ResolverScriptGame): number[] {
    let revealed = 0;
    return game.script.map(event => {
        if (event.type === 'reveal') revealed += hiddenSubmissions(game, event.teamId, event.problemIndex);
        return revealed;
    });
}

export function nearestResolverPosition(revealed: number, candidates: readonly number[]): number {
    let closest = -1;
    let minimum = Infinity;
    for (const [index, count] of candidates.entries()) {
        const distance = Math.abs(count - revealed);
        if (distance >= minimum) continue;
        closest = index;
        minimum = distance;
    }
    return closest;
}

export interface ResolverPlaybackPoint {
    eventIndex: number;
    showsVerdict?: boolean;
}

export function restoreResolverPosition(legacy: LegacyResolverGame, position: number, game: ResolverScriptGame, points: readonly ResolverPlaybackPoint[]) {
    if (!points.length) return -1;
    const firstScreen = legacy.options?.startScreen === 'scoreboard' ? 'scoreboard' : 'splash';
    const first = legacy.steps.findIndex(step => step.type === 'presentation' && step.screen === firstScreen);
    const last = legacy.steps.findIndex(step => step.role === 'finale');
    if (position <= Math.max(first, 0)) return 0;
    if (last >= 0 && position >= last) return points.length - 1;

    const published = scriptRevealedSubmissions(game);
    let count = 0;
    const counts = points.map(point => {
        if (point.showsVerdict && game.script[point.eventIndex]?.type === 'reveal') count = published[point.eventIndex];
        return count;
    });
    return nearestResolverPosition(legacyRevealedSubmissions(legacy, position), counts);
}

export function upgradeResolverSession(raw: unknown, session: Readonly<Pick<ResolverSession, 'index'>>) {
    if (!raw || typeof raw !== 'object' || !('snapshot' in raw) || !('config' in raw) || !('game' in raw) || !('overview' in raw)) {
        throw new ResolverError('已保存的滚榜数据不完整', 404);
    }
    const legacy = raw as LegacyResolverPayload;
    if (!legacy.snapshot || !legacy.config || !Array.isArray(legacy.game?.steps)) throw new ResolverError('已保存的滚榜数据不完整', 404);
    const config = { ...legacy.config, renderer: savedResolverRenderer(legacy.config.renderer) };
    const snapshot = currentResolverArtwork(legacy.snapshot);
    const game = buildScriptGame(snapshot, resolverGameOptions(config, snapshot), { id: legacy.game.id });
    const payload = { ...legacy, config, snapshot, game };
    const points = operationsFor(payload.game).map(({ eventIndex, type }) => ({ eventIndex, showsVerdict: type === 'reveal' }));
    return { payload, index: restoreResolverPosition(legacy.game, session.index, payload.game, points) };
}
