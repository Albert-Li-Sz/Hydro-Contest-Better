import type { ResolverScriptGame } from '../../../../lib/resolver-types';
import type { PlaybackAward, PlaybackCell, PlaybackInitialState, PlaybackOperation, PlaybackPodium } from '../playback-model.js';

type Standing = ReturnType<typeof import('../../../server/lib/steps.js').computeCells>['standings'][number];
type RankChange = { from: number; to: number };
type Reveal = Extract<PlaybackOperation, { type: 'reveal' }> & { rankChange: RankChange | null };
type Honor = Extract<PlaybackOperation, { type: 'honor' }>;
export type PlaybackScreen = 'title' | 'board' | 'teamAward' | 'teamList' | 'finale';

export interface PlaybackFrameRow {
  id: string;
  index: number;
  position: number;
  score: Standing;
  rank: number;
  medal?: 'gold' | 'silver' | 'bronze';
  judging: boolean;
  recent: boolean;
}

export class PlaybackState {
  constructor(game: Pick<ResolverScriptGame, 'options' | 'initialState'> & {
    contest: Omit<ResolverScriptGame['contest'], 'submissions' | 'awards'>;
  }, options?: { rows?: number; reducedMotion?: boolean });
  readonly contest: Omit<ResolverScriptGame['contest'], 'submissions' | 'awards'>;
  readonly teams: Map<string, ResolverScriptGame['contest']['teams'][number]>;
  readonly initial: PlaybackInitialState;
  readonly index: number;
  readonly screen: PlaybackScreen;
  readonly phase: 'title' | 'frozen' | 'reveal' | 'finale';
  readonly order: string[];
  readonly standings: Map<string, Standing>;
  readonly results: Record<string, PlaybackCell[]>;
  readonly focus: { teamId: string; problemIndex?: number } | null;
  readonly viewport: { type: 'top' | 'bottom' } | { type: 'focus'; row: number };
  readonly activeReveal: Reveal | null;
  readonly lastReveal: Reveal | null;
  readonly rankChange: RankChange | null;
  readonly honor: Honor | null;
  readonly awardPage: ({ type: 'team'; teamId: string; awards: PlaybackAward[] }
    | { type: 'list'; award: PlaybackAward; teamIds: string[] }) | null;
  readonly publishedAwards: Map<string, PlaybackAward[]>;
  readonly publishedLists: PlaybackAward[];
  readonly podium: PlaybackPodium;
  readonly sceneElapsed: number;
  readonly positionElapsed: number;
  readonly enteringScene: boolean;
  readonly scrollPosition: number;
  readonly animating: boolean;
  readonly revealPhase: '' | 'pending' | 'result' | 'rising';
  setWindowSize(rows: number): void;
  seek(operations: readonly PlaybackOperation[], target?: number): void;
  applyOperation(operation: PlaybackOperation, options?: { instant?: boolean }): void;
  update(dt: number): boolean;
  frameRows(): PlaybackFrameRow[];
  placeOf(id: string): number | undefined;
}
