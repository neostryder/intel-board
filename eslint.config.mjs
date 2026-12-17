import tseslint from 'typescript-eslint';
export default [
  { ignores: ['public/fonts/**'] },
  ...tseslint.configs.recommended,
  { files: ['**/*.{js,mjs,ts}'], rules: { 'no-debugger': 'error' } },
];
