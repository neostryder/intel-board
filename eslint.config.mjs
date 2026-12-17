import parser from '@babel/eslint-parser';
export default [
  { ignores: ['public/fonts/**'] },
  { files: ['**/*.{js,mjs,ts}', 'tools/export-to-git', 'tools/import-ledger'], rules: { 'no-debugger': 'error', 'no-dupe-keys': 'error', 'no-unreachable': 'error', 'no-constant-condition': ['error', { checkLoops: false }], 'no-empty': 'error' } },
  { files: ['**/*.ts'], languageOptions: { parser, parserOptions: { requireConfigFile: false, babelOptions: { plugins: ['@babel/plugin-syntax-typescript'] } } } },
];
