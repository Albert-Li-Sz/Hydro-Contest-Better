import { boardBalloon, type BoardData } from './board';
import type { BalloonColor } from './balloons';

type Color = { color?: string; background_color: string; hydro_unset?: boolean; name?: string };

export function problemColorsBoard(board: BoardData, visible: readonly string[], configured?: readonly (BalloonColor | null)[]): BoardData {
    const labels = board.contest.problem_id as string[];
    const original = board.contest.balloon_color as Color[] | undefined;
    const indices = new Map(labels.map((label, index) => [label, index]));
    const problems = visible.flatMap(label => {
        const index = indices.get(label);
        if (index === undefined || !label) return [];
        const color = configured?.[index];
        return [{ label, color: color ? { ...boardBalloon(color.hex), name: color.name } : original?.[index] }];
    });
    return {
        ...board,
        teams: [],
        submissions: [],
        hiddenFrom: undefined,
        contest: {
            ...board.contest,
            problem_quantity: problems.length,
            problem_id: problems.map(problem => problem.label),
            balloon_color: problems.map(problem => problem.color),
        },
    };
}
