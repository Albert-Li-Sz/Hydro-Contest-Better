export const resolverAssetBase = '/hydro-resolver';
/** Scripts and styles are published per plugin version (see scripts/assets.mjs). */
export const resolverCodeBase = (version: string) => `${resolverAssetBase}/${version}`;

export const resolverSchoolMark = `${resolverAssetBase}/assets/img/resolver-school.svg`;
export const resolverScreenVariants: [string, string][] = [['', '跟随会话'], ['standard', '标准'], ['ccpcoj', 'CCPCOJ 一代'], ['ccpcoj2', 'CCPCOJ 二代']];

export function savedResolverScreenVariant(value: unknown) {
    if (value === '2d') return 'standard';
    return value === '3d' ? 'ccpcoj2' : value;
}

export function savedResolverRenderer(value: unknown): 'standard' | 'ccpcoj' | 'ccpcoj2' {
    const variant = savedResolverScreenVariant(value);
    return variant === 'ccpcoj' || variant === 'ccpcoj2' ? variant : 'standard';
}

export function currentResolverStyle<T extends { renderer?: unknown }>(options: T) {
    return { ...options, renderer: savedResolverRenderer(options.renderer) };
}

const builtInMarks = `${resolverAssetBase}/assets/img/`;
const resolverContestMark = `${builtInMarks}resolver-contest.svg`;

function currentMark<T extends { logo?: string }>(record: T, fallback: string): T {
    const { logo } = record;
    // Saved sessions can still name a bundled image removed from the current release.
    if (typeof logo !== 'string' || !logo.startsWith(builtInMarks) || logo === resolverSchoolMark || logo === resolverContestMark) return record;
    return { ...record, logo: fallback };
}

type ResolverArtwork = { logo?: string; teams: { logo?: string }[]; organizations?: { logo?: string }[] };

export function currentResolverArtwork<T extends ResolverArtwork>(contest: T): T {
    return {
        ...currentMark(contest, resolverContestMark),
        teams: contest.teams.map(team => currentMark(team, resolverSchoolMark)),
        ...contest.organizations && { organizations: contest.organizations.map(school => currentMark(school, resolverSchoolMark)) },
    };
}

export function currentResolverGame<T extends { contest: ResolverArtwork; options: { renderer?: unknown } }>(game: T) {
    return { ...game, contest: currentResolverArtwork(game.contest), options: currentResolverStyle(game.options) };
}
