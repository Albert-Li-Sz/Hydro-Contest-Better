import { FREEZE_DEFAULTS, normalizeFreezeOptions } from '../../public/js/freeze.js';
import { MEDAL_DEFAULTS, normalizeMedalOptions } from '../../public/js/medals.js';
import { PLAYBACK_DEFAULTS, normalizePlaybackOptions } from '../../public/js/playback-options.js';
import { scoreStandings } from '../../public/js/standings.js';
import { LIMITS, inputError, validateContestInput } from './limits.js';
import { DEFAULT_SCHOOL_LOGO } from '../../public/js/logos.js';
import { applySchoolLogos } from '../../public/js/school-logos.js';
import { inferAwardType } from './steps.js';

/** Default game options, matching docs/CONTRACT.md. */
export const DEFAULT_OPTIONS = Object.freeze({
  ...MEDAL_DEFAULTS,
  ...FREEZE_DEFAULTS,
  ...PLAYBACK_DEFAULTS,
  rowsPerScreen: 12,
  speedFactor: 1,
  rowOffset: 0,
  singleStepStartRow: null,
  pauseMs: 1100,
  showLegend: false,
  showAwards: false,
  title: null,
  startScreen: 'splash',
  renderer: 'standard',
});

/** Merge/normalise user options with DEFAULT_OPTIONS. */
export function normalizeOptions(options) {
  const raw = options && typeof options === 'object' ? options : {};
  const opts = { ...DEFAULT_OPTIONS, ...normalizeMedalOptions(raw), ...normalizeFreezeOptions(raw), ...normalizePlaybackOptions(raw) };

  const int = (value, fallback, min, max) => {
    const n = Number(value);
    if (!Number.isFinite(n)) return fallback;
    return Math.min(max, Math.max(min, Math.round(n)));
  };

  opts.rowsPerScreen = int(raw.rowsPerScreen ?? raw.rows_per_screen, DEFAULT_OPTIONS.rowsPerScreen, 1, 100);
  opts.speedFactor = (() => {
    const n = Number(raw.speedFactor);
    return Number.isFinite(n) && n > 0 ? n : DEFAULT_OPTIONS.speedFactor;
  })();
  opts.rowOffset = int(raw.rowOffset, DEFAULT_OPTIONS.rowOffset, 0, 100);

  // Preserve the explicit row override for legacy API clients.
  const singleStepRaw = raw.singleStepStartRow;
  if (singleStepRaw === null || singleStepRaw === undefined || singleStepRaw === '') {
    opts.singleStepStartRow = null;
  } else {
    const singleStep = Number(singleStepRaw);
    opts.singleStepStartRow =
      Number.isFinite(singleStep) && singleStep >= 0 ? Math.min(100000, Math.round(singleStep)) : null;
  }

  const bool = (value, fallback) => {
    if (value === undefined || value === null || value === '') return fallback;
    if (typeof value === 'boolean') return value;
    if (typeof value === 'string') {
      const s = value.trim().toLowerCase();
      return s === 'true' || s === '1' || s === 'yes' || s === 'on';
    }
    return Boolean(value);
  };

  opts.pauseMs = int(raw.pauseMs, DEFAULT_OPTIONS.pauseMs, 0, 600000);
  opts.showLegend = bool(raw.showLegend, DEFAULT_OPTIONS.showLegend);
  opts.showAwards = bool(raw.showAwards, DEFAULT_OPTIONS.showAwards);
  opts.title = raw.title == null || raw.title === '' ? null : String(raw.title);
  if (opts.title && opts.title.length > 200) throw inputError('标题长度不能超过 200 字');
  if (raw.renderer != null && !['2d', 'standard', 'ccpcoj', 'ccpcoj2', '3d'].includes(raw.renderer)) throw inputError('滚榜样式无效');
  // '3d' is the name sessions saved by an early version use for the CCPCOJ 二代 style.
  opts.renderer = raw.renderer === '3d' ? 'ccpcoj2' : raw.renderer == null || raw.renderer === '2d' ? 'standard' : raw.renderer;
  opts.startScreen = raw.startScreen === 'scoreboard' ? 'scoreboard' : 'splash';
  return opts;
}

// ---------------------------------------------------------------------------
// Small parsing helpers
// ---------------------------------------------------------------------------

export const MS_PER_MINUTE = 60_000;

function toNumber(value, fallback = 0) {
  const n = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(n) ? n : fallback;
}

/**
 * Penalty time in minutes. CCS feeds normally carry an integer number of
 * minutes, but some exporters (e.g. DOMjudge) emit an ISO-8601 duration string
 * such as `0:20:00` or `PT20M`; accept both instead of silently falling back.
 */
function toPenaltyMinutes(value, fallback = 20) {
  if (value == null || value === '') return fallback;
  if (typeof value === 'number') {
    return Number.isFinite(value) ? Math.max(0, Math.round(value)) : fallback;
  }
  const s = String(value).trim();
  if (!s) return fallback;
  if (/^\d+(\.\d+)?$/.test(s)) return Number.isFinite(Number(s)) ? Math.max(0, Math.round(Number(s))) : fallback;
  if (s.includes(':') || /^P/i.test(s)) {
    return Math.max(0, Math.round(parseDuration(s) / MS_PER_MINUTE));
  }
  return fallback;
}

function toBool(value) {
  if (typeof value === 'boolean') return value;
  if (typeof value === 'number') return value !== 0;
  if (typeof value === 'string') {
    const s = value.trim().toLowerCase();
    return s === 'true' || s === '1' || s === 'yes';
  }
  return false;
}

/** Parse `H:MM:SS.mmm` (or plain milliseconds / ISO-8601 duration) to ms. */
export function parseDuration(value) {
  if (value == null || value === '') return 0;
  if (typeof value === 'number') return Number.isFinite(value) ? Math.max(0, Math.round(value)) : 0;
  const s = String(value).trim();
  if (!s) return 0;

  // Bare numbers in contest API JSON are milliseconds.
  if (/^-?\d+(\.\d+)?$/.test(s)) return Number.isFinite(Number(s)) ? Math.max(0, Math.round(Number(s))) : 0;

  // ISO-8601 durations (PT5H, P1DT1H30M, ...).
  const iso = /^P(?:(\d+(?:\.\d+)?)D)?(?:T(?:(\d+(?:\.\d+)?)H)?(?:(\d+(?:\.\d+)?)M)?(?:(\d+(?:\.\d+)?)S)?)?$/i.exec(s);
  if (iso) {
    const days = Number(iso[1] || 0);
    const hours = Number(iso[2] || 0);
    const minutes = Number(iso[3] || 0);
    const seconds = Number(iso[4] || 0);
    const ms = (days * 86400 + hours * 3600 + minutes * 60 + seconds) * 1000;
    return Number.isFinite(ms) ? Math.max(0, Math.round(ms)) : 0;
  }

  return Math.max(0, Math.round(parseClock(s) ?? 0));
}

function parseClock(value) {
  if (value == null || (typeof value !== 'string' && typeof value !== 'number')) return null;
  const s = String(value).trim();
  if (/^-?\d+(\.\d+)?$/.test(s)) return Number.isFinite(Number(s)) ? Number(s) : null;
  const match = /^(-?)(\d+):(\d{2}):(\d{2}(?:\.\d+)?)$/.exec(s);
  if (!match || Number(match[3]) >= 60 || Number(match[4]) >= 60) return null;
  const ms = (Number(match[2]) * 3600 + Number(match[3]) * 60 + Number(match[4])) * 1000;
  return Number.isFinite(ms) ? (match[1] ? -ms : ms) : null;
}

/**
 * Parse a contest_time value (`0:27:00.297`). Accepts milliseconds too and
 * keeps negative values (pre-start submissions) so callers can filter them.
 */
export function parseContestTime(value) {
  const ms = parseClock(value);
  return ms == null ? null : Math.round(ms);
}

function parseTimestamp(value) {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value !== 'string') return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(\.\d+)?(Z|[+-]\d{2}(?::?\d{2})?)$/i.exec(value);
  if (!match) return null;
  const [, year, month, day, hour, minute, second, fraction = '', offset] = match;
  const daysInMonth = new Date(Date.UTC(Number(year), Number(month), 0)).getUTCDate();
  if (+month < 1 || +month > 12 || +day < 1 || +day > daysInMonth || +hour > 23 || +minute > 59 || +second > 59) return null;
  const zone = offset.toUpperCase() === 'Z' ? 'Z' : offset.length === 3 ? `${offset}:00` : offset.replace(/^([+-]\d{2})(\d{2})$/, '$1:$2');
  if (zone !== 'Z' && (+zone.slice(1, 3) > 23 || +zone.slice(4) > 59)) return null;
  const t = Date.parse(`${year}-${month}-${day}T${hour}:${minute}:${second}${fraction}${zone}`);
  return Number.isFinite(t) ? t : null;
}

/** Only keep logos/photos the browser can actually load (data: or http(s):). */
export function usableAsset(value) {
  if (typeof value === 'string' && value.startsWith('/d/')) {
    const photo = /^\/d\/([^/?#\\]+)\/contest\/(?:[\da-f]{24}|demo)\/resolver\/photos\/[\da-f]{32}\.jpg$/.exec(value);
    if (!photo) return null;
    try {
      const domain = decodeURIComponent(photo[1]);
      return /^[\p{L}\p{N}._-]+$/u.test(domain) && domain !== '.' && domain !== '..' ? value : null;
    } catch { return null; }
  }
  // HydroXCPCIO: bundled logos and icons are served under the plugin prefix.
  if (typeof value === 'string' && /^\/hydro-resolver\/(?:logos\/[a-f\d]{12}\.webp|assets\/img\/resolver-(?:school|contest)\.svg)$/.test(value)) return value;
  if (value == null) return null;
  if (typeof value === 'string') {
    if (value === DEFAULT_SCHOOL_LOGO) return value;
    return /^(data:|https?:\/\/|\/media\/[a-f0-9]{64}\.(?:png|jpg|webp)$)/i.test(value) ? value : null;
  }
  if (Array.isArray(value)) {
    const refs = value.filter((v) => v && typeof v === 'object' && typeof v.href === 'string');
    if (!refs.length) return null;
    const exact = refs.find((r) => Number(r.width) === 160 && Number(r.height) === 160);
    const candidate = exact || refs[0];
    return usableAsset(candidate.href);
  }
  if (typeof value === 'object' && typeof value.href === 'string') return usableAsset(value.href);
  return null;
}

/** Normalise a plural/singular CCS event-feed type name. */
function singularType(raw) {
  let type = String(raw ?? '')
    .trim()
    .toLowerCase()
    .replace(/_/g, '-');
  if (!type) return null;
  if (type === 'judgement-types' || type === 'judgement-type') return 'judgement-type';
  if (type === 'contest' || type === 'contests') return 'contest';
  if (type === 'state' || type === 'states') return 'state';
  if (type === 'group' || type === 'groups') return 'group';
  if (type === 'organization' || type === 'organizations') return 'organization';
  if (type === 'team' || type === 'teams') return 'team';
  if (type === 'person' || type === 'persons' || type === 'people') return 'person';
  if (type === 'problem' || type === 'problems') return 'problem';
  if (type === 'submission' || type === 'submissions') return 'submission';
  if (type === 'judgement' || type === 'judgements') return 'judgement';
  if (type === 'language' || type === 'languages') return 'language';
  if (type === 'award' || type === 'awards') return 'award';
  if (type === 'run' || type === 'runs') return 'run';
  if (type.endsWith('s')) return type.slice(0, -1);
  return type;
}

function normalizeDisplayMode(value) {
  if (value == null || value === '') return 'detail';
  if (value === true) return 'detail';
  if (value === false) return 'pause';
  const s = String(value).trim().toLowerCase();
  if (s === 'detail' || s === 'pause' || s === 'list' || s === 'ignore') return s;
  return 'detail';
}

// ---------------------------------------------------------------------------
// Event feed parsing
// ---------------------------------------------------------------------------

/** Invalid input error; the HTTP layer maps `status`/`expose` to a 400 response. */
function invalidFeedError(message) {
  const err = new Error(message);
  err.status = 400;
  err.expose = true;
  return err;
}

function eventLines(text) {
  const cleaned = text.replace(/^\uFEFF/, '').trim();
  if (!cleaned) throw invalidFeedError('Event feed is empty');

  // A JSON array (the whole response is one JSON document).
  if (cleaned.startsWith('[')) {
    let parsed;
    try {
      parsed = JSON.parse(cleaned);
    } catch (err) {
      throw invalidFeedError('Invalid event feed: invalid JSON array');
    }
    if (!Array.isArray(parsed)) throw invalidFeedError('Invalid event feed: expected a JSON array');
    return parsed;
  }

  // Try a single JSON document first (covers `{...}` and arrays handled above).
  let single = null;
  try {
    single = JSON.parse(cleaned);
  } catch {
    single = null;
  }
  if (single !== null && typeof single === 'object') {
    if (Array.isArray(single)) return single;
    if (Array.isArray(single.events)) return single.events;
    return [single];
  }

  // Otherwise treat it as JSON Lines.
  const lines = cleaned.split(/\r?\n/);
  const events = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line) continue;
    try {
      events.push(JSON.parse(line));
    } catch (err) {
      throw invalidFeedError(`Invalid event feed: line ${i + 1} is not valid JSON`);
    }
  }
  if (!events.length) throw invalidFeedError('Invalid event feed: no JSON events found');
  return events;
}

/**
 * Parse a CCS Contest API event feed.
 *
 * Accepts JSON Lines or a JSON array; object types may be singular or plural,
 * `op` may be create/update/delete. Deletes are applied gracefully. Returns the
 * normalised contest object described in docs/CONTRACT.md (plus `submissions`).
 */
export function parseEventFeed(text, { scoringMode = 'auto' } = {}) {
  if (typeof text !== 'string') {
    const err = new TypeError('parseEventFeed(text) expects a string');
    err.status = 400;
    err.expose = true;
    throw err;
  }
  if (Buffer.byteLength(text) > LIMITS.feedBytes) throw inputError('事件流文件过大（上限 38 MB）', 413);
  const events = eventLines(text);
  if (events.length > LIMITS.events) throw inputError('事件流记录数量超出上限', 413);
  if (scoringMode === 'auto') {
    // onsite-toolkit emits token tN envelopes and these named groups. Ordinary
    // CCS/DOMjudge streams retain ICPC scoring; no platform selector is needed.
    const groupNames = new Set(events.filter((event) => singularType(event?.type) === 'group').map((event) => event.data?.name));
    scoringMode = groupNames.has('participants') && groupNames.has('observers') &&
      events.some((event) => /^t\d+$/.test(event?.token || '') && singularType(event.type) === 'contest') ? 'hydro' : 'icpc';
  }
  const feedAsset = (value) => {
    const asset = usableAsset(value);
    return scoringMode === 'hydro' && asset && !/^(https?:|data:image\/)/i.test(asset) ? null : asset;
  };

  const store = {
    contest: null,
    state: null,
    group: new Map(),
    organization: new Map(),
    team: new Map(),
    person: new Map(),
    problem: new Map(),
    submission: new Map(),
    judgement: new Map(),
    'judgement-type': new Map(),
    language: new Map(),
    award: new Map(),
    run: new Map(),
  };

  let lastFreezeDurationMs = 0;
  let lastFrozenAt = null;
  const apply = (event) => {
    if (!event || typeof event !== 'object' || Array.isArray(event)) return;
    const type = singularType(event.type);
    if (!type) return;
    const op = String(event.op ?? 'create').toLowerCase();

    const envelopeId = event.id == null ? null : String(event.id);
    const data =
      event.data && typeof event.data === 'object' && !Array.isArray(event.data)
        ? event.data
        : Object.fromEntries(Object.entries(event).filter(([k]) => !['type', 'op', 'id', 'data'].includes(k)));

    if (type === 'state') {
      if (data.frozen) lastFrozenAt = parseTimestamp(data.frozen);
      store.state = { ...(store.state || {}), ...data };
      return;
    }
    if (type === 'map-info') {
      // CDS extension used by the contest floor presentations.
      store.mapInfo = op === 'delete' ? null : { ...(store.mapInfo || {}), ...data };
      return;
    }
    if (type === 'contest') {
      if (op === 'delete') {
        store.contest = null;
        lastFreezeDurationMs = 0; lastFrozenAt = null;
        return;
      }
      const freeze = parseDuration(data.scoreboard_freeze_duration ?? data.scoreboardFreezeDuration ?? data.freeze_duration ?? data.freezeDurationMs);
      if (freeze > 0) lastFreezeDurationMs = freeze;
      store.contest = { ...(store.contest || {}), ...data };
      return;
    }

    const map = store[type];
    if (!(map instanceof Map)) return;

    const id = data.id == null ? envelopeId : String(data.id);
    if (id == null) return;

    if (op === 'delete') {
      map.delete(id);
      return;
    }

    const previous = map.get(id);
    const limit = ({ team: LIMITS.teams, problem: LIMITS.problems, organization: LIMITS.organizations,
      submission: LIMITS.submissions, award: LIMITS.awards })[type] ?? LIMITS.events;
    if (!previous && map.size >= limit) throw inputError(`${type} 数量超出上限 ${limit}`, 413);
    map.set(id, { ...(previous || {}), ...data, id });
  };

  for (const event of events) apply(event);

  if (!store.contest && !store.team.size && !store.problem.size) {
    throw invalidFeedError('Invalid event feed: no contest, team or problem records found');
  }

  const contestData = store.contest || {};
  if (scoringMode === 'hydro' && contestData.scoreboard_type === 'score') {
    throw invalidFeedError('当前 Hydro 适配支持 ACM/XCPC 赛制；OI/IOI 计分赛制暂不支持。');
  }
  const startTime = contestData.start_time ?? contestData.startTime ?? null;
  const startMs = parseTimestamp(startTime);
  const parsedDurationMs = parseDuration(
    contestData.duration ?? contestData.duration_ms ?? contestData.durationMs,
  );
  // A contest without an explicit duration defaults to the ICPC 5 hours.
  const durationMs = parsedDurationMs > 0 ? parsedDurationMs : 5 * 60 * 60 * 1000;
  let freezeDurationMs = parseDuration(
    contestData.scoreboard_freeze_duration ??
      contestData.scoreboardFreezeDuration ??
      contestData.freeze_duration ??
      contestData.freezeDurationMs,
  );

  let freezeSource = freezeDurationMs > 0 ? 'feed' : 'none';
  if (!freezeDurationMs) {
    const fromState = startMs != null && lastFrozenAt != null ? durationMs - (lastFrozenAt - startMs) : 0;
    const recovered = fromState > 0 && fromState <= durationMs ? fromState : lastFreezeDurationMs;
    if (recovered > 0 && recovered <= durationMs) { freezeDurationMs = recovered; freezeSource = 'history'; }
  }

  const judgementTypes = store['judgement-type'];
  const bySubmission = new Map();
  for (const judgement of store.judgement.values()) {
    const submissionId = judgement.submission_id ?? judgement.submissionId;
    if (submissionId == null) continue;
    bySubmission.set(String(submissionId), judgement);
  }

  const submissions = [];
  let missingSubmissionTimes = 0;
  for (const [index, raw] of [...store.submission.entries()]) {
    const id = raw.id == null ? index : String(raw.id);
    const teamId = raw.team_id ?? raw.teamId;
    const problemId = raw.problem_id ?? raw.problemId;
    if (teamId == null || problemId == null) continue;

    let contestTime = raw.contest_time ?? raw.contestTime;
    if (contestTime != null) {
      contestTime = parseContestTime(contestTime);
    } else if (raw.time != null) {
      const wall = parseTimestamp(raw.time);
      contestTime = wall != null && startMs != null ? wall - startMs : null;
    } else {
      contestTime = null;
    }
    if (contestTime == null) missingSubmissionTimes++;

    const judgement = bySubmission.get(id) || bySubmission.get(String(raw.id));
    const type = judgement ? judgementTypes.get(String(judgement.judgement_type_id ?? judgement.judgementTypeId)) : null;

    let status = 'pending';
    let penalty = false;
    if (type) {
      status = toBool(type.solved) ? 'solved' : 'failed';
      penalty = toBool(type.penalty);
      if (scoringMode === 'hydro') {
        // Hydro's CDP export includes FE/IGN as penalties, but its ACM rule excludes them.
        const verdict = String(judgement.judgement_type_id ?? '').toUpperCase();
        penalty = !['AC', 'CE', 'FE', 'IGN'].includes(verdict);
      }
    }

    const languageId = raw.language_id ?? raw.languageId;
    const judgeTimes = judgementTimes(judgement, startMs);
    submissions.push({
      id,
      teamId: String(teamId),
      problemId: String(problemId),
      contestTime,
      status,
      penalty,
      ...(languageId == null ? {} : { languageId: String(languageId) }),
      ...judgeTimes,
    });
  }

  const organizations = [...store.organization.values()].map((o) => ({
    id: String(o.id),
    name: o.name ?? o.formal_name ?? String(o.id),
    formalName: o.formal_name ?? o.formalName ?? null,
    country: o.country ?? null,
    logo: feedAsset(o.logo),
    ...(geoLocation(o.location) ? { location: geoLocation(o.location) } : {}),
  }));
  const groups = [...store.group.values()]
    .filter((g) => g?.id != null && !toBool(g.hidden))
    .map((g) => ({ id: String(g.id), name: String(g.name ?? g.id) }));
  const languages = [...store.language.values()]
    .filter((l) => l?.id != null)
    .map((l) => ({ id: String(l.id), name: String(l.name ?? l.id) }));

  const teams = [...store.team.values()].map((t) => ({
    id: String(t.id),
    label: t.label == null ? String(t.id) : String(t.label),
    name: t.name ?? t.display_name ?? String(t.id),
    displayName: t.display_name ?? t.displayName ?? t.name ?? String(t.id),
    organizationId: t.organization_id == null ? null : String(t.organization_id),
    photo: feedAsset(t.photo),
    logo: feedAsset(t.logo),
    unrank: scoringMode === 'hydro' && (Array.isArray(t.group_ids) ? t.group_ids : []).some((id) =>
      id === 'observers' || store.group.get(String(id))?.name === 'observers'),
    hidden: toBool(t.hidden) || (Array.isArray(t.group_ids) ? t.group_ids : []).some((id) => toBool(store.group.get(String(id))?.hidden)),
    groupIds: Array.isArray(t.group_ids) ? t.group_ids.map(String) : [],
    location: floorLocation(t.location),
  }));

  const problems = [...store.problem.values()].map((p, index) => ({
    id: String(p.id),
    label: p.label ?? String.fromCharCode(65 + index),
    name: p.name ?? null,
    rgb: p.rgb ?? p.color ?? null,
    ordinal: p.ordinal == null ? index : Number(p.ordinal),
    ...(floorLocation(p.location) ? { location: floorLocation(p.location) } : {}),
  }));
  problems.sort((a, b) => (a.ordinal === b.ordinal ? 0 : a.ordinal - b.ordinal));

  const awards = [...store.award.values()]
    .map((a) => {
      const teamIds = Array.isArray(a.team_ids)
        ? a.team_ids.map(String)
        : Array.isArray(a.teamIds)
          ? a.teamIds.map(String)
          : [];
      if (!teamIds.length) return null;
      return {
        id: String(a.id),
        citation: a.citation ?? a.name ?? '',
        teamIds,
        displayMode: normalizeDisplayMode(a.display_mode ?? a.displayMode ?? a.show),
        awardType: a.award_type ?? a.awardType ?? inferAwardType(a.id),
      };
    })
    .filter(Boolean);

  const contest = {
    contestId: contestData.id == null ? null : String(contestData.id),
    freezeSource, missingSubmissionTimes,
    scoringMode,
    name: contestData.name ?? contestData.formal_name ?? 'Contest',
    formalName: contestData.formal_name ?? contestData.formalName ?? null,
    startTime,
    durationMs,
    freezeDurationMs,
    penaltyMinutes: toPenaltyMinutes(contestData.penalty_time ?? contestData.penaltyTime, 20),
    logo: feedAsset(contestData.logo),
    banner: feedAsset(contestData.banner),
    problems: problems.map(({ ordinal, ...p }) => p),
    organizations,
    teams,
    awards,
    submissions,
    groups,
    languages,
    ...(geoLocation(contestData.location) ? { location: geoLocation(contestData.location) } : {}),
    ...(store.mapInfo ? { mapInfo: store.mapInfo } : {}),
  };

  return normalizeContest(contest);
}

// ---------------------------------------------------------------------------
// Contest normalisation
// ---------------------------------------------------------------------------

/** Judgement start/end as contest-relative ms (presentation charts only). */
function judgementTimes(judgement, startMs) {
  if (!judgement) return {};
  const at = (contestTime, wallTime) => {
    const ct = contestTime == null ? null : parseContestTime(contestTime);
    if (ct != null) return ct;
    const wall = wallTime == null ? null : parseTimestamp(wallTime);
    return wall != null && startMs != null ? wall - startMs : null;
  };
  const judgeStart = at(judgement.start_contest_time, judgement.start_time),
    judgeEnd = at(judgement.end_contest_time, judgement.end_time);
  return judgeStart != null && judgeEnd != null ? { judgeStart, judgeEnd } : {};
}

/** Contest API floor position (`team.location`), in metres. */
function floorLocation(value) {
  const x = Number(value?.x), y = Number(value?.y);
  if (!value || !Number.isFinite(x) || !Number.isFinite(y)) return null;
  const rotation = Number(value.rotation);
  return { x, y, rotation: Number.isFinite(rotation) ? rotation : 0 };
}

/** Contest API organization coordinates (`organization.location`). */
function geoLocation(value) {
  const latitude = Number(value?.latitude), longitude = Number(value?.longitude);
  if (!value || !Number.isFinite(latitude) || !Number.isFinite(longitude) ||
      Math.abs(latitude) > 90 || Math.abs(longitude) > 180) return null;
  return { latitude, longitude };
}

function namedRecords(records, limit) {
  return (Array.isArray(records) ? records : [])
    .filter((r) => r && r.id != null)
    .slice(0, limit)
    .map((r) => ({ id: String(r.id), name: String(r.name ?? r.id).slice(0, 200) }));
}

function normalizeStatus(value) {
  const s = String(value ?? '').toLowerCase();
  if (s === 'solved') return 'solved';
  if (s === 'failed') return 'failed';
  return 'pending';
}

function normalizeDurationValue(value, fallback) {
  if (typeof value === 'number') return Math.max(0, Math.round(Number.isFinite(value) ? value : fallback));
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed) return fallback;
    if (/^\d+(\.\d+)?$/.test(trimmed)) return Number.isFinite(Number(trimmed)) ? Math.max(0, Math.round(Number(trimmed))) : fallback;
    return parseDuration(trimmed);
  }
  return fallback;
}

// Hydro: up to ten member names of a team, as plain text.
function teamMembers(value) {
  if (!Array.isArray(value)) return [];
  return value.filter((name) => typeof name === 'string' && name.trim()).slice(0, 10).map((name) => name.trim().slice(0, 64));
}

function groupIdsOf(team) {
  const ids = team.groupIds ?? team.group_ids;
  return Array.isArray(ids) ? ids.slice(0, 20).map((id) => String(id).slice(0, 100)) : [];
}

function normalizeLogo(value) {
  return typeof value === 'string' ? usableAsset(value) : null;
}

function withRecordIds(records = [], prefix) {
  if (records.every((record) => record.id != null)) return records;
  const used = new Set(records.filter((record) => record.id != null).map((record) => String(record.id)));
  return records.map((record, index) => {
    if (record.id != null) return record;
    const base = `${prefix}-${index}`;
    let id = base, suffix = 0;
    while (used.has(id)) id = `${base}-${++suffix}`;
    used.add(id);
    return { ...record, id };
  });
}

/**
 * Return a clean, internally consistent contest object. Accepts contests with
 * camelCase or CCS snake_case fields and fills in cross-references.
 */
export function normalizeContest(input) {
  validateContestInput(input);
  // Reserve explicit IDs before allocating missing ones, including IDs later
  // in the input. Otherwise unrelated records can collapse into one result.
  input = { ...input, ...Object.fromEntries([
    ['teams', 'team'], ['problems', 'problem'], ['organizations', 'org'], ['submissions', 'submission'], ['awards', 'award'],
  ].map(([field, prefix]) => [field, withRecordIds(input[field] || [], prefix)])) };

  const durationRaw = input.durationMs ?? input.duration ?? 5 * 60 * 60 * 1000;
  const parsedDurationMs = normalizeDurationValue(durationRaw, 5 * 60 * 60 * 1000);
  const durationMs = parsedDurationMs > 0 ? parsedDurationMs : 5 * 60 * 60 * 1000;
  const freezeRaw =
    input.freezeDurationMs ??
    input.scoreboard_freeze_duration ??
    input.scoreboardFreezeDuration ??
    input.freezeDuration ??
    0;
  const freezeDurationMs = Math.min(durationMs, normalizeDurationValue(freezeRaw, 0));

  const organizations = (Array.isArray(input.organizations) ? input.organizations : []).map((o, i) => ({
    id: String(o.id ?? `org-${i}`),
    name: o.name ?? o.formalName ?? o.formal_name ?? String(o.id ?? `org-${i}`),
    formalName: o.formalName ?? o.formal_name ?? o.name ?? String(o.id ?? `org-${i}`),
    country: o.country ?? null,
    logo: normalizeLogo(o.logo),
    logoSource: ['hydro', 'default', 'manual', 'library'].includes(o.logoSource) ? o.logoSource : undefined,
    // Web-uploaded organization logos override the team logos for that org.
    logoOverride: o.logoOverride === true || o.logo_override === true,
    ...(geoLocation(o.location) ? { location: geoLocation(o.location) } : {}),
  }));
  const orgById = new Map(organizations.map((o) => [o.id, o]));

  const teams = (Array.isArray(input.teams) ? input.teams : []).filter((t) => !toBool(t.hidden)).map((t, i) => {
    const id = String(t.id ?? `team-${i}`);
    const orgId = t.organizationId ?? t.organization_id;
    const organizationId = orgId == null ? null : String(orgId);
    const org = organizationId == null ? null : orgById.get(organizationId);
    const name = t.name ?? t.displayName ?? t.display_name ?? id;
    const displayName = t.displayName ?? t.display_name ?? t.name ?? id;
    const organizationName = t.organizationName ?? org?.name ?? '';
    const formalName = t.formalName ?? org?.formalName ?? org?.name ?? organizationName;
    const country = t.country ?? org?.country ?? null;
    return {
      id,
      label: t.label == null ? id : String(t.label),
      name,
      displayName,
      unrank: toBool(t.unrank),
      ...(typeof t.unofficial === 'boolean' ? { unofficial: t.unofficial } : {}),
      logoOverride: t.logoOverride === true,
      organizationId,
      organizationName,
      formalName,
      country,
      logo: normalizeLogo(t.logo ?? org?.logo),
      logoSource: t.logo ? (['hydro', 'default', 'organization', 'manual', 'library'].includes(t.logoSource) ? t.logoSource : undefined) : 'organization',
      photo: normalizeLogo(t.photo),
      // Hydro: members of a team (team contests), shown on the award page.
      ...(teamMembers(t.members).length ? { members: teamMembers(t.members) } : {}),
      // Hydro: which school the team counts for in school ranks and trophies (resolver/public/js/trophies.js).
      ...(typeof t.schoolKey === 'string' && t.schoolKey ? { schoolKey: t.schoolKey.slice(0, 64) } : {}),
      ...(groupIdsOf(t).length ? { groupIds: groupIdsOf(t) } : {}),
      ...(floorLocation(t.location) ? { location: floorLocation(t.location) } : {}),
    };
  });

  // Add placeholder organizations for teams that reference an unknown org.
  for (const team of teams) {
    if (!team.organizationId || orgById.has(team.organizationId)) continue;
    const org = {
      id: team.organizationId,
      name: team.organizationName || team.name,
      formalName: team.formalName || team.organizationName || team.name,
      country: team.country || null,
      logo: null,
    };
    organizations.push(org);
    orgById.set(org.id, org);
  }

  const problems = (Array.isArray(input.problems) ? input.problems : [])
    .map((p, i) => {
      const id = String(p.id ?? `problem-${i}`);
      return {
        id,
        label: p.label ?? String.fromCharCode(65 + i),
        name: p.name ?? null,
        rgb: p.rgb ?? p.color ?? null,
        ...(floorLocation(p.location) ? { location: floorLocation(p.location) } : {}),
      };
    })
    .slice();

  const awards = (Array.isArray(input.awards) ? input.awards : [])
    .map((a, i) => {
      const teamIds = Array.isArray(a.teamIds)
        ? a.teamIds.map(String)
        : Array.isArray(a.team_ids)
          ? a.team_ids.map(String)
          : [];
      const id = String(a.id ?? `award-${i}`);
      return {
        id,
        citation: a.citation ?? '',
        teamIds,
        displayMode: normalizeDisplayMode(a.displayMode ?? a.display_mode ?? a.show),
        awardType: a.awardType ?? a.award_type ?? inferAwardType(id),
      };
    })
    .filter((a) => a.teamIds.length > 0);

  const groups = namedRecords(input.groups, LIMITS.teams);
  const languages = namedRecords(input.languages, 200);
  const startTime = input.startTime ?? input.start_time ?? null;
  // Media can be inherited by thousands of teams. Bound that expansion before
  // building cells, step streams or a potentially enormous JSON string.
  let estimated = teams.length * (problems.length * 160 + 1200);
  for (const record of [...teams, ...organizations, { logo: input.logo, banner: input.banner }]) {
    for (const field of ['logo', 'photo', 'banner']) estimated += typeof record[field] === 'string' ? Buffer.byteLength(record[field]) : 0;
  }
  if (estimated > LIMITS.gameBytes) throw inputError('比赛单元格与素材总量过大，请使用上传图片的 /media/ 引用', 413);
  const startMs = parseTimestamp(startTime);
  let missingSubmissionTimes = 0;
  const submissions = (Array.isArray(input.submissions) ? input.submissions : [])
    .map((s, i) => {
      const teamId = s.teamId ?? s.team_id;
      const problemId = s.problemId ?? s.problem_id;
      if (teamId == null || problemId == null) return null;

      let contestTime = s.contestTime ?? s.contest_time;
      if (contestTime == null && s.time != null) {
        const wall = parseTimestamp(s.time);
        contestTime = wall != null && startMs != null ? wall - startMs : null;
      }
      contestTime = parseContestTime(contestTime);
      if (contestTime == null) missingSubmissionTimes++;

      let status;
      if (s.status != null) status = normalizeStatus(s.status);
      else if (typeof s.solved === 'boolean') status = s.solved ? 'solved' : 'failed';
      else if (s.judged === false) status = 'pending';
      else status = 'pending';

      const languageId = s.languageId ?? s.language_id;
      const judgeStart = Number(s.judgeStart), judgeEnd = Number(s.judgeEnd);
      return {
        id: String(s.id ?? `submission-${i}`),
        teamId: String(teamId),
        problemId: String(problemId),
        contestTime,
        status,
        penalty: toBool(s.penalty),
        ...(languageId == null ? {} : { languageId: String(languageId).slice(0, 100) }),
        ...(Number.isFinite(judgeStart) && Number.isFinite(judgeEnd) ? { judgeStart, judgeEnd } : {}),
      };
    })
    .filter(Boolean);

  return applySchoolLogos({
    contestId: input.contestId == null ? null : String(input.contestId),
    freezeSource: input.freezeSource || (freezeDurationMs > 0 ? 'feed' : 'none'),
    missingSubmissionTimes: Math.max(missingSubmissionTimes, Number(input.missingSubmissionTimes) || 0),
    scoringMode: input.scoringMode === 'hydro' ? 'hydro' : 'icpc',
    // HydroXCPCIO: a Hydro contest may break ties by the ICPC regional rule (standings.js).
    ...(input.scoringMode === 'hydro' && (input.tieBreak === 'icpc' || input.tieBreak === 'ccpc') ? { tieBreak: input.tieBreak } : {}),
    firstSolveEnabled: input.firstSolveEnabled !== false,
    unofficialFirstSolve: input.unofficialFirstSolve === true,
    name: input.name ?? input.formalName ?? 'Contest',
    formalName: input.formalName ?? input.formal_name ?? null,
    startTime,
    durationMs,
    freezeDurationMs,
    penaltyMinutes: toPenaltyMinutes(input.penaltyMinutes ?? input.penalty_time, 20),
    logo: normalizeLogo(input.logo),
    banner: normalizeLogo(input.banner),
    problems,
    organizations,
    teams,
    awards,
    submissions,
    ...(groups.length ? { groups } : {}),
    ...(languages.length ? { languages } : {}),
    ...(geoLocation(input.location) ? { location: geoLocation(input.location) } : {}),
    ...(mapInfo(input.mapInfo) ? { mapInfo: mapInfo(input.mapInfo) } : {}),
  });
}

/** CDS map-info: table and team-area sizes plus aisles, in metres. */
function mapInfo(value) {
  if (!value || typeof value !== 'object') return null;
  const n = (v) => (Number.isFinite(Number(v)) ? Number(v) : null);
  const tableWidth = n(value.tableWidth ?? value.table_width), tableDepth = n(value.tableDepth ?? value.table_depth),
    teamAreaWidth = n(value.teamAreaWidth ?? value.team_area_width), teamAreaDepth = n(value.teamAreaDepth ?? value.team_area_depth);
  if ([tableWidth, tableDepth, teamAreaWidth, teamAreaDepth].some((v) => v === null)) return null;
  const aisles = (Array.isArray(value.aisles) ? value.aisles : []).slice(0, 2000)
    .map((a) => ({ x1: n(a.x1), y1: n(a.y1), x2: n(a.x2), y2: n(a.y2) }))
    .filter((a) => [a.x1, a.y1, a.x2, a.y2].every((v) => v !== null));
  return { tableWidth, tableDepth, teamAreaWidth, teamAreaDepth, aisles };
}

const standingsFor = scoreStandings;

/**
 * Compute the LIVE ICPC standings for a result map.
 * Returns records sorted best-first, including shared `rank` values.
 */
export function computeStandings(contest, results) {
  const c = normalizeContest(contest);
  return standingsFor(c, results);
}
