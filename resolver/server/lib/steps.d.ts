import type { normalizeContest } from './contest-model.js';

type ContestInput = ReturnType<typeof normalizeContest>;
type CellStatus = 'unattempted' | 'pending' | 'failed' | 'solved';

interface Cell {
  status: CellStatus;
  attempts: number;
  time: number | null;
  timeSeconds?: number | null;
  pending: number;
  penaltyCount: number;
  firstToSolve: boolean;
}

interface Standing {
  teamId: string;
  displayName: string;
  sortName: string;
  solved: number;
  time: number;
  timeSeconds?: number;
  unrank?: true;
  lastSolutionTime: number;
  lastSolutionSeconds: number;
  rank: number;
}

interface Contest extends ContestInput {
  durationMs: number;
  freezeDurationMs: number;
  missingSubmissionTimes: number;
  scoringMode: 'hydro' | 'icpc';
  tieBreak?: 'icpc' | 'ccpc';
  firstSolveEnabled: boolean;
  unofficialFirstSolve: boolean;
  penaltyMinutes: number;
  teams: { id: string; name: string; displayName: string; unrank: boolean; unofficial?: boolean }[];
  problems: { id: string; label: string; name: string | null; rgb: string | null }[];
  submissions: {
    id: string;
    teamId: string;
    problemId: string;
    contestTime: number;
    status: 'solved' | 'failed' | 'pending';
    penalty: boolean;
  }[];
  awards: Award[];
}

interface View {
  results: Record<string, Cell[]>;
  standings: Standing[];
  order: string[];
  pendingCount: number;
  totalSubmissions: number;
  freezeTimeMs: number;
  frozen: boolean;
  contest: Contest;
}

interface Award {
  id: string;
  citation: string;
  teamIds: string[];
  displayMode: 'detail' | 'pause' | 'list' | 'ignore';
  awardType: string;
}

interface PodiumEntry {
  place: 0 | 1 | 2;
  name: string;
  teamIds: string[];
}

type ScriptEvent =
  | { type: 'title' }
  | { type: 'board' }
  | { type: 'bottom' }
  | { type: 'focus'; teamId: string; row: number; auto: boolean }
  | { type: 'reveal'; teamId: string; problemIndex: number; cell: Cell; fromRow: number; toRow: number; auto: boolean }
  | { type: 'honor'; teamId: string; row: number; awards: Award[]; page: boolean; firstSolve: boolean; auto: boolean }
  | { type: 'roll'; award: Award; teamIds: string[]; auto: boolean }
  | { type: 'finale'; podium: PodiumEntry[] };

interface ScriptOptions {
  startScreen?: 'splash' | 'scoreboard';
  showAwards?: boolean;
  autoplay?: boolean;
  autoStopAtMedals?: boolean;
  singleStepStartRow?: number | null;
}

interface Script {
  frozenView: View;
  finalView: View;
  events: ScriptEvent[];
  finalOrder: string[];
  boundary: { row: number | null; teamId: string | null };
}

export function computeCells(contest: unknown, options?: { frozen?: boolean }): View;
export function buildScript(contest: ContestInput, options?: ScriptOptions): Script;
export function inferAwardType(id: unknown): 'winner' | 'rank' | 'medal' | 'first-to-solve' | 'group' | 'organization' | 'other';
