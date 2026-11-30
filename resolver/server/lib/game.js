import { withFreezeOptions, judgementVisible } from '../../public/js/freeze.js';
import { configuredAwards } from '../../public/js/medals.js';
import { LIMITS, jsonBytes } from './limits.js';
import { normalizeContest, normalizeOptions } from './contest-model.js';
import { buildScript, computeCells } from './steps.js';

/** Public contract shape for one result cell. */
function publicCell(cell) {
  return {
    status: cell.status,
    attempts: cell.attempts,
    time: cell.time,
    ...(cell.timeSeconds !== undefined ? { timeSeconds: cell.timeSeconds } : {}),
    pending: cell.pending,
    firstToSolve: cell.firstToSolve,
    penaltyCount: cell.penaltyCount ?? cell._penaltyCount ?? 0,
  };
}

function publicResults(results) {
  return Object.fromEntries(Object.entries(results).map(([teamId, cells]) => [teamId, cells.map(publicCell)]));
}

function publicContest(contest) {
  return {
    contestId: contest.contestId, freezeSource: contest.freezeSource,
    scoringMode: contest.scoringMode,
    ...(contest.tieBreak ? { tieBreak: contest.tieBreak } : {}),
    name: contest.name,
    formalName: contest.formalName,
    startTime: contest.startTime,
    durationMs: contest.durationMs,
    freezeDurationMs: contest.freezeDurationMs,
    penaltyMinutes: contest.penaltyMinutes,
    logo: contest.logo,
    problems: contest.problems.map((p) => ({
      id: p.id,
      label: p.label,
      name: p.name,
      rgb: p.rgb,
    })),
    organizations: contest.organizations.map((o) => ({
      id: o.id,
      name: o.name,
      formalName: o.formalName,
      country: o.country,
      logo: o.logo,
      logoSource: o.logoSource,
      logoOverride: o.logoOverride === true,
    })),
    teams: contest.teams.map((t) => ({
      id: t.id,
      name: t.name,
      displayName: t.displayName,
      unrank: t.unrank,
      unofficial: t.unofficial,
      logoOverride: t.logoOverride,
      organizationId: t.organizationId,
      organizationName: t.organizationName,
      formalName: t.formalName,
      country: t.country,
      logo: t.logo,
      logoSource: t.logoSource,
      photo: t.photo,
      ...(t.members ? { members: t.members.slice() } : {}),
    })),
    awards: contest.awards.map((a) => ({
      id: a.id,
      citation: a.citation,
      teamIds: a.teamIds.slice(),
      displayMode: a.displayMode,
      awardType: a.awardType,
    })),
  };
}

function prepareScript(playbackContest, opts) {
  const finalView = computeCells(playbackContest, { frozen: false });
  const prepared = { ...finalView.contest, awards: configuredAwards(finalView.contest, opts, finalView.standings) };
  return { prepared, script: buildScript(prepared, opts) };
}

function gameSnapshot({ opts, playbackContest, prepared: c, frozenView }, meta) {
  const id = meta && typeof meta === 'object' ? meta.id : undefined;
  // A compact public timeline also allows an existing 2D session to be played in 3D.
  const teamIndices = new Map(c.teams.map((t, i) => [t.id, i]));
  const problemIndices = new Map(c.problems.map((p, i) => [p.id, i]));
  const replay = c.submissions.filter(s => s.contestTime >= 0 && s.contestTime < c.durationMs && s.contestTime <= frozenView.freezeTimeMs
    && teamIndices.has(s.teamId) && problemIndices.has(s.problemId) && judgementVisible(c, s, true))
    .sort((a, b) => a.contestTime - b.contestTime)
    .map(s => [s.contestTime, teamIndices.get(s.teamId), problemIndices.get(s.problemId), Number(s.status === 'solved')]);
  return {
    ...(id ? { id: String(id) } : {}),
    contest: publicContest(c),
    options: opts,
    initialState: {
      replay,
      frozen: c.freezeDurationMs > 0,
      contestTimeMs: c.freezeDurationMs > 0 ? frozenView.freezeTimeMs : c.durationMs,
      order: frozenView.order.slice(),
      results: publicResults(frozenView.results),
    },
    meta: {
      pendingCount: frozenView.pendingCount,
      discardedUnjudged: playbackContest.discardedUnjudged || 0,
      totalSubmissions: frozenView.totalSubmissions,
      teamCount: c.teams.length,
      problemCount: c.problems.length,
    },
  };
}

function limitedGame(game) {
  jsonBytes(game, LIMITS.gameBytes, '滚榜会话');
  return game;
}

export function buildScriptGame(contest, options, meta = {}) {
  const opts = normalizeOptions(options);
  const playbackContest = withFreezeOptions(normalizeContest(contest), opts);
  const { prepared, script } = prepareScript(playbackContest, opts);
  const snapshot = gameSnapshot({ opts, playbackContest, prepared, frozenView: script.frozenView }, meta);
  return limitedGame({
    ...snapshot,
    initialState: { ...snapshot.initialState, freezeTimeMs: script.frozenView.freezeTimeMs },
    script: script.events,
    meta: { ...snapshot.meta, boundary: script.boundary, scriptLength: script.events.length },
  });
}
