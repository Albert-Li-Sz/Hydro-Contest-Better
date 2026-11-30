import { randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import type { Context } from 'hydrooj';
import type { ResolverConfig, ResolverContest, ResolverOverview, ResolverScriptGame, ResolverScriptPayload } from './resolver-types';
import { ResolverError } from './resolver-error';
import { operationsFor, publicInitialState, publicOperationsFor } from '../resolver/public/js/playback-model.js';
import type { PlaybackInitialState, PlaybackOperation } from '../resolver/public/js/playback-model.js';

export interface ResolverScope {
    domainId: string;
    contestId: string;
    ownerId: number;
}

export interface ResolverSession extends ResolverScope {
    _id: string;
    ready: boolean;
    deleting?: boolean;
    controlToken: string;
    createdAt: Date;
    updatedAt: Date;
    config: ResolverConfig;
    overview: ResolverOverview;
    index: number;
    revision: number;
    actionCount?: number;
    actions?: number[];
    chunks: number;
    chunkKey?: string;
    previousIndex?: number;
}

interface ResolverChunk {
    _id: string;
    sessionId: string;
    parentSessionId?: string;
    sequence: number;
    data: string;
}

declare module 'hydrooj' {
    interface Collections {
        'xcpcio.resolver.sessions': ResolverSession;
        'xcpcio.resolver.chunks': ResolverChunk;
    }
}

// Base64 encodes 3 MiB of UTF-8 bytes into a block of at most 4 MiB.
export const resolverChunkBytes = 3 * 1024 * 1024;

export interface ResolverPlayback {
    index: number;
    revision: number;
    currentAction: number;
    totalActions: number;
}

type PublicPlayback = Omit<ResolverPlayback, 'totalActions'>;
type ContestArtwork = {
    formalName?: string;
    logo?: string;
    organizations?: { id: string; logo?: string }[];
};
type PublicContest = Omit<ResolverContest, 'submissions' | 'awards'> & ContestArtwork;
type PublicOptions = Pick<ResolverConfig, 'rowsPerScreen' | 'showSchool' | 'autoplaySpeed' | 'renderer'> & {
    openingMedalCounts: { gold: number; silver: number; bronze: number };
};

export interface ResolverAudienceSnapshot {
    game: {
        id: string;
        contest: PublicContest;
        options: PublicOptions;
        initialState: PlaybackInitialState;
        operations: readonly PlaybackOperation[];
        meta: { teamCount: number; problemCount: number };
    };
    playback: PublicPlayback;
}

type AudienceUpdate = ResolverAudienceSnapshot | { playback: PublicPlayback } | {
    playback: PublicPlayback;
    delta: { from: number; operations: readonly PlaybackOperation[] };
};

interface MigratedSession {
    payload: ResolverScriptPayload;
    index: number;
}

export interface ResolverSessionAdapters {
    upgrade?: (raw: unknown, session: Readonly<ResolverSession>) => MigratedSession | Promise<MigratedSession>;
}

function publicOptions(config: ResolverConfig): PublicOptions {
    const { rowsPerScreen, showSchool, autoplaySpeed, renderer } = config;
    return {
        rowsPerScreen, showSchool, autoplaySpeed, renderer,
        openingMedalCounts: { gold: config.goldCount, silver: config.silverCount, bronze: config.bronzeCount },
    };
}

function publicContest(contest: ResolverContest & ContestArtwork): PublicContest {
    const { contestId, name, formalName, logo, startTime, durationMs, freezeDurationMs, scoringMode,
        tieBreak, penaltyMinutes, unofficialFirstSolve, firstSolveEnabled } = contest;
    return {
        contestId, name, formalName, logo, startTime, durationMs, freezeDurationMs, scoringMode,
        tieBreak, penaltyMinutes, unofficialFirstSolve, firstSolveEnabled,
        teams: contest.teams.map((team) => {
            const { id, name, displayName, organizationName, logo, photo, members, unrank, unofficial,
                organizationId } = team as typeof team & { organizationId?: string };
            return { id, name, displayName, organizationName, logo, photo, members, unrank, unofficial, organizationId };
        }),
        problems: contest.problems.map((problem) => {
            const { id, label, color, name, rgb } = problem as typeof problem & { name?: string; rgb?: string };
            return { id, label, color, name, rgb };
        }),
        organizations: contest.organizations?.map(({ id, logo }) => ({ id, logo })),
    };
}

function publicPlayback(session: ResolverSession): PublicPlayback {
    return { index: session.index, revision: session.revision, currentAction: session.index + 1 };
}

export class ResolverSessions {
    private sessions;
    private chunks;
    // Immutable game only. Every public request still rechecks the link, binding and session.
    private games = new Map<string, Promise<ResolverScriptGame>>();
    private game(session: ResolverSession) {
        let game = this.games.get(session._id);
        if (game) return game;
        game = this.readChunks(session).then((payload) => (payload as ResolverScriptPayload).game);
        if (session.chunks <= 4) {
            this.games.set(session._id, game);
            while (this.games.size > 4) this.games.delete(this.games.keys().next().value!);
            game.catch(() => { if (this.games.get(session._id) === game) this.games.delete(session._id); });
        }
        return game;
    }

    constructor(db: Context['db'], private readonly adapters: ResolverSessionAdapters = {}) {
        this.sessions = db.collection('xcpcio.resolver.sessions');
        this.chunks = db.collection('xcpcio.resolver.chunks');
    }

    async ensureIndexes() {
        await this.sessions.createIndex({ domainId: 1, contestId: 1, ownerId: 1, createdAt: -1 });
        await this.sessions.createIndex({ updatedAt: 1 });
        await this.chunks.createIndex({ sessionId: 1, sequence: 1 }, { unique: true });
        await this.chunks.createIndex({ parentSessionId: 1 });
    }

    private async writeChunks(sessionId: string, buffer: Buffer, parentSessionId?: string) {
        const chunks = Math.ceil(buffer.length / resolverChunkBytes);
        for (let sequence = 0; sequence < chunks; sequence++) {
            const data = buffer.subarray(sequence * resolverChunkBytes, (sequence + 1) * resolverChunkBytes).toString('base64');
            await this.chunks.insertOne({ _id: `${sessionId}/${sequence}`, sessionId, sequence, data, parentSessionId });
        }
    }

    private encode(id: string, payload: ResolverScriptPayload) {
        const { contest, options, initialState, script, meta } = payload.game;
        const { snapshot, config, overview } = payload;
        return Buffer.from(JSON.stringify({
            snapshot, config, overview,
            game: { id, contest, options: { ...options, ...publicOptions(config) }, initialState, script, meta },
        }));
    }

    async create(scope: ResolverScope, payload: ResolverScriptPayload) {
        const id = randomUUID();
        const actionCount = operationsFor(payload.game).length;
        if (!actionCount) throw new ResolverError('滚榜剧本为空');
        const config = { ...payload.config, renderer: payload.config.renderer ?? 'standard' } satisfies ResolverConfig;
        const buffer = this.encode(id, { ...payload, config });
        const session: ResolverSession = {
            ...scope, _id: id, ready: false, controlToken: randomBytes(32).toString('hex'),
            createdAt: new Date(), updatedAt: new Date(), config, overview: payload.overview,
            index: 0, revision: 0, actionCount,
            chunks: Math.ceil(buffer.length / resolverChunkBytes),
        };
        await this.sessions.insertOne(session);
        try {
            await this.writeChunks(id, buffer);
            const result = await this.sessions.updateOne({ _id: id, ready: false, deleting: { $ne: true } }, { $set: { ready: true } });
            if (!result.matchedCount) throw new ResolverError('滚榜会话正在删除', 404);
            return { ...session, ready: true };
        } catch (error) {
            await this.chunks.deleteMany({ sessionId: id });
            await this.sessions.deleteOne({ _id: id });
            throw error;
        }
    }

    /** Delete sessions (and their snapshots) nobody has opened or advanced for `maxAgeMs`, plus abandoned incomplete writes. */
    async prune(maxAgeMs: number, now = Date.now()) {
        const ttlEnabled = Number.isFinite(maxAgeMs) && maxAgeMs > 0;
        const staleIncompleteCutoff = new Date(now - 3600_000);
        const query = ttlEnabled
            ? { $or: [{ updatedAt: { $lt: new Date(now - maxAgeMs) } }, { ready: false, deleting: { $ne: true }, createdAt: { $lt: staleIncompleteCutoff } }] }
            : { ready: false, deleting: { $ne: true }, createdAt: { $lt: staleIncompleteCutoff } };
        const rows = await this.sessions.find(query).toArray();
        let deleted = 0;
        for (const row of rows) {
            const abandonedIncomplete = !row.ready && !row.deleting && new Date(row.createdAt).getTime() < staleIncompleteCutoff.getTime();
            if (!row.ready && !row.deleting && !abandonedIncomplete) continue;
            // Claim only the version scanned. A concurrent open/move refreshes updatedAt.
            const claim = abandonedIncomplete
                ? await this.sessions.updateOne({ _id: row._id, ready: false, deleting: { $ne: true } }, { $set: { deleting: true } })
                : await this.sessions.updateOne({ _id: row._id, ready: row.ready, updatedAt: row.updatedAt }, { $set: { ready: false, deleting: true } });
            if (!claim.matchedCount) continue;
            await this.remove(row);
            deleted++;
        }
        return deleted;
    }

    async removeByScope(filter: { domainId: string; contestId?: string }) {
        const rows = await this.sessions.find(filter, { projection: { _id: 1 } }).toArray();
        for (const row of rows) await this.remove(row as ResolverSession);
    }

    async list(scope: ResolverScope) {
        const rows = await this.sessions.find(scope, {
            projection: { _id: 1, ready: 1, deleting: 1, createdAt: 1, config: 1, overview: 1, index: 1, revision: 1 },
        }).sort({ createdAt: -1 }).toArray();
        return rows.filter((row) => row.ready || row.deleting).map((row) => ({
            id: row._id, createdAt: row.createdAt, config: row.config, overview: row.overview,
            index: row.index, revision: row.revision,
        }));
    }

    async get(scope: ResolverScope, id: string, forDeletion = false) {
        const session = await this.sessions.findOne({ domainId: scope.domainId, contestId: scope.contestId, ownerId: scope.ownerId, _id: id });
        // Opening a session counts as use, so one being presented without moves is not pruned.
        // (At most hourly: the player polls this every two seconds.)
        if (session?.ready && Date.now() - new Date(session.updatedAt).getTime() > 3600_000) {
            const updatedAt = new Date();
            const result = await this.sessions.updateOne({ _id: id, ready: true }, { $set: { updatedAt } });
            if (!result.matchedCount) throw new ResolverError('滚榜会话正在删除', 404);
            session.updatedAt = updatedAt;
        }
        if (session && !session.ready && !(forDeletion && session.deleting)) throw new ResolverError('滚榜会话正在写入或删除', 404);
        if (!session) throw new ResolverError('滚榜会话不存在或不属于当前账号', 404);
        return forDeletion ? session : this.ensureScript(session);
    }

    checkToken(session: ResolverSession, token: unknown) {
        if (typeof token !== 'string' || !/^[a-f\d]{64}$/.test(token)
            || !timingSafeEqual(Buffer.from(session.controlToken, 'hex'), Buffer.from(token, 'hex'))) {
            throw new ResolverError('滚榜控制令牌无效，请返回配置页重新打开会话', 403);
        }
    }

    private async readChunks(session: ResolverSession): Promise<unknown> {
        const blocks = await this.chunks.find({ sessionId: session.chunkKey ?? session._id }).sort({ sequence: 1 }).toArray();
        if (blocks.length !== session.chunks || blocks.some((block, index) => block.sequence !== index)) {
            throw new ResolverError('滚榜数据已删除或不完整，请重新开启滚榜', 404);
        }
        return JSON.parse(Buffer.concat(blocks.map((block) => Buffer.from(block.data, 'base64'))).toString('utf8'));
    }

    private async publishedSession(session: ResolverSession) {
        const current = await this.sessions.findOne({ _id: session._id, ready: true });
        if (!current) throw new ResolverError('滚榜会话正在删除', 404);
        return current;
    }

    private async ensureScript(session: ResolverSession): Promise<ResolverSession> {
        if (session.actionCount !== undefined) return session;
        if (!this.adapters.upgrade) throw new ResolverError('此滚榜会话需要升级', 409);
        let raw: unknown;
        try {
            raw = await this.readChunks(session);
        } catch (error) {
            const current = await this.publishedSession(session);
            if (current.actionCount !== undefined) return current;
            throw error;
        }

        const { payload, index } = await this.adapters.upgrade(raw, session);
        const actionCount = operationsFor(payload.game).length;
        if (!Number.isInteger(index) || index < 0 || index >= actionCount) throw new ResolverError('无效的滚榜恢复位置');
        const { config, overview } = payload;
        const buffer = this.encode(session._id, payload);
        const chunkKey = randomUUID();
        try {
            await this.writeChunks(chunkKey, buffer, session._id);
        } catch (error) {
            await this.chunks.deleteMany({ sessionId: chunkKey });
            throw error;
        }
        const fields = {
            chunkKey, actionCount, index, updatedAt: new Date(),
            config, overview, chunks: Math.ceil(buffer.length / resolverChunkBytes),
        };
        // Staged chunks remain readable if a network error obscures the outcome of the swap.
        const result = await this.sessions.updateOne(
            { _id: session._id, ready: true, revision: session.revision, index: session.index, actionCount: { $exists: false } },
            { $set: fields, $unset: { actions: '', previousIndex: '' }, $inc: { revision: 1 } },
        );
        if (!result.matchedCount) {
            await this.chunks.deleteMany({ sessionId: chunkKey });
            return this.ensureScript(await this.publishedSession(session));
        }
        await this.chunks.deleteMany({ sessionId: session.chunkKey ?? session._id });
        const { actions: _actions, previousIndex: _previousIndex, ...rest } = session;
        return { ...rest, ...fields, revision: session.revision + 1 };
    }

    async read(session: ResolverSession): Promise<ResolverScriptPayload> {
        return await this.readChunks(await this.ensureScript(session)) as ResolverScriptPayload;
    }

    playback(session: ResolverSession): ResolverPlayback {
        if (session.actionCount === undefined) throw new ResolverError('此滚榜会话需要升级', 409);
        return { ...publicPlayback(session), totalActions: session.actionCount };
    }

    async move(session: ResolverSession, index: number, revision: number) {
        if (!Number.isInteger(index) || index < 0 || !Number.isSafeInteger(revision) || revision < 0) {
            throw new ResolverError('无效的滚榜步骤或版本号');
        }
        session = await this.ensureScript(session);
        if (index >= session.actionCount!) throw new ResolverError('无效的滚榜步骤或版本号');
        if (revision === session.revision) {
            const result = await this.sessions.updateOne(
                { _id: session._id, ready: true, revision },
                { $set: { index, previousIndex: session.index, updatedAt: new Date() }, $inc: { revision: 1 } },
            );
            if (result.matchedCount) return { status: 200, playback: this.playback({ ...session, index, revision: revision + 1 }) };
        }
        const current = await this.get(session, session._id);
        return { status: 409, playback: this.playback(current), error: '进度已在另一个页面更新，已暂停并同步' };
    }

    /** Every session of a contest, whoever created it (重测复核 lists those built from earlier results). */
    async ofContest(domainId: string, contestId: string) {
        const rows = await this.sessions.find({ domainId, contestId, ready: true }, {
            projection: { _id: 1, ownerId: 1, createdAt: 1, config: 1, overview: 1, index: 1 },
        }).sort({ createdAt: -1 }).toArray();
        return rows.map((row) => ({ id: row._id, ownerId: row.ownerId, createdAt: row.createdAt, config: row.config, overview: row.overview, index: row.index }));
    }

    /** A session of this contest, whichever administrator created it (read-only audience view). */
    async find(domainId: string, contestId: string, id: string) {
        const session = await this.sessions.findOne({ domainId, contestId, _id: id });
        return session?.ready ? this.ensureScript(session) : null;
    }

    private async snapshot(session: ResolverSession): Promise<ResolverAudienceSnapshot> {
        const game = await this.game(session);
        const contest = publicContest(game.contest);
        return {
            game: {
                id: session._id, contest, options: publicOptions(session.config), initialState: publicInitialState(game),
                operations: publicOperationsFor(game).slice(0, session.index + 1),
                meta: { teamCount: contest.teams.length, problemCount: contest.problems.length },
            },
            playback: publicPlayback(session),
        };
    }

    async spectator(session: ResolverSession): Promise<ResolverAudienceSnapshot> {
        return this.snapshot(await this.ensureScript(session));
    }

    async audience(session: ResolverSession, known?: string, revision?: number, index?: number): Promise<AudienceUpdate> {
        session = await this.ensureScript(session);
        const playback = publicPlayback(session);
        if (known === session._id && revision === session.revision && index === session.index) return { playback };
        if (known === session._id && revision === session.revision - 1 && index !== undefined
            && index === session.previousIndex && index >= 0 && index < session.index) {
            const operations = publicOperationsFor(await this.game(session)).slice(index + 1, session.index + 1);
            return { playback, delta: { from: index, operations } };
        }
        return this.snapshot(session);
    }

    async remove(session: ResolverSession) {
        this.games.delete(session._id);
        await this.sessions.updateOne({ _id: session._id }, { $set: { ready: false, deleting: true } });
        await this.chunks.deleteMany({ $or: [{ sessionId: session._id }, { parentSessionId: session._id }] });
        await this.sessions.deleteOne({ _id: session._id });
    }
}
