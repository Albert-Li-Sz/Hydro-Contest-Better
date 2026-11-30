const timelines = new WeakMap();

function publicCell(cell) {
  if (!cell) return { status: 'unattempted', attempts: 0, time: null, pending: 0, penaltyCount: 0, firstToSolve: false };
  return {
    status: cell.status, attempts: cell.attempts, time: cell.time,
    ...(cell.timeSeconds === undefined ? {} : { timeSeconds: cell.timeSeconds }),
    pending: cell.pending, penaltyCount: cell.penaltyCount, firstToSolve: cell.firstToSolve,
  };
}

export function publicInitialState({ contest, initialState }) {
  const teams = new Set(contest.teams.map(({ id }) => id));
  const results = initialState.results || {};
  return {
    order: (initialState.order || []).filter(id => teams.has(id)),
    results: Object.fromEntries(Array.from(teams, id => [
      id, Object.hasOwn(results, id) && Array.isArray(results[id])
        ? results[id].slice(0, contest.problems.length).map(publicCell) : [],
    ])),
    ...(Number.isFinite(initialState.freezeTimeMs) ? { freezeTimeMs: initialState.freezeTimeMs } : {}),
  };
}

function releasedAward(award, teamIds) {
  const { id, citation, awardType, displayMode } = award;
  return { id, citation, awardType, displayMode, teamIds };
}

function placementAward(award) {
  return /^(podium-|rank-|winner$)/.test(award.id || '') || ['winner', 'rank'].includes(award.awardType);
}

function timeline(script) {
  const cached = timelines.get(script);
  if (cached) return cached;
  const operations = [];
  const publicOperations = [];
  const firstFocus = new Map();
  const finalRows = new Map();
  script.forEach((event, eventIndex) => {
    const add = (type, fields = {}, releasedFields = fields) => {
      const address = { position: operations.length, eventIndex };
      const operation = { ...address, type, ...fields };
      operations.push(operation);
      if (releasedFields === fields) publicOperations.push(operation);
      else if (releasedFields === null) publicOperations.push({ ...address, type: 'hold' });
      else publicOperations.push({ ...address, type, ...releasedFields });
    };
    switch (event.type) {
      case 'title':
      case 'board':
      case 'bottom':
        add(event.type);
        break;
      case 'focus': {
        const { teamId, row } = event;
        if (!firstFocus.has(row)) firstFocus.set(row, operations.length);
        finalRows.set(teamId, row);
        add('focus', { teamId, row });
        break;
      }
      case 'reveal': {
        const { teamId, problemIndex, cell, fromRow, toRow } = event;
        add('problem', { teamId, problemIndex });
        add('reveal', { teamId, problemIndex, cell: publicCell(cell), fromRow, toRow });
        break;
      }
      case 'honor': {
        const { teamId, row, firstSolve } = event;
        const awards = event.awards.map(award => releasedAward(award, [teamId]));
        const released = awards.filter(award => !placementAward(award));
        const fields = { teamId, row, awards, firstSolve };
        add('honor', fields, released.length === awards.length ? fields : released.length ? { ...fields, awards: released } : null);
        if (event.page) {
          const publicPage = released.some(award => award.displayMode === 'detail');
          add('teamAward', { teamId }, publicPage ? { teamId } : null);
          add('return', {}, publicPage ? {} : null);
        }
        break;
      }
      case 'roll': {
        const teamIds = event.teamIds.slice();
        const fields = { award: releasedAward(event.award, teamIds), teamIds };
        const publicPage = !placementAward(event.award);
        add('roll', fields, publicPage ? fields : null);
        add('return', {}, publicPage ? {} : null);
        break;
      }
      case 'finale':
        add('finale', { podium: event.podium.map(({ place, name, teamIds }) => ({ place, name, teamIds: teamIds.slice() })) });
        break;
      default:
        throw new TypeError('无效的滚榜剧本事件');
    }
  });
  const result = { operations, publicOperations, indices: operations.map(({ position }) => position), firstFocus, finalRows };
  timelines.set(script, result);
  return result;
}

export function operationsFor(game) {
  return timeline(game.script).operations;
}

export function publicOperationsFor(game) {
  return timeline(game.script).publicOperations;
}

export function actionIndicesFor(script) {
  return timeline(script).indices;
}

export function startIndexFor(game) {
  return operationsFor(game)[0]?.position ?? -1;
}

const paces = [
  { focus: 520, verdict: 400, hold: 2800, move: 1.25 },
  { focus: 300, verdict: 270, hold: 2000, move: 1 },
  { focus: 145, verdict: 150, hold: 1300, move: .7 },
];
export const awardPageMs = 5600;

export function playbackPace(speed) {
  if (Number(speed) > 0 && Number(speed) <= 2) return paces[0];
  return Number(speed) >= 8 ? paces[2] : paces[1];
}

export function fastForwardDelayFor(game, index, nextIndex) {
  const current = operationsFor(game)[index];
  const pace = playbackPace(game.options?.autoplaySpeed);
  if (!current || nextIndex <= index) return 0;
  if (current.type === 'roll') return pace.hold + awardPageMs * Math.max(0, Math.ceil(current.teamIds.length / 7) - 1);
  if (current.type === 'teamAward') {
    const awards = game.script[current.eventIndex].awards.length;
    return pace.hold + awardPageMs * Math.max(0, Math.ceil(awards / 6) - 1);
  }
  if (current.type === 'bottom') return pace.focus * 2;
  return current.type === 'reveal' ? pace.verdict + pace.focus : pace.focus;
}

export function nextAutomaticAction(game, actions, position) {
  if (game.options?.autoplay === false) return null;
  const index = actions[position];
  const nextIndex = actions[position + 1];
  const operations = operationsFor(game);
  const current = operations[index];
  const next = operations[nextIndex];
  if (!current || !next || next.type === 'finale') return null;
  const auto = game.script[current.eventIndex].auto;
  const nextAuto = game.script[next.eventIndex].auto;
  if (!(auto && (nextAuto || next.type === 'focus') || current.type === 'bottom' && nextAuto)) return null;
  return { index: nextIndex, delay: fastForwardDelayFor(game, index, nextIndex) };
}

export function medalTier(award) {
  const id = String(award.id || '').toLowerCase();
  const tier = /(?:^|[-_])(gold|silver|bronze)(?:$|[-_])/.exec(id)?.[1];
  if (award.awardType !== 'medal' && !/^(?:medal[-_]\w+|\w+[-_]medal)$/.test(id)) return null;
  if (tier) return tier;
  const citation = String(award.citation || '');
  return /\b(gold|silver|bronze)\b/i.exec(citation)?.[1].toLowerCase()
    || ({ 金: 'gold', 银: 'silver', 铜: 'bronze' })[/[金银铜]/.exec(citation)?.[0]] || null;
}

export function tierOrder(award) {
  const id = award.id || '';
  if (id === 'honors') return 1;
  if (id === 'high-honors') return 2;
  if (id === 'highest-honors') return 3;
  const medal = medalTier(award);
  if (medal) return { bronze: 4, silver: 5, gold: 6 }[medal];
  return placementAward(award) ? 7 : 0;
}

export const hasRows = game => timeline(game.script).firstFocus.size > 0;

export function awardStops(game) {
  const { firstFocus, finalRows } = timeline(game.script);
  const lowest = new Map();
  for (const award of game.contest.awards || []) {
    const tier = tierOrder(award);
    if (!tier || award.displayMode === 'ignore') continue;
    for (const id of award.teamIds) {
      const row = finalRows.get(id);
      if (row !== undefined) lowest.set(tier, Math.max(lowest.get(tier) ?? -1, row));
    }
  }
  const stops = Array.from(lowest.values(), row => firstFocus.get(row) - 1);
  return [...new Set(stops)].filter(stop => stop >= 0).sort((a, b) => a - b);
}

export function teamJump(game, actions, position, delta) {
  const { operations, firstFocus } = timeline(game.script);
  if (!firstFocus.size || !Number.isInteger(delta) || !delta) return null;
  const current = actions[position] ?? -1;
  let row = firstFocus.size;
  for (let i = current; i >= 0; i--) {
    if (operations[i].type !== 'focus') continue;
    row = operations[i].row;
    break;
  }
  const target = Math.max(0, row - delta);
  const stop = (firstFocus.get(target) ?? 0) - 1;
  if (stop < 0 || (delta > 0 ? stop <= current : stop >= current)) return null;
  return stop;
}

export function nextAwardStop(game, actions, position, stops = awardStops(game)) {
  return stops.find(index => index > (actions[position] ?? -1)) ?? null;
}

export function confirmPrevious(armedAt, now) {
  return armedAt !== null && now >= armedAt && now - armedAt <= 1500;
}
