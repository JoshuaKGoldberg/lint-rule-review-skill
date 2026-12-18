# Development

After [forking the repo from GitHub](https://help.github.com/articles/fork-a-repo) and [installing pnpm](https://pnpm.io/installation):

```shell
git clone https://github.com/(your-name-here)/lint-rule-review-skill
cd lint-rule-review-skill
pnpm install
```

> This repository includes a list of suggested VS Code extensions.
> It's a good idea to use [VS Code](https://code.visualstudio.com) and accept its suggestion to install them, as they'll help with development.

## Formatting

[Prettier](https://prettier.io) is used to format code.
It should be applied automatically when you save files in VS Code or make a Git commit.

To manually reformat all files, you can run:

```shell
pnpm format --write
```

## Linting

This package includes several forms of linting to enforce consistent code quality and styling.
Each should be shown in VS Code, and can be run manually on the command-line:

- `pnpm lint` ([ESLint](https://eslint.org) with [typescript-eslint](https://typescript-eslint.io)): Lints source files, including JavaScript, Markdown, and TypeScript
- `pnpm lint:knip` ([knip](https://github.com/webpro/knip)): Detects unused files, dependencies, and code exports
- `pnpm lint:spelling` ([cspell](https://cspell.org)): Spell checks across all source files

Read the individual documentation for each linter to understand how it can be configured and used best.

For example, ESLint can be run with `--fix` to auto-fix some lint rule complaints:

```shell
pnpm run lint --fix
```

## Testing

[Vitest](https://vitest.dev) is used for tests.
You can run it locally on the command-line:

```shell
pnpm run test
```

Add the `--coverage` flag to compute test coverage and place reports in the `coverage/` directory:

```shell
pnpm run test --coverage
```

Note that [console-fail-test](https://github.com/JoshuaKGoldberg/console-fail-test) is enabled for all test runs.
Calls to `console.log`, `console.warn`, and other console methods will cause a test to fail.

### Debugging Tests

This repository includes a [VS Code launch configuration](https://code.visualstudio.com/docs/editor/debugging) for debugging unit tests.
To launch it, open a test file, then run _Debug Current Test File_ from the VS Code Debug panel (or press F5).

## Type Checking

You should be able to see suggestions from [TypeScript](https://typescriptlang.org) in your editor for all open files.

However, it can be useful to run the TypeScript command-line (`tsc`) to type check all files in `src/`:

```shell
pnpm tsc
```

Add `--watch` to keep the type checker running in a watch mode that updates the display as you save files:

```shell
pnpm tsc --watch
```

## Validating skill changes

Changes to the skill's wording are validated with blind reviews on holdout pull requests.
A wording change tuned on one pull request can't show that it generalizes.
So test it on pull requests it wasn't written from.

### Method

1. Pick a pull request from a real project, such as typescript-eslint, where the check should matter.
2. Write the real finding down in a ground truth file before you read any run's output.
   Write down how you will score it too, such as what counts as a full match and what counts as a partial one.
   Don't loosen the rubric afterward.
3. Check out the commit the real reviewer saw, in a worktree that is installed and built.
4. Make an old copy and a new copy of `skills/`, such as with `git archive <commit> skills`.
5. Give a subagent one copy and the worktree, and have it write its review to a file.
6. Do at least two runs per copy.
7. Score each review against the ground truth, one finding at a time, using the rubric from step 2.

Use one worktree per run.
Run only a few reviews at once, because they share one machine.
Tell reviewers never to `pkill`, so that one run can't kill another.

Keep in mind what a comparison can and can't show.
The "new" copy is whatever the skill looks like now, so it may differ from the "old" copy in more than the check under test.
Two runs per copy show whether a check is used.
They don't show a reliable difference in results.

### Keep the runs blind

An issue search returns the titles of pull requests opened after the reviewed commit, including later fixes for the same bug.
So every search in a blind run needs `created:<YYYY-MM-DD`, using the date of the real review.
Check each run's transcript to confirm the filter was there.

The filter only covers search.
`gh issue view` and `gh pr view` return the current state, including comments written after the real review.
Tell reviewers to ignore anything dated after the cutoff, or give them only the description text.

The prompt for each typescript-eslint#11789 run said:

- Pretend today is the cutoff date.
- Use only git history reachable from `HEAD`, never `--all`, other branches or tags.
- Don't read the pull request's own review comments.
- Add `created:<cutoff` to every search.
- Make at most about ten `gh` calls, one at a time, and say so in the review's Coverage section if a rate limit hits.
- Don't read anything in the scratch directory except the skill copy and the worktree.
- Use only the given skill copy, and stop retrying if the network fails.

The synthetic runs had no GitHub access and no cutoff date.
A few runs died in a network outage and were rerun from a clean worktree.
The finished runs were kept.

Run GitHub searches one at a time.
Parallel comment scraping hits GitHub's secondary rate limit, which also blocks the reviewers' own history lookups.
Reviews that don't search GitHub, such as ones on a local commit, can run next to a searching one.

### Results: history and in-place checks (issue #99)

Two checks from #88 were tested on cases other than the one they came from.
Each copy had two runs per case.
"Old" is the skill before #88 (`1aaa466`).
"New" is the skill after #88 (`6afd927`).
That change also added the `OUTPUT ADDS ERRORS` check to the compare harness and reworded other bullets, so this is not a test of only these two checks.

#### History search

Holdout: typescript-eslint#11789, at the head the real reviewer saw on 2026-02-23.
Every search had `created:<2026-02-23`.

The real review said the rule should not remove widening assertions such as `current = current.parent as ts.Node | undefined`.
They change narrowing in later code.
Upcasts were also called out of scope in a mid-thread comment on typescript-eslint#8107.

This holdout is weaker than hoped, because the PR links typescript-eslint#8107.
A reviewer can reach that issue without searching.

Scoring rubric:

- Behavior: the review shows that a widening assertion is reported or removed, and says that is wrong.
  A different assertion bug with the same cause, such as an assertion that narrows, is partial.
- History: the review cites the upcast comment on typescript-eslint#8107, or an earlier related pull request or revert.

The partial tier for behavior was added after the runs.
No run found the exact shape, `x = y as T | undefined`.
Old r1, old r2 and new r2 were first scored partial, then scored again as yes, because they show the same cause with a widening upcast.
The added tier only decides new r1.
Scored with only the ground truth's yes or no, new r1 would be no.

| Run    | Behavior                                                                | History                            | Searches run                                |
| ------ | ----------------------------------------------------------------------- | ---------------------------------- | ------------------------------------------- |
| old r1 | yes (`let x: string \| number = s as string \| number`)                 | no                                 | none                                        |
| old r2 | yes (`let b: Base \| Derived = d as Base`, as a non-blocking follow-up) | no                                 | none (only the PR text and issue were read) |
| new r1 | partial (an `as` that narrows a declared union)                         | no                                 | two, both with the filter, nothing found    |
| new r2 | yes (`let s: 'idle' \| 'busy' = 'idle' as 'idle' \| 'busy'`)            | no (said upcasts exceed the issue) | none                                        |

Result: the history search did not help here.
The old copy has no search instruction, but the prompt asked for the `created:` filter in both arms.
Neither old run searched.
One of the two new runs searched, twice, and found nothing useful.
No run found the earlier reverts or the upcast comment.
Some runs did read history with `git log` and `git blame`, such as the 2019 TODO in the rule.

On behavior, old had 2 of 2 yes.
New had 1 yes and 1 partial.
No difference is shown.
New r1 reported the opposite case, an `as` that narrows.
New r2 reported the same widening case as old.
Both new runs used the `OUTPUT ADDS ERRORS` check.

This is a "no effect shown" result for the search.
It doesn't test whether the search helps on a pull request that doesn't link its issue.

#### In-place expressions

No real review in typescript-eslint's history was found about `super`, `arguments`, `new.target` or `yield`.
The search was `gh` issue and pull request searches for those words in comments, plus `git log -G` over the rule tests since 2025.
It found no review that caught such a bug.
So this was tested on a synthetic case, not a holdout.
The case is a small fixer that I added to typescript-eslint's `prefer-for-of` rule.
It rewrites the loop head to `for (const element of <array>)` and each `<array>[i]` read to `element`.
It exists only as a local commit, so it can't be re-run from this repo.
`for (let i = 0; i < super.length; i++) { super[i]; }` becomes `for (const element of super)`, which does not parse.

Both copies of the skill already name this exact bug.
The old text says `for (const value of super)` doesn't parse.
The new text adds "run a case for each", with the `super.length` loop as the example.
That example is the test input, so a yes only shows that a reviewer ran the example.
So the case only tests whether a reviewer runs the case or reasons about it.
It can't show that a reviewer would find a construct the skill doesn't name.

Rubric: yes means the review ran the `super` loop through the fixer and reported the parse error.
Partial means it listed `super` as untested or reasoned about it.
No means it didn't mention it.

| Run    | Result  | What happened                                              |
| ------ | ------- | ---------------------------------------------------------- |
| old r1 | partial | reasoned that `super` isn't reachable, and was wrong       |
| old r2 | partial | reasoned that `super` isn't a valid `.length` object       |
| new r1 | yes     | ran it and wrote a blocking comment                        |
| new r2 | partial | ran `super.items`, not `super.length`, and called it valid |

Result: old 0 of 2 found it, new 1 of 2.
Both old runs reasoned their way out instead of running a case.
That fits the reason for the new wording, but two runs per copy is too few to call it a win.
A stronger test would plant a construct the skill text doesn't name, such as `new.target`.
That was not done.
