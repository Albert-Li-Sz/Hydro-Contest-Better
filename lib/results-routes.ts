import { randomUUID } from 'node:crypto';
import {
    ContestModel, type Context, DocumentModel, Handler, NotFoundError, ObjectId, param, PERM, PRIV,
    StorageService, type Tdoc, Types, ValidationError,
} from 'hydrooj';
import { contestPackage } from './cdp';
import type { BoardData } from './board';
import { resolverCodeBase } from './resolver-data';
import { resultsPage, snapshotOption, type ResultOption } from './results-page';
import { ResultsStore, resultKey, type SnapshotReason } from './results-store';
import { awardsCsv, boardOptions, resultBoard, settled, standingsCsv, type ResultsData } from './results';
import { loadCoaches } from './teams';
import type { BoardSettings } from './settings';
import pkg from '../package.json';

const RECOVERY_MS = 24 * 60 * 60 * 1000;
const INTERVAL_MS = 10_000;
type ContestRef = Pick<Tdoc, 'domainId' | 'docId'>;
type ContestEnd = ContestRef & Pick<Tdoc, 'endAt'>;
const scopeFor = (tdoc: ContestRef) => ({ domainId: tdoc.domainId, contestId: String(tdoc.docId) });
const baseFor = (tdoc: Tdoc) => `/d/${encodeURIComponent(tdoc.domainId)}/contest/${tdoc.docId}`;
const endKey = (tdoc: ContestEnd) => resultKey(scopeFor(tdoc), `end-${tdoc.endAt.getTime()}`);
const unlockKey = (tdoc: Tdoc) => resultKey(scopeFor(tdoc), `unlock-${tdoc.lockAt?.getTime() ?? 0}`);
const warning = (error: unknown) => console.warn('[xcpcio] 成绩快照保存失败', error);

export function applyResults(ctx: Context, dependencies: {
    loadData: (tdoc: Tdoc, realtime: boolean, identity: boolean, staffResults: boolean, saved?: BoardSettings) => Promise<BoardData>;
    loadProblems?: (tdoc: Tdoc) => Promise<ResultsData['problems']>;
    loadSettings: (tdoc: Tdoc) => Promise<BoardSettings>;
}) {
    const store = new ResultsStore(ctx.db);
    const contests = ctx.db.collection('document');

    async function load(tdoc: Tdoc): Promise<ResultsData> {
        const settings = await dependencies.loadSettings(tdoc);
        const [data, problems] = await Promise.all([
            dependencies.loadData(tdoc, true, true, true, settings),
            dependencies.loadProblems?.(tdoc).catch(error => {
                // Problem metadata is optional for replay. Keep results available on a deleted reference.
                console.warn('[xcpcio] 题目信息不可用，滚榜将使用题号', error);
                return undefined;
            }),
        ]);
        if (data.contest.problem_quantity !== tdoc.pids.length) throw new Error('比赛题目数据不完整，无法读取成绩');
        const at = Date.now();
        return {
            data, settings, at, problems, problemIds: [...tdoc.pids], beginAt: tdoc.beginAt.getTime(), endAt: tdoc.endAt.getTime(),
            lockAt: tdoc.lockAt?.getTime() ?? null, unlocked: !!tdoc.unlocked, coaches: await loadCoaches(ctx.db, data.teams.map((team) => Number(team.team_id))),
        };
    }

    async function capture(tdoc: Tdoc, id: string, reason: SnapshotReason,
        details: { label?: string; operator?: number; eventAt?: Date } = {}) {
        await store.save(scopeFor(tdoc), { _id: id, reason, eventAt: new Date(), ...details }, () => load(tdoc));
    }
    // Automatic end snapshots are keyed by the scheduled end (extensions receive a new snapshot).
    const captureEnd = (tdoc: Tdoc) => capture(tdoc, endKey(tdoc), 'end', { eventAt: tdoc.endAt });

    let scanning = false;
    async function scanEnded() {
        if (scanning) return;
        scanning = true;
        try {
            const now = Date.now();
            const ended = await contests.find({
                docType: DocumentModel.TYPE_CONTEST, rule: 'acm',
                endAt: { $gt: new Date(now - RECOVERY_MS), $lte: new Date(now) },
            }).project<ContestEnd>({ docId: 1, domainId: 1, endAt: 1 }).toArray();
            const ids = ended.map(endKey);
            const saved = await store.existing(ids);
            for (const [index, candidate] of ended.entries()) {
                if (saved.has(ids[index])) continue;
                try {
                    const tdoc = await ContestModel.get(candidate.domainId, candidate.docId);
                    // Reload all contest fields, including those added by later Hydro versions.
                    // An edit may also have extended the contest while the scan was underway.
                    if (tdoc?.rule === 'acm' && tdoc.endAt.getTime() === candidate.endAt.getTime()) await captureEnd(tdoc);
                } catch (error) {
                    warning(error);
                }
            }
        } finally {
            scanning = false;
        }
    }

    ctx.on('app/started', async () => {
        await Promise.all([
            store.ensureIndexes(),
            contests.createIndex({ docType: 1, rule: 1, endAt: 1 }, { partialFilterExpression: { docType: DocumentModel.TYPE_CONTEST } }),
        ]).catch(warning);
        ctx.interval(() => { void scanEnded().catch(warning); }, INTERVAL_MS);
        await Promise.all([scanEnded(), store.pruneOrphans(new Date(Date.now() - RECOVERY_MS))]).catch(warning);
    });

    // Hydro's own and the CCS unlock both call ContestModel.unlockScoreboard → contest edit.
    // Observe a transition in this process. Save the previous end snapshot before the flag changes.
    const unlocking = new Map<string, number>();
    ctx.on('contest/before-edit', async (tdoc, patch) => {
        if (tdoc.rule !== 'acm' || !tdoc.lockAt || tdoc.unlocked || !patch.unlocked) return;
        const now = Date.now();
        for (const [key, at] of unlocking) if (now - at > 60_000) unlocking.delete(key);
        unlocking.set(unlockKey(tdoc), now);
        if (tdoc.endAt.getTime() <= now && tdoc.endAt.getTime() > now - RECOVERY_MS) await captureEnd(tdoc).catch(warning);
    });
    ctx.on('contest/edit', async (tdoc) => {
        const id = unlockKey(tdoc);
        if (tdoc.unlocked && unlocking.delete(id)) await capture(tdoc, id, 'unlock').catch(warning);
    });
    ctx.on('contest/del', (domainId, tid) => store.remove({ domainId, contestId: String(tid) }).catch(warning));
    ctx.on('domain/delete', (domainId) => store.remove({ domainId }).catch(warning));

    async function readSource(tdoc: Tdoc, source: string, current = () => load(tdoc)) {
        if (source === 'current') return current();
        const result = await store.read(scopeFor(tdoc), source);
        if (!result) throw new NotFoundError(source.includes('/view-') ? '成绩页面已过期，请刷新后再下载' : '本场比赛没有这个成绩快照');
        return result;
    }
    async function sources(tdoc: Tdoc): Promise<ResultOption[]> {
        return [{ id: 'current', name: '当前成绩' }, ...(await store.list(scopeFor(tdoc))).map(snapshotOption)];
    }

    class ResultsHandler extends Handler {
        tdoc!: Tdoc;
        private current?: Promise<ResultsData>;

        @param('tid', Types.ObjectId)
        async prepare(_domainId: string, tid: ObjectId) {
            this.response.addHeader('Cache-Control', 'no-store');
            this.checkPriv(PRIV.PRIV_USER_PROFILE);
            const tdoc = await ContestModel.get(this.domain._id, tid);
            if (!tdoc || tdoc.rule !== 'acm') throw new NotFoundError('成绩与导出仅支持 ACM 比赛');
            if (!this.user.own(tdoc)) this.checkPerm(PERM.PERM_EDIT_CONTEST);
            this.tdoc = tdoc;
        }

        private readCurrent = () => (this.current ||= load(this.tdoc));

        protected readSource(source: string) {
            return readSource(this.tdoc, source, this.readCurrent);
        }

        @param('board', Types.String, true)
        @param('before', Types.String, true)
        @param('after', Types.String, true)
        @param('filter', Types.String, true)
        @param('saved', Types.String, true)
        async get(_domainId: string, board = 'all', before = '', after = 'current', filter = '', saved = '') {
            const tdoc = this.tdoc;
            const [options, earlier, later] = await Promise.all([
                sources(tdoc), before ? this.readSource(before) : undefined, this.readSource(after),
            ]);
            this.response.template = 'xcpcio_results.html';
            this.response.body = resultsPage({
                tdoc, codeBase: resolverCodeBase(pkg.version), contestUrl: baseFor(tdoc), submissionsUrl: `/d/${encodeURIComponent(tdoc.domainId)}/record/`,
                exportSource: after === 'current' ? await store.pin(scopeFor(tdoc), later) : after,
                selectedBoard: board, beforeId: before, afterId: after, options, before: earlier, after: later, allRows: filter === 'all', saved: saved === '1',
            });
        }

        @param('snapshotName', Types.String, true)
        async post(_domainId: string, snapshotName = '') {
            const label = snapshotName.trim();
            if (label.length > 80) throw new ValidationError('snapshotName', '快照名称最多 80 字');
            await this.limitRate('xcpcio_results_snapshot', 60, 10);
            const id = resultKey(scopeFor(this.tdoc), `manual-${randomUUID()}`);
            await capture(this.tdoc, id, 'manual', { label, operator: this.user._id });
            this.response.redirect = `${baseFor(this.tdoc)}/results?${new URLSearchParams({ saved: '1', before: id })}`;
        }
    }

    class ResultsExportHandler extends ResultsHandler {
        @param('format', Types.String)
        @param('board', Types.String, true)
        @param('source', Types.String, true)
        async get(_domainId: string, format = '', board = 'all', source = 'current') {
            if (format !== 'standings' && format !== 'awards' && format !== 'cdp') throw new NotFoundError('未知的成绩导出格式');
            await this.limitRate('xcpcio_results_export', 60, 20);
            const payload = await this.readSource(source);
            const group = boardOptions(payload).find((option) => option.id === board);
            if (!group) throw new NotFoundError('这个成绩版本没有所选分榜');
            const result = resultBoard(payload, board);
            const state = settled(payload) ? '最终' : '暂定';
            const label = [...`${this.tdoc.title}-${group.name}`.replace(/[\\/:*?"<>|\x00-\x1f]/gu, '-')].slice(0, 140).join('');
            if (format === 'cdp') {
                const zipName = `${label}-${state}-CDP.zip`;
                this.binary(contestPackage(String(this.tdoc.docId), payload, result));
                this.response.type = 'application/zip';
                this.response.disposition = `attachment; filename="cdp.zip"; filename*=UTF-8''${StorageService.encodeRFC5987ValueChars(zipName)}`;
                return;
            }
            const csv = format === 'standings' ? standingsCsv(result) : awardsCsv(result);
            const name = `${label}-${state}${format === 'awards' ? '获奖名单' : '成绩'}.csv`;
            this.binary(Buffer.from(csv));
            this.response.type = 'text/csv; charset=utf-8';
            this.response.disposition = `attachment; filename="${format}.csv"; filename*=UTF-8''${StorageService.encodeRFC5987ValueChars(name)}`;
        }
    }

    ctx.Route('contest_xcpcio_results', '/contest/:tid/results', ResultsHandler);
    ctx.Route('contest_xcpcio_results_export', '/contest/:tid/results/export/:format', ResultsExportHandler);
    ctx.i18n.load('zh', { contest_xcpcio_results: '成绩快照与导出' });
    /** Capture the current results before a jury decision. */
    async function snapshotNow(tdoc: Tdoc, label: string, operator: number) {
        const id = resultKey(scopeFor(tdoc), `manual-${randomUUID()}`);
        await capture(tdoc, id, 'manual', { label, operator });
        return id;
    }
    return { snapshot: snapshotNow, list: (tdoc: Tdoc) => store.list(scopeFor(tdoc)) };
}
