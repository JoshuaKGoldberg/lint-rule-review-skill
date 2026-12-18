// Temporary harness: runs literal cases through a rule's head and base versions and records what differs.
// Copy it beside the rule's tests, adjust the marked lines, run it with the repo's test runner, then delete it.
// Written for ESLint-style rules with typed linting, and suits typescript-eslint directly.
// For a new rule with no base version, import the rule as both `head` and `base`.
import { Linter } from 'eslint';
import { appendFileSync, rmSync, writeFileSync } from 'node:fs';
import * as path from 'node:path';
import * as ts from 'typescript';
import { it } from 'vitest'; // ADJUST: the repo's test runner

import * as parser from '@typescript-eslint/parser';

import head from '../../src/rules/RULE'; // ADJUST
import base from '../../src/rules/RULE.base-tmp'; // ADJUST: saved beside the rule so that its imports resolve

const rootDir = path.join(__dirname, '..', 'fixtures'); // ADJUST: a folder with a tsconfig.json and file.ts
const defaultOptions: unknown[] = []; // ADJUST: rule options
const output = '/tmp/compare-rule.jsonl'; // ADJUST: use a unique path. Results go to a file because some repos fail tests on console output.

// Each case also runs under each of these compiler options, set on top of the case's own project, and is
// labeled DEPENDS ON COMPILER OPTION when the rule's result changes, or TYPES CHANGE UNDER COMPILER OPTION
// when only the types it reads do. Set to {} for a rule that never reads types.
// strictNullChecks changes the types of nearly any case that mentions null, so only a changed result counts.
// ADJUST: add options the rule's types depend on, such as `strict: false`.
const variants: Record<string, { options: Record<string, boolean>; resultOnly?: boolean }> = {
  exactOptionalPropertyTypes: { options: { exactOptionalPropertyTypes: true } },
  noUncheckedIndexedAccess: { options: { noUncheckedIndexedAccess: true } },
  strictFunctionTypes: { options: { strictFunctionTypes: false }, resultOnly: true },
  strictNullChecks: { options: { strictNullChecks: false }, resultOnly: true },
};

interface Case {
  baseOptions?: unknown[]; // For options the base version's schema would reject
  code: string;
  // Reports the correct rule should give. Write this before running, so that results can't be rationalized afterward.
  expected: number;
  // Reports the correct rule should give under an option in `variants`, where that differs from `expected`.
  expectedUnder?: Record<string, number>;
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
          context.report({
            message: typeof text === 'string' ? text : text.messageText,
            node,
          });
        }
      },
    };
  },
  meta: { schema: [], type: 'problem' },
};

// Reports the type of each identifier and property access, so that a case whose types change under a
// compiler option is noticed even if the rule's own result happens not to.
const types = {
  create(context: any) {
    return {
      Program(node: any) {
        const { program } = context.sourceCode.parserServices;
        const checker = program.getTypeChecker();
        const visit = (child: ts.Node) => {
          if (ts.isIdentifier(child) || ts.isPropertyAccessExpression(child) || ts.isElementAccessExpression(child)) {
            context.report({
              message: `${child.getText()}: ${checker.typeToString(checker.getTypeAtLocation(child))}`,
              node,
            });
          }
          ts.forEachChild(child, visit);
        };
        visit(program.getSourceFile(context.filename));
      },
    };
  },
  meta: { schema: [], type: 'problem' },
};

function optionsFor(rule: string, testCase: Case) {
  if (rule === 'diagnostics' || rule === 'types') return [];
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
      plugins: { x: { rules: { base, diagnostics, head, types } as never } },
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
      filename,
    });
    const fixed = linter.verifyAndFix(testCase.code, config(rule, testCase), {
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

// Errors in head's fix or suggestion output that its input doesn't have, matched by message, not position.
// A syntax error comes back as a FATAL report, so output that doesn't parse counts too.
function outputErrors(testCase: Case, headResult: any, inputErrors: string[]) {
  const outputs = [
    ...(headResult.fixedOutput === undefined ? [] : [{ code: headResult.fixedOutput, output: 'fix' }]),
    ...(headResult.suggestions ?? []).map((suggestion: any) => ({ code: suggestion.output, output: suggestion.desc })),
  ];
  const message = (report: string) => report.replace(/^\S+ /, '');
  return outputs
    .map(({ code, output }) => {
      const remaining = inputErrors.map(message);
      const errors = run('diagnostics', { ...testCase, code }).reports.map(message).filter(error => {
        const index = remaining.indexOf(error);
        if (index !== -1) remaining.splice(index, 1);
        return index === -1;
      });
      return { errors, output };
    })
    .filter(({ errors }) => errors.length);
}

// Writes a tsconfig beside the case's project that extends it with one compiler option changed, so it
// works in any repo, and the include list and everything else stay the case's own.
const variantFiles: string[] = [];
function variantProject(project: string, name: string) {
  const original = path.resolve(rootDir, project);
  const file = path.join(path.dirname(original), `tsconfig.compare-rule-${process.pid}-${name}-${variantFiles.length}.json`);
  writeFileSync(file, JSON.stringify({ compilerOptions: variants[name].options, extends: `./${path.basename(original)}` }));
  variantFiles.push(file);
  return `./${path.relative(rootDir, file)}`;
}

// What a compiler option can change in the rule's results, kept small so that a case that doesn't depend on one stays quiet.
function summarize(result: any, errors: unknown) {
  return JSON.stringify([
    result.crashed,
    result.fatal,
    result.fixedOutput,
    result.fixParseError,
    result.reports,
    result.suggestions,
    errors,
  ]);
}

const failedVariants: string[] = [];
let skippedHere: string[] = [];
const variantProjects = new Map<string, string>();
function variantDifferences(testCase: Case, baseResult: any, headResult: any, addedErrors: unknown) {
  const original = summarize(headResult, addedErrors) + summarize(baseResult, undefined);
  const originalKind = classify(testCase, baseResult, headResult);
  const originalTypeList: string[] = run('types', testCase).reports;
  const originalTypes = originalTypeList.join('\n');
  const differences: Record<string, any> = {};
  skippedHere = [];
  // A case that is already FATAL under its own project has a fixture problem to fix first.
  if (headResult.fatal) return differences;
  for (const name of Object.keys(variants)) {
    const project = testCase.project ?? './tsconfig.json';
    const key = `${name}\0${project}`;
    if (!variantProjects.has(key)) variantProjects.set(key, variantProject(project, name));
    const variantCase = { ...testCase, project: variantProjects.get(key) };
    const variantBase = run('base', variantCase);
    const variantHead = run('head', variantCase);
    const variantErrors = outputErrors(variantCase, variantHead, run('diagnostics', variantCase).reports);
    const variantKind = classify({ ...variantCase, expected: testCase.expectedUnder?.[name] ?? testCase.expected }, variantBase, variantHead);
    const variantTypeList: string[] = run('types', variantCase).reports;
    const typesDiffer = variantTypeList.join('\n') !== originalTypes;
    const resultDiffers =
      summarize(variantHead, variantErrors) + summarize(variantBase, undefined) !== original ||
      variantKind !== originalKind;
    // A variant that can't even parse, or that a rule rejects because it requires the option, such as
    // "This rule requires the `strictNullChecks` compiler option", says nothing about the case.
    const optionNames = Object.keys(variants[name].options);
    // A rule that only head refuses is a change to report, so it isn't skipped.
    const refuses = (result: any, original: any) =>
      result.reports.some((report: string) => !report.startsWith('FATAL') && /requires?\b/i.test(report) && optionNames.some(option => report.includes(option)) && !original.reports.includes(report));
    if ((variantHead.fatal && !headResult.fatal) || (refuses(variantHead, headResult) && refuses(variantBase, baseResult))) {
      failedVariants.push(name);
      skippedHere.push(name);
      continue;
    }
    if (!resultDiffers && !(typesDiffer && !variants[name].resultOnly)) continue;
    differences[name] = {
      base: variantBase,
      head: variantHead,
      kind: variantKind,
      outputErrors: variantErrors,
      resultDiffers,
      typeChanges: typesDiffer
        ? [
            ...originalTypeList.filter(type => !variantTypeList.includes(type)).map(type => `- ${type}`),
            ...variantTypeList.filter(type => !originalTypeList.includes(type)).map(type => `+ ${type}`),
          ]
        : undefined,
      typesDiffer,
    };
  }
  return differences;
}

it('compares head and base', () => {
  writeFileSync(output, '');
  for (const testCase of cases) {
    for (const name of Object.keys(testCase.expectedUnder ?? {})) {
      if (!(name in variants)) throw new Error(`expectedUnder names ${name}, which isn't in variants`);
    }
  }
  let baseCrashes = 0;
  let dependent = 0;
  try {
  for (const testCase of cases) {
    const baseResult = run('base', testCase);
    if (baseResult.crashed) baseCrashes++;
    const headResult = run('head', testCase);
    const fixtureErrors = run('diagnostics', testCase).reports;
    const addedErrors = outputErrors(testCase, headResult, fixtureErrors);
    const optionRuns = variantDifferences(testCase, baseResult, headResult, addedErrors);
    const optionNames = Object.keys(optionRuns).filter(name => optionRuns[name].resultDiffers);
    // The rule gave the same result, but the types it reads changed, so check that it should have.
    const typeNames = Object.keys(optionRuns).filter(name => !optionRuns[name].resultDiffers);
    if (optionNames.length || typeNames.length) dependent++;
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
          (optionNames.length ? ` + DEPENDS ON COMPILER OPTION (${optionNames.join(', ')})` : '') +
          (typeNames.length ? ` + TYPES CHANGE UNDER COMPILER OPTION (${typeNames.join(', ')})` : ''),
        // Only the options under which the result or the types differ from the case's own project.
        optionRuns: optionNames.length || typeNames.length ? optionRuns : undefined,
        // Options that didn't parse or that the rule rejects for this case, so they did not run.
        variantsSkipped: skippedHere.length ? skippedHere : undefined,
        outputErrors: addedErrors,
      })}\n`,
    );
  }
  } finally {
    for (const file of variantFiles) rmSync(file, { force: true });
  }
  // Proof that each option ran, so that a case without a label can be told apart from a skipped run.
  appendFileSync(
    output,
    `${JSON.stringify({ kind: 'COMPILER OPTION SUMMARY', casesThatDepend: dependent, optionsRun: Object.keys(variants).filter(name => !failedVariants.includes(name)), variantsSkipped: [...new Set(failedVariants)] })}\n`,
  );
  if (cases.length > 1 && baseCrashes === cases.length && head !== (base as unknown)) {
    // Results above would all read as FIXED BY PR, which is almost certainly wrong.
    appendFileSync(
      output,
      `${JSON.stringify({ kind: 'HARNESS PROBLEM: base crashed on every case. Check baseOptions.' })}\n`,
    );
  }
}, 600_000); // Each compiler option builds its own program, so allow a long run.
