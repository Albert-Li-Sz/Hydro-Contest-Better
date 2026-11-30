import { describe, expect, it, vi } from 'vitest';
import { ResolverSessions } from '../lib/resolver-sessions';
import type { ResolverScope, ResolverSession } from '../lib/resolver-sessions';
import type { ResolverConfig, ResolverScriptPayload } from '../lib/resolver-types';
import { previewDatabase } from '../preview/resolver-memory-db';
import { PlaybackState } from '../resolver/public/js/render/playback-state.js';

const scope: ResolverScope = { domainId: 'school', contestId: 'final', ownerId: 7 };

function payload(): ResolverScriptPayload {
    const config: ResolverConfig = {
        mode: 'official', boardId: '', rehearsal: false, freezeMode: 'contest', freezeAtSeconds: null,
        goldCount: 2, silverCount: 0, bronzeCount: 0, goldCitation: '金奖', silverCitation: '银奖', bronzeCitation: '铜奖',
        medalSameScore: true, podiumEnabled: true, podiumBasis: 'team', podiumTie: 'shared',
        podiumNames: ['赛会冠军'], medalRanking: 'team', firstSolve: true, rowsPerScreen: 12,
        autoplay: true, autoplaySpeed: 4, autoStopAtMedals: true, startScreen: 'splash', showSchool: true,
    };
    const medal = { id: 'medal-gold', teamIds: ['a', 'b'], awardType: 'medal', citation: '金奖', displayMode: 'detail' } as const;
    const sharedMedal = { ...medal, teamIds: [...medal.teamIds] };
    const list = { id: 'service-award', teamIds: ['b', 'a'], awardType: 'other', citation: '协作特别奖', displayMode: 'list' } as const;
    const listAward = { ...list, teamIds: [...list.teamIds] };
    const contest = {
        contestId: 'final', name: '测试赛', startTime: '', durationMs: 3600000, freezeDurationMs: 600000,
        scoringMode: 'hydro' as const, penaltyMinutes: 20, unofficialFirstSolve: false, firstSolveEnabled: true,
        teams: [{ id: 'a', name: '甲队', organizationName: '北城学校' }, { id: 'b', name: '乙队', organizationName: '南城学校' }]
            .map(team => ({ ...team, displayName: team.name, unrank: false, logo: '', privateAward: '伪造私有奖' })),
        problems: [{ id: 'P', label: 'P', color: '', futureStatus: '未来字段' }],
        submissions: [{
            id: 'hidden-submission', teamId: 'a', problemId: 'P', status: 'solved' as const, contestTime: 3150000, penalty: false,
        }],
        awards: [sharedMedal, listAward],
    };
    const overview = {
        title: contest.name, teamCount: 2, officialCount: 2, problemCount: 1, pendingCount: 1, unjudgedCount: 0,
        freezeAtSeconds: 3000, durationSeconds: 3600, capturedAt: '', ended: true, rehearsal: false,
    };
    return {
        snapshot: contest, config, overview,
        game: {
            contest,
            options: { startScreen: config.startScreen, autoplay: true, privateSetting: '未来字段' },
            initialState: {
                order: ['b', 'a'], freezeTimeMs: 3000000, finalStandings: '未来字段',
                results: {
                    a: [{
                        status: 'pending', attempts: 1, pending: 1, time: 52, timeSeconds: 3150,
                        penaltyCount: 0, firstToSolve: false, concealed: '未来字段',
                    }],
                    b: [{ status: 'unattempted', attempts: 0, pending: 0, time: null, penaltyCount: 0, firstToSolve: false }],
                    private: [{ status: 'solved' }],
                },
            },
            script: [
                { type: 'title' }, { type: 'board' }, { type: 'bottom' },
                { type: 'focus', teamId: 'a', row: 1, auto: true },
                { type: 'reveal', teamId: 'a', problemIndex: 0, fromRow: 1, toRow: 0, auto: true,
                    cell: { status: 'solved', attempts: 1, pending: 0, time: 52, timeSeconds: 3150, penaltyCount: 0, firstToSolve: true } },
                { type: 'focus', teamId: 'b', row: 1, auto: false },
                { type: 'honor', teamId: 'b', row: 1, awards: [sharedMedal], firstSolve: false, page: true, auto: false },
                { type: 'focus', teamId: 'a', row: 0, auto: false },
                { type: 'honor', teamId: 'a', row: 0, awards: [sharedMedal], firstSolve: false, page: false, auto: false },
                { type: 'roll', award: listAward, teamIds: ['b', 'a'], auto: false },
                { type: 'finale', podium: [{ place: 0, name: '赛会冠军', teamIds: ['a'] }] },
            ],
            meta: {
                pendingCount: 1, discardedUnjudged: 0, totalSubmissions: 1, teamCount: 2, problemCount: 1,
                scriptLength: 11, boundary: { row: 1, teamId: 'b' },
            },
        },
    };
}

async function open(sessions: ResolverSessions, id: string) {
    return sessions.get(scope, id);
}

describe('script sessions', () => {
    it('stores the phase-one script, uses a dense position and keeps the scope and token checks', async () => {
        const { db, tables } = previewDatabase();
        const sessions = new ResolverSessions(db);
        await sessions.ensureIndexes();
        const input = payload();
        const session = await sessions.create(scope, input);
        const read = await sessions.read(session);
        expect(read.config.renderer).toBe('standard');
        expect(read.game.options.renderer).toBe('standard');
        expect(read.game.id).toBe(session._id);
        expect(read.game.script).toEqual(input.game.script);
        expect(read.game).not.toHaveProperty('steps');
        expect(read.snapshot).toEqual(input.snapshot);
        expect(sessions.playback(session)).toEqual({ index: 0, revision: 0, currentAction: 1, totalActions: 15 });
        await expect(sessions.get({ ...scope, ownerId: 8 }, session._id)).rejects.toMatchObject({ status: 404 });
        await expect(sessions.find('other', scope.contestId, session._id)).resolves.toBeNull();
        expect(await sessions.find(scope.domainId, scope.contestId, session._id)).toMatchObject({ _id: session._id });
        expect(() => sessions.checkToken(session, session.controlToken)).not.toThrow();
        expect(() => sessions.checkToken(session, '0'.repeat(64))).toThrow('滚榜控制令牌无效');
        for (const invalid of [-1, 15, 2.5, Number.NaN]) {
            await expect(sessions.move(session, invalid, 0)).rejects.toMatchObject({ status: 400 });
        }
        await expect(sessions.move(session, 1, -1)).rejects.toMatchObject({ status: 400 });
        await sessions.remove(session);
        expect(tables.get('xcpcio.resolver.chunks')?.size).toBe(0);
        await expect(open(sessions, session._id)).rejects.toMatchObject({ status: 404 });
    });

    it('accepts only one concurrent move for a revision and reopens at the committed position', async () => {
        const { db } = previewDatabase();
        const first = new ResolverSessions(db);
        const second = new ResolverSessions(db);
        const session = await first.create(scope, payload());
        const other = await open(second, session._id);
        const results = await Promise.all([first.move(session, 1, 0), second.move(other, 3, 0)]);
        expect(results.map(result => result.status).sort()).toEqual([200, 409]);
        expect(results[0].playback).toEqual(results[1].playback);
        const reopen = await open(new ResolverSessions(db), session._id);
        expect(reopen.revision).toBe(1);
        expect(first.playback(reopen)).toEqual(results[0].playback);
    });
});

describe('audience projection', () => {
    it('publishes each reveal and award only at the corresponding operation', async () => {
        const { db } = previewDatabase();
        const sessions = new ResolverSessions(db);
        let session = await sessions.create(scope, payload());
        const id = session._id;
        const title = await sessions.spectator(session);
        const wire = JSON.stringify(title);
        for (const hidden of ['未来字段', 'hidden-submission', '伪造私有奖', '赛会冠军', '协作特别奖', 'boundary', 'scriptLength', 'totalActions']) {
            expect(wire).not.toContain(hidden);
        }
        expect(title.game.initialState.results.a[0]).toMatchObject({ status: 'pending', pending: 1 });
        expect(Object.keys(title.game.initialState.results)).toEqual(['a', 'b']);
        expect(title.game.contest).not.toHaveProperty('awards');
        expect(title.game.contest).not.toHaveProperty('submissions');
        expect(title.game.options.openingMedalCounts.gold).toBe(2);
        expect(title.game.operations).toEqual([{ type: 'title', eventIndex: 0, position: 0 }]);
        const move = async (position: number) => {
            const before = session;
            await sessions.move(session, position, session.revision);
            session = await open(sessions, id);
            return sessions.audience(session, id, before.revision, before.index);
        };

        await move(3);
        const focus = await move(4);
        expect(focus).toMatchObject({ delta: { from: 3, operations: [{ type: 'problem', teamId: 'a', problemIndex: 0, eventIndex: 4, position: 4 }] } });
        expect(JSON.stringify(focus)).not.toMatch(/solved|cell|fromRow|toRow|auto/);
        const result = await move(5);
        expect(result).toMatchObject({ delta: { from: 4, operations: [{ type: 'reveal', cell: { status: 'solved', timeSeconds: 3150 }, fromRow: 1, toRow: 0 }] } });

        const firstAward = await move(7);
        expect(firstAward).toMatchObject({ delta: { operations: [{ type: 'focus' }, { type: 'honor', awards: [{ teamIds: ['b'] }] }] } });
        const receiving = await move(11);
        expect(JSON.stringify(receiving)).not.toContain('协作特别奖');
        expect(receiving).toMatchObject({ delta: { operations: [
            { type: 'teamAward' }, { type: 'return' }, { type: 'focus' }, { type: 'honor', awards: [{ teamIds: ['a'] }] },
        ] } });
        const awardList = await move(12);
        expect(awardList).toMatchObject({ delta: { operations: [{ type: 'roll', teamIds: ['b', 'a'], award: { teamIds: ['b', 'a'] } }] } });
        expect(JSON.stringify(awardList)).not.toContain('赛会冠军');
        const finale = await move(14);
        expect(finale).toMatchObject({ delta: { from: 12, operations: [{ type: 'return' }, {
            type: 'finale', podium: [{ place: 0, name: '赛会冠军', teamIds: ['a'] }],
        }] } });

        expect(await sessions.audience(session, id, session.revision, session.index)).toEqual({
            playback: { index: 14, revision: session.revision, currentAction: 15 },
        });
        for (const [known, revision, index] of [
            ['another-session', session.revision, 14], [id, session.revision - 2, 11],
            [id, undefined, 14], [id, session.revision, undefined], [id, session.revision - 1, 11],
        ] as const) expect(await sessions.audience(session, known, revision, index)).toHaveProperty('game');

        const rewind = await move(4);
        expect(rewind).toMatchObject({ game: { initialState: { results: { a: [{ status: 'pending' }] } } }, playback: { index: 4 } });
        expect(JSON.stringify(rewind)).not.toMatch(/协作特别奖|赛会冠军|solved/);
        if ('game' in rewind) expect(rewind.game.operations).toHaveLength(5);
    });

    it('provides the full host read and a separate released audience snapshot to the caller', async () => {
        const { db } = previewDatabase();
        const sessions = new ResolverSessions(db);
        const created = await sessions.create(scope, payload());
        const host = await open(sessions, created._id);
        sessions.checkToken(host, created.controlToken);
        const input = await sessions.read(host);
        expect(input.game.script.at(-1)?.type).toBe('finale');
        expect(input.game.contest.submissions[0].id).toBe('hidden-submission');
        expect(sessions.playback(host).index).toBe(0);

        const audience = await sessions.find(scope.domainId, scope.contestId, created._id);
        const snapshot = await sessions.spectator(audience!);
        expect(snapshot.playback.index).toBe(0);
        expect(snapshot.game.operations.map(operation => operation.type)).toEqual(['title']);
        expect(JSON.stringify(snapshot)).not.toMatch(/协作特别奖|赛会冠军|hidden-submission/);
    });

    it('keeps private placement awards out of earlier snapshots and deltas at their original positions', async () => {
        const { db } = previewDatabase();
        const input = payload();
        const rank = (id: string, teamId: string, citation: string) => ({
            id, citation, teamIds: [teamId], awardType: 'rank', displayMode: 'detail' as const,
        });
        const runnerUp = rank('podium-runner-up', 'b', '赛会亚军');
        const winner = rank('podium-champion', 'a', '赛会冠军');
        const medal = { id: 'medal-silver', citation: '银奖', teamIds: ['b'], awardType: 'medal', displayMode: 'pause' as const };
        input.game.script = [
            { type: 'title' }, { type: 'board' },
            { type: 'focus', teamId: 'b', row: 1, auto: false },
            { type: 'honor', teamId: 'b', row: 1, awards: [runnerUp, medal], auto: false, page: true, firstSolve: false },
            { type: 'focus', teamId: 'a', row: 0, auto: false },
            { type: 'honor', teamId: 'a', row: 0, awards: [winner], auto: false, page: true, firstSolve: false },
            { type: 'finale', podium: [
                { place: 0, name: winner.citation, teamIds: ['a'] }, { place: 1, name: runnerUp.citation, teamIds: ['b'] },
            ] },
        ];
        const sessions = new ResolverSessions(db);
        const created = await sessions.create(scope, input);
        await sessions.move(created, 9, 0);
        const beforeFinale = await open(sessions, created._id);
        const snapshot = await sessions.spectator(beforeFinale);
        expect(snapshot.game.operations).toHaveLength(10);
        expect(snapshot.game.operations[3]).toMatchObject({ type: 'honor', awards: [{ citation: '银奖' }] });
        for (const i of [4, 5, 7, 8, 9]) expect(snapshot.game.operations[i]).toEqual({
            position: i, type: 'hold', eventIndex: i < 7 ? 3 : 5,
        });
        expect(JSON.stringify(snapshot)).not.toMatch(/赛会冠军|赛会亚军|podium/);
        const state = new PlaybackState(snapshot.game);
        state.seek(snapshot.game.operations);
        expect(state).toMatchObject({ index: 9, screen: 'board', awardPage: null, podium: [] });
        expect(state.publishedAwards.get('b')).toEqual([medal]);
        const delta = await sessions.audience(beforeFinale, created._id, 0, 0);
        expect(delta).toHaveProperty('delta');
        expect(JSON.stringify(delta)).not.toMatch(/赛会冠军|赛会亚军|podium/);
        expect((await sessions.read(beforeFinale)).game.script[5]).toMatchObject({ awards: [winner] });

        await sessions.move(beforeFinale, 10, 1);
        const finale = await open(sessions, created._id);
        expect(await sessions.audience(finale, created._id, 1, 9)).toMatchObject({
            delta: { from: 9, operations: [{ position: 10, type: 'finale', podium: [
                { name: winner.citation, teamIds: ['a'] }, { name: runnerUp.citation, teamIds: ['b'] },
            ] }] },
        });
    });
});

describe('upgrading a stored session', () => {
    it.each([undefined, 'ccpcoj2'] as const)('swaps one complete chunk generation and preserves the callback renderer %s', async renderer => {
        const { db, tables } = previewDatabase();
        const input = payload();
        const raw = { opaque: 'provided to the integration adapter' };
        const saved: ResolverSession = {
            ...scope, _id: 'saved', ready: true, controlToken: 'a'.repeat(64), createdAt: new Date(), updatedAt: new Date(),
            config: { ...input.config, renderer: 'ccpcoj' }, overview: input.overview,
            index: 17, actions: [0, 17], revision: 6, chunks: 1, previousIndex: 0,
        };
        input.config.showSchool = false;
        if (renderer !== undefined) input.config.renderer = renderer;
        await db.collection('xcpcio.resolver.sessions').insertOne(saved);
        await db.collection('xcpcio.resolver.chunks').insertOne({
            _id: 'saved/0', sessionId: 'saved', sequence: 0, data: Buffer.from(JSON.stringify(raw)).toString('base64'),
        });
        let called = 0;
        let release!: () => void;
        const simultaneous = new Promise<void>(resolve => { release = resolve; });
        const upgrade = vi.fn(async (value: unknown, session: Readonly<ResolverSession>) => {
            expect(value).toEqual(raw);
            expect(session.index).toBe(17);
            expect(session.config.renderer).toBe('ccpcoj');
            if (++called === 2) release();
            await simultaneous;
            return { payload: input, index: 5 };
        });
        const first = new ResolverSessions(db, { upgrade });
        const second = new ResolverSessions(db, { upgrade });
        const [one, two] = await Promise.all([open(first, saved._id), open(second, saved._id)]);
        expect(one.chunkKey).toBe(two.chunkKey);
        expect(one).toMatchObject({ _id: saved._id, index: 5, revision: 7, controlToken: saved.controlToken, actionCount: 15 });
        expect(one).not.toHaveProperty('previousIndex');
        expect(one).not.toHaveProperty('actions');
        expect(upgrade).toHaveBeenCalledTimes(2);
        expect(one.config).toStrictEqual(input.config);
        expect(two.config).toStrictEqual(input.config);
        expect((await open(second, saved._id)).config).toStrictEqual(input.config);
        const upgraded = await second.read(two);
        expect(upgraded.config).toStrictEqual(input.config);
        expect(upgraded.game).toMatchObject({ id: saved._id, script: input.game.script, options: { showSchool: false } });
        expect(upgraded.game.options.renderer).toBe(renderer);
        expect((await second.spectator(two)).game.options.renderer).toBe(renderer);
        expect(await second.audience(two, two._id, 6, 0)).toHaveProperty('game');
        const chunks = tables.get('xcpcio.resolver.chunks')!;
        expect([...chunks.values()].map(chunk => chunk.sessionId)).toEqual([one.chunkKey]);
        expect(await first.move(one, 6, one.revision)).toMatchObject({ status: 200 });
        expect(await second.move(saved, 5, 6)).toMatchObject({ status: 409, playback: { index: 6, revision: 8 } });
        expect(await open(second, saved._id)).toMatchObject({ index: 6, revision: 8 });
        expect(upgrade).toHaveBeenCalledTimes(2);
        await second.remove(two);
        expect(chunks.size).toBe(0);
    });
});
