const path = require('path');
const { rspack } = require('@rspack/core');

const BASE_DIR = path.resolve(__dirname, '..');
const BASE_SRC_DIR = path.resolve(BASE_DIR, 'src');
const REPO_ROOT = path.resolve(BASE_DIR, '../..');
const INTERNAL_DIR = path.resolve(REPO_ROOT, 'frontend/src');

const IMAGES_SEGMENT = `${path.sep}images${path.sep}`;
const PACKAGES_DIR = path.join(REPO_ROOT, 'packages');
// SVGs from @odh-dashboard/internal (frontend/src/images/) need svg-url-loader too.
// Remove once those images move to their own packages.
const FRONTEND_IMAGES_DIR = path.join(REPO_ROOT, 'frontend', 'src', 'images');

const isImagesDirSvg = (input) =>
  input.indexOf(IMAGES_SEGMENT) > -1 &&
  (input.startsWith(PACKAGES_DIR) || input.startsWith(FRONTEND_IMAGES_DIR));

/**
 * Shared rspack configuration factory for all distributions.
 *
 * Distributions use static imports (no Module Federation) — all extensions
 * are bundled at build time via normal import statements.
 *
 * @param {object} [options]
 * @param {'development'|'production'} [options.mode] - Build mode. Defaults to 'development'.
 * @param {string} [options.distributionSrcDir] - Source directory for the distribution. Defaults to base's src/.
 * @param {string} [options.outputDir] - Output directory. Defaults to <distributionSrcDir>/../public.
 * @param {string} [options.title] - HTML page title. Defaults to 'App Shell'.
 * @param {string} [options.publicPath] - Asset base path. Defaults to '/'.
 * @param {string[]} [options.additionalIncludes] - Extra directories to compile with swc-loader.
 */
module.exports = ({
  mode = 'development',
  distributionSrcDir = BASE_SRC_DIR,
  outputDir,
  title = 'App Shell',
  publicPath = '/',
  additionalIncludes = [],
} = {}) => {
  const isProduction = mode === 'production';
  const normalizedDistDir = path.resolve(distributionSrcDir);
  const normalizedIncludes = additionalIncludes.map((p) => path.resolve(p));
  const resolvedOutputDir = outputDir
    ? path.resolve(outputDir)
    : path.resolve(path.dirname(normalizedDistDir), 'public');

  return {
    mode,
    entry: {
      app: path.join(normalizedDistDir, 'index.tsx'),
    },
    module: {
      rules: [
        {
          test: /\.(tsx|ts|jsx|js)?$/,
          exclude: [/node_modules\/(?!@odh-dashboard)/, /__tests__/, /__mocks__/],
          include: [
            normalizedDistDir,
            BASE_SRC_DIR,
            INTERNAL_DIR,
            path.resolve(REPO_ROOT, 'packages'),
            ...normalizedIncludes,
          ],
          use: [
            {
              loader: 'builtin:swc-loader',
              options: {
                detectSyntax: 'auto',
                jsc: {
                  transform: {
                    react: {
                      runtime: 'classic',
                      development: mode === 'development',
                    },
                  },
                },
              },
            },
          ],
        },
        {
          test: /\.(svg|ttf|eot|woff|woff2)$/,
          include: [
            path.resolve(REPO_ROOT, 'node_modules/@patternfly/patternfly/assets/fonts'),
            path.resolve(REPO_ROOT, 'node_modules/@patternfly/patternfly/assets/pficon'),
          ],
          use: {
            loader: 'file-loader',
            options: {
              outputPath: 'fonts',
              name: isProduction ? '[name].[contenthash].[ext]' : '[name].[ext]',
            },
          },
        },
        {
          test: /\.svg$/,
          // SVGs under packages/*/images/ are used as <img src> — they need a
          // URL (data URI), not raw markup. bgimages/ also needs data URIs.
          // Base shell logos (distributions/base/src/images/) intentionally use
          // raw-loader so ShellDefaultLogo can encodeURIComponent the markup itself.
          include: (input) => input.indexOf('bgimages') > -1 || isImagesDirSvg(input),
          use: {
            loader: 'svg-url-loader',
            options: { limit: 10000 },
          },
        },
        {
          test: /\.svg$/,
          include: (input) => {
            if (
              input.indexOf('bgimages') > -1 ||
              input.indexOf('fonts') > -1 ||
              input.indexOf('pficon') > -1
            ) {
              return false;
            }
            return !isImagesDirSvg(input);
          },
          use: { loader: 'raw-loader' },
        },
        {
          test: /\.(jpg|jpeg|png|gif)$/i,
          include: [
            normalizedDistDir,
            BASE_SRC_DIR,
            path.resolve(REPO_ROOT, 'node_modules/@patternfly/patternfly/assets/images'),
          ],
          use: [
            {
              loader: 'url-loader',
              options: {
                limit: 5000,
                outputPath: 'images',
                name: isProduction ? '[name].[contenthash].[ext]' : '[name].[ext]',
              },
            },
          ],
        },
        {
          test: /\.s[ac]ss$/i,
          use: ['style-loader', 'css-loader', 'sass-loader'],
        },
        {
          test: /\.css$/i,
          use: ['style-loader', 'css-loader'],
        },
      ],
    },
    output: {
      filename: '[name].js',
      path: resolvedOutputDir,
      publicPath,
    },
    plugins: [
      new rspack.HtmlRspackPlugin({
        template: path.join(normalizedDistDir, 'index.html'),
        title,
        favicon: path.join(BASE_SRC_DIR, 'images', 'red-hat-ai-favicon.svg'),
      }),
      new rspack.DefinePlugin({
        'process.env': '({})',
      }),
    ],
    resolve: {
      extensions: ['.js', '.ts', '.tsx', '.jsx'],
      symlinks: true,
      cacheWithContext: false,
    },
  };
};
