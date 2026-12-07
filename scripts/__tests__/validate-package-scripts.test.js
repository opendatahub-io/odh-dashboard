const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const {
  tokenize,
  splitSegments,
  parseJsonc,
  resolveFilterSelector,
  validateManifests,
} = require('../validate-package-scripts');

/**
 * Build a throwaway workspace on disk. `files` maps repo-relative paths to contents;
 * objects are written as JSON, strings verbatim.
 */
function createFixture(t, files) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'odh-run-targets-'));
  for (const [relativePath, contents] of Object.entries(files)) {
    const target = path.join(root, relativePath);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(
      target,
      typeof contents === 'string' ? contents : `${JSON.stringify(contents, null, 2)}\n`,
    );
  }
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  return root;
}

/** Read the manifests a fixture declares, in the shape validateManifests expects. */
function loadManifests(root, directories) {
  return directories.map((directory) => {
    const manifestPath = path.join(root, directory);
    return {
      dir: manifestPath,
      path: directory === '.' ? '.' : directory,
      pkg: JSON.parse(fs.readFileSync(path.join(manifestPath, 'package.json'), 'utf8')),
    };
  });
}

/** Run validation for a single-package fixture and return the error list. */
function validateSingle(t, pkg, extraFiles = {}, turboTaskNames = new Set()) {
  const root = createFixture(t, { 'package.json': pkg, ...extraFiles });
  const manifests = loadManifests(root, ['.']);
  return validateManifests({ root, manifests, turboTaskNames }).errors;
}

describe('tokenize', () => {
  it('keeps quoted arguments as one token and drops the quotes', () => {
    assert.deepEqual(tokenize(`eslint --ext .ts "src/**/*.ts" 'a b'`), [
      'eslint',
      '--ext',
      '.ts',
      'src/**/*.ts',
      'a b',
    ]);
  });

  it('keeps shell operators as their own tokens', () => {
    assert.deepEqual(tokenize('pnpm run lint && node x.js; true | grep a'), [
      'pnpm',
      'run',
      'lint',
      '&&',
      'node',
      'x.js',
      ';',
      'true',
      '|',
      'grep',
      'a',
    ]);
  });

  it('keeps env assignments with quoted values intact', () => {
    assert.deepEqual(tokenize(`NODE_OPTIONS='--max-old-space-size=8192' jest`), [
      'NODE_OPTIONS=--max-old-space-size=8192',
      'jest',
    ]);
  });
});

describe('splitSegments', () => {
  it('splits command chains without touching quoted content', () => {
    const segments = splitSegments(tokenize(`cd frontend && node "a && b" || true`));
    assert.deepEqual(segments, [['cd', 'frontend'], ['node', 'a && b'], ['true']]);
  });
});

describe('parseJsonc', () => {
  it('parses turbo.jsonc comments and trailing commas', () => {
    const config = parseJsonc(
      [
        '{',
        '  // a comment with "quotes" and { braces }',
        '  "tasks": {',
        '    "build": { "dependsOn": ["^build"] }, // inline',
        '    /* block */',
        '    "lint": {},',
        '  },',
        '}',
      ].join('\n'),
    );
    assert.deepEqual(Object.keys(config.tasks), ['build', 'lint']);
  });
});

describe('resolveFilterSelector', () => {
  const manifests = [
    { dir: '/repo/frontend', path: 'frontend', pkg: { name: 'odh-dashboard-frontend' } },
    {
      dir: '/repo/packages/model-serving',
      path: 'packages/model-serving',
      pkg: { name: '@odh-dashboard/model-serving' },
    },
  ];

  it('matches scoped package names that contain a slash', () => {
    const [match] = resolveFilterSelector('@odh-dashboard/model-serving', manifests, '/repo');
    assert.equal(match.path, 'packages/model-serving');
  });

  it('matches directory selectors and negation prefixes', () => {
    assert.equal(resolveFilterSelector('./frontend', manifests, '/repo').length, 1);
    assert.equal(resolveFilterSelector('!./packages/model-serving', manifests, '/repo').length, 1);
  });

  it('strips turbo graph suffixes before matching', () => {
    assert.equal(resolveFilterSelector('odh-dashboard-frontend...', manifests, '/repo').length, 1);
    assert.equal(resolveFilterSelector('^odh-dashboard-frontend', manifests, '/repo').length, 1);
  });

  it('reports unknown names as empty and globs as unresolvable', () => {
    assert.deepEqual(resolveFilterSelector('not-a-package', manifests, '/repo'), []);
    assert.equal(resolveFilterSelector('./packages/*', manifests, '/repo'), null);
  });
});

describe('validateManifests', () => {
  it('accepts a package whose run targets all resolve', (t) => {
    const errors = validateSingle(
      t,
      {
        name: 'ok-pkg',
        scripts: {
          lint: 'eslint .',
          build: 'node ./scripts/build.js --config ./build.config.js',
          test: 'pnpm run build && run-s lint',
        },
      },
      {
        'scripts/build.js': 'console.log("build");\n',
        'build.config.js': 'module.exports = {};\n',
      },
    );
    assert.deepEqual(errors, []);
  });

  it('flags a script that points at a file that no longer exists', (t) => {
    const errors = validateSingle(t, {
      name: 'stale-pkg',
      scripts: { build: 'rspack --config ./config/rspack.prod.js' },
    });
    assert.equal(errors.length, 1);
    assert.match(errors[0], /scripts\.build flag --config references missing file/);
  });

  it('resolves serve -c relative to the directory being served', (t) => {
    const root = createFixture(t, {
      'package.json': {
        name: 'serve-pkg',
        scripts: {
          server: 'serve ./public-cypress -l tcp://127.0.0.1:4021 -c ../config/serve.json -L',
          // Sibling configs resolve against the served dir, so this one is missing at runtime.
          wrongRoot: 'serve ./public-cypress -c ./config/serve.json',
          missing: 'serve ./public-cypress -c ../config/nope.json',
        },
      },
      'config/serve.json': '{}',
    });

    const { errors } = validateManifests({
      root,
      manifests: loadManifests(root, ['.']),
    });
    assert.deepEqual(errors.toSorted(), [
      'package.json scripts.missing flag -c references missing file "config/nope.json"',
    ]);
  });

  it('resolves node script paths as the package runners would', (t) => {
    const errors = validateSingle(
      t,
      {
        name: 'runner-pkg',
        scripts: {
          start: 'cross-env NODE_ENV=development tsx watch src/server.ts',
          shell: 'bash scripts/test-unit.sh',
        },
      },
      { 'src/server.ts': '', 'scripts/test-unit.sh': '' },
    );
    assert.deepEqual(errors, []);
  });

  it('does not require build output to exist yet', (t) => {
    const errors = validateSingle(t, {
      name: 'output-pkg',
      scripts: {
        start: 'node ./dist/server.js',
        serve: 'serve ./public-cypress -p 9001',
      },
    });
    assert.deepEqual(errors, []);
  });

  it('flags missing script references from pnpm run and run-s', (t) => {
    const errors = validateSingle(t, {
      name: 'script-refs',
      scripts: {
        lint: 'eslint .',
        test: 'run-s lint test:unit',
        release: 'pnpm run build',
      },
    });
    assert.deepEqual(errors.toSorted(), [
      'package.json scripts.release pnpm run references script "build" which is not defined in package.json',
      'package.json scripts.test run-s target references script "test:unit" which is not defined in package.json',
    ]);
  });

  it('resolves script references against the package.json after a cd', (t) => {
    const root = createFixture(t, {
      'package.json': { name: 'root-pkg', scripts: { test: 'cd frontend && pnpm run test:unit' } },
      'frontend/package.json': { name: 'frontend-pkg', scripts: { 'test:unit': 'jest' } },
    });
    const manifests = loadManifests(root, ['.', 'frontend']);
    assert.deepEqual(validateManifests({ root, manifests }).errors, []);
  });

  it('reports a cd target that does not exist and keeps resolving from the old directory', (t) => {
    const errors = validateSingle(
      t,
      {
        name: 'cd-pkg',
        scripts: { 'test:unit': 'jest', test: 'cd frontend && pnpm run test:unit' },
      },
      {},
    );
    assert.deepEqual(errors, ['package.json scripts.test cd target "frontend" does not exist']);
  });

  it('validates pnpm --filter selectors and their scripts', (t) => {
    const root = createFixture(t, {
      'package.json': {
        name: 'filter-pkg',
        scripts: {
          missingScript: 'pnpm --filter frontend-pkg test:nonexistent',
          unknownPackage: 'pnpm --filter not-a-package lint',
          ok: 'pnpm --filter frontend-pkg test:unit',
        },
      },
      'frontend/package.json': { name: 'frontend-pkg', scripts: { 'test:unit': 'jest' } },
    });
    const manifests = loadManifests(root, ['.', 'frontend']);
    const { errors } = validateManifests({ root, manifests });
    assert.deepEqual(errors.toSorted(), [
      'package.json scripts.missingScript pnpm --filter="frontend-pkg" runs "test:nonexistent" which is not defined in frontend/package.json',
      'package.json scripts.unknownPackage pnpm --filter="not-a-package" matches no workspace package',
    ]);
  });

  it('validates turbo tasks against turbo.jsonc and package scripts', (t) => {
    const errors = validateSingle(
      t,
      {
        name: 'turbo-pkg',
        scripts: {
          lint: 'turbo run lint',
          unit: 'turbo run test:unit --concurrency=1',
          bogus: 'turbo run deploy-everything',
        },
      },
      {},
      new Set(['lint', 'test:unit']),
    );
    assert.equal(errors.length, 1);
    assert.match(errors[0], /turbo task "deploy-everything"/);
  });

  it('validates pnpm exec binaries against node_modules/.bin', (t) => {
    const errors = validateSingle(
      t,
      { name: 'bin-pkg', scripts: { a: 'pnpm exec cross-env A=1 jest', b: 'pnpm exec nope-cli' } },
      { 'node_modules/.bin/cross-env': '' },
    );
    assert.equal(errors.length, 1);
    assert.match(errors[0], /runs "nope-cli" via pnpm exec/);
  });

  it('walks into quoted concurrently sub-commands', (t) => {
    const errors = validateSingle(t, {
      name: 'concurrently-pkg',
      scripts: {
        dev: 'concurrently -P -k -s first --hide 0 "node ./scripts/serve.js" "pnpm run build" --',
      },
    });
    assert.deepEqual(errors.toSorted(), [
      'package.json scripts.dev node script references missing file "./scripts/serve.js"',
      'package.json scripts.dev pnpm run references script "build" which is not defined in package.json',
    ]);
  });

  it('ignores globs, urls and shell-expanded tokens instead of guessing', (t) => {
    const errors = validateSingle(t, {
      name: 'dynamic-pkg',
      scripts: {
        'test:unit': 'jest',
        tests: 'node --test scripts/__tests__/*.test.js',
        wait: 'wait-on http-get://localhost:4010',
        spec: 'cypress run --spec "${CYPRESS_SPEC}"',
        args: 'pnpm run test:unit {@}',
      },
    });
    assert.deepEqual(errors, []);
  });

  it('validates manifest hygiene: names, workspace deps and bin entries', (t) => {
    const root = createFixture(t, {
      'package.json': { name: 'dup-pkg', scripts: {} },
      'a/package.json': {
        name: 'dup-pkg',
        dependencies: { '@odh-dashboard/missing': 'workspace:*' },
        bin: { tool: './bin/missing.js' },
      },
    });
    const manifests = loadManifests(root, ['.', 'a']);
    const { errors } = validateManifests({ root, manifests });
    assert.deepEqual(errors.toSorted(), [
      'a/package.json bin.tool points at missing file "./bin/missing.js"',
      'a/package.json declares dependencies.@odh-dashboard/missing as "workspace:*" but no workspace package has that name',
      'a/package.json duplicates the package name "dup-pkg" used by package.json',
    ]);
  });

  it('flags an invalid package name', (t) => {
    const errors = validateSingle(t, { name: 'Not A Valid Name', scripts: {} });
    assert.equal(errors.length, 1);
    assert.match(errors[0], /invalid package name/);
  });

  it('resolves run-s and run-p globs the way npm-run-all does', (t) => {
    const errors = validateSingle(t, {
      name: 'glob-pkg',
      scripts: {
        dev: 'run-p -l dev:*',
        'dev:frontend': 'echo ok',
        'test:lint:frontend': 'echo ok',
        nested: 'run-s test:*',
        missing: 'run-p missing:*',
      },
    });
    assert.deepEqual(errors.toSorted(), [
      'package.json scripts.missing run-p target "missing:*" matches no scripts in package.json',
      'package.json scripts.nested run-s target "test:*" matches no scripts in package.json',
    ]);
  });

  it('walks the command after pnpm exec', (t) => {
    const errors = validateSingle(t, {
      name: 'exec-walk',
      devDependencies: { concurrently: '^9.0.0' },
      scripts: {
        dev: 'pnpm exec concurrently -P "pnpm run build" "node ./scripts/missing.js"',
      },
    });
    assert.deepEqual(errors.toSorted(), [
      'package.json scripts.dev node script references missing file "./scripts/missing.js"',
      'package.json scripts.dev pnpm run references script "build" which is not defined in package.json',
    ]);
  });

  it('resolves pnpm exec bins from declared dependencies when nothing is installed', (t) => {
    const root = createFixture(t, {
      'package.json': {
        name: 'root-pkg',
        devDependencies: { 'wait-on': '^7.0.0' },
        scripts: {},
      },
      'frontend/package.json': {
        name: 'frontend-pkg',
        scripts: {
          'start:dev:wait': 'pnpm exec wait-on http://localhost:4010',
          bad: 'pnpm exec nope-cli',
        },
      },
    });
    const { errors } = validateManifests({
      root,
      manifests: loadManifests(root, ['.', 'frontend']),
    });
    assert.deepEqual(errors, [
      'frontend/package.json scripts.bad pnpm exec runs "nope-cli" via pnpm exec but no dependency is named "nope-cli" and node_modules/.bin is not installed',
    ]);
  });

  it('validates turbo --filter in the space form', (t) => {
    const errors = validateSingle(
      t,
      {
        name: 'turbo-filter-pkg',
        scripts: { lint: 'turbo run lint --filter not-a-package' },
      },
      {},
      new Set(['lint']),
    );
    assert.equal(errors.length, 1);
    assert.match(errors[0], /turbo --filter="not-a-package" matches no workspace package/);
  });

  it('inspects sh -c command bodies and leaves dynamic ones alone', (t) => {
    const errors = validateSingle(t, {
      name: 'shell-pkg',
      scripts: {
        broken: "sh -c 'node ./scripts/missing.js'",
        dynamic: 'sh -c \'node "./${FILE}"\'',
      },
    });
    assert.deepEqual(errors, [
      'package.json scripts.broken node script references missing file "./scripts/missing.js"',
    ]);
  });
});
