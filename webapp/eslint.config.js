import js from '@eslint/js';
import reactHooks from 'eslint-plugin-react-hooks';
import reactRefresh from 'eslint-plugin-react-refresh';
import globals from 'globals';
import tseslint from 'typescript-eslint';

// Write RPCs the web client must not reference in this milestone. Deleting
// messages is banned forever (the vault lives in those messages); the others
// arrive with the M2 upload work, behind review.
const bannedWriteRpcs = [
  'deleteMessages',
  'sendMedia',
  'sendMessage',
  'editMessage',
  'forwardMessages',
  'deleteHistory',
  'uploadMedia',
];

export default tseslint.config(
  { ignores: ['dist', 'node_modules', 'fixtures'] },
  {
    extends: [js.configs.recommended, ...tseslint.configs.recommended],
    files: ['**/*.{ts,tsx}'],
    languageOptions: { ecmaVersion: 2022, globals: { ...globals.browser } },
    plugins: { 'react-hooks': reactHooks, 'react-refresh': reactRefresh },
    rules: {
      ...reactHooks.configs.recommended.rules,
      'react-refresh/only-export-components': ['warn', { allowConstantExport: true }],
      'no-restricted-properties': [
        'error',
        ...bannedWriteRpcs.map((property) => ({
          property,
          message: 'The web client must not call Telegram write RPCs (and never deleteMessages).',
        })),
      ],
      'no-restricted-syntax': [
        'error',
        {
          selector: `Literal[value=/${bannedWriteRpcs.join('|')}/]`,
          message: 'The web client must not call Telegram write RPCs (and never deleteMessages).',
        },
      ],
    },
  },
  {
    files: ['test/**/*.ts', 'vite.config.ts', 'eslint.config.js'],
    languageOptions: { globals: { ...globals.node } },
    rules: { 'no-restricted-syntax': 'off', 'no-restricted-properties': 'off' },
  },
);
