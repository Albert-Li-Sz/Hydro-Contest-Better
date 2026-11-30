import { expect, it } from 'vitest';
import { defaultResolverConfig, prepareResolver, resolverBoards } from '../lib/resolver-data';
import { currentResolverGame, resolverSchoolMark } from '../lib/resolver-presentation';
import { legacyRevealedSubmissions, nearestResolverPosition, scriptRevealedSubmissions, upgradeResolverSession } from '../lib/resolver-session-migration';
import { defaultSettings } from '../lib/settings';
import { operationsFor } from '../resolver/public/js/playback-model.js';
import { demoData } from './fixture';

it('recreates historical progress from the saved board and maps the 2D style to standard', () => {
    const data = demoData();
    data.submissions.push({ submission_id: 'late-failure', team_id: '1', problem_id: 2, timestamp: 4000000, status: 'WRONG_ANSWER' });
    const config = { ...defaultResolverConfig(defaultSettings, true), freezeMode: 'custom', freezeAtSeconds: 3600 } as const;
    const current = prepareResolver(data, resolverBoards(data, defaultSettings, true), config,
        { contestId: 'saved', ended: true, capturedAt: new Date(0), logoNames: {} });
    const operations = operationsFor(current.game);
    const verdict = operations.find(operation => operation.type === 'reveal' && operation.teamId === '1' && operation.problemIndex === 2)!;
    expect(verdict).toBeDefined();
    const previous = operations.slice(0, verdict.position + 1).filter(operation => operation.type === 'reveal');
    const steps = [{ type: 'presentation', screen: 'splash' }, ...previous.map(({ teamId, problemIndex }) => ({
        type: 'resolve', teamId, problemIndex,
    })), { type: 'selectTeam', role: 'finale' }];
    const snapshot = { ...current.snapshot, teams: current.snapshot.teams.map(team => ({
        ...team, logo: '/hydro-resolver/assets/img/old-school-placeholder.png',
    })) };
    const saved = {
        snapshot, overview: current.overview, config: { ...config, renderer: '2d' },
        game: { id: 'session-id', options: { startScreen: 'splash' }, initialState: current.game.initialState, steps },
    };
    const original = structuredClone(saved);
    const mid = steps.length - 2;
    const revealed = legacyRevealedSubmissions(saved.game, mid);
    expect(revealed - legacyRevealedSubmissions(saved.game, mid - 1)).toBe(2);
    const migrated = upgradeResolverSession(saved, { index: mid });
    expect(migrated.payload.config.renderer).toBe('standard');
    expect(migrated.payload.snapshot.teams[0].logo).toBe(resolverSchoolMark);
    expect(migrated.payload.game).toEqual({ ...current.game, id: 'session-id' });
    const published = operationsFor(migrated.payload.game)[migrated.index];
    expect(published).toMatchObject({ type: 'reveal', teamId: '1', problemIndex: 2 });
    expect(scriptRevealedSubmissions(migrated.payload.game)[published.eventIndex]).toBe(revealed);
    expect(upgradeResolverSession(saved, { index: 0 }).index).toBe(0);
    expect(upgradeResolverSession(saved, { index: steps.length - 1 }).index).toBe(operations.length - 1);
    expect(saved).toEqual(original);
});

it('maps saved bundled artwork and styles while preserving registry and custom image addresses', () => {
    const input = {
        options: { renderer: '2d', rowsPerScreen: 9 },
        contest: {
            logo: '/hydro-resolver/assets/img/old-contest-placeholder.png',
            teams: [{ id: 'team', logo: resolverSchoolMark }, { id: 'guest', logo: 'https://example.test/school.png' }],
            organizations: [{ id: 'school', logo: '/hydro-resolver/logos/0123456789ab.webp' }],
        },
    };
    const game = currentResolverGame(input);
    expect(game.options).toEqual({ renderer: 'standard', rowsPerScreen: 9 });
    expect(game.contest.logo).toBe('/hydro-resolver/assets/img/resolver-contest.svg');
    expect(game.contest.teams).toEqual(input.contest.teams);
    expect(game.contest.organizations).toEqual(input.contest.organizations);
    expect(input.options.renderer).toBe('2d');
});

it('uses the earlier visible position when two positions are equally close', () => {
    expect(nearestResolverPosition(2, [0, 1, 1, 3, 4])).toBe(1);
    expect(nearestResolverPosition(3, [0, 1, 3, 3, 4])).toBe(2);
    expect(nearestResolverPosition(0, [])).toBe(-1);
});
