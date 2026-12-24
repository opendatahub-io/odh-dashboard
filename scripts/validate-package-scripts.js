/**
 * Validates that every run target declared in a package.json actually resolves.
 *
 * "Run target" means anything a script points at, not just the script itself:
 *
 *   1. File references       node/tsx/sh/bash script paths, `cd` targets, and input
 *                            flag values (`--config`, `--project`, `--spec`, ...).
 *   2. Script references     `pnpm|npm|yarn run X`, bare `pnpm X`, and run-s/run-p/
 *                            npm-run-all targets, resolved against the package.json that
 *                            owns the current working directory (so `cd frontend && pnpm
 *                            run build` is checked against frontend/package.json).
 *                            Globs follow npm-run-all: `*` does not cross `:`, so
 *                            `dev:*` matches `dev:frontend` and `test:*` does not match
 *                            `test:lint:unit`. A glob that matches nothing is an error.
 *   3. Manager selectors     `pnpm --filter <selector>` and `turbo --filter <selector>`
 *                            (both `--filter=` and the space form) must match a workspace
 *                            package name or directory.
 *   4. Turbo tasks           `turbo run <task>` must be declared in turbo.jsonc or exist
 *                            as a script in at least one workspace package.
 *   5. Executables           `pnpm exec <bin> <args>` must resolve `<bin>`, then the
 *                            args are validated as their own command (so
 *                            `pnpm exec concurrently "pnpm run build"` is not opaque).
 *                            An installed tree resolves `<bin>` in node_modules/.bin.
 *                            A fresh tree resolves it when the owning package or the
 *                            workspace root declares a dependency of that name, which is
 *                            how pnpm exec finds wait-on, concurrently, and cypress.
 *   6. Manifest hygiene      tracked package.json files must parse; workspace names must
 *                            be unique; `workspace:` deps must resolve; `bin` entries must
 *                            exist.
 *
 * Commands are parsed, not executed: quoted arguments are kept intact, `&&`/`;`/`|`
 * chains and `concurrently` sub-commands are walked in order, and `cd` moves the base
 * directory for everything after it. Dynamic and glob segments (`$VAR`, `{@}`, `*`) are
 * skipped rather than guessed at.
 *
 * Usage: node scripts/validate-package-scripts.js [--root <dir>]
 * Exit 0 = all run targets resolve, exit 1 = at least one error (warnings are advisory).
 */

const { execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const colors = {
  reset: '\x1b[0m',
  red: '\x1b[31m',
  green: '\x1b[32m',
  yellow: '\x1b[33m',
  cyan: '\x1b[36m',
  dim: '\x1b[2m',
};

/** Wrappers that prefix a real command without changing what it resolves. */
const COMMAND_WRAPPERS = new Set(['cross-env', 'env', 'nohup', 'time']);

/** npm package-manager binaries whose arguments reference scripts and workspaces. */
const PACKAGE_MANAGERS = new Set(['pnpm', 'npm', 'yarn']);

/** `pnpm`/`npm` subcommands that are not workspace script names. */
const PACKAGE_MANAGER_BUILTINS = new Set([
  'add',
  'audit',
  'bin',
  'config',
  'create',
  'dedupe',
  'deploy',
  'dlx',
  'doctor',
  'exec',
  'fetch',
  'help',
  'import',
  'init',
  'install',
  'licenses',
  'link',
  'list',
  'ls',
  'outdated',
  'pack',
  'patch',
  'patch-commit',
  'prune',
  'publish',
  'rebuild',
  'remove',
  'rm',
  'root',
  'run',
  'run-script',
  'server',
  'setup',
  'store',
  'unlink',
  'uninstall',
  'update',
  'upgrade',
  'version',
  'why',
  'with',
]);

/** Script-batch runners whose arguments are script names. */
const SCRIPT_RUNNERS = new Set(['run-s', 'run-p', 'npm-run-all', 'run-script']);

/** Commands whose next positional argument is a file path to execute. */
const PATH_RUNNERS = new Set(['node', 'tsx', 'ts-node', 'sh', 'bash', 'zsh']);

/** Runner flags that consume the following token as a value we should not treat as a path. */
const RUNNER_VALUE_FLAGS = new Set([
  '-e',
  '--eval',
  '-p',
  '--print',
  '-r',
  '--require',
  '-i',
  '--interactive',
  '-o',
  '--loader',
  '--import',
  '--inspect-port',
]);

/** Runner flags whose value is an input file path that must exist. */
const RUNNER_INPUT_FLAGS = new Set(['--require', '-r', '--import', '--loader']);

/** Flags whose value is an input path that must exist. */
const INPUT_FLAGS = new Set([
  '--config',
  '-c',
  '--project',
  '--spec',
  '--test',
  '--types',
  '--tsconfig',
  '--rootDir',
]);

const OVERWRITE_FLAGS_FOR_TSC = new Set(['-p', '--project']);

/**
 * Leading path segments that only exist after a build/test run. References into these
 * are inputs to other scripts, so a missing file there is not a stale reference.
 */
const BUILD_OUTPUT_SEGMENTS = new Set([
  '.turbo',
  'build',
  'coverage',
  'dist',
  'node_modules',
  'out',
  'public',
  'public-cypress',
]);

const isBuildOutput = (token) => {
  const [first] = token.replace(/^\.\//, '').split('/');
  return BUILD_OUTPUT_SEGMENTS.has(first);
};

/** Tokens that are placeholders or shell expressions, never literal paths. */
const isDynamic = (token) => /[$`]|\{|\}/.test(token);

/** Tokens that contain globbing we cannot resolve statically. */
const isGlob = (token) => /[*?[\]]/.test(token);

const isUrl = (token) => /^[a-z][a-z0-9+.-]*:\/\//i.test(token);

const isPathLike = (token) =>
  /^\.{0,2}\//.test(token) ||
  token === '.' ||
  token === '..' ||
  /\.(?:[cm]?[jt]sx?|sh|json|ya?ml|md)$/i.test(token);

const isEnvAssignment = (token) => /^[A-Za-z_][A-Za-z0-9_]*=/.test(token);

const isFlag = (token) => token.startsWith('-') && token !== '-';

/**
 * Split a shell command into tokens, keeping quoted strings together and honouring
 * backslash escapes. Token boundaries never depend on quoting being well formed.
 */
function tokenize(command) {
  const tokens = [];
  let current = '';
  let quote = null;
  let started = false;

  const flush = () => {
    if (started) {
      tokens.push(current);
      current = '';
      started = false;
    }
  };

  for (let i = 0; i < command.length; i += 1) {
    const char = command[i];
    if (quote) {
      if (char === quote) {
        quote = null;
      } else if (char === '\\' && quote === '"' && i + 1 < command.length) {
        i += 1;
        current += command[i];
      } else {
        current += char;
      }
      continue;
    }
    if (char === '"' || char === "'") {
      quote = char;
      started = true;
      continue;
    }
    if (char === '\\' && i + 1 < command.length) {
      i += 1;
      current += command[i];
      started = true;
      continue;
    }
    if (/\s/.test(char)) {
      flush();
      continue;
    }
    if (char === '&' || char === '|' || char === ';') {
      flush();
      const pair = char + (command[i + 1] ?? '');
      if (pair === '&&' || pair === '||') {
        tokens.push(pair);
        i += 1;
      } else {
        tokens.push(char);
      }
      continue;
    }
    current += char;
    started = true;
  }
  flush();
  return tokens;
}

/** Split tokens into command segments on `&&`, `||`, `;`, `&` and single `|`. */
function splitSegments(tokens) {
  const separators = new Set(['&&', '||', ';', '&', '|']);
  const segments = [];
  let current = [];
  for (const token of tokens) {
    if (separators.has(token)) {
      if (current.length > 0) {
        segments.push(current);
      }
      current = [];
      continue;
    }
    current.push(token);
  }
  if (current.length > 0) {
    segments.push(current);
  }
  return segments;
}

/** Strip leading wrappers and env assignments, e.g. `cross-env FOO=bar tsx ...`. */
function stripPrefixes(tokens) {
  let index = 0;
  let changed = true;
  while (changed) {
    changed = false;
    while (index < tokens.length && isEnvAssignment(tokens[index])) {
      index += 1;
      changed = true;
    }
    while (index < tokens.length && COMMAND_WRAPPERS.has(tokens[index])) {
      index += 1;
      changed = true;
    }
  }
  return tokens.slice(index);
}

/** Parse JSON with comments and trailing commas, as used by turbo.jsonc. */
function parseJsonc(source) {
  let output = '';
  let inString = false;
  for (let i = 0; i < source.length; i += 1) {
    const char = source[i];
    const next = source[i + 1];
    if (inString) {
      output += char;
      if (char === '\\') {
        output += next ?? '';
        i += 1;
      } else if (char === '"') {
        inString = false;
      }
      continue;
    }
    if (char === '"') {
      inString = true;
      output += char;
      continue;
    }
    if (char === '/' && next === '/') {
      while (i < source.length && source[i] !== '\n') {
        i += 1;
      }
      output += '\n';
      continue;
    }
    if (char === '/' && next === '*') {
      i += 2;
      while (i < source.length && !(source[i] === '*' && source[i + 1] === '/')) {
        i += 1;
      }
      i += 1;
      continue;
    }
    output += char;
  }
  return JSON.parse(output.replace(/,(\s*[}\]])/g, '$1'));
}

/** Read the turbo task table so `turbo run <task>` can be validated. */
function readTurboTaskNames(root) {
  const turboConfigPath = ['turbo.jsonc', 'turbo.json']
    .map((file) => path.join(root, file))
    .find((file) => fs.existsSync(file));
  if (!turboConfigPath) {
    return new Set();
  }
  const config = parseJsonc(fs.readFileSync(turboConfigPath, 'utf8'));
  return new Set(Object.keys(config.tasks ?? {}));
}

/** Load workspace manifests using pnpm as the source of truth for the workspace graph. */
function collectWorkspaceManifests(root) {
  const queryScript = path.join(__dirname, 'query-workspace-packages.js');
  const stdout = execFileSync(process.execPath, [queryScript], {
    cwd: root,
    encoding: 'utf8',
  });
  return JSON.parse(stdout).map((pkg) => ({
    dir: pkg.path === '.' ? root : path.join(root, pkg.path),
    path: pkg.path,
    pkg,
  }));
}

/** All tracked package.json files, including vendored projects outside the workspace. */
function collectTrackedManifestPaths(root) {
  const stdout = execFileSync('git', ['ls-files', '--cached', '--', '*package.json'], {
    cwd: root,
    encoding: 'utf8',
  });
  return stdout
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line && !line.includes('node_modules'))
    .map((line) => path.join(root, line));
}

/**
 * Resolve a `--filter` selector to workspace manifests.
 * Returns `null` when the selector cannot be resolved statically (glob, scoped to a
 * dependency graph suffix, or a name we do not know) — callers decide how to report.
 */
function resolveFilterSelector(rawSelector, manifests, baseDir) {
  let selector = rawSelector.startsWith('!') ? rawSelector.slice(1) : rawSelector;
  // Turbo graph suffixes (`pkg...`) and dependency prefixes (`^pkg`) do not change the target.
  selector = selector
    .replace(/\.\.\.$/, '')
    .replace(/^\^/, '')
    .trim();
  if (!selector || isDynamic(selector) || isGlob(selector)) {
    return null;
  }
  // Scoped names contain a slash, so match names before treating the selector as a path.
  const byName = manifests.filter((manifest) => manifest.pkg.name === selector);
  if (byName.length > 0) {
    return byName;
  }
  if (selector.startsWith('./') || selector.startsWith('../') || selector.includes('/')) {
    const target = path.resolve(baseDir, selector);
    return manifests.filter((manifest) => path.resolve(manifest.dir) === target);
  }
  return [];
}

function createContext({ root, manifests, turboTaskNames }) {
  const manifestsByDir = new Map();
  for (const manifest of manifests) {
    manifestsByDir.set(path.resolve(manifest.dir), manifest);
  }
  const nearestManifestCache = new Map();

  return {
    root,
    manifests,
    manifestsByDir,
    turboTaskNames,
    packageNames: new Set(manifests.map((manifest) => manifest.pkg.name).filter(Boolean)),
    allScriptNames: new Set(
      manifests.flatMap((manifest) => Object.keys(manifest.pkg.scripts ?? {})),
    ),
    nearestManifestCache,
  };
}

/** Find the package.json that owns a working directory, walking up to the repo root. */
function findOwningManifest(context, dir) {
  const start = path.resolve(dir);
  if (context.nearestManifestCache.has(start)) {
    return context.nearestManifestCache.get(start);
  }

  const resolveOwner = (current) => {
    const manifest = context.manifestsByDir.get(current);
    if (manifest) {
      return manifest;
    }
    const packageJsonPath = path.join(current, 'package.json');
    if (fs.existsSync(packageJsonPath)) {
      return {
        dir: current,
        path: path.relative(context.root, current) || '.',
        pkg: readPackageJson(packageJsonPath),
      };
    }
    const parent = path.dirname(current);
    if (parent === current || current === path.resolve(context.root)) {
      return null;
    }
    return resolveOwner(parent);
  };

  const owner = resolveOwner(start);
  context.nearestManifestCache.set(start, owner);
  return owner;
}

function readPackageJson(packageJsonPath) {
  try {
    return JSON.parse(fs.readFileSync(packageJsonPath, 'utf8'));
  } catch {
    return null;
  }
}

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Parse a script command into the run targets it references, without touching the
 * filesystem. Exposed for tests; `validateManifests` resolves the targets.
 */
function inspectCommand(command, ctx, startDir, report) {
  let cwd = startDir;
  for (const segment of splitSegments(tokenize(command))) {
    cwd = inspectSegment(segment, ctx, cwd, report) ?? cwd;
  }
}

function checkPath(token, ctx, cwd, report, where) {
  if (!isPathLike(token) || isDynamic(token) || isGlob(token) || isUrl(token)) {
    return;
  }
  if (path.isAbsolute(token) || isBuildOutput(token)) {
    return;
  }
  const resolved = path.resolve(cwd, token);
  if (!fs.existsSync(resolved)) {
    report(`${where} references missing file "${token}"`);
  }
}

/** npm-run-all swaps ":" and "/" so `*` matches within one script-name segment. */
function swapColonAndSlash(value) {
  return value.replace(/[:/]/g, (char) => (char === ':' ? '/' : ':'));
}

/**
 * `dev:*` matches `dev:frontend` and not `dev:lint:unit`. `**` crosses the colon.
 * Returns null when the token is not a script glob.
 */
function scriptGlobToRegExp(pattern) {
  if (isDynamic(pattern) || !/[*?]/.test(pattern)) {
    return null;
  }
  const swapped = swapColonAndSlash(pattern);
  let source = '^';
  for (let i = 0; i < swapped.length; i += 1) {
    const char = swapped[i];
    if (char === '*' && swapped[i + 1] === '*') {
      source += '.*';
      i += 1;
    } else if (char === '*') {
      source += '[^/]*';
    } else if (char === '?') {
      source += '[^/]';
    } else {
      source += escapeRegExp(char);
    }
  }
  return new RegExp(`${source}$`);
}

function manifestLabel(manifest) {
  return manifest.path === '.' ? 'package.json' : `${manifest.path}/package.json`;
}

function checkScriptName(name, ctx, cwd, report, where) {
  if (!name || isDynamic(name) || isGlob(name) || name.startsWith('-')) {
    return;
  }
  const owner = findOwningManifest(ctx, cwd);
  if (!owner?.pkg?.scripts) {
    return;
  }
  if (!Object.prototype.hasOwnProperty.call(owner.pkg.scripts, name)) {
    report(`${where} references script "${name}" which is not defined in ${manifestLabel(owner)}`);
  }
}

function checkScriptGlob(pattern, ctx, cwd, report, command) {
  const matcher = scriptGlobToRegExp(pattern);
  if (!matcher) {
    return;
  }
  const owner = findOwningManifest(ctx, cwd);
  if (!owner?.pkg?.scripts) {
    return;
  }
  const matched = Object.keys(owner.pkg.scripts).some((name) =>
    matcher.test(swapColonAndSlash(name)),
  );
  if (!matched) {
    report(`${command} target "${pattern}" matches no scripts in ${manifestLabel(owner)}`);
  }
}

const DEPENDENCY_FIELDS = [
  'dependencies',
  'devDependencies',
  'peerDependencies',
  'optionalDependencies',
];

function packageProvidesBin(pkg, binName) {
  if (!pkg) {
    return false;
  }
  if (typeof pkg.bin === 'string') {
    return pkg.name === binName;
  }
  return Boolean(pkg.bin && Object.prototype.hasOwnProperty.call(pkg.bin, binName));
}

/**
 * pnpm exec finds a bin in the current package and, in a workspace, walks up to
 * the root. Without an install, the same lookup is "a dependency is named this"
 * (wait-on, concurrently, cypress) or a workspace package's bin field.
 */
function declaredDependencyProvidesBin(ctx, cwd, binName) {
  const packages = [];
  const owner = findOwningManifest(ctx, cwd);
  if (owner?.pkg) {
    packages.push(owner.pkg);
  }
  const rootManifest = ctx.manifestsByDir.get(path.resolve(ctx.root));
  if (rootManifest?.pkg && rootManifest.pkg !== owner?.pkg) {
    packages.push(rootManifest.pkg);
  }

  for (const pkg of packages) {
    if (packageProvidesBin(pkg, binName)) {
      return true;
    }
    for (const field of DEPENDENCY_FIELDS) {
      for (const depName of Object.keys(pkg[field] ?? {})) {
        if (depName === binName) {
          return true;
        }
        const workspace = ctx.manifests.find((manifest) => manifest.pkg?.name === depName);
        if (packageProvidesBin(workspace?.pkg, binName)) {
          return true;
        }
      }
    }
  }
  return false;
}

function checkBin(token, ctx, cwd, report, where) {
  if (!token || isDynamic(token) || token.includes('/') || token.startsWith('-')) {
    return;
  }
  const binDirs = [
    path.join(cwd, 'node_modules', '.bin'),
    path.join(ctx.root, 'node_modules', '.bin'),
  ];
  // An install is the source of truth: a declared dependency whose bin has a
  // different name (typescript → tsc) still has to be linked.
  if (binDirs.some((dir) => fs.existsSync(dir))) {
    const linked = binDirs.some((dir) => fs.existsSync(path.join(dir, token)));
    if (!linked) {
      report(`${where} runs "${token}" via pnpm exec but no node_modules/.bin/${token} exists`);
    }
    return;
  }
  if (!declaredDependencyProvidesBin(ctx, cwd, token)) {
    report(
      `${where} runs "${token}" via pnpm exec but no dependency is named "${token}" ` +
        'and node_modules/.bin is not installed',
    );
  }
}

function inspectSegment(segment, ctx, cwd, report) {
  let tokens = stripPrefixes(segment);
  if (tokens.length === 0) {
    return cwd;
  }

  // `cd <dir>` moves every following segment in this command chain.
  if (tokens[0] === 'cd' || tokens[0] === 'pushd') {
    const target = tokens.slice(1).find((token) => !isFlag(token));
    if (!target || target === '-' || isDynamic(target)) {
      return cwd;
    }
    const resolved = path.resolve(cwd, target);
    if (!fs.existsSync(resolved)) {
      report(`cd target "${target}" does not exist`);
      return cwd;
    }
    return resolved;
  }

  const [command, ...rest] = tokens;

  if (SCRIPT_RUNNERS.has(command)) {
    const args = rest.filter((token) => token !== '--');
    for (const arg of args) {
      if (arg.startsWith('-') || arg === '--') {
        continue;
      }
      if (scriptGlobToRegExp(arg)) {
        checkScriptGlob(arg, ctx, cwd, report, command);
        continue;
      }
      checkScriptName(arg, ctx, cwd, report, `${command} target`);
    }
    return cwd;
  }

  if (command === 'concurrently') {
    // Quoted sub-commands arrive as single tokens; recurse into each one.
    for (const token of rest) {
      if (/\s/.test(token) && !isDynamic(token)) {
        inspectCommand(token, ctx, cwd, report);
      }
    }
    return cwd;
  }

  if (command === 'turbo') {
    inspectTurbo(tokens.slice(1), ctx, cwd, report);
    return cwd;
  }

  if (PACKAGE_MANAGERS.has(command)) {
    inspectPackageManager(command, rest, ctx, cwd, report);
    return cwd;
  }

  if (PATH_RUNNERS.has(command)) {
    inspectPathRunner(command, rest, ctx, cwd, report);
    return cwd;
  }

  // A directly executed script, e.g. `./hack/lint-adr-status`.
  if (isPathLike(command)) {
    checkPath(command, ctx, cwd, report, `command "${command}"`);
  }

  inspectFlags(tokens, ctx, cwd, report, command);
  return cwd;
}

function inspectPathRunner(command, args, ctx, cwd, report) {
  const runnerArgs = command === 'tsx' ? args.filter((arg) => arg !== 'watch') : args;
  const shell = command === 'sh' || command === 'bash' || command === 'zsh';
  let skipNext = false;
  let pendingShellCommand = false;

  for (const arg of runnerArgs) {
    if (skipNext) {
      skipNext = false;
      if (pendingShellCommand) {
        pendingShellCommand = false;
        // `sh -c 'node ./missing.js'` is a command, not a script path. Dynamic
        // bodies (`${VAR}`) stay opaque rather than being guessed at.
        if (!isDynamic(arg)) {
          inspectCommand(arg, ctx, cwd, report);
        }
      }
      continue;
    }
    if (isFlag(arg)) {
      const flagName = arg.split('=')[0];
      if (shell && (flagName === '-c' || flagName === '--command')) {
        if (arg.includes('=')) {
          const body = arg.slice(arg.indexOf('=') + 1);
          if (body && !isDynamic(body)) {
            inspectCommand(body, ctx, cwd, report);
          }
        } else {
          pendingShellCommand = true;
          skipNext = true;
        }
        continue;
      }
      if (RUNNER_INPUT_FLAGS.has(flagName) && arg.includes('=')) {
        checkPath(arg.slice(arg.indexOf('=') + 1), ctx, cwd, report, `${command} ${flagName}`);
      } else if (RUNNER_VALUE_FLAGS.has(flagName) || RUNNER_INPUT_FLAGS.has(flagName)) {
        skipNext = true;
      }
      continue;
    }
    if (shell && isDynamic(arg)) {
      return;
    }
    checkPath(arg, ctx, cwd, report, `${command} script`);
    return;
  }
}

function inspectFlags(tokens, ctx, cwd, report, command) {
  // `serve <dir> -c <file>` reads <file> relative to the directory it serves, not to the
  // caller's cwd: `serve ./public-cypress -c ../config/x.json` is the package's config.
  const serveRoot =
    command === 'serve'
      ? tokens.slice(1).find((token) => !isFlag(token) && !token.includes('://'))
      : undefined;
  const inputBase = serveRoot ? path.resolve(cwd, serveRoot) : cwd;

  for (let i = 0; i < tokens.length; i += 1) {
    const token = tokens[i];
    const equalsIndex = token.indexOf('=');
    const flagName = equalsIndex >= 0 ? token.slice(0, equalsIndex) : token;
    const isTscProject = OVERWRITE_FLAGS_FOR_TSC.has(flagName);

    if (INPUT_FLAGS.has(flagName) || isTscProject) {
      const raw = equalsIndex >= 0 ? token.slice(equalsIndex + 1) : tokens[i + 1];
      if (raw === undefined) {
        continue;
      }
      const value = path.isAbsolute(raw) ? raw : path.relative(cwd, path.resolve(inputBase, raw));
      checkPath(value, ctx, cwd, report, `flag ${flagName}`);
    }
  }
}

function inspectTurbo(args, ctx, cwd, report) {
  const taskNames = [];
  const filters = [];
  let afterRun = false;

  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if (arg === 'run') {
      afterRun = true;
      continue;
    }
    if (arg === '--filter' || arg === '-F') {
      if (args[i + 1]) {
        filters.push(args[i + 1]);
        i += 1;
      }
      continue;
    }
    if (arg.startsWith('--filter=')) {
      filters.push(arg.slice('--filter='.length));
      continue;
    }
    if (isFlag(arg)) {
      // `--cwd=..` changes where turbo looks for packages; path filters stay repo-relative.
      continue;
    }
    if (afterRun) {
      taskNames.push(arg);
    }
  }

  for (const filter of filters) {
    const matches = resolveFilterSelector(filter, ctx.manifests, ctx.root);
    if (matches && matches.length === 0) {
      report(`turbo --filter="${filter}" matches no workspace package`);
    }
  }

  for (const taskName of taskNames) {
    if (isDynamic(taskName) || isGlob(taskName)) {
      continue;
    }
    if (!ctx.turboTaskNames.has(taskName) && !ctx.allScriptNames.has(taskName)) {
      report(
        `turbo task "${taskName}" is declared neither in turbo.jsonc nor in any workspace package.json`,
      );
    }
  }
}

function inspectPackageManager(command, args, ctx, cwd, report) {
  const filters = [];
  let index = 0;
  let skipNext = false;

  for (; index < args.length; index += 1) {
    const arg = args[index];
    if (skipNext) {
      skipNext = false;
      continue;
    }
    if (arg === '--filter' || arg === '-F') {
      if (args[index + 1]) {
        filters.push(args[index + 1]);
        skipNext = true;
      }
      continue;
    }
    if (arg.startsWith('--filter=')) {
      filters.push(arg.slice('--filter='.length));
      continue;
    }
    if (isFlag(arg)) {
      continue;
    }
    break;
  }

  const subcommand = args[index];
  if (!subcommand) {
    return;
  }

  const isScriptRun = subcommand === 'run' || subcommand === 'run-script';
  if (PACKAGE_MANAGER_BUILTINS.has(subcommand) && !isScriptRun) {
    if (subcommand === 'exec') {
      const after = args.slice(index + 1);
      const separator = after.indexOf('--');
      const tail = separator >= 0 ? after.slice(separator + 1) : after;
      const binIndex = tail.findIndex((token) => !isFlag(token));
      if (binIndex >= 0) {
        checkBin(tail[binIndex], ctx, cwd, report, `${command} exec`);
        // `pnpm exec concurrently "pnpm run build"` is a real command. Stopping
        // at the bin name left every cypress orchestration script unchecked.
        inspectSegment(tail.slice(binIndex), ctx, cwd, report);
      }
    }
    return;
  }

  let targetManifests = null;
  for (const filter of filters) {
    const matches = resolveFilterSelector(filter, ctx.manifests, cwd);
    if (matches === null) {
      continue;
    }
    if (matches.length === 0) {
      report(`${command} --filter="${filter}" matches no workspace package`);
      targetManifests = [];
      continue;
    }
    targetManifests = targetManifests ? targetManifests.concat(matches) : matches;
  }

  const scriptName =
    subcommand === 'run' || subcommand === 'run-script'
      ? args.slice(index + 1).find((token) => !isFlag(token))
      : subcommand;

  if (!scriptName || isDynamic(scriptName) || isGlob(scriptName)) {
    return;
  }

  if (targetManifests && targetManifests.length === 1) {
    const [target] = targetManifests;
    if (!target.pkg.scripts?.[scriptName]) {
      report(
        `${command} --filter="${filters.join(',')}" runs "${scriptName}" which is not defined in ${
          target.path === '.' ? 'package.json' : `${target.path}/package.json`
        }`,
      );
    }
    return;
  }
  if (targetManifests) {
    return;
  }

  checkScriptName(scriptName, ctx, cwd, report, `${command} ${subcommand}`);
}

/**
 * Validate a set of manifests. Pure except for filesystem existence checks, so tests can
 * build fixtures on disk and assert on the resulting report.
 */
function validateManifests({ root, manifests, turboTaskNames = new Set() }) {
  const ctx = createContext({ root, manifests, turboTaskNames });
  const errors = [];
  const warnings = [];
  const counters = {
    scripts: 0,
    commands: 0,
    fileReferences: 0,
  };

  const names = new Map();
  for (const manifest of manifests) {
    const { pkg } = manifest;
    const where = manifest.path === '.' ? 'package.json' : `${manifest.path}/package.json`;
    const report = (message) => errors.push(`${where} ${message}`);

    if (!pkg) {
      report('could not be parsed as JSON');
      continue;
    }
    if (!pkg.name) {
      report('has no "name" field');
    } else if (!/^(?:@[a-z0-9-~][a-z0-9-._~]*\/)?[a-z0-9-~][a-z0-9-._~]*$/.test(pkg.name)) {
      report(`has an invalid package name "${pkg.name}"`);
    } else if (names.has(pkg.name)) {
      report(`duplicates the package name "${pkg.name}" used by ${names.get(pkg.name)}`);
    } else {
      names.set(pkg.name, where);
    }

    for (const field of [
      'dependencies',
      'devDependencies',
      'peerDependencies',
      'optionalDependencies',
    ]) {
      for (const [depName, version] of Object.entries(pkg[field] ?? {})) {
        if (typeof version === 'string' && version.startsWith('workspace:')) {
          if (!ctx.packageNames.has(depName)) {
            report(
              `declares ${field}.${depName} as "${version}" but no workspace package has that name`,
            );
          }
        }
      }
    }

    const binEntries =
      typeof pkg.bin === 'string'
        ? [[pkg.name, pkg.bin]]
        : Object.entries(pkg.bin ?? {}).map(([name, target]) => [name, target]);
    for (const [binName, target] of binEntries) {
      if (typeof target !== 'string' || isDynamic(target)) {
        continue;
      }
      const resolved = path.resolve(manifest.dir, target);
      if (!fs.existsSync(resolved)) {
        report(`bin.${binName} points at missing file "${target}"`);
      }
    }

    for (const [scriptName, command] of Object.entries(pkg.scripts ?? {})) {
      if (typeof command !== 'string') {
        report(`scripts.${scriptName} is not a string`);
        continue;
      }
      counters.scripts += 1;
      counters.commands += splitSegments(tokenize(command)).length;
      counters.fileReferences += (command.match(/(?:^|\s)\.{0,2}\/[\w@./-]+/g) ?? []).length;

      const scriptReport = (message) => errors.push(`${where} scripts.${scriptName} ${message}`);
      try {
        inspectCommand(command, ctx, manifest.dir, scriptReport);
      } catch (error) {
        warnings.push(`${where} scripts.${scriptName} could not be analyzed: ${error.message}`);
      }
    }
  }

  return { errors, warnings, counters };
}

function reportResults({ errors, warnings, counters }, { root, manifests }) {
  console.log(`${colors.cyan}package.json run targets${colors.reset}`);
  console.log('─'.repeat(60));
  console.log(
    `  ${manifests.length} manifest(s), ${counters.scripts} script(s), ${counters.commands} command segment(s)`,
  );
  console.log('─'.repeat(60));

  if (warnings.length > 0) {
    console.log(`\n${colors.yellow}⚠ ${warnings.length} warning(s):${colors.reset}\n`);
    for (const warning of warnings) {
      console.log(`  ${warning}`);
    }
  }

  if (errors.length > 0) {
    console.error(`\n${colors.red}✗ ${errors.length} broken run target(s):${colors.reset}\n`);
    for (const error of errors) {
      console.error(`  ${error}`);
    }
    console.error(`\nFix the reference or remove the script. Every path, script, filter and turbo`);
    console.error(`task above is resolved from ${path.relative(process.cwd(), root) || '.'}.\n`);
    return false;
  }

  console.log(`\n${colors.green}✓ All run targets resolve.${colors.reset}\n`);
  return true;
}

/**
 * Validate every tracked package.json, with full run-target checks for workspace members
 * and JSON validity for vendored projects that have their own package manager.
 */
function runValidation(root = path.resolve(__dirname, '..')) {
  const workspaceManifests = collectWorkspaceManifests(root);
  const workspaceDirs = new Set(workspaceManifests.map((m) => path.resolve(m.dir)));
  const errors = [];

  const trackedManifestPaths = collectTrackedManifestPaths(root);
  for (const manifestPath of trackedManifestPaths) {
    if (workspaceDirs.has(path.resolve(path.dirname(manifestPath)))) {
      continue;
    }
    const relative = path.relative(root, manifestPath);
    try {
      JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
    } catch (error) {
      errors.push(`${relative} is not valid JSON: ${error.message}`);
    }
  }

  const turboTaskNames = readTurboTaskNames(root);
  const result = validateManifests({ root, manifests: workspaceManifests, turboTaskNames });
  result.errors.unshift(...errors);
  result.counters.manifests = trackedManifestPaths.length;
  result.manifests = workspaceManifests;

  const ok = reportResults(result, { root, manifests: workspaceManifests });
  console.log(
    `${colors.dim}  ${trackedManifestPaths.length} tracked package.json file(s) parsed, ` +
      `${turboTaskNames.size} turbo task(s) known.${colors.reset}\n`,
  );
  return ok;
}

module.exports = {
  // parsing helpers (unit tested)
  tokenize,
  splitSegments,
  parseJsonc,
  resolveFilterSelector,
  // validation entry points
  validateManifests,
  readTurboTaskNames,
  collectWorkspaceManifests,
  collectTrackedManifestPaths,
  runValidation,
  // exposed for assertions in tests
  escapeRegExp,
};

if (require.main === module) {
  const rootFlagIndex = process.argv.indexOf('--root');
  const root =
    rootFlagIndex >= 0 && process.argv[rootFlagIndex + 1]
      ? path.resolve(process.argv[rootFlagIndex + 1])
      : path.resolve(__dirname, '..');
  process.exitCode = runValidation(root) ? 0 : 1;
}
