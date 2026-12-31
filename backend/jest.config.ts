export default {
  preset: 'ts-jest',
  testEnvironment: 'node',
  coverageDirectory: 'jest-coverage',
  collectCoverageFrom: ['src/**/*.{ts,tsx}'],
  transformIgnorePatterns: ['/node_modules/(?!.*cookie/)'],
  transform: {
    '^.+\\.tsx?$': 'ts-jest',
    '/cookie/.+\\.js$': ['ts-jest', { tsconfig: { allowJs: true } }],
  },
};
