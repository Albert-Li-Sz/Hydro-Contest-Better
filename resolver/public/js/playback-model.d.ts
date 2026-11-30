import type { ResolverScriptEvent, ResolverScriptGame } from '../../../lib/resolver-types';

export type PlaybackCell = Extract<ResolverScriptEvent, { type: 'reveal' }>['cell'];
export type PlaybackAward = Extract<ResolverScriptEvent, { type: 'roll' }>['award'];
export type PlaybackPodium = Extract<ResolverScriptEvent, { type: 'finale' }>['podium'];

export interface PlaybackInitialState extends Record<string, unknown> {
  order: string[];
  results: Record<string, PlaybackCell[]>;
  freezeTimeMs?: number;
}

export type PlaybackOperation = {
  position: number;
  eventIndex: number;
} & (
  | { type: 'title' | 'board' | 'bottom' | 'return' | 'hold' }
  | { type: 'focus'; teamId: string; row: number }
  | { type: 'problem'; teamId: string; problemIndex: number }
  | { type: 'teamAward'; teamId: string }
  | Omit<Extract<ResolverScriptEvent, { type: 'reveal' }>, 'auto'>
  | Omit<Extract<ResolverScriptEvent, { type: 'honor' }>, 'auto' | 'page'>
  | Omit<Extract<ResolverScriptEvent, { type: 'roll' }>, 'auto'>
  | Extract<ResolverScriptEvent, { type: 'finale' }>
);

export interface PlaybackSource {
  contest: Pick<ResolverScriptGame['contest'], 'teams' | 'problems'>;
  initialState: Record<string, unknown>;
}
export function publicInitialState(game: PlaybackSource): PlaybackInitialState;
export function operationsFor(game: Pick<ResolverScriptGame, 'script'>): readonly PlaybackOperation[];
export function publicOperationsFor(game: Pick<ResolverScriptGame, 'script'>): readonly PlaybackOperation[];
export function actionIndicesFor(script: ResolverScriptEvent[]): readonly number[];
export function startIndexFor(game: Pick<ResolverScriptGame, 'script'>): number;
export function playbackPace(speed: unknown): { focus: number; verdict: number; hold: number; move: number };
export const awardPageMs: number;
export function fastForwardDelayFor(game: ResolverScriptGame, index: number, nextIndex: number): number;
export function nextAutomaticAction(game: ResolverScriptGame, actions: readonly number[], position: number): { index: number; delay: number } | null;
export function medalTier(award: Partial<PlaybackAward>): 'gold' | 'silver' | 'bronze' | null;
export function tierOrder(award: Partial<PlaybackAward>): number;
export function hasRows(game: ResolverScriptGame): boolean;
export function awardStops(game: ResolverScriptGame): number[];
export function teamJump(game: ResolverScriptGame, actions: readonly number[], position: number, delta: number): number | null;
export function nextAwardStop(game: ResolverScriptGame, actions: readonly number[], position: number, stops?: readonly number[]): number | null;
export function confirmPrevious(armedAt: number | null, now: number): boolean;
