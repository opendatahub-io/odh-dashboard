const config = require('@odh-dashboard/eslint-config').recommendedReactTypescript(__dirname);

module.exports = {
  ...config,
  overrides: [
    ...config.overrides,
    {
      // The host initializes Segment and delivers events. Its tests mock the SDK.
      files: [
        'src/context/RhaiiAppProvider.tsx',
        'src/context/useRhaiiTracking.ts',
        'src/context/__tests__/useRhaiiTracking.spec.tsx',
      ],
      rules: { '@odh-dashboard/no-direct-analytics': 'off' },
    },
  ],
};
