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

const DEPENDENCY_INPUT =
  /^(prefetch\/pnpm\/package(-lock)?\.json|pnpm-lock\.yaml|pnpm-workspace\.yaml|\.npmrc|patches\/?)$/;

// Source operands of a shell-form COPY: drop the flags and the destination, and the
// ${SOURCE_CODE}/ prefix the root Dockerfile uses.
const copySources = (line) =>
  line
    .replace(/^COPY\s+/, '')
    .split(/\s+/)
    .filter((token) => token && !token.startsWith('--'))
    .slice(0, -1)
    .map((source) => source.replace(/^\$\{SOURCE_CODE\}\//, '').replace(/^\.\//, ''));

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

  // Check every source operand: one source file in a COPY would invalidate the layer.
  lines.slice(0, fetchIndex).forEach((line) => {
    if (/^COPY /.test(line)) {
      const sources = copySources(line);
      assert.ok(sources.length > 0, `${file}: parses ${line}`);
      sources.forEach((source) =>
        assert.match(
          source,
          DEPENDENCY_INPUT,
          `${file}: only dependency inputs before pnpm fetch, found ${source}`,
        ),
      );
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
    const read = (file) => readFileSync(path.join(ROOT, file), 'utf8').split('\n');
    const ignored = read('.dockerignore');
    ['Dockerfile*', '**/Dockerfile*', '**/*.dockerignore', '.tekton/', '.claude/'].forEach(
      (entry) => assert.ok(ignored.includes(entry), `.dockerignore excludes ${entry}`),
    );
    // The operator image builds from the repository root, and builders that don't read
    // dashboard-operator/Dockerfile.dockerignore use this file.
    assert.ok(!ignored.includes('dashboard-operator/'), '.dockerignore keeps dashboard-operator/');

    // BuildKit uses Dockerfile.dockerignore instead of .dockerignore for the root
    // Dockerfile, so it must repeat every rule and only add dashboard-image exclusions.
    const rules = (lines) => lines.filter((line) => line.trim() && !line.startsWith('#'));
    const dashboardIgnored = rules(read('Dockerfile.dockerignore'));
    rules(ignored).forEach((entry) =>
      assert.ok(dashboardIgnored.includes(entry), `Dockerfile.dockerignore repeats ${entry}`),
    );
    assert.ok(
      dashboardIgnored.includes('dashboard-operator/'),
      'Dockerfile.dockerignore excludes dashboard-operator/',
    );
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
