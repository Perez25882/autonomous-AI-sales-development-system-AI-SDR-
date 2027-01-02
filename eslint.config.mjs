import next from 'eslint-config-next/core-web-vitals';

const config = [
  { ignores: ['.next/**', 'coverage/**', 'playwright-report/**', 'test-results/**', 'services/**'] },
  ...next,
  {
    rules: {
      'no-unused-vars': 'error',
      'no-undef': 'error',
      eqeqeq: 'error',
      'no-console': 'error',
    },
  },
  // Command-line programs report to the terminal.
  { files: ['scripts/**'], rules: { 'no-console': 'off' } },
];

export default config;
