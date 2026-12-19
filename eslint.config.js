import js from '@eslint/js';
import globals from 'globals';

export default [
  { ignores: ['node_modules/**', '**/node_modules/**'] },
  js.configs.recommended,
  {
    languageOptions: { ecmaVersion: 2023, sourceType: 'module', globals: { ...globals.node } },
    rules: { 'no-unused-vars': ['warn', { argsIgnorePattern: '^_' }] },
  },
  { files: ['apps/web/js/**/*.js'], languageOptions: { globals: { ...globals.browser } } },
];
