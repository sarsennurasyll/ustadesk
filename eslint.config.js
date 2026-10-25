import js from '@eslint/js';
import globals from 'globals';
import react from 'eslint-plugin-react';
export default [
  { ignores: ['**/node_modules/**', '**/dist/**', '**/coverage/**', '**/.expo/**', '.codex-progress/**', '.local/**'] },
  js.configs.recommended,
  { files: ['**/*.jsx'], plugins: { react }, rules: { 'react/jsx-uses-vars': 'error' } },
  { files: ['**/*.{js,jsx}'], languageOptions: { ecmaVersion: 'latest', sourceType: 'module', parserOptions: { ecmaFeatures: { jsx: true } }, globals: { ...globals.node } } },
];
