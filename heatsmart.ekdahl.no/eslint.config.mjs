import js from '@eslint/js';
import globals from 'globals';
import tseslint from 'typescript-eslint';

export default tseslint.config(
  { ignores: ['.homeybuild/**', 'node_modules/**', 'app.json'] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    languageOptions: { globals: { ...globals.node } },
    rules: {
      '@typescript-eslint/no-explicit-any': 'off',
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }],
      '@typescript-eslint/no-require-imports': 'off',
    },
  },
  {
    // the settings page runs in the browser (a plain script, no build step); `onHomeyReady` is called by /homey.js
    files: ['settings/**/*.js'],
    languageOptions: { sourceType: 'script', globals: { ...globals.browser, Homey: 'readonly' } },
    rules: { '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^(_|onHomeyReady)', caughtErrors: 'none' }] },
  },
);
