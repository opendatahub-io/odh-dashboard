#!/usr/bin/env python3
"""Run with python3 scripts/tests/test_makefile.py; requires Make, not a cluster."""

from pathlib import Path
import shlex
import subprocess
import unittest


DEVELOPING = Path(__file__).resolve().parents[2]


class MakefileTest(unittest.TestCase):
    def test_load_image_restarts_dashboard_in_manifest_namespace(self):
        result = subprocess.run(
            [
                "make", "--no-print-directory", "--dry-run", "--old-file=setup-kind",
                "load-image", "RHAII_IMAGE=example.invalid/rhaii:test",
                "CONTAINER_RUNTIME=docker",
            ],
            cwd=DEVELOPING, capture_output=True, text=True, timeout=15,
        )
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        manifest = DEVELOPING / "manifests/dashboard/kustomization.yaml"
        namespace = next(
            line.split(":", 1)[1].strip()
            for line in manifest.read_text().splitlines()
            if line.startswith("namespace:")
        )
        self.assertEqual(namespace, "redhat-ods-applications")
        kubectl_commands = [
            shlex.split(line) for line in result.stdout.splitlines()
            if line.startswith("kubectl ")
        ]
        self.assertEqual(kubectl_commands, [[
            "kubectl", "--context", "kind-rhaii-tilt", "rollout", "restart",
            "deployment/rhaii-dashboard", "-n", namespace, "2>/dev/null", "||", "true",
        ]])


if __name__ == "__main__":
    unittest.main(verbosity=2)
