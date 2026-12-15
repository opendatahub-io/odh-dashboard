module.exports = require('@odh-dashboard/eslint-config')
  .extend({
    ignorePatterns: ['third_party/mlmd'],
    rules: {
      'no-relative-import-paths/no-relative-import-paths': [
        'warn',
        {
          allowSameFolder: true,
          rootDir: '.',
          prefix: '#~',
        },
      ],
      '@odh-dashboard/no-restricted-imports': [
        'warn',
        {
          patterns: [
            {
              group: [
                '!@odh-dashboard/analytics',
                '!@odh-dashboard/analytics/**',
                '!@odh-dashboard/app-config',
                '!@odh-dashboard/app-config/**',
                '!@odh-dashboard/plugin-core',
                '!@odh-dashboard/plugin-core/**',
                '!@odh-dashboard/jest-config',
                '!@odh-dashboard/jest-config/**',
                '!@odh-dashboard/tsconfig',
                '!@odh-dashboard/tsconfig/**',
                '!@odh-dashboard/eslint-config',
                '!@odh-dashboard/eslint-config/**',
                '!@odh-dashboard/foundation',
                '!@odh-dashboard/foundation/**',
                '!@odh-dashboard/k8s-core',
                '!@odh-dashboard/k8s-core/**',
                '!@odh-dashboard/hardware-profiles',
                '!@odh-dashboard/hardware-profiles/**',
                '!@odh-dashboard/connection-types',
                '!@odh-dashboard/connection-types/**',
                '!@odh-dashboard/ui-core',
                '!@odh-dashboard/ui-core/**',
                '!@odh-dashboard/model-serving/shared',
                '!@odh-dashboard/model-serving/shared/**',
                '!@odh-dashboard/trustyai',
                '!@odh-dashboard/trustyai/**',
                '!@odh-dashboard/*/__mocks__',
                '!@odh-dashboard/*/__mocks__/**',
                '!@odh-dashboard/model-registry/shared',
                '!@odh-dashboard/model-registry/shared/**',
                '!@odh-dashboard/*/extension-points',
                '@odh-dashboard/**',
              ],
              message: 'Feature imports are restricted. Use extensions instead.',
            },
            {
              group: ['@patternfly/react-core'],
              importNames: [
                'Modal',
                'ModalBody',
                'ModalHeader',
                'ModalFooter',
                'ModalVariant',
                'ModalProps',
                'ModalHeaderProps',
                'ModalFooterProps',
                'ModalBodyProps',
              ],
              message:
                "Avoid using the PatternFly Modal directly. Use the project's ContentModal wrapper instead.",
            },
          ],
        },
      ],
    },
    overrides: [
      {
        // Host-owned analytics delivery, legacy wrappers, and CSP reporting readiness.
        files: [
          '**/concepts/analyticsTracking/**/*.{ts,tsx}',
          '**/HostApiProvider.tracking.spec.tsx',
          'concepts/csp/{cspViolations.ts,__tests__/cspViolations.spec.ts}',
        ],
        rules: { '@odh-dashboard/no-direct-analytics': 'off' },
      },
      {
        files: ['./components/modals/ContentModal.tsx'],
        rules: {
          '@odh-dashboard/no-restricted-imports': 'off',
        },
      },
      {
        files: ['./api/**'],
        rules: {
          'no-restricted-imports': [
            'off',
            {
              patterns: ['#~/api/**'],
            },
          ],
        },
      },
      {
        files: ['./__mocks__/**'],
        rules: {
          '@odh-dashboard/no-restricted-imports': 'off',
          'no-restricted-imports': 'off',
        },
      },
    ],
  })
  .recommendedReactTypescript(__dirname);
