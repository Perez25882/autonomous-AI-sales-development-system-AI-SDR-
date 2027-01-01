import next from 'eslint-config-next/core-web-vitals';

const config = [
  { ignores: ['.next/**', 'coverage/**', 'playwright-report/**', 'test-results/**'] },
  ...next,
  {
    rules: {
      'no-unused-vars': 'error',
      'no-undef': 'error',
      eqeqeq: 'error',
      'no-console': 'error',
    },
  },
];

export default config;
