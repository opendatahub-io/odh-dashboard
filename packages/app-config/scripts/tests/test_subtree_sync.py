"""Offline regressions: python3 -m unittest discover -s packages/app-config/scripts/tests -v."""
import os
from pathlib import Path
import subprocess
import tempfile
import unittest

import yaml

ROOT = Path(__file__).resolve().parents[4]
HELPER = ROOT / 'packages/app-config/scripts/package-subtree-common.sh'
WORKFLOW = ROOT / '.github/workflows/model-registry-upstream-sync.yml'


def _workflow():
    return yaml.safe_load(WORKFLOW.read_text())


def _job(job_id):
    return _workflow()['jobs'][job_id]


def _sync_step(step_id):
    for step in _job('sync')['steps']:
        if step.get('id') == step_id:
            return step
    raise KeyError(f'no sync job step with id={step_id!r}')


def _step_run(step_id):
    run = _sync_step(step_id).get('run')
    if not isinstance(run, str):
        raise KeyError(f'step id={step_id!r} has no run script')
    return run


def _git_repo(tmp):
    repo = Path(tmp) / 'repo'
    repo.mkdir()
    subprocess.run(['git', 'init', '-q', str(repo)], check=True)
    return repo


def _run_outcome(repo, env, sync_outcome='failure', current_commit='abc'):
    outcome = _step_run('outcome').replace('${{ env.PACKAGE_DIR }}', '.')
    outcome = outcome.replace('${{ steps.sync.outcome }}', sync_outcome)
    outcome = outcome.replace('${{ steps.current.outputs.commit }}', current_commit)
    # Supply only package metadata; failure/no-op must be decided before revision inspection.
    (repo / 'package.json').write_text('{"subtree":{"commit":"abc"}}')
    subprocess.run(['bash', '-e', '-c', outcome], cwd=repo, env=env, check=True, capture_output=True)


class SubtreeSyncTest(unittest.TestCase):
    def test_pipeline_and_outcome(self):
        for dirty, strict, expected in [(False, '1', 'noop'), (True, '1', 'failed'), (True, '0', 'noop')]:
            with self.subTest(dirty=dirty, strict=strict), tempfile.TemporaryDirectory() as tmp:
                repo = _git_repo(tmp)
                if dirty:
                    (repo / 'untracked').touch()
                env = dict(os.environ, RUNNER_TEMP=tmp, GITHUB_OUTPUT=str(Path(tmp) / 'output'),
                           SUBTREE_STRICT_EXIT=strict, npm_config_user_agent='pnpm/11.22.0', NO_COLOR='1')
                # Execute the workflow's pipeline using the real shared working-tree check.
                pipeline = _step_run('sync').replace('${{ env.PACKAGE_NAME }}', 'fixture')
                setup = f'''pnpm() {{ bash -c 'source "$1"; check_working_tree_clean' _ '{HELPER}'; }}\n'''
                result = subprocess.run(['bash', '-o', 'pipefail', '-c', setup + pipeline], cwd=repo, env=env,
                                        capture_output=True, text=True)
                self.assertEqual(result.returncode != 0, dirty and strict == '1')
                self.assertTrue((Path(tmp) / 'sync-output.txt').exists())
                self.assertFalse((repo / 'sync-output.txt').exists())
                status = subprocess.check_output(['git', 'status', '--porcelain'], cwd=repo, text=True)
                self.assertEqual(status.strip(), '?? untracked' if dirty else '')
                if dirty:
                    log = (Path(tmp) / 'sync-output.txt').read_text()
                    self.assertIn('Dirty paths:', log)
                    self.assertIn('?? untracked', log)
                _run_outcome(
                    repo, env,
                    sync_outcome='success' if result.returncode == 0 else 'failure',
                )
                self.assertIn(f'status={expected}', Path(env['GITHUB_OUTPUT']).read_text())

    def test_dirty_paths_sanitize_actions_log_commands(self):
        with tempfile.TemporaryDirectory() as tmp:
            repo = _git_repo(tmp)
            (repo / 'evil::warning::boom').touch()
            (repo / 'legacy##[group]x').touch()
            env = dict(os.environ, NO_COLOR='1')
            result = subprocess.run(
                ['bash', '-c', 'source "$1"; check_working_tree_clean', '_', str(HELPER)],
                cwd=repo, env=env, capture_output=True, text=True,
            )
            self.assertNotEqual(result.returncode, 0)
            self.assertIn('Dirty paths:', result.stdout)
            self.assertIn('evil: :warning: :boom', result.stdout)
            self.assertIn('legacy# #[group]x', result.stdout)
            self.assertNotIn('evil::warning::boom', result.stdout)
            self.assertNotIn('legacy##[group]x', result.stdout)

    def test_dirty_conflict_filename_is_failed_not_conflict(self):
        with tempfile.TemporaryDirectory() as tmp:
            repo = _git_repo(tmp)
            (repo / 'Conflict detected.txt').touch()
            env = dict(os.environ, RUNNER_TEMP=tmp, GITHUB_OUTPUT=str(Path(tmp) / 'output'),
                       SUBTREE_STRICT_EXIT='1', npm_config_user_agent='pnpm/11.22.0', NO_COLOR='1')
            pipeline = _step_run('sync').replace('${{ env.PACKAGE_NAME }}', 'fixture')
            setup = f'''pnpm() {{ bash -c 'source "$1"; check_working_tree_clean' _ '{HELPER}'; }}\n'''
            result = subprocess.run(['bash', '-o', 'pipefail', '-c', setup + pipeline], cwd=repo, env=env,
                                    capture_output=True, text=True)
            self.assertNotEqual(result.returncode, 0)
            log = (Path(tmp) / 'sync-output.txt').read_text()
            self.assertIn('Conflict detected', log)
            self.assertNotIn('SUBTREE_SYNC_OUTCOME=conflict', log)
            _run_outcome(repo, env)
            self.assertIn('status=failed', Path(env['GITHUB_OUTPUT']).read_text())

    def test_conflict_outcome_uses_machine_signal(self):
        with tempfile.TemporaryDirectory() as tmp:
            repo = _git_repo(tmp)
            (Path(tmp) / 'sync-output.txt').write_text(
                'some noise\nSUBTREE_SYNC_OUTCOME=conflict\nmore noise\n'
            )
            env = dict(os.environ, RUNNER_TEMP=tmp, GITHUB_OUTPUT=str(Path(tmp) / 'output'))
            _run_outcome(repo, env)
            self.assertIn('status=conflict', Path(env['GITHUB_OUTPUT']).read_text())

    def test_failed_outcome_fails_job(self):
        script = _step_run('fail_on_sync_failure').replace('${{ steps.outcome.outputs.status }}', 'failed')
        result = subprocess.run(['bash', '-e', '-c', script], capture_output=True)
        self.assertNotEqual(result.returncode, 0)
        self.assertIn(b'::error::', result.stdout)
        self.assertEqual(_sync_step('sync').get('env', {}).get('SUBTREE_STRICT_EXIT'), '1')
        self.assertIn("grep -Fxq 'SUBTREE_SYNC_OUTCOME=conflict'", _step_run('outcome'))
        self.assertEqual(
            _job('notify-failure')['if'],
            "always() && needs.sync.outputs.status == 'failed'",
        )

    def test_non_user_errors_remain_failures(self):
        for strict in ['0', '1']:
            result = subprocess.run(['bash', '-c', 'source "$1"; clean_exit 7 "failure"', '_', str(HELPER)],
                                    env=dict(os.environ, SUBTREE_STRICT_EXIT=strict, npm_config_user_agent='pnpm'),
                                    capture_output=True)
            self.assertEqual(result.returncode, 7)


if __name__ == '__main__':
    unittest.main()
