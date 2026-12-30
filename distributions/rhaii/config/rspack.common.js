const path = require('path');
const { rspack } = require('@rspack/core');
const { merge } = require('rspack-merge');
const createRspackCommon = require('../../base/config/rspack.common.js');
const GenerateDistributionExtensionsPlugin = require('../../base/config/generateDistributionExtensionsPlugin.js');

const SRC_DIR = path.resolve(__dirname, '../src');
const TITLE = 'RHAII';

const REPO_ROOT = path.resolve(__dirname, '../../..');

module.exports = (overrides = {}) => {
  const tiltBuild = process.env.RHAII_TILT_BUILD || 'false';
  const segmentURL = process.env.RHAII_TILT_SEGMENT_URL || '';
  const segmentKey = process.env.RHAII_TILT_SEGMENT_KEY || '';
  if (segmentURL || segmentKey) {
    if (tiltBuild !== 'true' || !segmentURL || !segmentKey) {
      throw new Error('Local Segment requires a Tilt build, a loopback URL, and a synthetic key.');
    }
    const url = new URL(segmentURL);
    const isLoopbackHost = ['localhost', '127.0.0.1'].includes(url.hostname);
    const isHttpProtocol = ['http:', 'https:'].includes(url.protocol);
    const isOriginOnly = url.href === `${url.origin}/`;
    if (!isLoopbackHost || !isHttpProtocol || !isOriginOnly) {
      throw new Error('RHAII_TILT_SEGMENT_URL must be a loopback HTTP or HTTPS origin.');
    }
  }

  return merge(
    createRspackCommon({
      distributionSrcDir: SRC_DIR,
      title: TITLE,
      ...overrides,
    }),
    {
      module: {
        rules: [
          // codeEditor → monaco-editor (codicon.ttf, etc.)
          {
            test: /\.(svg|ttf|eot|woff|woff2)$/,
            include: [
              path.resolve(REPO_ROOT, 'node_modules/monaco-editor'),
              path.resolve(REPO_ROOT, 'node_modules/@fontsource'),
            ],
            type: 'asset/resource',
            generator: {
              filename:
                overrides.mode === 'production'
                  ? 'fonts/[name].[contenthash][ext]'
                  : 'fonts/[name][ext]',
            },
          },
        ],
      },
      plugins: [
        new rspack.DefinePlugin({
          'process.env.ODH_PRODUCT_NAME': JSON.stringify('RHAII'),
          'process.env.BACKEND_PORT': JSON.stringify('4000'),
          'process.env.RHAII_TILT_FIXTURES': JSON.stringify(
            process.env.RHAII_TILT_FIXTURES || 'false',
          ),
          'process.env.RHAII_TILT_BUILD': JSON.stringify(tiltBuild),
          'process.env.RHAII_TILT_SEGMENT_URL': JSON.stringify(segmentURL),
          'process.env.RHAII_TILT_SEGMENT_KEY': JSON.stringify(segmentKey),
        }),
        new GenerateDistributionExtensionsPlugin({
          configPath: path.resolve(__dirname, '../distribution.yaml'),
          targetFile: path.join(SRC_DIR, 'distribution-extensions.ts'),
        }),
      ],
    },
  );
};
