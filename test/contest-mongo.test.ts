import { ccsStore } from '../lib/ccs/store';
import { ccsFixture } from './ccs-fixture';
import { createSeatStore } from '../lib/seat-store';
import { it, expect, describe, vi, beforeAll, beforeEach, afterAll } from 'vitest';
import { createRequire } from 'node:module';
import { randomUUID } from 'node:crypto';
import { applyBalloons } from '../lib/balloon-routes';
import { applyPrintServers } from '../lib/print-routes';
import { createReactionStore, videoKey } from '../lib/reactions-store';
import { defaultSettings } from '../lib/settings';
import { demoData } from './fixture';
import { applyRecording } from '../lib/recording-routes';
import { RecordingStore } from '../lib/recording-store';
import { juryStore } from '../lib/jury-routes';

vi.mock('hydrooj', async () => {
    const { createRequire } = await import('node:module');
    const require = createRequire(import.meta.url);
    const { ObjectId } = createRequire(require.resolve('hydrooj/package.json'))('mongodb');
    return {
        Handler: class {
            response: any = {};
            user = { _id: 99 };
        },
        ConnectionHandler: class {},
        ObjectId,
        param: () => () => {},
        Types: {},
        ValidationError: class extends Error {},
        PRIV: {},
        PERM: {},
        ContestModel: {
            get: async () => ({ title: 'sample' }),
            getMultiStatus: () => ({ toArray: async () => [{ uid: 1 }, { uid: 2 }] }),
        },
        DocumentModel: { TYPE_CONTEST: 30 },
        RecordModel: {},
        UserModel: { getList: async () => ({ 1: { _id: 1, uname: 'a' }, 2: { _id: 2, uname: 'b' } }) },
    };
});
const hostRequire = createRequire(import.meta.url);
const { MongoClient, ObjectId } = createRequire(hostRequire.resolve('hydrooj/package.json'))('mongodb');
const uri = process.env.CCS_TEST_MONGO_URI || '';
const tid = new ObjectId();
const tdoc: any = {
    domainId: 'demo',
    docId: tid,
    title: 'Test',
    rule: 'acm',
    pids: [100, 101, 102],
    beginAt: new Date(0),
    endAt: new Date(18000000),
};
const key = 'demo/' + tid;
describe.skipIf(!uri)('Contest workflows on isolated MongoDB', () => {
    let client: any, db: any;
    beforeAll(async () => {
        if (!/^mongodb:\/\/(?:127\.0\.0\.1|localhost):\d+\/?$/.test(uri)) throw Error('Use an isolated localhost test instance');
        client = await MongoClient.connect(uri);
        db = client.db('hcb_review_' + randomUUID().replaceAll('-', ''));
    });
    beforeEach(async () => {
        await db.dropDatabase();
    });
    afterAll(async () => {
        await db?.dropDatabase();
        await client?.close();
    });
    function context() {
        const routes: any = {};
        const ctx: any = {
            db,
            Route: (name: string, _url: string, handler: any) => {
                routes[name] = handler;
            },
            Connection: vi.fn(),
            on: vi.fn(),
            broadcast: vi.fn(),
            i18n: { load: vi.fn() },
            injectUI: vi.fn(),
            storage: { del: vi.fn(async () => undefined) },
        };
        return { ctx, routes };
    }
    async function printers() {
        const { ctx, routes } = context();
        applyPrintServers(ctx);
        const servers = db.collection('xcpcio.print.servers');
        const main = {
            _id: new ObjectId(),
            enabled: true,
            lastSeen: new Date(),
            contests: [],
            seatPrefixes: [] as string[],
            printers: [{ name: 'X', status: 'idle' }],
            preferences: {},
            tests: [],
        };
        await db.collection('user').insertMany([
            { _id: 1, seat: 'A01' },
            { _id: 2, seat: 'B02' },
        ]);
        const task = (owner: number) => ({
            _id: new ObjectId(),
            docId: new ObjectId(),
            domainId: 'demo',
            docType: 32,
            parentType: 30,
            parentId: tid,
            owner,
            status: 'pending',
            title: 'a.cpp',
            content: 'int main(){}',
        });
        const poll = async (doc: any, slots = 1) => {
            const h = new routes.xcpcio_print_next();
            h.doc = doc;
            h.request = { body: { slots, receipts: true } };
            await h.post();
            return h.response.body.jobs;
        };
        return { servers, main, poll, task, docs: db.collection('document'), routes };
    }
    it('R07 lets a document printer take over when the only seat-specific PC only prints receipts', async () => {
        const { servers, main, poll, task, docs } = await printers();
        const receipt = {
            ...main,
            _id: new ObjectId(),
            seatPrefixes: ['A'],
            preferences: { X: { enabled: true, kind: 'receipt' } },
        };
        await servers.insertMany([main, receipt]);
        await docs.insertOne(task(1));
        expect(await poll(receipt, 0)).toHaveLength(0);
        expect(await poll(main)).toHaveLength(1);
    });
    it('R07 returns a prefix to the document printer when enabled and online again', async () => {
        const { servers, main, poll, task, docs } = await printers();
        const named = { ...main, _id: new ObjectId(), seatPrefixes: ['A'] };
        await servers.insertMany([main, named]);
        for (const patch of [{ 'printers.0.status': 'offline' }, { 'printers.0.status': 'idle', 'preferences.X.enabled': false }]) {
            await servers.updateOne({ _id: named._id }, { $set: patch });
            await docs.insertOne(task(1));
            expect(await poll(main)).toHaveLength(1);
        }
        await servers.updateOne({ _id: named._id }, { $set: { preferences: {} } });
        await docs.insertOne(task(1));
        expect(await poll(main)).toHaveLength(0);
        expect(await poll(named)).toHaveLength(1);
    });
    it('R08 reaches the first matching seat beyond 2000 older requests in repeated polls', async () => {
        const { servers, main, poll, task, docs } = await printers();
        const other = { ...main, _id: new ObjectId(), seatPrefixes: ['A'] };
        main.seatPrefixes = ['B'];
        await servers.insertMany([main, other]);
        await docs.insertMany([...Array.from({ length: 2000 }, () => task(1)), task(2)]);
        const jobs = [...(await poll(main)), ...(await poll(main))];
        expect(jobs).toHaveLength(1);
    });
    it('R09 rejects an old acknowledgement after reallocation to the same PC', async () => {
        const { servers, main, poll, task, docs, routes } = await printers();
        await servers.insertOne(main);
        const row = task(1);
        await docs.insertOne(row);
        const first = (await poll(main))[0];
        await docs.updateOne({ _id: row._id }, { $set: { xcpcioClaimedAt: new Date(0) } });
        const second = (await poll(main))[0];
        expect(second.id).not.toBe(first.id);
        expect(second.id.split('.')[0]).toBe(first.id.split('.')[0]);
        const h = new routes.xcpcio_print_report();
        h.doc = main;
        h.request = { body: { id: first.id, status: 'printed', printer: 'X' } };
        await expect(h.post()).rejects.toMatchObject({ status: 404 });
        expect((await docs.findOne({ _id: row._id })).status).toEqual('printing');
        h.request.body.id = second.id;
        await h.post();
        await h.post();
        expect((await servers.findOne({ _id: main._id })).stats.printed).toBe(1);
    });
    it('R09 refuses a stale report on a different PC and accepts a pre-upgrade job once', async () => {
        const { servers, main, poll, task, docs, routes } = await printers();
        const other = { ...main, _id: new ObjectId() };
        await servers.insertMany([main, other]);
        const row = task(1);
        await docs.insertOne(row);
        const first = (await poll(main))[0];
        await docs.updateOne({ _id: row._id }, { $set: { xcpcioClaimedAt: new Date(0) } });
        const second = (await poll(other))[0];
        const report = (doc: any, id: string) => {
            const h = new routes.xcpcio_print_report();
            h.doc = doc;
            h.request = { body: { id, status: 'printed', printer: 'X' } };
            return h.post();
        };
        await expect(report(main, first.id)).rejects.toMatchObject({ status: 404 });
        await expect(report(other, String(row.docId))).rejects.toMatchObject({ status: 404 });
        await report(other, second.id);
        const legacy = { ...task(1), status: 'printing', xcpcioServer: String(main._id) };
        await docs.insertOne(legacy);
        await report(main, String(legacy.docId));
        expect((await servers.findOne({ _id: main._id })).stats.printed).toBe(1);
        expect((await servers.findOne({ _id: other._id })).stats.printed).toBe(1);
    });
    it('R09 also binds balloon ticket reports to the exact attempt and counts a replay once', async () => {
        const { ctx } = context();
        let dispose = () => {};
        ctx.effect = (factory: () => () => void) => { dispose = factory(); };
        const { receipts } = applyBalloons(ctx, { loadSettings: async () => defaultSettings });
        try {
            const _id = new ObjectId(), claim = String(new ObjectId()), server = String(new ObjectId());
            const tickets = db.collection('xcpcio.balloons');
            await tickets.insertOne({ _id, contest: key, ticket: { server, status: 'printing', claim, prints: 0 } });
            const report = (id: string) => receipts.report(id, server, 'printed', 'receipt', '');
            expect(await report(`balloon-${_id}`)).toBe(false);
            expect(await report(`balloon-${_id}.${new ObjectId()}`)).toBe(false);
            expect(await report(`balloon-${_id}.${claim}`)).toBe(true);
            expect(await report(`balloon-${_id}.${claim}`)).toBe('duplicate');
            expect((await tickets.findOne({ _id })).ticket.prints).toBe(1);
        } finally { dispose(); }
    });
    function videoSetup() {
        const { ctx } = context(),
            data = demoData();
        const later = { ...data.submissions[0], team_id: '1', timestamp: 120000, submission_id: 'a'.repeat(24) };
        const earlier = { ...later, team_id: '2', timestamp: 60000, submission_id: 'b'.repeat(24) };
        data.submissions = [later];
        const store = createReactionStore(ctx, {
            loadData: async () => data,
            loadSettings: async () => ({ ...defaultSettings, firstSolve: true }),
        });
        const clip = (run: typeof later, time: number) =>
            db
                .collection('xcpcio.recording.clips')
                .insertOne({
                    _id: key + '/' + run.submission_id,
                    contestKey: key,
                    rid: run.submission_id,
                    teamUid: +run.team_id,
                    pid: 100,
                    state: 'ready',
                    readyAt: time,
                    judgedAt: time - 2000,
                    submittedAt: run.timestamp,
                });
        const video = (_rid: string) => store.videos.findOne({ _id: videoKey(key, _rid, 'portrait') });
        return { store, earlier, later, data, clip, video };
    }
    it('R10 never recreates an explicitly removed product after temporarily losing a verdict', async () => {
        const { store, later, data, clip, video } = videoSetup();
        await clip(later, Date.now());
        await store.sync(tdoc, true);
        const row = (await video(later.submission_id))!;
        await store.videos.updateOne({ _id: row._id }, { $set: { state: 'removed', hidden: { by: 1, at: Date.now() } } });
        data.submissions = [];
        await store.sync(tdoc, true);
        data.submissions = [later];
        await store.sync(tdoc, true);
        expect((await video(later.submission_id))?.state).toEqual('removed');
    });
    it('R11 recomputes the previous first solve when a slower earlier submission is accepted', async () => {
        const { store, later, data, earlier, clip, video } = videoSetup();
        await clip(later, Date.now() - 60_000);
        await store.sync(tdoc);
        expect((await video(later.submission_id))?.firstSolve).toBe(true);
        data.submissions.push(earlier);
        await clip(earlier, Date.now());
        store.invalidate(key);
        await store.sync(tdoc);
        expect((await video(earlier.submission_id))?.firstSolve).toBe(true);
        expect((await video(later.submission_id))?.firstSolve).toBe(false);
    });
    it('R12 deletes only the exact files listed by the confirmed recording cleanup', async () => {
        const { ctx, routes } = context();
        applyRecording(ctx, { key: () => key } as any);
        const h = new routes.contest_xcpcio_recordings();
        h.tdoc = tdoc;
        const segments = db.collection('xcpcio.recording.segments');
        const initial = { _id: 's1', contestKey: key, kind: 'archive', path: 'old', bytes: 100 };
        await segments.insertOne(initial);
        h.args = { payload: JSON.stringify({ kind: 'archive' }) };
        await h.postPreviewDelete();
        const confirmation = h.response.body.confirmation;
        h.args.payload = JSON.stringify({ kind: 'archive', confirmation });
        const original = RecordingStore.prototype.removeSegments;
        const hook = vi.spyOn(RecordingStore.prototype, 'removeSegments').mockImplementationOnce(async function (
            this: RecordingStore,
            filter,
            refresh,
        ) {
            await segments.deleteOne({ _id: 's1' });
            await segments.insertOne({ ...initial, path: 'new' });
            return original.call(this, filter, refresh);
        });
        try {
            await h.postDelete();
        } finally {
            hook.mockRestore();
        }
        expect(ctx.storage.del.mock.calls.flat(2)).not.toContain('new');
        expect(h.response.body).toMatchObject({ deleted: 0, bytes: 0, skipped: 1 });
        expect(await segments.findOne({ _id: 's1' })).toMatchObject({ path: 'new' });
        h.args.payload = JSON.stringify({ kind: 'archive' });
        await h.postPreviewDelete();
        h.args.payload = JSON.stringify({ kind: 'archive', confirmation: h.response.body.confirmation });
        ctx.storage.del.mockRejectedValueOnce(new Error('storage offline'));
        await h.postDelete();
        expect(h.response.body).toMatchObject({ deleted: 0, bytes: 0, failed: 1, skipped: 0 });
        expect(await segments.findOne({ _id: 's1' })).toMatchObject({ path: 'new' });
        await h.postDelete();
        expect(h.response.body).toMatchObject({ deleted: 1, bytes: 100, failed: 0, skipped: 0 });
    });
    it('ignores legacy credits without erasing history and releases overlapping holds independently', async () => {
        const jury = juryStore(db);
        const credits = [{ teamId: '1', from: 60, minutes: 20 }];
        await db.collection('xcpcio.jury').insertOne({ _id: key, credits, holds: [] });
        expect(await jury.load(tdoc)).toEqual({ holds: [] });
        const hold = { pid: 100, since: 0, at: Date.now(), reason: 'data check', by: 1 };
        for (const id of ['manual', 'a', 'b']) await jury.addHold(tdoc, { ...hold, id });
        expect((await db.collection('xcpcio.jury').findOne({ _id: key })).credits).toEqual(credits);
        await jury.removeHold(tdoc, 'a');
        expect((await jury.load(tdoc)).holds.map((x) => x.id)).toEqual(['manual', 'b']);
        await jury.removeHold(tdoc, 'b');
        expect((await jury.load(tdoc)).holds.map((x) => x.id)).toEqual(['manual']);
    });
    it('R16 keeps a newly reassigned address if the owner changes after selecting the rows', async () => {
        const { ctx } = context();
        const store = createSeatStore(ctx);
        const ip = '192.0.2.88';
        const bindings = db.collection('iplogin');
        await bindings.insertOne({ _id: ip, uid: 11 });
        const rows: any = [{ uid: 11, kind: 'user', ips: [ip], missing: false, seat: '01' }];
        await bindings.updateOne({ _id: ip }, { $set: { uid: 12 } });
        const users = db.collection('user');
        const { UserModel } = await import('hydrooj');
        (UserModel as any).coll = users;
        await users.insertMany([{ _id: 11, seat: '02' }, { _id: 12, seat: 3 }]);
        rows.push({ uid: 12, kind: 'user', ips: [], missing: false, seat: '3' });
        const result = await store.clear(rows, { seats: true, ips: true, sessions: false }, {}, 99);
        expect(result).toMatchObject({ seats: 1, ips: 0, conflicts: 2 });
        expect((await bindings.findOne({ _id: ip }))?.uid).toBe(12);
        expect((await users.findOne({ _id: 11 })).seat).toBe('02');
        expect(await store.backup(result.backup)).toMatchObject({ ips: [], seats: [{ uid: 12 }] });
    });
    it.each([249998, 249999, 250000])('R17 preserves Unicode across multiple BSON boundaries at offset %i', async offset => {
        const { ctx } = context();
        const store = ccsStore(ctx);
        const source = ccsFixture();
        source.full.teams[0].name = 'XYZ_MARK';
        const serialize = () => JSON.stringify({ ...source, teamOfUser: [...source.teamOfUser] });
        const index = serialize().indexOf('XYZ_MARK');
        source.contest.title += 'A'.repeat(offset - index);
        source.full.teams[0].name = '𠮷' + '文'.repeat(249997) + '😊';
        expect(serialize().indexOf('𠮷')).toBe(offset);
        await store.freezeSource(key, source);
        const restored = await store.frozenSource(key);
        expect(restored).toEqual(source);
        const contests = db.collection('xcpcio.ccs.contests');
        if (offset === 249999) {
            await db.collection('xcpcio.ccs.snapshots').updateOne({ key, part: 1 }, { $set: { data: 'x' } });
            await expect(store.frozenSource(key)).rejects.toThrow('校验失败');
        } else {
            await contests.updateOne({ _id: key }, { $unset: { snapshotHash: '' } });
            expect(await store.frozenSource(key)).toEqual(source);
        }
    });

    it('R18 keeps a renewed team subscription and persists its hashes beyond idle pruning', async () => {
        const { ctx } = context();
        const store = ccsStore(ctx);
        const contests = db.collection('xcpcio.ccs.contests');
        await contests.insertOne({ _id: key, feedTeams: ['1'], feedTeamSeen: { '1': 5 } });
        await store.updateHashes(key, 'team-1', { 'judgements/run': 'hash' }, []);
        await store.registerTeamView(key, '1');
        expect(await store.pruneTeamViews(key, ['1'], { '1': 5 })).toBe(false);
        const renewed = await contests.findOne({ _id: key });
        expect(renewed.feedTeams).toEqual(['1']);
        expect(await store.pruneTeamViews(key, ['1'], renewed.feedTeamSeen)).toBe(true);
        expect((await contests.findOne({ _id: key })).feedTeams).toEqual([]);
        expect((await ccsStore(ctx).hashes(key, 'team-1')).get('judgements/run')).toBe('hash');
    });
});
