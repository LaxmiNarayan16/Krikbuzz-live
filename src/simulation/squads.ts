// Batting/bowling squads for the simulated demo match.
// Used only by the simulator to produce realistic ball descriptions;
// unknown teams (e.g. test fixtures) fall back to generic names.

export interface Squad {
  batters: string[];
  bowlers: string[];
}

export const SQUADS: Record<string, Squad> = {
  India: {
    batters: ["S. Gill", "R. Sharma", "V. Kohli", "S. Yadav", "R. Pant", "H. Pandya", "R. Jadeja"],
    bowlers: ["J. Bumrah", "A. Singh", "K. Yadav", "H. Pandya", "R. Jadeja"],
  },
  Australia: {
    batters: ["T. Head", "D. Warner", "M. Marsh", "G. Maxwell", "T. David", "M. Wade"],
    bowlers: ["P. Cummins", "M. Starc", "J. Hazlewood", "A. Zampa", "G. Maxwell"],
  },
};

const FALLBACK: Squad = {
  batters: ["A. Batter", "B. Batter", "C. Batter", "D. Batter", "E. Batter"],
  bowlers: ["X. Bowler", "Y. Bowler", "Z. Bowler"],
};

export function squadFor(team: string): Squad {
  return SQUADS[team] ?? FALLBACK;
}
