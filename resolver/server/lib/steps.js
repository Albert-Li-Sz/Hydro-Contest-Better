import { DEFAULT_OPTIONS, MS_PER_MINUTE, normalizeContest } from './contest-model.js';
import { inputError, LIMITS } from './limits.js';
import { judgementVisible } from '../../public/js/freeze.js';
import { scoreStandings, updateStandings } from '../../public/js/standings.js';

export function inferAwardType(id) {
  let value;
  try {
    value = String(id ?? '').toLowerCase();
  } catch {
    return 'other';
  }
  if (value === 'winner') return 'winner';
  if (value.startsWith('rank-')) return 'rank';
  if (value.endsWith('-medal')) return 'medal';
  if (value.startsWith('first-to-solve-')) return 'first-to-solve';
  if (value.startsWith('group-winner-')) return 'group';
  if (value.startsWith('organization-winner-')) return 'organization';
  return 'other';
}

function applySubmission(cell, submission, visible, hydro) {
  if (cell.status === 'solved') {
    if (!hydro) cell.attempts += 1;
    return false;
  }

  cell.attempts += 1;
  cell.time = Math.floor(submission.contestTime / MS_PER_MINUTE);
  if (hydro) cell.timeSeconds = Math.floor(submission.contestTime / 1000);

  if (!visible) {
    cell.pending += 1;
    cell.status = 'pending';
  } else if (submission.status === 'solved') {
    cell.status = 'solved';
    cell.pending = 0;
    return true;
  } else {
    if (submission.penalty) cell.penaltyCount += 1;
    if (cell.pending === 0) cell.status = 'failed';
  }
  return false;
}

export function computeCells(input, { frozen = false } = {}) {
  const contest = normalizeContest(input);
  if (contest.missingSubmissionTimes > 0) {
    throw inputError('提交记录缺少时间或含无效时间，无法可靠计算排名');
  }

  const { durationMs, freezeDurationMs } = contest;
  const hydro = contest.scoringMode === 'hydro';
  const teams = new Map(contest.teams.map((team) => [team.id, team]));
  const problemIndices = new Map(contest.problems.map((problem, index) => [problem.id, index]));
  const results = Object.fromEntries(contest.teams.map(({ id }) => [id, contest.problems.map(() => ({
    status: 'unattempted', attempts: 0, time: null, pending: 0, penaltyCount: 0, firstToSolve: false,
    ...(hydro ? { timeSeconds: null } : {}),
  }))]));
  const submissions = contest.submissions.filter(({ teamId, problemId, contestTime }) => (
    teams.has(teamId) && problemIndices.has(problemId) && Number.isFinite(contestTime) && contestTime >= 0 &&
    (durationMs <= 0 || contestTime < durationMs)
  )).sort((a, b) => a.contestTime - b.contestTime);

  const firstSolves = contest.firstSolveEnabled
    ? contest.problems.map(() => ({ time: null, blocked: false, cells: [] }))
    : null;
  for (const submission of submissions) {
    const { teamId, problemId, contestTime } = submission;
    const problemIndex = problemIndices.get(problemId);
    const cell = results[teamId][problemIndex];
    const visible = judgementVisible(contest, submission, frozen);
    const becameSolved = applySubmission(cell, submission, visible, hydro);

    if (!firstSolves || (teams.get(teamId).unrank && !contest.unofficialFirstSolve)) continue;
    const first = firstSolves[problemIndex];
    if (first.blocked || (first.time !== null && contestTime > first.time)) continue;
    if (!visible) {
      first.blocked = true;
      first.cells.length = 0;
    } else if (becameSolved) {
      first.time = contestTime;
      first.cells.push(cell);
    }
  }
  for (const { cells } of firstSolves ?? []) {
    for (const cell of cells) cell.firstToSolve = true;
  }

  let pendingCount = 0;
  for (const cells of Object.values(results)) {
    for (const cell of cells) pendingCount += cell.pending;
  }
  const standings = scoreStandings(contest, results);
  return {
    results, standings, order: standings.map(({ teamId }) => teamId), pendingCount,
    totalSubmissions: submissions.length,
    freezeTimeMs: frozen ? Math.max(0, durationMs - freezeDurationMs) : durationMs,
    frozen, contest,
  };
}

const honorOrder = new Map([['winner', 0], ['rank', 0], ['medal', 1], ['first-to-solve', 2]]);

function indexAwards(awards, teams) {
  const byTeam = new Map(teams.map(({ id }) => [id, { honors: [], rolls: [] }]));
  for (const { id, citation, teamIds, displayMode, awardType } of awards) {
    if (!['detail', 'pause', 'list'].includes(displayMode)) continue;
    const recipients = teamIds.filter((teamId) => byTeam.has(teamId));
    const award = { id, citation, teamIds: recipients, displayMode, awardType };
    const uniqueRecipients = new Set(recipients);
    if (displayMode === 'list') {
      const roll = { award, remaining: uniqueRecipients.size };
      for (const teamId of uniqueRecipients) byTeam.get(teamId).rolls.push(roll);
    } else {
      for (const teamId of uniqueRecipients) byTeam.get(teamId).honors.push(award);
    }
  }
  return byTeam;
}

function emitAwards(emit, { honors, rolls }, teamId, row, auto) {
  if (honors.length) {
    honors.sort((a, b) => (honorOrder.get(a.awardType) ?? 3) - (honorOrder.get(b.awardType) ?? 3));
    emit({
      type: 'honor', teamId, row, awards: honors, auto,
      page: honors.some(({ displayMode }) => displayMode === 'detail'),
      firstSolve: honors.some(({ awardType }) => awardType === 'first-to-solve'),
    });
  }
  for (const roll of rolls) {
    roll.remaining -= 1;
    if (roll.remaining === 0) emit({ type: 'roll', award: roll.award, teamIds: roll.award.teamIds, auto });
  }
}

function findBoundary(frozenView, finalView, { autoplay, autoStopAtMedals, singleStepStartRow }) {
  const lastRow = frozenView.order.length - 1;
  if (!autoplay || lastRow < 0) return { row: null, teamId: null };
  if (singleStepStartRow != null) return { row: Math.min(singleStepStartRow, lastRow), teamId: null };
  if (!autoStopAtMedals) return { row: null, teamId: null };

  const bronzeTeams = new Set();
  for (const { id, citation, teamIds, displayMode, awardType } of finalView.contest.awards) {
    if (displayMode === 'ignore') continue;
    if (/(^|[-_])bronze($|[-_])/i.test(id) || (awardType === 'medal' && /bronze|铜/i.test(citation))) {
      for (const teamId of teamIds) bronzeTeams.add(teamId);
    }
  }
  const frozenRows = new Map(frozenView.order.map((teamId, row) => [teamId, row]));
  const recipient = finalView.standings.findLast(({ teamId, unrank }) => (
    !unrank && bronzeTeams.has(teamId) && frozenRows.has(teamId)
  ));
  return recipient ? { row: frozenRows.get(recipient.teamId), teamId: recipient.teamId } : { row: lastRow, teamId: null };
}

const podiumPlaces = new Map([
  ['winner', 0], ['rank-1', 0], ['podium-champion', 0],
  ['rank-2', 1], ['podium-runner-up', 1],
  ['rank-3', 2], ['podium-third-place', 2],
]);

function buildPodium(awards) {
  const podium = [];
  for (const { id, citation, teamIds } of awards) {
    const place = podiumPlaces.get(id);
    if (place !== undefined) podium.push({ place, name: citation, teamIds: teamIds.slice() });
  }
  return podium.sort((a, b) => a.place - b.place);
}

export function buildScript(input, {
  startScreen = DEFAULT_OPTIONS.startScreen,
  showAwards = DEFAULT_OPTIONS.showAwards,
  autoplay = DEFAULT_OPTIONS.autoplay,
  autoStopAtMedals = true,
  singleStepStartRow = null,
} = {}) {
  const frozenView = computeCells(input, { frozen: true });
  const finalView = computeCells(input, { frozen: false });
  const { contest } = frozenView;
  const boundary = findBoundary(frozenView, finalView, { autoplay, autoStopAtMedals, singleStepStartRow });
  const awardsByTeam = showAwards ? indexAwards(contest.awards, contest.teams) : null;
  const teams = new Map(contest.teams.map((team) => [team.id, team]));
  const standings = frozenView.standings.slice();
  const results = Object.fromEntries(Object.entries(frozenView.results).map(([teamId, cells]) => [teamId, cells.slice()]));
  const events = [];
  const emit = (event) => {
    if (events.length >= LIMITS.steps) throw inputError('滚榜步骤数量超出上限', 413);
    events.push(event);
  };

  if (startScreen === 'splash') emit({ type: 'title' });
  emit({ type: 'board' });
  if (standings.length) emit({ type: 'bottom' });

  let auto = autoplay;
  for (let row = standings.length - 1; row >= 0;) {
    const { teamId } = standings[row];
    if (auto && (teamId === boundary.teamId || (boundary.row !== null && row <= boundary.row))) auto = false;
    emit({ type: 'focus', teamId, row, auto });

    const cells = results[teamId];
    const finalCells = finalView.results[teamId];
    let moved = false;
    for (let problemIndex = 0; problemIndex < cells.length; problemIndex += 1) {
      const cell = finalCells[problemIndex];
      if (cells[problemIndex].status !== 'pending' || (cell.status !== 'solved' && cell.status !== 'failed')) continue;
      cells[problemIndex] = cell;
      // Only the order is used during replay. Each view keeps its original ranks.
      const { from: fromRow, to: toRow } = updateStandings(contest, standings, teams.get(teamId), cells, { ranks: false });
      emit({ type: 'reveal', teamId, problemIndex, cell, fromRow, toRow, auto });
      if (toRow < row) {
        moved = true;
        break;
      }
    }
    if (moved) continue;
    if (awardsByTeam) emitAwards(emit, awardsByTeam.get(teamId), teamId, row, auto);
    row -= 1;
  }

  emit({ type: 'finale', podium: buildPodium(contest.awards) });
  return { frozenView, finalView, events, finalOrder: standings.map(({ teamId }) => teamId), boundary };
}
