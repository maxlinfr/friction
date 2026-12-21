// Pre-commit guard, overridable only by a human with ALLOW_TEST_EDITS=1:
//  1. staged changes may not modify/delete existing files under tests/ (adding new ones is fine)
//  2. staged eslint-suppressions.json may not add entries or raise counts vs HEAD
//     (removing entries / lowering counts, i.e. fixing violations, is always allowed)
import { execFileSync } from 'node:child_process';

if (process.env.ALLOW_TEST_EDITS === '1') process.exit(0);
const git = (...a) => execFileSync('git', a, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
const problems = [];

const touched = git('diff', '--cached', '--name-status', '--no-renames', '--', 'tests/')
  .split('\n').filter((l) => l && !l.startsWith('A')).map((l) => l.replace(/^\S+\s+/, ''));
if (touched.length) {
  console.error('Tests are the spec. Fix the code, not the test. If the test is genuinely wrong, ask the human.');
  console.error('Modified/deleted test files:\n  ' + touched.join('\n  '));
  problems.push(1);
}

const SUP = 'eslint-suppressions.json';
if (git('diff', '--cached', '--name-only', '--', SUP).trim()) {
  const load = (spec) => { try { return JSON.parse(git('show', spec)); } catch (_) { return {}; } };
  const before = load('HEAD:' + SUP), after = load(':' + SUP);
  const added = [];
  for (const [file, rules] of Object.entries(after)) {
    for (const [rule, { count }] of Object.entries(rules)) {
      const was = (before[file] && before[file][rule] && before[file][rule].count) || 0;
      if (count > was) added.push(`${file}: ${rule} ${was} -> ${count}`);
    }
  }
  if (added.length) {
    console.error('Do not suppress new lint violations. Fix the root cause in the code, not the lint baseline. If a suppression is genuinely needed, ask the human.');
    console.error('Added suppressions:\n  ' + added.join('\n  '));
    problems.push(1);
  }
}
if (problems.length) { console.error('(Human override: ALLOW_TEST_EDITS=1 git commit ...)'); process.exit(1); }
