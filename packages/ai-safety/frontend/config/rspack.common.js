/* eslint-disable no-console */
const fs = require('fs');
const path = require('path');
const { rspack } = require('@rspack/core');
const MonacoWebpackPlugin = require('monaco-editor-webpack-plugin');
const { moduleFederationPlugins } = require('./moduleFederation');
const { setupWebpackDotenvFilesForEnv } = require('./dotenv');
const { name } = require('../package.json');

// odh-dashboard's pnpm migration (PR opendatahub-io/odh-dashboard#9361) adds a shared
// pnpm-aware resolver at scripts/webpack/pnpmResolverIncludes.js. Prefer it when present;
// fall back to the npm-era @odh-dashboard/internal alias so this config also works on an
// npm-based odh-dashboard checkout (before that PR merges).
let pnpmResolver = null;
try {
  // eslint-disable-next-line global-require, import/no-unresolved
  pnpmResolver = require('../../../../scripts/webpack/pnpmResolverIncludes');
} catch (error) {
  // Only treat a genuinely absent resolver (pre-pnpm odh-dashboard checkout) as "fall back to
  // the npm-era paths". Any other failure - including the resolver module itself throwing - is a
  // real error that would otherwise silently produce a config with the wrong alias/CSS includes.
  const resolverMissing =
    error && error.code === 'MODULE_NOT_FOUND' && /pnpmResolverIncludes/.test(error.message);
  if (!resolverMissing) {
    throw error;
  }
  pnpmResolver = null;
}

const RELATIVE_DIRNAME = process.env._RELATIVE_DIRNAME;

// monaco-editor 0.56 added an exports map that routes ./* to
// esm/vs/*.js, so require.resolve('monaco-editor/package.json') no
// longer resolves. Resolve the package directory via its symlink
// instead (resolve.symlinks is false, so both the symlink path and the
// realpath are needed as loader includes).
const monacoEditorDir = path.resolve(RELATIVE_DIRNAME, 'node_modules/monaco-editor');
const monacoEditorRealDir = fs.realpathSync(monacoEditorDir);
const IS_PROJECT_ROOT_DIR = process.env._IS_PROJECT_ROOT_DIR === 'true';
const IMAGES_DIRNAME = process.env._IMAGES_DIRNAME;
const PUBLIC_PATH = process.env._PUBLIC_PATH;
const SRC_DIR = process.env._SRC_DIR;
const COMMON_DIR = process.env._COMMON_DIR;
const DIST_DIR = process.env._DIST_DIR;
const ROOT_NODE_MODULES = path.resolve(RELATIVE_DIRNAME, '../../../node_modules');
const { _OUTPUT_ONLY: OUTPUT_ONLY, FAVICON, PRODUCT_NAME, COVERAGE } = process.env;
const BASE_PATH = PUBLIC_PATH;

if (OUTPUT_ONLY !== 'true') {
  console.info(
    `\nPrepping files...\n  SRC DIR: ${SRC_DIR}\n  OUTPUT DIR: ${DIST_DIR}\n  PUBLIC PATH: ${PUBLIC_PATH}\n  BASE_PATH: ${BASE_PATH}\n`,
  );
  if (COVERAGE === 'true') {
    console.info('\nAdding code coverage instrumentation.\n');
  }
}

module.exports = (env) => ({
  entry: {
    app: path.join(SRC_DIR, 'index.ts'),
  },
  module: {
    rules: [
      {
        test: /\.(tsx|ts|jsx|js)?$/,
        exclude: [/node_modules\/(?!@odh-dashboard)/, /__tests__/, /__mocks__/],
        use: [
          COVERAGE === 'true' && '@jsdevtools/coverage-istanbul-loader',
          {
            loader: 'builtin:swc-loader',
            options: {
              detectSyntax: 'auto',
              jsc: {
                transform: {
                  react: {
                    runtime: 'classic',
                    refresh: env === 'development',
                  },
                },
              },
            },
          },
        ].filter(Boolean),
      },
      {
        test: /\.(svg|ttf|eot|woff|woff2)$/,
        // only process modules with this loader
        // if they live under a 'fonts' or 'pficon' directory
        include: [
          // Both the symlink path (resolve.symlinks is false) and the
          // pnpm store realpath — codicon.ttf requests can arrive
          // through either.
          monacoEditorDir,
          monacoEditorRealDir,
          path.resolve(RELATIVE_DIRNAME, 'node_modules/patternfly/dist/fonts'),
          path.resolve(
            RELATIVE_DIRNAME,
            'node_modules/@patternfly/react-core/dist/styles/assets/fonts',
          ),
          path.resolve(
            RELATIVE_DIRNAME,
            'node_modules/@patternfly/react-core/dist/styles/assets/pficon',
          ),
          path.resolve(RELATIVE_DIRNAME, 'node_modules/@patternfly/patternfly/assets/fonts'),
          path.resolve(RELATIVE_DIRNAME, 'node_modules/@patternfly/patternfly/assets/pficon'),
          // Root node_modules for @odh-dashboard/internal imports
          path.resolve(ROOT_NODE_MODULES, 'patternfly/dist/fonts'),
          path.resolve(ROOT_NODE_MODULES, '@patternfly/react-core/dist/styles/assets/fonts'),
          path.resolve(ROOT_NODE_MODULES, '@patternfly/react-core/dist/styles/assets/pficon'),
          path.resolve(ROOT_NODE_MODULES, '@patternfly/patternfly/assets/fonts'),
          path.resolve(ROOT_NODE_MODULES, '@patternfly/patternfly/assets/pficon'),
        ],
        use: {
          loader: 'file-loader',
          options: {
            limit: 5000,
            outputPath: 'fonts',
            name: '[name].[ext]',
          },
        },
      },
      {
        test: /\.svg$/,
        include: (input) => input.indexOf('background-filter.svg') > 1,
        use: [
          {
            loader: 'url-loader',
            options: {
              limit: 5000,
              outputPath: 'svgs',
              name: '[name].[ext]',
            },
          },
        ],
      },
      {
        test: /\.svg$/,
        // only process SVG modules with this loader if they live under a 'bgimages' directory
        // this is primarily useful when applying a CSS background using an SVG
        include: (input) => input.indexOf(IMAGES_DIRNAME) > -1,
        use: {
          loader: 'svg-url-loader',
          options: {
            limit: 10000,
          },
        },
      },
      {
        test: /\.svg$/,
        // only process SVG modules with this loader when they don't live under a 'bgimages',
        // 'fonts', or 'pficon' directory, those are handled with other loaders
        include: (input) =>
          input.indexOf(IMAGES_DIRNAME) === -1 &&
          input.indexOf('fonts') === -1 &&
          input.indexOf('background-filter') === -1 &&
          input.indexOf('pficon') === -1,
        use: {
          loader: 'raw-loader',
          options: {},
        },
      },
      {
        test: /\.(jpg|jpeg|png|gif)$/i,
        include: [
          SRC_DIR,
          COMMON_DIR,
          path.resolve(RELATIVE_DIRNAME, 'node_modules/patternfly'),
          path.resolve(RELATIVE_DIRNAME, 'node_modules/@patternfly/patternfly/assets/images'),
          path.resolve(RELATIVE_DIRNAME, 'node_modules/@patternfly/react-styles/css/assets/images'),
          path.resolve(
            RELATIVE_DIRNAME,
            'node_modules/@patternfly/react-core/dist/styles/assets/images',
          ),
          path.resolve(
            RELATIVE_DIRNAME,
            'node_modules/@patternfly/react-core/node_modules/@patternfly/react-styles/css/assets/images',
          ),
          path.resolve(
            RELATIVE_DIRNAME,
            'node_modules/@patternfly/react-table/node_modules/@patternfly/react-styles/css/assets/images',
          ),
          path.resolve(
            RELATIVE_DIRNAME,
            'node_modules/@patternfly/react-inline-edit-extension/node_modules/@patternfly/react-styles/css/assets/images',
          ),
          // Root node_modules for @odh-dashboard/internal imports
          path.resolve(ROOT_NODE_MODULES, 'patternfly'),
          path.resolve(ROOT_NODE_MODULES, '@patternfly/patternfly/assets/images'),
          path.resolve(ROOT_NODE_MODULES, '@patternfly/react-styles/css/assets/images'),
          path.resolve(ROOT_NODE_MODULES, '@patternfly/react-core/dist/styles/assets/images'),
        ],
        use: [
          {
            loader: 'url-loader',
            options: {
              limit: 5000,
              outputPath: 'images',
              name: '[name].[ext]',
            },
          },
        ],
      },
      {
        test: /\.s[ac]ss$/i,
        use: [
          env === 'production' ? rspack.CssExtractRspackPlugin.loader : 'style-loader',
          'css-loader',
          'sass-loader',
        ],
      },
      {
        // The monaco ESM build ships CSS imports alongside its modules, and
        // @odh-dashboard/ui-core pulls CSS from its nested
        // @patternfly/react-styles. The includes cover both the symlinked
        // paths (resolve.symlinks is false) and the pnpm store realpaths.
        test: /\.css$/,
        include: [
          path.resolve(RELATIVE_DIRNAME, 'node_modules/monaco-editor'),
          monacoEditorRealDir,
          path.resolve(RELATIVE_DIRNAME, 'node_modules/@odh-dashboard/ui-core'),
          fs.realpathSync(path.resolve(RELATIVE_DIRNAME, 'node_modules/@odh-dashboard/ui-core')),
        ],
        use: [
          env === 'production' ? rspack.CssExtractRspackPlugin.loader : 'style-loader',
          'css-loader',
        ],
      },
      {
        test: /\.ya?ml$/,
        use: 'js-yaml-loader',
      },
    ],
  },
  output: {
    filename: '[name].js',
    path: DIST_DIR,
    publicPath: 'auto',
    uniqueName: name,
  },
  plugins: [
    // Sets up the monaco web workers for the PF CodeEditor (YAML templates).
    new MonacoWebpackPlugin({ languages: ['yaml'] }),
    ...moduleFederationPlugins,
    ...setupWebpackDotenvFilesForEnv({
      directory: RELATIVE_DIRNAME,
      isRoot: IS_PROJECT_ROOT_DIR,
    }),
    new rspack.HtmlRspackPlugin({
      template: path.join(SRC_DIR, 'index.html'),
      title: PRODUCT_NAME,
      favicon: path.join(SRC_DIR, 'images', FAVICON),
      publicPath: BASE_PATH,
      base: {
        href: BASE_PATH,
      },
      chunks: ['app'],
    }),
    new rspack.CopyRspackPlugin({
      patterns: [
        {
          from: path.join(SRC_DIR, 'locales'),
          to: path.join(DIST_DIR, 'locales'),
          noErrorOnMissing: true,
        },
        {
          from: path.join(SRC_DIR, 'favicons'),
          to: path.join(DIST_DIR, 'favicons'),
          noErrorOnMissing: true,
        },
        {
          from: path.join(SRC_DIR, 'images'),
          to: path.join(DIST_DIR, 'images'),
          noErrorOnMissing: true,
        },
        {
          from: path.join(SRC_DIR, 'favicon.ico'),
          to: path.join(DIST_DIR),
          noErrorOnMissing: true,
        },
        {
          from: path.join(SRC_DIR, 'favicon.png'),
          to: path.join(DIST_DIR),
          noErrorOnMissing: true,
        },
        {
          from: path.join(SRC_DIR, 'manifest.json'),
          to: path.join(DIST_DIR),
          noErrorOnMissing: true,
        },
        {
          from: path.join(SRC_DIR, 'robots.txt'),
          to: path.join(DIST_DIR),
          noErrorOnMissing: true,
        },
      ],
    }),
  ],
  resolve: {
    extensions: ['.js', '.ts', '.tsx', '.jsx'],
    alias: {
      '~': path.resolve(SRC_DIR),
      ...(pnpmResolver
        ? pnpmResolver.pnpmWebpackResolveAliases(RELATIVE_DIRNAME)
        : { '@odh-dashboard/internal': path.resolve(RELATIVE_DIRNAME, '../../../frontend/src') }),
    },
    symlinks: false,
    cacheWithContext: false,
  },
});
