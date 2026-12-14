// Temporary harness: runs literal cases through a rule's head and base versions and records what differs.
// Copy it beside the rule's tests, adjust the marked lines, run it with the repo's test runner, then delete it.
// Written for ESLint-style rules with typed linting, and suits typescript-eslint directly.
// For a new rule with no base version, import the rule as both `head` and `base`.
import { Linter } from 'eslint';
import { appendFileSync, writeFileSync } from 'node:fs';
import * as path from 'node:path';
import { it } from 'vitest'; // ADJUST: the repo's test runner

import * as parser from '@typescript-eslint/parser';

import head from '../../src/rules/RULE'; // ADJUST
import base from '../../src/rules/RULE.base-tmp'; // ADJUST: saved beside the rule so that its imports resolve

const rootDir = path.join(__dirname, '..', 'fixtures'); // ADJUST: a folder with a tsconfig.json and file.ts
const defaultOptions: unknown[] = []; // ADJUST: rule options
const output = '/tmp/compare-rule.jsonl'; // ADJUST: use a unique path. Results go to a file because some repos fail tests on console output.

interface Case {
  baseOptions?: unknown[]; // For options the base version's schema would reject
  code: string;
  // Reports the correct rule should give. Write this before running, so that results can't be rationalized afterward.
  expected: number;
  expectedOutput?: string; // Correct code after fixes, for a PR that adds or changes a fixer
  filename?: string; // Such as 'react.tsx'
  id: string;
  options?: unknown[];
  project?: string; // Per-case tsconfig, such as './tsconfig-with-dom.json'
}

const cases: Case[] = [
  // { code: `...`, expected: 1, id: 'generic-contextual-type' },
];

const diagnostics = {
  create(context: any) {
    return {
      Program(node: any) {
        const { program } = context.sourceCode.parserServices;
        const file = program.getSourceFile(context.filename);
        for (const diagnostic of [
          ...program.getSyntacticDiagnostics(file),
          // typescript-eslint turns on noUnusedLocals, and an unused variable doesn't make a fixture wrong.
          ...program.getSemanticDiagnostics(file).filter((diagnostic: any) => !diagnostic.reportsUnnecessary),
        ]) {
          const text = diagnostic.messageText;
          // Reported on the Program, so each message carries its own line. `run` turns off inline config for this rule, so that
          // eslint-disable comments in a case can't hide a diagnostic.
          const line = file.getLineAndCharacterOfPosition(diagnostic.start ?? 0).line + 1;
          context.report({
            message: `L${line} ${typeof text === 'string' ? text : text.messageText}`,
            node,
          });
        }
      },
    };
  },
  meta: { schema: [], type: 'problem' },
};

function optionsFor(rule: string, testCase: Case) {
  if (rule === 'diagnostics') return [];
  if (rule === 'base' && testCase.baseOptions) return testCase.baseOptions;
  return testCase.options ?? defaultOptions;
}

function config(rule: string, testCase: Case) {
  return [
    {
      files: ['**/*.{cjs,cts,js,jsx,mjs,mts,ts,tsx}'],
      languageOptions: {
        parser,
        parserOptions: {
          project: testCase.project ?? './tsconfig.json',
          tsconfigRootDir: rootDir,
        },
      },
      linterOptions: { reportUnusedDisableDirectives: 'off' },
      plugins: { x: { rules: { base, diagnostics, head } as never } },
      rules: {
        [`x/${rule}`]: ['error', ...optionsFor(rule, testCase)],
      } as never,
    },
  ] as never;
}

function run(rule: string, testCase: Case) {
  const filename = path.join(rootDir, testCase.filename ?? 'file.ts');
  const linter = new Linter({ configType: 'flat' });
  try {
    const messages = linter.verify(testCase.code, config(rule, testCase), {
      allowInlineConfig: rule !== 'diagnostics',
      filename,
    });
    const fixed = linter.verifyAndFix(testCase.code, config(rule, testCase), {
      allowInlineConfig: rule !== 'diagnostics',
      filename,
    });
    const reports = messages.map(message =>
      message.ruleId === null
        ? `FATAL ${message.message}`
        : `${message.line}:${message.column}-${message.endLine}:${message.endColumn} ${message.message}`,
    );
    return {
      crashed: false,
      // Parse errors, and notices such as no config matching the file, which mean the rule never ran.
      fatal: messages.some(message => message.ruleId === null),
      fixedOutput: fixed.fixed ? fixed.output : undefined,
      fixParseError: fixed.messages.find(message => message.fatal)?.message,
      reports,
      suggestions: messages.flatMap(message =>
        (message.suggestions ?? []).map(({ desc, fix }) => ({
          desc,
          output:
            testCase.code.slice(0, fix.range[0]) +
            fix.text +
            testCase.code.slice(fix.range[1]),
        })),
      ),
    };
  } catch (error) {
    const text = String(error);
    // The rule's schema refused the options, so the rule never ran.
    return { configError: text.includes('Key "rules"'), crashed: true, error: text, fatal: false, reports: [] };
  }
}

function classify(testCase: Case, baseResult: any, headResult: any) {
  const isNewRule = head === (base as unknown);
  if (headResult.configError) return 'HARNESS PROBLEM: head rejected these options';
  if (headResult.crashed) return baseResult.crashed && !baseResult.configError && !isNewRule ? 'EXISTING CRASH' : 'CRASH';
  if (headResult.fatal) return 'FATAL: FIXTURE OR CONFIG PROBLEM';
  if (headResult.fixParseError) return 'FIX PRODUCES INVALID CODE';
  if (
    testCase.expectedOutput !== undefined &&
    (headResult.fixedOutput ?? testCase.code) !== testCase.expectedOutput
  ) {
    return 'WRONG FIX';
  }
  const headRight = headResult.reports.length === testCase.expected;
  const baseRight = !baseResult.crashed && baseResult.reports.length === testCase.expected;
  if (isNewRule || baseResult.configError) return headRight ? 'ok' : 'WRONG';
  if (headRight && !baseRight) return 'FIXED BY PR';
  if (!headRight && baseRight) return 'REGRESSION';
  // Read these, because a changed message or a different wrong count may be the PR's own bug.
  if (JSON.stringify(baseResult) !== JSON.stringify(headResult)) return 'CHANGED OUTPUT';
  return headRight ? 'ok' : 'EXISTING BUG';
}

const readsStart = '/*reads*/';
const readsEnd = '/*end reads*/';

// Keeps the reports on lines between a condition form's markers, which are the reads it added, and adds the read's
// text to each, so that losing narrowing on one value can't be mistaken for losing it on another.
// A report with no line, such as a syntax error, always stays.
function onlyReads(code: string, reports: string[]) {
  const ranges: [number, number][] = [];
  const lines = code.split(/\r\n|[\r\n\u2028\u2029]/);
  let start = -1;
  lines.forEach((line, index) => {
    if (line.includes(readsStart)) start = index + 1;
    else if (line.includes(readsEnd) && start !== -1) ranges.push([start, index + 1]);
  });
  return reports.flatMap(report => {
    const line = Number(/^\S+ L(\d+) /.exec(report)?.[1]);
    if (Number.isNaN(line)) return [report];
    return ranges.some(([from, to]) => line > from && line < to) ? [`${report} [${lines[line - 1].trim()}]`] : [];
  });
}

// A narrowing read names the type it found, and narrowing the type further isn't an added error, so compare them without it.
const message = (report: string, inForm = false) => {
  const text = report.replace(/^\S+ (L\d+ )?/, '');
  return inForm ? text.replace(/^Type '.*' does not satisfy the expected type '\{\}'\./, 'A value is nullish.') : text;
};

// Errors in head's fix or suggestion output that its input doesn't have, matched by message, not position.
// A syntax error comes back as a FATAL report, so output that doesn't parse counts too.
// With `formCode`, the input is a condition form, and only errors from the reads in it and in its output count.
function outputErrors(testCase: Case, headResult: any, inputErrors: string[], formCode?: string) {
  const outputs = [
    ...(headResult.fixedOutput === undefined ? [] : [{ code: headResult.fixedOutput, output: 'fix' }]),
    ...(headResult.suggestions ?? []).map((suggestion: any) => ({ code: suggestion.output, output: suggestion.desc })),
  ];
  return outputs
    .map(({ code, output }) => {
      const remaining = (formCode === undefined ? inputErrors : onlyReads(formCode, inputErrors)).map(report => message(report, formCode !== undefined));
      const reports = run('diagnostics', { ...testCase, code }).reports;
      const errors = (formCode === undefined ? reports : onlyReads(code, reports)).map(report => message(report, formCode !== undefined)).filter(error => {
        const index = remaining.indexOf(error);
        if (index !== -1) remaining.splice(index, 1);
        return index === -1;
      });
      return { errors, output, outputCode: code };
    })
    .filter(({ errors }) => errors.length);
}

// Code that reads the values a condition checks, once with the condition true and once with it false.
// A fix that rewrites a condition can lose the narrowing the original gave, but that only errors if later code relies on it.
// So for each expression statement that is a comparison, logical, unary, member or call expression, and each `if` with
// empty branches, make a copy that is an `if` reading every variable and dotted path the condition mentions, in one
// branch only, so that errors in the unread branch can't hide a new one. This only checks null and undefined narrowing.
const maxForms = 20; // Forms whose condition a fix or suggestion rewrites. The others cost a lint run to find out, so they stop at 5 times this.

function conditionForms(testCase: Case) {
  let ast: any;
  try {
    ast = parser.parse(testCase.code, { jsx: /x$/.test(testCase.filename ?? ''), range: true });
  } catch {
    return { forms: [], parseFailed: true, truncated: false };
  }
  // A dotted path that TypeScript narrows, such as `foo.bar` or `list[0].name`. Calls and other expressions give none.
  const pathOf = (node: any): string | undefined => {
    switch (node?.type) {
      case 'Identifier':
        return node.name;
      case 'ThisExpression':
        return 'this';
      case 'ChainExpression':
      case 'TSNonNullExpression':
        return pathOf(node.expression);
      case 'MemberExpression': {
        const object = pathOf(node.object);
        if (object === undefined) return undefined;
        if (!node.computed) return node.property.type === 'Identifier' ? `${object}.${node.property.name}` : undefined;
        return node.property.type === 'Literal' ? `${object}[${node.property.raw}]` : undefined;
      }
    }
    return undefined;
  };
  const children = (node: any) =>
    Object.entries(node)
      .filter(([key]) => key !== 'parent')
      .flatMap(([, value]) => (Array.isArray(value) ? value : [value]))
      .filter(child => child && typeof child.type === 'string');
  // What to read: each dotted path, and each plain variable, as a value that must not be null or undefined.
  const readsOf = (root: any) => {
    const found = new Set<string>();
    const visit = (node: any, parent?: any) => {
      if (/^TSType(?!Assertion)|Function|Class|MetaProperty/.test(node.type)) return;
      const path = node.type === 'MemberExpression' ? pathOf(node) : undefined;
      if (path !== undefined) found.add(`void (${path} satisfies {});`);
      const isName =
        node.type === 'Identifier' &&
        node.name !== 'undefined' &&
        !(parent?.type === 'MemberExpression' && parent.property === node && !parent.computed) &&
        !(parent?.type === 'Property' && parent.key === node && !parent.computed) &&
        !(parent?.type === 'CallExpression' && parent.callee === node);
      if (isName) found.add(`void (${node.name} satisfies {});`);
      children(node).forEach(child => visit(child, node));
    };
    visit(root);
    return [...found];
  };
  const isEmpty = (node: any) =>
    node === null || node.type === 'EmptyStatement' || (node.type === 'BlockStatement' && node.body.length === 0);
  const forms: { branch: string; code: string; condition: string; unchanged: string }[] = [];
  const find = (node: any) => {
    let condition: any;
    if (
      node.type === 'ExpressionStatement' &&
      /^(Binary|Call|Chain|Logical|Member|Unary)/.test(node.expression.type)
    ) {
      condition = node.expression;
    } else if (node.type === 'IfStatement' && isEmpty(node.consequent) && isEmpty(node.alternate)) {
      condition = node.test;
    }
    const reads = condition ? readsOf(condition) : [];
    if (condition && reads.length) {
      const text = testCase.code.slice(condition.range[0], condition.range[1]);
      // The rule under test is switched off for the reads, because a fix that tidies them would make them differ from the input's.
      const block = [`/* eslint-disable x/head, x/base */ ${readsStart}`, ...reads, readsEnd, '/* eslint-enable x/head, x/base */'].join('\n');
      for (const [branch, then, otherwise] of [
        ['true', block, ''],
        ['false', '', block],
      ]) {
        const statement = `if (${text}) {\n${then}\n} else {\n${otherwise}\n}`;
        forms.push({
          branch,
          condition: text,
          // The form's own statement. An output that still has it all didn't rewrite this condition.
          unchanged: statement,
          code: testCase.code.slice(0, node.range[0]) + statement + testCase.code.slice(node.range[1]),
        });
      }
    }
    children(node).forEach(find);
  };
  find(ast);
  return { forms: forms.slice(0, maxForms * 5), parseFailed: false, truncated: forms.length > maxForms * 5 };
}

// Errors the reads in a form get when head's fix or suggestion output rewrote the condition, and the input's reads
// didn't have them. `inBase` marks the ones base's output has too, so the PR left them in place.
// It's left out for a new rule, where base is head.
function conditionFormErrors(testCase: Case) {
  const { forms, parseFailed, truncated } = conditionForms(testCase);
  const isNewRule = head === (base as unknown);
  const skipped: string[] = [];
  const crashes: { crash: string; existing: boolean }[] = [];
  const results: any[] = [];
  let tried = 0;
  let stopped = false;
  if (parseFailed) skipped.push('the case did not parse in the harness, so no forms were made');
  for (const { branch, code, condition, unchanged } of forms) {
    if (tried >= maxForms) {
      skipped.push(`only ${maxForms} forms with a fix or suggestion were tried`);
      stopped = true;
      break;
    }
    const formCase = { ...testCase, code };
    const headResult = run('head', formCase);
    if (headResult.crashed) {
      const baseResult = isNewRule ? undefined : run('base', formCase);
      crashes.push({
        crash: `condition is ${branch}: ${headResult.error}`,
        existing: Boolean(baseResult?.crashed && !baseResult.configError),
      });
      continue;
    }
    if (headResult.fatal) {
      skipped.push(`head reported a fatal error on the form for condition ${branch}`);
      continue;
    }
    const outputCodes = [headResult.fixedOutput, ...headResult.suggestions.map((suggestion: any) => suggestion.output)];
    // Only an output that rewrote the form's own condition can have lost its narrowing, and only those use up the limit.
    if (!outputCodes.some(output => output !== undefined && !output.includes(unchanged))) continue;
    tried++;
    if (outputCodes.some(output => output !== undefined && !(output.includes(readsStart) && output.includes(readsEnd)))) {
      skipped.push(`a fix or suggestion removed the reads from the form for condition ${branch}`);
    }
    const formFixtureErrors = run('diagnostics', formCase).reports;
    const baseErrors = isNewRule ? [] : outputErrors(formCase, run('base', formCase), formFixtureErrors, code);
    for (const error of outputErrors(formCase, headResult, formFixtureErrors, code)) {
      if (error.outputCode.includes(unchanged)) continue;
      // Base's output with the same code, whatever its description, and failing that the one with the same description.
      const identical = baseErrors.filter(base => base.outputCode === error.outputCode);
      const sameDesc = baseErrors.filter(base => base.output === error.output);
      const baseRemaining = (identical.length ? identical : sameDesc).flatMap(base => base.errors);
      const inBase = error.errors.every(message => {
        const index = baseRemaining.indexOf(message);
        if (index !== -1) baseRemaining.splice(index, 1);
        return index !== -1;
      });
      // `code` is the form that was linted, and `outputCode` is what the fix or suggestion made of it.
      results.push({
        code,
        errors: error.errors,
        ...(isNewRule ? {} : { inBase }),
        output: error.output,
        outputCode: error.outputCode,
        condition,
        readsWhen: `condition is ${branch}`,
      });
    }
  }
  if (truncated && !stopped) skipped.push(`only the first ${maxForms * 5} forms were tried`);
  return { crashes, results, skipped };
}

it('compares head and base', () => {
  writeFileSync(output, '');
  let baseCrashes = 0;
  for (const testCase of cases) {
    const baseResult = run('base', testCase);
    if (baseResult.crashed) baseCrashes++;
    const headResult = run('head', testCase);
    const fixtureErrors = run('diagnostics', testCase).reports;
    const plainErrors = outputErrors(testCase, headResult, fixtureErrors);
    // A case that already crashed or didn't parse has nothing to say about its forms.
    const formErrors =
      headResult.crashed || headResult.fatal
        ? { crashes: [], results: [], skipped: [] as string[] }
        : conditionFormErrors(testCase);
    const addedErrors = [...plainErrors, ...formErrors.results];
    const kind = classify(testCase, baseResult, headResult);
    appendFileSync(
      output,
      `${JSON.stringify({
        base: baseResult,
        code: testCase.code,
        expected: testCase.expected,
        fixtureErrors,
        head: headResult,
        id: testCase.id,
        kind:
          kind +
          (addedErrors.length ? ' + OUTPUT ADDS ERRORS' : '') +
          (formErrors.crashes.some(({ existing }) => !existing) ? ' + CRASH IN CONDITION FORM' : ''),
        outputErrors: addedErrors,
        conditionFormCrashes: formErrors.crashes,
        conditionFormSkipped: formErrors.skipped,
      })}\n`,
    );
  }
  if (cases.length > 1 && baseCrashes === cases.length && head !== (base as unknown)) {
    // Results above would all read as FIXED BY PR, which is almost certainly wrong.
    appendFileSync(
      output,
      `${JSON.stringify({ kind: 'HARNESS PROBLEM: base crashed on every case. Check baseOptions.' })}\n`,
    );
  }
}, 600_000); // Forms multiply the lint runs, so allow time. ADJUST: Mocha ignores this argument, so use `--timeout 600000`.
