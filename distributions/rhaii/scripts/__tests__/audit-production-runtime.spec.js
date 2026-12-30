/** @jest-environment node */
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { rspack } = require('@rspack/core');
const { parse } = require('yaml');
const { main } = require('../audit-production-runtime');

jest.mock('fs', () => ({
  mkdirSync: jest.fn(),
  rmSync: jest.fn(),
  writeFileSync: jest.fn(),
}));
jest.mock('child_process', () => ({ execFileSync: jest.fn() }));
jest.mock('@rspack/core', () => ({ rspack: jest.fn() }));
jest.mock('../../config/rspack.prod.js', () => ({ mode: 'production' }));

const distributionRoot = path.resolve(__dirname, '../..');
const repoRoot = path.resolve(distributionRoot, '../..');
const compilation = (legacy = false) => ({
  hash: 'build-hash',
  rspackVersion: 'test',
  errors: [],
  assets: [{ name: 'app.js' }],
  chunks: [{ id: 1, initial: true, files: ['app.js'] }],
  modules: [
    {
      identifier: `${distributionRoot}/src/index.tsx`,
      nameForCondition: `${distributionRoot}/src/index.tsx`,
      chunks: [1],
      reasons: [{ type: 'entry' }],
    },
    ...(legacy
      ? [
          {
            identifier: `${repoRoot}/frontend/src/legacy.ts`,
            nameForCondition: `${repoRoot}/frontend/src/legacy.ts`,
            chunks: [1],
            reasons: [],
          },
        ]
      : []),
  ],
});
const run = jest.fn();
const close = jest.fn();
const writeCompiledStats = (stats) =>
  run.mockImplementation((callback) =>
    callback(null, { hasErrors: () => false, toJson: () => stats }),
  );
const writtenReport = () =>
  JSON.parse(
    fs.writeFileSync.mock.calls.find(([filename]) => filename.endsWith('/report.json'))[1],
  );

describe('production audit command', () => {
  let previousExitCode;
  beforeEach(() => {
    jest.resetAllMocks();
    previousExitCode = process.exitCode;
    jest.replaceProperty(process, 'env', { ...process.env, RHAII_TILT_FIXTURES: 'false' });
    execFileSync.mockImplementation((command, args) =>
      args[0] === 'rev-parse' ? 'revision\n' : '',
    );
    close.mockImplementation((callback) => callback());
    rspack.mockReturnValue({ run, close });
    writeCompiledStats(compilation());
  });
  afterEach(() => {
    process.exitCode = previousExitCode;
    jest.restoreAllMocks();
  });

  it('should audit the single static production build and record its configuration', async () => {
    await main([]);
    expect(rspack).toHaveBeenCalledTimes(1);
    expect(rspack).toHaveBeenCalledWith({
      mode: 'production',
      context: distributionRoot,
      output: { path: path.join(distributionRoot, 'dist/runtime-audit/assets'), clean: true },
    });
    expect(writtenReport()).toMatchObject({
      sourceRevision: 'revision',
      workingTreeDirty: false,
      buildConfig: 'distributions/rhaii/config/rspack.prod.js',
      boundaryPassed: true,
      summary: { violations: 0 },
    });
    expect(process.exitCode).toBe(previousExitCode);
  });

  it('should write violations in report mode and fail in strict mode', async () => {
    writeCompiledStats(compilation(true));
    await main([]);
    expect(writtenReport()).toMatchObject({ boundaryPassed: false, summary: { violations: 1 } });
    expect(process.exitCode).toBe(previousExitCode);
    await main(['--check']);
    expect(process.exitCode).toBe(1);
  });

  it('should reject Tilt fixtures before building', async () => {
    process.env.RHAII_TILT_FIXTURES = 'true';
    await expect(main([])).rejects.toThrow('Disable RHAII_TILT_FIXTURES');
    expect(rspack).not.toHaveBeenCalled();
    expect(fs.writeFileSync).not.toHaveBeenCalled();
  });

  it('should remove stale reports and close the compiler after a build failure', async () => {
    run.mockImplementation((callback) => callback(new Error('Build failed')));
    await expect(main([])).rejects.toThrow('Build failed');
    expect(fs.rmSync.mock.calls.some(([filename]) => filename.endsWith('/report.json'))).toBe(true);
    expect(fs.writeFileSync).not.toHaveBeenCalled();
    expect(close).toHaveBeenCalledTimes(1);
  });

  it('should register the deployment entry points in hub-before-spoke order', () => {
    const manifest = parse(
      jest
        .requireActual('fs')
        .readFileSync(path.join(distributionRoot, 'distribution.yaml'), 'utf8'),
    );
    expect(manifest.packages.bundled).toEqual([
      {
        package: '@odh-dashboard/model-serving',
        extensionsPath: './extensions/deployments',
        featureFlags: { 'model-serving-shell': true },
      },
      {
        package: '@odh-dashboard/llmd-serving',
        extensionsPath: './extensions/deployments',
        featureFlags: { 'llmd-serving': true },
      },
    ]);
    expect(manifest.featureFlags['vllm-on-maas']).toBe(false);
  });
});
