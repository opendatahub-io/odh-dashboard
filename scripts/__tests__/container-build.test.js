const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { existsSync, readdirSync, readFileSync } = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '../..');

const WORKSPACE_DOCKERFILES = [
  ...readdirSync(path.join(ROOT, 'packages'), { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => `packages/${entry.name}/Dockerfile.workspace`)
    .filter((file) => existsSync(path.join(ROOT, file))),
  'distributions/core-bff/Dockerfile.workspace',
];

// The pnpm dependency layers must depend only on the lockfile, workspace config and
// patches, so that editing any source file reuses the cached `pnpm fetch` layer.
const assertFetchBeforeSource = (file) => {
  const lines = readFileSync(path.join(ROOT, file), 'utf8').split('\n');
  const fetchIndex = lines.findIndex((line) => /^RUN .*pnpm fetch\b/.test(line));
  const installIndex = lines.findIndex((line) => /^RUN .*pnpm install\b/.test(line));
  assert.notEqual(fetchIndex, -1, `${file} runs pnpm fetch`);
  // Lifecycle scripts can download binaries, which fails in hermetic Konflux builds. pnpm
  // install must link node_modules from scratch so it still runs them.
  assert.match(
    lines[fetchIndex],
    /pnpm fetch --prefer-offline --ignore-scripts && rm -rf node_modules$/,
    file,
  );
  assert.ok(installIndex > fetchIndex, `${file} runs pnpm install after pnpm fetch`);
  assert.match(lines[installIndex], /pnpm install --frozen-lockfile --offline$/, file);

  const allowedBeforeFetch =
    /(prefetch\/pnpm\/|pnpm-lock\.yaml|pnpm-workspace\.yaml|\.npmrc|patches)/;
  lines.slice(0, fetchIndex).forEach((line) => {
    if (/^COPY /.test(line)) {
      assert.match(line, allowedBeforeFetch, `${file}: only dependency inputs before pnpm fetch`);
    }
  });
};

describe('dashboard container build', () => {
  it('runs build tools on the build platform and leaves the runtime on the target platform', () => {
    const dockerfile = readFileSync(path.join(ROOT, 'Dockerfile'), 'utf8');

    assert.deepEqual(dockerfile.match(/^FROM .+$/gm), [
      'FROM --platform=$BUILDPLATFORM ${BASE_IMAGE} AS builder',
      'FROM ${MINIMAL_IMAGE} AS runtime',
    ]);
  });

  it('fetches dependencies from the lockfile before copying source', () => {
    assert.ok(WORKSPACE_DOCKERFILES.length >= 14, 'finds the module Dockerfile.workspace files');
    ['Dockerfile', ...WORKSPACE_DOCKERFILES].forEach(assertFetchBeforeSource);
  });

  it('keeps build definitions and tooling out of the build context', () => {
    const ignored = readFileSync(path.join(ROOT, '.dockerignore'), 'utf8').split('\n');
    [
      'Dockerfile*',
      '**/Dockerfile*',
      '**/*.dockerignore',
      '.tekton/',
      '.claude/',
      'dashboard-operator/',
    ].forEach((entry) => assert.ok(ignored.includes(entry), `.dockerignore excludes ${entry}`));
  });

  it('uses the main Dockerfile for buildx without rewriting platform flags', () => {
    const output = execFileSync(
      'make',
      [
        '--dry-run',
        'docker-buildx',
        'PLATFORMS=linux/amd64,linux/arm64',
        'IMAGE_REPOSITORY=dashboard:test',
      ],
      { cwd: ROOT, encoding: 'utf8' },
    );

    assert.match(
      output,
      /docker buildx build --push --platform=linux\/amd64,linux\/arm64 --tag dashboard:test -f Dockerfile \./,
    );
    assert.doesNotMatch(output, /Dockerfile\.cross|sed /);
  });
});
