// Guardrails for the friction engine (see audit.md "Guardrails").
// Messages are written for an agent: fix the root cause, don't patch the symptom.
import js from '@eslint/js';
import globals from 'globals';

const ROOT_CAUSE = ' Fix the root cause; do not silence the rule or patch the symptom.';
const TIMER = '[callee.name=/^(setTimeout|setInterval)$/]';
const WIN_TIMER = '[callee.object.name="window"][callee.property.name=/^(setTimeout|setInterval)$/]';

export default [
  { ignores: ['node_modules/**', 'testing/**', 'test-results/**', 'playwright-report/**', 'ci-screens/**', '.claude/worktrees/**'] },
  {
    files: ['Friction/Resources/friction.js'],
    languageOptions: { ecmaVersion: 2022, sourceType: 'script', globals: { ...globals.browser } },
    linterOptions: { reportUnusedDisableDirectives: 'error' },
    rules: {
      'no-undef': ['error'],
      'no-unused-vars': ['error', { args: 'after-used', caughtErrors: 'none' }],
      'no-empty': ['error', { allowEmptyCatch: false }],
      'no-restricted-properties': ['error',
        ...['innerHTML', 'outerHTML', 'insertAdjacentHTML'].map((property) => ({
          property,
          message: `${property} is banned (CLAUDE.md rule 4: Instagram may enforce Trusted Types). Build DOM with createElement/textContent.` + ROOT_CAUSE,
        })),
        { object: 'document', property: 'write', message: 'document.write is banned (rule 4). Build DOM with createElement.' + ROOT_CAUSE },
      ],
      'no-restricted-syntax': ['error',
        {
          selector: `CallExpression${TIMER}[arguments.length>=2][arguments.1.type="Literal"]`,
          message: 'Timer delay is a number literal. Name it as a constant (e.g. const FOO_MS = 250) so it can be found, tuned and tested.' + ROOT_CAUSE,
        },
        {
          selector: `CallExpression${WIN_TIMER}[arguments.length>=2][arguments.1.type="Literal"]`,
          message: 'Timer delay is a number literal. Name it as a constant (e.g. const FOO_MS = 250) so it can be found, tuned and tested.' + ROOT_CAUSE,
        },
      ],
    },
  },
];
