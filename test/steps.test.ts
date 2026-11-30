import assert from 'node:assert/strict';
import { describe, expect, it, vi } from 'vitest';
import { normalizeContest } from '../resolver/server/lib/contest-model.js';
import { buildScript, computeCells, inferAwardType } from '../resolver/server/lib/steps.js';
// @ts-expect-error The retained freeze module has no declaration.
import { withFreezeOptions } from '../resolver/public/js/freeze.js';
import { configuredAwards } from '../resolver/public/js/medals.js';
import { generateRandomContests } from './steps-random';

type Contest = ReturnType<typeof computeCells>['contest'];
type Script = ReturnType<typeof buildScript>;
type Event = Script['events'][number];
type Award = Extract<Event, { type: 'roll' }>['award'];

const stepCap = vi.hoisted(() => ({ value: null as number | null }));
vi.mock('../resolver/server/lib/limits.js', async (importOriginal) => {
  const actual = await importOriginal<{ LIMITS: Record<string, number> }>();
  return {
    ...actual,
    LIMITS: {
      ...actual.LIMITS,
      get steps() { return stepCap.value ?? actual.LIMITS.steps; },
    },
  };
});

const submission = (
  teamId: string, problemId: string, contestTime: number, status: 'solved' | 'failed' | 'pending', penalty = false,
) => ({ teamId, problemId, contestTime, status, penalty });

function rawContest(overrides: Record<string, unknown> = {}) {
  return {
    scoringMode: 'hydro', durationMs: 300_000, freezeDurationMs: 120_000,
    teams: [{ id: 'a' }], problems: ['A', 'B', 'C', 'D'].map((id) => ({ id })), submissions: [],
    ...overrides,
  };
}

function prepared(overrides: Record<string, unknown> = {}): Contest {
  return withFreezeOptions(normalizeContest(rawContest(overrides)), { freezeMode: 'feed' });
}

function movingContest(awards: Award[] = [], unrankC = false) {
  return prepared({
    teams: ['a', 'b', 'c', 'd'].map((id) => ({ id, unrank: unrankC && id === 'c' })), awards,
    submissions: [
      submission('a', 'C', 10_000, 'solved'), submission('b', 'C', 20_000, 'solved'),
      submission('c', 'C', 30_000, 'solved'), submission('d', 'A', 200_000, 'failed', true),
      submission('d', 'B', 220_000, 'solved'), submission('d', 'C', 190_000, 'solved'),
      submission('d', 'D', 230_000, 'failed'), submission('c', 'A', 205_000, 'failed'),
      submission('b', 'A', 215_000, 'failed'),
    ],
  });
}

const award = (
  id: string, teamIds: string[], displayMode: Award['displayMode'], awardType = 'other', citation = id,
): Award => ({ id, citation, teamIds, displayMode, awardType });

const body = (events: Event[]) => events.filter((event) => 'auto' in event);

describe('computeCells', () => {
  it('normalizes raw input and only counts known teams, known problems and in-range submissions', () => {
    const input = rawContest({
      teams: [{ id: 1 }, { id: 2, hidden: true }], problems: [{ id: 7 }, { id: 'B' }],
      submissions: [
        { team_id: 1, problem_id: 7, contest_time: '0:04:59.999', solved: true },
        { team_id: 1, problem_id: 7, contest_time: 0, solved: false },
        { team_id: 3, problem_id: 7, contest_time: 0, solved: true },
        { team_id: 2, problem_id: 7, contest_time: 0, solved: true },
        { team_id: 1, problem_id: 8, contest_time: 0, solved: true },
        { team_id: 1, problem_id: 7, contest_time: -1, solved: true },
        { team_id: 1, problem_id: 7, contest_time: 300_000, solved: true },
        { team_id: 1, problem_id: 7, contest_time: 300_001, solved: true },
      ],
    });
    const view = computeCells(input);
    expect(view.contest.submissions[0]).toMatchObject({ teamId: '1', problemId: '7', contestTime: 299_999 });
    expect(view.results).toEqual({
      '1': [
        { status: 'solved', attempts: 2, time: 4, timeSeconds: 299, pending: 0, penaltyCount: 0, firstToSolve: true },
        { status: 'unattempted', attempts: 0, time: null, timeSeconds: null, pending: 0, penaltyCount: 0, firstToSolve: false },
      ],
    });
    expect(view).toMatchObject({ order: ['1'], totalSubmissions: 2, pendingCount: 0, freezeTimeMs: 300_000, frozen: false });
    expect(view.standings).toMatchObject([{ teamId: '1', rank: 1, solved: 1, time: 4, timeSeconds: 299 }]);
  });

  it.each([undefined, 'invalid', Infinity, NaN])('rejects missing or invalid submission time %s', (contestTime) => {
    const input = rawContest({ submissions: [{ teamId: 'unknown', problemId: 'A', contestTime, status: 'solved' }] });
    expect(() => computeCells(input)).toThrow(expect.objectContaining({
      status: 400, message: '提交记录缺少时间或含无效时间，无法可靠计算排名',
    }));
  });

  it('rejects missing times already recorded during import', () => {
    expect(() => computeCells(rawContest({ missingSubmissionTimes: 2 }))).toThrow(expect.objectContaining({ status: 400 }));
  });

  it('uses the retained normalization of a nonpositive duration and clamps a full freeze to zero', () => {
    const view = computeCells(rawContest({ durationMs: 0, freezeDurationMs: 6 * 60 * 60_000 }), { frozen: true });
    expect(view.contest.durationMs).toBe(5 * 60 * 60_000);
    expect(view.freezeTimeMs).toBe(0);
  });

  it.each([
    { scoringMode: 'hydro', attempts: 3, seconds: { timeSeconds: 63 } },
    { scoringMode: 'icpc', attempts: 6, seconds: {} },
  ])('processes equal times in input order and handles attempts after an AC in $scoringMode', ({ scoringMode, attempts, seconds }) => {
    const view = computeCells(rawContest({ scoringMode, submissions: [
      submission('a', 'A', 240_000, 'pending', true),
      submission('a', 'A', 63_999, 'solved'),
      submission('a', 'A', 63_999, 'failed', true),
      submission('a', 'A', 50_001, 'failed', true),
      submission('a', 'A', 60_000, 'failed'),
      submission('a', 'A', 200_000, 'failed', true),
    ] }));
    expect(view.results.a[0]).toEqual({
      status: 'solved', attempts, time: 1, pending: 0, penaltyCount: 1, firstToSolve: true, ...seconds,
    });
    expect(view.totalSubmissions).toBe(6);
    expect(view.pendingCount).toBe(0);
  });

  it.each([
    { scoringMode: 'hydro', statuses: ['pending', 'solved', 'pending', 'pending'], pending: [2, 0, 1, 1] },
    { scoringMode: 'icpc', statuses: ['pending', 'pending', 'failed', 'pending'], pending: [1, 1, 0, 1] },
  ])('uses $scoringMode freeze visibility and the latest attempt time for pending cells', ({ scoringMode, statuses, pending }) => {
    const input = rawContest({ scoringMode, submissions: [
      submission('a', 'A', 60_100, 'failed', true), submission('a', 'A', 180_001, 'failed', true),
      submission('a', 'A', 240_999, 'failed'), submission('a', 'B', 180_000, 'solved'),
      submission('a', 'C', 181_000, 'failed'), submission('a', 'D', 181_000, 'pending', true),
    ] });
    const frozen = computeCells(input, { frozen: true });
    const final = computeCells(input, { frozen: false });
    expect(frozen.results.a.map((cell) => cell.status)).toEqual(statuses);
    expect(frozen.results.a.map((cell) => cell.pending)).toEqual(pending);
    expect(frozen.results.a[0]).toMatchObject({ time: 4, attempts: 3, penaltyCount: 1, firstToSolve: false });
    expect(frozen.results.a[0].timeSeconds).toBe(scoringMode === 'hydro' ? 240 : undefined);
    expect(frozen.results.a[1].firstToSolve).toBe(scoringMode === 'hydro');
    expect(frozen.results.a[3].penaltyCount).toBe(0);
    expect(frozen).toMatchObject({ frozen: true, freezeTimeMs: 180_000, pendingCount: pending.reduce((a, b) => a + b) });
    expect(final.results.a.map((cell) => cell.status)).toEqual(['failed', 'solved', 'failed', 'pending']);
    expect(final.results.a[0]).toMatchObject({ time: 4, attempts: 3, penaltyCount: 2 });
    expect(final.results.a[1].firstToSolve).toBe(true);
    expect(final.pendingCount).toBe(1);
  });

  it('clears the cell pending count when a later visible acceptance solves it', () => {
    const view = computeCells(rawContest({ submissions: [
      submission('a', 'A', 60_000, 'pending', true), submission('a', 'A', 119_999, 'solved'),
    ] }));
    expect(view.results.a[0]).toEqual({
      status: 'solved', attempts: 2, time: 1, timeSeconds: 119, pending: 0, penaltyCount: 0, firstToSolve: false,
    });
  });

  it.each([
    { firstSolveEnabled: true, unofficialFirstSolve: false, firstA: ['a', 'b'], firstB: ['b'] },
    { firstSolveEnabled: true, unofficialFirstSolve: true, firstA: ['star'], firstB: ['b', 'star'] },
    { firstSolveEnabled: false, unofficialFirstSolve: true, firstA: [], firstB: [] },
  ])('uses exact first-solve times and eligibility ($firstSolveEnabled, $unofficialFirstSolve)', (scenario) => {
    const { firstSolveEnabled, unofficialFirstSolve, firstA, firstB } = scenario;
    const ids = ['a', 'b', 'c', 'star'];
    const view = computeCells(rawContest({
      firstSolveEnabled, unofficialFirstSolve,
      teams: ids.map((id) => ({ id, unrank: id === 'star' })),
      submissions: [
        submission('a', 'A', 15_000, 'failed'), submission('star', 'A', 30_000, 'solved'),
        submission('a', 'A', 63_999, 'solved'), submission('b', 'A', 63_999, 'solved'),
        submission('c', 'A', 64_000, 'solved'), submission('b', 'B', 63_999, 'solved'),
        submission('star', 'B', 63_999, 'solved'),
      ],
    }));
    expect(ids.filter((id) => view.results[id][0].firstToSolve)).toEqual(firstA);
    expect(ids.filter((id) => view.results[id][1].firstToSolve)).toEqual(firstB);
    expect(view.standings.filter((row) => !row.unrank).map(({ rank }) => rank)).toEqual([1, 2, 3]);
  });

  it.each([
    { unresolvedTime: 119_999, marked: [] },
    { unresolvedTime: 120_000, marked: [] },
    { unresolvedTime: 120_001, marked: ['a', 'b'] },
  ])('leaves first solve undecided only for unresolved attempts at or before the first solution ($unresolvedTime)', ({ unresolvedTime, marked }) => {
    const view = computeCells(rawContest({
      teams: [{ id: 'a' }, { id: 'b' }, { id: 'star', unrank: true }],
      submissions: [
        submission('a', 'A', 120_000, 'solved'), submission('b', 'A', 120_000, 'solved'),
        submission('a', 'A', unresolvedTime, 'pending'), submission('b', 'A', 120_000, 'solved'),
        submission('star', 'B', 70_000, 'pending'), submission('b', 'B', 100_000, 'solved'),
      ],
    }));
    expect(view.order.filter((id) => view.results[id][0].firstToSolve).sort()).toEqual(marked);
    expect(view.results.b[1].firstToSolve).toBe(true);
  });
});

describe('buildScript', () => {
  it('focuses each row, reveals left to right and processes the new occupant after upward movement', () => {
    const script = buildScript(movingContest(), { startScreen: 'scoreboard', autoplay: true, autoStopAtMedals: false });
    expect(script.frozenView.order).toEqual(['a', 'b', 'c', 'd']);
    expect(script.finalOrder).toEqual(['d', 'a', 'b', 'c']);
    const transitions = body(script.events).map((event) => event.type === 'reveal'
      ? [event.teamId, event.problemIndex, event.fromRow, event.toRow]
      : event.type === 'focus' && [event.teamId, event.row]);
    expect(transitions).toEqual([
      ['d', 3], ['d', 0, 3, 3], ['d', 1, 3, 3], ['d', 2, 3, 0],
      ['c', 3], ['c', 0, 3, 3], ['b', 2], ['b', 0, 2, 2], ['a', 1],
      ['d', 0], ['d', 3, 0, 0],
    ]);
    expect(script.events.slice(0, 2)).toEqual([{ type: 'board' }, { type: 'bottom' }]);
    expect(script.events.at(-1)).toEqual({ type: 'finale', podium: [] });
    expect(script.events.at(-2)).toEqual({
      type: 'reveal', teamId: 'd', problemIndex: 3, cell: script.finalView.results.d[3], fromRow: 0, toRow: 0, auto: true,
    });
    expect(script.boundary).toEqual({ row: null, teamId: null });
    expect(body(script.events).every((event) => event.auto)).toBe(true);
  });

  it('follows the lowest final official bronze recipient if displaced below the original boundary', () => {
    const contest = movingContest([
      award('regional_BRONZE_prize', ['b', 'c', 'd', 'missing'], 'detail', 'medal'),
    ], true);
    const script = buildScript(contest, { autoplay: true, showAwards: true });
    expect(script.boundary).toEqual({ row: 1, teamId: 'b' });
    expect(script.events.filter((event) => event.type === 'focus').map(({ teamId, row, auto }) => [teamId, row, auto])).toEqual([
      ['d', 3, true], ['c', 3, true], ['b', 2, false], ['a', 1, false], ['d', 0, false],
    ]);
    const boundaryFocus = script.events.findIndex((event) => event.type === 'focus' && event.teamId === 'b');
    expect(body(script.events.slice(0, boundaryFocus)).every((event) => event.auto)).toBe(true);
    expect(body(script.events.slice(boundaryFocus)).every((event) => !event.auto)).toBe(true);
  });

  it('uses the lower final row when official bronze recipients share a rank', () => {
    const contest = prepared({
      teams: [{ id: 'a' }, { id: 'b' }, { id: 'c' }],
      awards: [award('bronze', ['b', 'a'], 'detail', 'medal')],
    });
    const script = buildScript(contest, { autoplay: true });
    expect(script.finalView.standings.map(({ rank }) => rank)).toEqual([1, 1, 1]);
    expect(script.boundary).toEqual({ row: 1, teamId: 'b' });
  });

  it.each([
    ['BRONZE', 'detail', 'other', 'Prize', true],
    ['bronze-extra', 'pause', 'other', 'Prize', true],
    ['region-Bronze', 'list', 'other', 'Prize', true],
    ['summerbronze', 'detail', 'other', 'Prize', false],
    ['tier.bronze.prize', 'detail', 'other', 'Prize', false],
    ['regional-third', 'detail', 'medal', 'Regional bRoNzE', true],
    ['regional-third', 'detail', 'medal', '区域赛铜奖', true],
    ['regional-third', 'detail', 'other', '区域赛铜奖', false],
    ['regional-bronze', 'ignore', 'medal', '区域赛铜奖', false],
  ] as const)('recognizes bronze criteria for %s in %s mode (%s, %s)', (id, mode, type, citation, qualifies) => {
    const contest = movingContest([award(id, ['b'], mode, type, citation)]);
    const script = buildScript(contest, { autoplay: true });
    expect(script.boundary).toEqual(qualifies ? { row: 1, teamId: 'b' } : { row: 3, teamId: null });
    expect(body(script.events)[0].auto).toBe(qualifies);
    if (!qualifies) expect(body(script.events).every((event) => !event.auto)).toBe(true);
  });

  it('uses an explicit row before the medal setting and clamps it to the last row', () => {
    const contest = movingContest([award('medal-bronze', ['a'], 'detail', 'medal')]);
    const explicit = buildScript(contest, { autoplay: true, autoStopAtMedals: false, singleStepStartRow: 2 });
    expect(explicit.boundary).toEqual({ row: 2, teamId: null });
    expect(explicit.events.filter((event) => event.type === 'focus').map(({ auto }) => auto)).toEqual([true, true, false, false, false]);
    const clamped = buildScript(contest, { autoplay: true, singleStepStartRow: 99 });
    expect(clamped.boundary).toEqual({ row: 3, teamId: null });
    expect(body(clamped.events).every((event) => !event.auto)).toBe(true);
  });

  it('makes every body event manual when autoplay is false', () => {
    const contest = movingContest([award('medal-bronze', ['b'], 'detail', 'medal'), award('list', ['c'], 'list')]);
    const script = buildScript(contest, { autoplay: false, showAwards: true, singleStepStartRow: 0 });
    expect(script.boundary).toEqual({ row: null, teamId: null });
    expect(body(script.events).map((event) => event.type)).toEqual(expect.arrayContaining(['focus', 'reveal', 'honor', 'roll']));
    expect(body(script.events).every((event) => !event.auto)).toBe(true);
    expect(script.events.slice(0, 3)).toEqual([{ type: 'title' }, { type: 'board' }, { type: 'bottom' }]);
    expect(script.events.at(-1)).toEqual({ type: 'finale', podium: [] });
  });

  it('emits one honor after the last reveal and keeps category order stable', () => {
    const other = award('regional', ['d'], 'pause');
    const otherWithExtra = { ...other, extra: true };
    const first = award('first-to-solve-B', ['d', 'missing'], 'detail', 'first-to-solve');
    const medal = award('gold-medal', ['d', 'd'], 'pause', 'medal');
    const rank = award('rank-2', ['d'], 'pause', 'rank');
    const winner = award('winner', ['d'], 'detail', 'winner');
    const otherLast = award('service', ['d'], 'pause');
    const pauseOnly = award('mention', ['c'], 'pause');
    const contest = movingContest([
      otherWithExtra, first, medal, rank, winner, otherLast, pauseOnly,
      award('hidden', ['d'], 'ignore'),
    ]);
    const script = buildScript(contest, { showAwards: true, autoplay: true, autoStopAtMedals: false });
    expect(script.events.filter((event) => event.type === 'honor')).toEqual([
      { type: 'honor', teamId: 'c', row: 3, awards: [pauseOnly], page: false, firstSolve: false, auto: true },
      {
        type: 'honor', teamId: 'd', row: 0, awards: [rank, winner, medal, { ...first, teamIds: ['d'] }, other, otherLast],
        page: true, firstSolve: true, auto: true,
      },
    ]);
    expect(script.events.at(-3)).toMatchObject({ type: 'reveal', teamId: 'd', problemIndex: 3 });
    expect(script.events.at(-2)).toMatchObject({ type: 'honor', teamId: 'd' });
  });

  it('rolls a list immediately after its last team settles, in award order when several are ready', () => {
    const last = award('last', ['d', 'missing', 'c', 'd'], 'list');
    const early = award('early', ['b', 'c'], 'list');
    const lastAgain = award('last-again', ['c', 'd'], 'list');
    const contest = movingContest([last, early, lastAgain, award('empty', ['missing'], 'list'), award('mention', ['b'], 'pause')]);
    const { events } = buildScript(contest, { showAwards: true, autoplay: false });
    const displayed = events.filter((event) => event.type === 'roll');
    expect(displayed).toEqual([
      { type: 'roll', award: early, teamIds: ['b', 'c'], auto: false },
      { type: 'roll', award: { ...last, teamIds: ['d', 'c', 'd'] }, teamIds: ['d', 'c', 'd'], auto: false },
      { type: 'roll', award: lastAgain, teamIds: ['c', 'd'], auto: false },
    ]);
    expect(events[events.indexOf(displayed[0]) - 1]).toMatchObject({ type: 'honor', teamId: 'b' });
    expect(events.slice(-4).map((event) => event.type)).toEqual(['reveal', 'roll', 'roll', 'finale']);
    expect(events.at(-4)).toMatchObject({ type: 'reveal', teamId: 'd', problemIndex: 3 });
  });

  it('can honor a settled row even while a higher team can break a shared numerical rank', () => {
    const contest = prepared({
      teams: [{ id: 'a' }, { id: 'b' }], awards: [award('mention', ['b'], 'pause')],
      submissions: [submission('a', 'A', 210_000, 'solved')],
    });
    const script = buildScript(contest, { showAwards: true });
    expect(script.frozenView.standings.map(({ rank }) => rank)).toEqual([1, 1]);
    expect(script.finalView.standings.map(({ rank }) => rank)).toEqual([1, 2]);
    expect(body(script.events).map((event) => event.type)).toEqual(['focus', 'honor', 'focus', 'reveal']);
    expect(script.events.find((event) => event.type === 'honor')).toMatchObject({ teamId: 'b', row: 1 });
    expect(script.finalOrder[1]).toBe('b');
  });

  it('skips honors and rolls when awards are disabled', () => {
    const contest = movingContest([award('winner', ['d'], 'detail', 'winner'), award('shortlist', ['b'], 'list')]);
    const { events } = buildScript(contest, { showAwards: false });
    expect(events.some((event) => event.type === 'honor' || event.type === 'roll')).toBe(false);
    expect(events.at(-1)).toEqual({ type: 'finale', podium: [{ place: 0, name: 'winner', teamIds: ['d'] }] });
  });

  it('includes each podium ID at its mapped place regardless of display mode', () => {
    const prizes = [
      ['rank-3', 2], ['podium-runner-up', 1], ['rank-1', 0], ['winner', 0],
      ['podium-third-place', 2], ['rank-2', 1], ['podium-champion', 0], ['rank-4', null],
    ] as const;
    const contest = prepared({ awards: prizes.map(([id]) => award(id, ['a'], 'ignore', 'other', `Prize for ${id}`)) });
    expect(buildScript(contest).events.at(-1)).toEqual({ type: 'finale', podium: [
      { place: 0, name: 'Prize for rank-1', teamIds: ['a'] },
      { place: 0, name: 'Prize for winner', teamIds: ['a'] },
      { place: 0, name: 'Prize for podium-champion', teamIds: ['a'] },
      { place: 1, name: 'Prize for podium-runner-up', teamIds: ['a'] },
      { place: 1, name: 'Prize for rank-2', teamIds: ['a'] },
      { place: 2, name: 'Prize for rank-3', teamIds: ['a'] },
      { place: 2, name: 'Prize for podium-third-place', teamIds: ['a'] },
    ] });
  });

  it.each(['splash', 'scoreboard'] as const)('emits only the %s opening and finale for an empty contest', (startScreen) => {
    const script = buildScript(prepared({ teams: [] }), { startScreen, showAwards: true, autoplay: true });
    expect(script.events).toEqual([
      ...(startScreen === 'splash' ? [{ type: 'title' }] : []), { type: 'board' }, { type: 'finale', podium: [] },
    ]);
    expect(script.boundary).toEqual({ row: null, teamId: null });
    expect(script.frozenView.order).toEqual([]);
    expect(script.finalOrder).toEqual([]);
  });

  it('accepts the event cap and rejects the next event with status 413', () => {
    const contest = prepared({ submissions: [submission('a', 'A', 220_000, 'solved')] });
    try {
      stepCap.value = 6;
      expect(buildScript(contest).events).toHaveLength(6);
      stepCap.value = 5;
      expect(() => buildScript(contest)).toThrow(expect.objectContaining({ status: 413, message: '滚榜步骤数量超出上限' }));
    } finally {
      stepCap.value = null;
    }
  });
});

describe('inferAwardType', () => {
  it.each([
    ['WINNER', 'winner'], ['rank-1-medal', 'rank'], ['BRONZE-MEDAL', 'medal'],
    ['first-to-solve-A-medal', 'medal'], ['FIRST-TO-SOLVE-A', 'first-to-solve'],
    ['GROUP-WINNER-1', 'group'], ['ORGANIZATION-WINNER-1', 'organization'],
    ['winner-extra', 'other'], [null, 'other'], [undefined, 'other'], [12, 'other'],
    [{ toString: () => 'winner' }, 'winner'],
  ])('infers the type of %s as %s', (id, type) => {
    expect(inferAwardType(id)).toBe(type);
  });

  it('uses other if the award ID cannot be converted to a string', () => {
    expect(inferAwardType(Object.create(null))).toBe('other');
  });
});

function deepFreeze(value: unknown) {
  if (value === null || typeof value !== 'object') return;
  for (const child of Object.values(value)) deepFreeze(child);
  Object.freeze(value);
}

function checkReplay(script: Script) {
  const { frozenView, finalView, events } = script;
  const order = frozenView.order.slice();
  const cells = Object.fromEntries(Object.entries(frozenView.results).map(([id, row]) => [id, row.slice()]));
  const remaining = new Map(Object.entries(cells).map(([id, row]) => {
    const problems = new Set<number>();
    row.forEach((cell, problemIndex) => {
      const final = finalView.results[id][problemIndex];
      if (cell.status === 'pending' && (final.status === 'solved' || final.status === 'failed')) problems.add(problemIndex);
    });
    return [id, problems];
  }));
  const honored = new Map<number, string>();
  for (const event of events) {
    if (event.type === 'reveal') {
      assert.equal(order[event.fromRow], event.teamId, 'reveal starts at the current row');
      assert(remaining.get(event.teamId)?.delete(event.problemIndex), 'reveal belongs to a previously hidden cell and happens once');
      assert(!honored.has(event.fromRow), 'an honored team has no further reveals');
      cells[event.teamId][event.problemIndex] = event.cell;
      order.splice(event.fromRow, 1);
      order.splice(event.toRow, 0, event.teamId);
      for (const [row, teamId] of honored) assert.equal(order[row], teamId, 'each honored team stays at its settled row');
    } else if (event.type === 'honor') {
      assert.equal(remaining.get(event.teamId)?.size, 0, 'an honored team is fully revealed');
      assert.equal(order[event.row], event.teamId, 'honor references the current row');
      assert.equal(finalView.order[event.row], event.teamId, 'honor references the final row');
      assert(!honored.has(event.row), 'one honor per settled row');
      honored.set(event.row, event.teamId);
    }
  }
  for (const problems of remaining.values()) assert.equal(problems.size, 0, 'every expected reveal occurs');
  assert.deepEqual(cells, finalView.results, 'replay reaches the exact final cells');
  assert.deepEqual(order, finalView.order, 'event rows replay to the final order');
  assert.deepEqual(script.finalOrder, order, 'script reports the final replay order');
}

const seed = 0x6d2b79f5;
const contestCount = 500;

it(`satisfies all five script properties across ${contestCount} contests with seed 0x${seed.toString(16)}`, () => {
  const contests = generateRandomContests(seed, contestCount);
  assert.equal(new Set(contests.map(({ teams }) => teams.length)).size, 201);
  assert.equal(new Set(contests.map(({ problems }) => problems.length)).size, 26);
  for (const [index, input] of contests.entries()) {
    try {
      const contest: Contest = withFreezeOptions(normalizeContest(input), { freezeMode: 'feed' });
      const awards = configuredAwards(contest, {
        medalMode: 'custom', goldCount: 1, silverCount: 2, bronzeCount: 3,
        podiumEnabled: true, honorsEnabled: true, firstSolveMode: 'all', firstSolveIncludeUnrank: contest.unofficialFirstSolve,
      }, computeCells(contest).standings);
      const preparedContest = { ...contest, awards };
      const before = structuredClone(preparedContest);
      deepFreeze(preparedContest);
      const options = {
        startScreen: index % 2 === 0 ? 'splash' : 'scoreboard',
        showAwards: index % 5 !== 0, autoplay: index % 3 !== 0, autoStopAtMedals: index % 7 !== 0,
        singleStepStartRow: index % 11 === 0 ? index % 200 : null,
      } as const;
      deepFreeze(options);
      const script = buildScript(preparedContest, options);
      checkReplay(script);
      assert.deepEqual(buildScript(preparedContest, options), script, 'identical input gives identical output');
      assert.deepEqual(preparedContest, before, 'the input contest is unchanged');
    } catch (error) {
      throw new Error(`Random contest ${index}, seed 0x${seed.toString(16)}`, { cause: error });
    }
  }
}, 60_000);
