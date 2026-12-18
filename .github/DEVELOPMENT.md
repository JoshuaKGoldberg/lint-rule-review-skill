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

Test a change to the skill's wording on pull requests it wasn't written from.
That shows whether it helps beyond the one case it came from.

1. Pick a real pull request where the check should matter.
2. Before any run, write down what the real reviewer found and how you'll score it.
   Don't change the scoring afterward.
3. Copy `skills/` from before and after the change, such as with `git archive <commit> skills`.
4. Check out the commit the real reviewer saw, installed and built, with one worktree per run.
5. Have a subagent review it with each copy, at least twice each.
6. Score each review against what you wrote down.

Run only a few reviews at once, and tell them never to `pkill`.

### Keep later information out

Reviewers shouldn't see anything written after the real review:

- Add `created:<YYYY-MM-DD` to every GitHub search, then check the transcripts for it.
- `gh issue view` and `gh pr view` include later comments, so tell reviewers to ignore those.
- Use only git history reachable from `HEAD`.
- Don't read the pull request's own review comments.

Run GitHub searches one at a time, or GitHub's rate limit will block them.

### Results for #99

"Before" is `1aaa466` and "after" is `6afd927` (#88), with two runs each.

- History search, on typescript-eslint#11789: no effect.
  Neither "before" run searched, and the one "after" run that did found nothing.
- `super` and similar expressions, on a small `prefer-for-of` fixer made for the test: "before" found the bug 0 of 2 times, "after" 1 of 2.
  The skill already names this exact case, so this only shows whether reviewers run it.
  Two runs is too few to call it a win.
