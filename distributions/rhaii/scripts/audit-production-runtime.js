const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { rspack } = require('@rspack/core');
const { STATS_OPTIONS, auditRuntime, renderReport } = require('./runtime-audit');

const distributionRoot = path.resolve(__dirname, '..');
const repoRoot = path.resolve(distributionRoot, '../..');
const outputDir = path.join(distributionRoot, 'dist/runtime-audit');
const buildConfig = path.join(distributionRoot, 'config/rspack.prod.js');

const build = async () => {
  const config = require('../config/rspack.prod.js');
  const compiler = rspack({
    ...config,
    context: distributionRoot,
    output: { ...config.output, path: path.join(outputDir, 'assets'), clean: true },
  });
  try {
    const stats = await new Promise((resolve, reject) => {
      compiler.run((error, result) => (error ? reject(error) : resolve(result)));
    });
    if (!stats) throw new Error('RHAII production compilation returned no statistics');
    if (stats.hasErrors()) throw new Error(stats.toString({ all: false, errors: true }));
    return stats.toJson(STATS_OPTIONS);
  } finally {
    await new Promise((resolve, reject) => {
      compiler.close((error) => (error ? reject(error) : resolve()));
    });
  }
};

const main = async (args = process.argv.slice(2)) => {
  if (args.some((arg) => arg !== '--check'))
    throw new Error('Usage: audit-production-runtime.js [--check]');
  fs.mkdirSync(outputDir, { recursive: true });
  for (const filename of ['stats.json', 'report.json', 'report.md']) {
    fs.rmSync(path.join(outputDir, filename), { force: true });
  }
  if (process.env.RHAII_TILT_FIXTURES === 'true') {
    throw new Error('Disable RHAII_TILT_FIXTURES for the production runtime audit');
  }
  const sourceRevision = execFileSync('git', ['rev-parse', 'HEAD'], {
    cwd: repoRoot,
    encoding: 'utf8',
  }).trim();
  const workingTreeDirty = Boolean(
    execFileSync('git', ['status', '--porcelain', '--untracked-files=normal'], {
      cwd: repoRoot,
      encoding: 'utf8',
    }).trim(),
  );

  const stats = await build();
  fs.writeFileSync(path.join(outputDir, 'stats.json'), JSON.stringify(stats));
  const report = auditRuntime(stats, {
    repoRoot,
    context: distributionRoot,
    metadata: {
      sourceRevision,
      workingTreeDirty,
      buildCommand: args.includes('--check')
        ? 'pnpm run check:runtime-boundary'
        : 'pnpm run audit:runtime',
      buildConfig: path.relative(repoRoot, buildConfig),
      tiltFixtures: false,
    },
  });
  fs.writeFileSync(path.join(outputDir, 'report.json'), `${JSON.stringify(report, null, 2)}\n`);
  fs.writeFileSync(path.join(outputDir, 'report.md'), renderReport(report));
  console.log(
    `Runtime boundary ${report.boundaryPassed ? 'PASS' : 'FAIL'}: ${
      report.summary.violations
    } violations. Report: ${path.join(outputDir, 'report.md')}`,
  );
  if (args.includes('--check') && !report.boundaryPassed) process.exitCode = 1;
};

if (require.main === module) {
  main().catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
}

module.exports = { main };
