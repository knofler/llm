// One step of the "type it yourself" track. `check` is Python run after the
// line: it looks at results (values, shapes), never at the spelling, and sets
// `why` to a sentence about the difference. `shown` is the "show me" line,
// scrambled so it is not met by accident.

export type Step = {
  id: string;
  title: string;
  idea: string;
  predict: { q: string; options: string[]; right: number };
  task: string;
  check?: string;
  makes?: string[];
  hints: [string, string, string];
  manual?: { label: string; url: string };
  shown: string;
  /** "break" steps are run and thrown away: nothing joins the program. */
  kind?: "break";
  /** For a break that should fail: the Python error it should end in. */
  expectError?: string;
  after?: string;
};

export type TypeStage = {
  n: number;
  title: string;
  intro: string;
  /** Lines the course puts in memory first. Shown on screen and kept in mymodel.py. */
  given: string;
  givenNote?: string;
  steps: Step[];
  /** Said when the stage is done. */
  done: string;
};
