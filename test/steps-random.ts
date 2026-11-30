type Status = 'solved' | 'failed' | 'pending';

interface Submission {
  id: string;
  teamId: string;
  problemId: string;
  contestTime: number;
  status: Status;
  penalty: boolean;
}

export function generateRandomContests(seed: number, count: number) {
  let state = seed >>> 0;
  const integer = (limit: number) => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return Math.floor(state * limit / 0x100000000);
  };
  const shuffledSizes = (first: number, last: number) => {
    const sizes = Array.from({ length: last - first + 1 }, (_, index) => first + index);
    for (let index = sizes.length - 1; index > 0; index -= 1) {
      const other = integer(index + 1);
      [sizes[index], sizes[other]] = [sizes[other], sizes[index]];
    }
    return sizes;
  };
  const teamSizes = shuffledSizes(0, 200);
  const problemSizes = shuffledSizes(1, 26);

  return Array.from({ length: count }, (_, index) => {
    const teamCount = teamSizes[index % teamSizes.length];
    // Rotate the cycle so each problem count occurs in both scoring modes.
    const problemCount = problemSizes[(index + Math.floor(index / problemSizes.length)) % problemSizes.length];
    const scoringMode = index % 2 === 0 ? 'hydro' : 'icpc';
    const tieBreak = (['hydro', 'icpc', 'ccpc'] as const)[integer(3)];
    const durationMinutes = 60 + integer(241);
    const durationMs = durationMinutes * 60_000;
    const freezeDurationMs = (1 + integer(durationMinutes)) * 60_000;
    const freezeAt = durationMs - freezeDurationMs;
    const teams = Array.from({ length: teamCount }, (_, number) => ({
      id: `team-${number}`, name: `Team ${1 + integer(teamCount)}`,
      unrank: number >= 2 && (number === 2 || integer(5) === 0),
    }));
    const problems = Array.from({ length: problemCount }, (_, number) => ({
      id: `problem-${number}`, label: String.fromCharCode(65 + number),
    }));
    const submissions: Submission[] = [];
    const add = (teamId: string, problemId: string, contestTime: number, status: Status, penalty: boolean) => {
      submissions.push({ id: `submission-${submissions.length}`, teamId, problemId, contestTime, status, penalty });
    };
    if (teams.length >= 2) {
      const time = index % 3 === 0 ? freezeAt : 0;
      add(teams[0].id, problems[0].id, time, 'solved', false);
      add(teams[1].id, problems[0].id, time, 'solved', false);
    }

    const density = 5 + integer(46);
    for (const team of teams) {
      for (const problem of problems) {
        if (integer(100) >= density) continue;
        const attempts = 1 + integer(4);
        for (let attempt = 0; attempt < attempts; attempt += 1) {
          const side = integer(5);
          let time = freezeAt;
          if (side === 1 || side === 2) time = integer(freezeAt);
          if (side >= 3) time += 1 + integer(freezeDurationMs - 1);
          const verdict = integer(100);
          const status = verdict < 35 ? 'solved' : verdict < 90 ? 'failed' : 'pending';
          add(team.id, problem.id, time, status, status === 'failed' && integer(4) !== 0);
        }
      }
    }

    return {
      name: `Random contest ${index}`, durationMs, freezeDurationMs, scoringMode, tieBreak,
      firstSolveEnabled: integer(5) !== 0, unofficialFirstSolve: integer(2) === 0,
      teams, problems, submissions,
    };
  });
}
