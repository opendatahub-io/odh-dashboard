#!/usr/bin/env python3
"""Local-development regressions for RHAI-139117; Python stdlib only.

Run with python3 distributions/rhaii/developing/scripts/tests/test_development.py.
Make runs in a disposable workspace with an isolated PATH. Cluster setup, image
runtimes, Tilt, sudo, and process signalling are fixtures, never real commands.
"""

import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
import tempfile
from types import SimpleNamespace
import unittest


DEVELOPING = Path(__file__).resolve().parents[2]
IMAGE = "quay.io/example/rhaii:regression"
LOCAL_IMAGE = "docker.io/library/rhaii-dashboard:latest"
DEPLOYMENT_CHECK = [
    "--context", "kind-rhaii-tilt", "get", "deployment/rhaii-dashboard",
    "-n", "redhat-ods-applications", "--ignore-not-found", "-o", "name",
]
RESTART = [
    "--context", "kind-rhaii-tilt", "rollout", "restart",
    "deployment/rhaii-dashboard", "-n", "redhat-ods-applications",
]
# Backticks and embedded quotes must stay data; the payload would invoke a
# recorded fixture if a recipe parsed it as shell source.
HOSTILE = 'quay.io/example/rhaii:"`tilt injected`"'


def fixture_cli():
    root = Path(os.environ["DEVELOPMENT_TEST_DIR"])
    config = json.loads((root / "config.json").read_text())
    name, args = Path(sys.argv[0]).name, sys.argv[1:]
    with (root / "calls.jsonl").open("a") as log:
        log.write(json.dumps([name, args, {
            key: os.environ.get(key)
            for key in ("RHAII_IMAGE", "KIND_EXPERIMENTAL_PROVIDER")
        }]) + "\n")
    if name == "go":
        if args == ["env", "GOBIN"]:
            print(config.get("gobin", ""))
        elif args == ["env", "GOPATH"]:
            print(config["gopath"])
        else:
            return 2
        return 0
    if name == "uname":
        print(config.get("system", "Linux"))
        return 0
    if name == "sudo":
        # Never delegate sudo or signalling to a host executable.
        if args[:1] != ["pkill"]:
            return 2
        return subprocess.run([str(root / "bin" / "pkill"), *args[1:]]).returncode
    if name == "mktemp":
        fd, archive = tempfile.mkstemp(prefix="archive-", dir=root)
        os.close(fd)
        print(archive)
        return 0
    if name in ("docker", "podman", "custom-runtime"):
        operation = args[0]
        if operation == "save":
            flag = "-o" if "-o" in args else "--output"
            Path(args[args.index(flag) + 1]).write_text("fixture image archive")
        if operation == "pull" and "--platform" not in args:
            if config.get("native_pull_failure"):
                return 1
        if config.get("runtime_failure") == operation:
            print("fixture runtime failure: " + operation, file=sys.stderr)
            return 1
        return 0
    if name == "kind" and config.get("kind_failure"):
        print("fixture kind failure", file=sys.stderr)
        return 1
    if name == "kubectl" and args[2:3] == ["get"]:
        if config.get("kubectl_get_status"):
            return config["kubectl_get_status"]
        if config.get("deployment_exists", True):
            print("deployment.apps/rhaii-dashboard")
        return 0
    if name in ("pkill", "tilt", "kubectl"):
        return config.get(name + "_status", 0)
    if name in ("kind", "setup-kind", "setup-kserve", "setup-hardware-profiles"):
        return 0
    return 2


@unittest.skipUnless(shutil.which("make") and shutil.which("bash"), "requires Make and Bash")
class DevelopmentMakeTest(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory(prefix="rhaii-development-test-")
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.bins = self.root / "bin"
        self.bins.mkdir()
        shutil.copyfile(DEVELOPING / "Makefile", self.root / "Makefile")
        launcher = self.root / "fixture"
        launcher.write_text(
            f"#!{sys.executable}\n"
            "import importlib.util, sys\n"
            f"spec = importlib.util.spec_from_file_location('fixtures', {str(Path(__file__).resolve())!r})\n"
            "module = importlib.util.module_from_spec(spec)\n"
            "spec.loader.exec_module(module)\n"
            "sys.exit(module.fixture_cli())\n"
        )
        launcher.chmod(0o755)
        for name in (
            "docker", "podman", "custom-runtime", "kind", "kubectl", "tilt",
            "pkill", "sudo", "go", "uname", "mktemp", "setup-kind",
            "setup-kserve", "setup-hardware-profiles",
        ):
            (self.bins / name).symlink_to(launcher)
        for name in ("bash", "sh", "rm", "sed", "dirname", "head", "cut", "tr"):
            binary = shutil.which(name)
            if binary:
                (self.bins / name).symlink_to(binary)
        scripts = self.root / "scripts"
        scripts.mkdir()
        for name in ("setup-kind", "setup-kserve", "setup-hardware-profiles"):
            script = scripts / (name + ".sh")
            script.write_text(f"#!/bin/sh\nexec {name}\n")
            script.chmod(0o755)
        self.env = {
            "PATH": str(self.bins), "HOME": str(self.root), "LC_ALL": "C",
            "DEVELOPMENT_TEST_DIR": str(self.root),
        }
        self.config = {"gopath": str(self.root / "go")}

    def run_make(self, target, *variables, success=True):
        (self.root / "config.json").write_text(json.dumps(self.config))
        (self.root / "calls.jsonl").write_text("")
        result = subprocess.run(
            [shutil.which("make"), "--no-print-directory", target, *variables],
            cwd=self.root, env=self.env, capture_output=True, text=True, timeout=15,
        )
        self.calls = [
            json.loads(line)
            for line in (self.root / "calls.jsonl").read_text().splitlines()
        ]
        self.assertEqual(result.returncode == 0, success, result.stdout + result.stderr)
        return result

    def commands(self, name):
        return [args for cli, args, _ in self.calls if cli == name]

    def load_image(self, *variables, success=True, image=IMAGE):
        return self.run_make("load-image", f"RHAII_IMAGE={image}", *variables, success=success)

    def assert_archive_cleaned(self, loaded=True):
        self.assertEqual(self.commands("mktemp"), [["/tmp/rhaii-dashboard-prebuilt.XXXXXX"]])
        saves = [
            args for cli, args, _ in self.calls
            if cli in ("docker", "podman", "custom-runtime") and args[0] == "save"
        ]
        self.assertEqual(len(saves), 1)
        save = saves[0]
        flag = "-o" if "-o" in save else "--output"
        archive = save[save.index(flag) + 1]
        self.assertIn(LOCAL_IMAGE, save)
        self.assertFalse(Path(archive).exists(), "archive must be removed even on failure")
        if loaded:
            self.assertEqual(self.commands("kind"), [[
                "load", "image-archive", archive, "--name", "rhaii-tilt",
            ]])
        else:
            self.assertFalse(self.commands("kind"))

    def test_missing_image_reports_usage_before_any_cluster_setup(self):
        result = self.run_make("load-image", success=False)
        self.assertIn("RHAII_IMAGE", result.stdout + result.stderr)
        for name in ("setup-kind", "kind", "docker", "podman"):
            self.assertFalse(self.commands(name))

    def test_native_pull_tag_archive_and_pinned_restart(self):
        self.load_image()
        self.assertEqual(self.commands("setup-kind"), [[]])
        self.assertEqual(self.commands("docker")[:2], [
            ["pull", IMAGE], ["tag", IMAGE, LOCAL_IMAGE],
        ])
        self.assertFalse(self.commands("podman"))
        self.assert_archive_cleaned()
        self.assertEqual(self.commands("kubectl"), [DEPLOYMENT_CHECK, RESTART])
        names = [name for name, _, _ in self.calls]
        self.assertLess(names.index("setup-kind"), names.index("docker"))
        self.assertLess(names.index("kind"), names.index("kubectl"))

    def test_native_pull_failure_retries_amd64(self):
        self.config["native_pull_failure"] = True
        self.load_image()
        self.assertEqual(self.commands("docker")[:3], [
            ["pull", IMAGE], ["pull", "--platform", "linux/amd64", IMAGE],
            ["tag", IMAGE, LOCAL_IMAGE],
        ])
        self.assert_archive_cleaned()

    def test_runtime_selection_and_explicit_override(self):
        cases = [
            ("podman", "podman", None),
            ("docker", "podman", "CONTAINER_RUNTIME=docker"),
            ("custom-runtime", "podman", "CONTAINER_RUNTIME=custom-runtime"),
            ("podman", "", None),
        ]
        for runtime, provider, override in cases:
            with self.subTest(runtime=runtime, provider=provider, override=override):
                self.env["KIND_EXPERIMENTAL_PROVIDER"] = provider
                docker = self.bins / "docker"
                if not provider and docker.exists():
                    docker.unlink()
                self.load_image(*([override] if override else []))
                self.assertEqual(self.commands(runtime)[0], ["pull", IMAGE])
                for other in {"docker", "podman", "custom-runtime"} - {runtime}:
                    self.assertFalse(self.commands(other))
                for _, _, env in self.calls:
                    self.assertEqual(env["KIND_EXPERIMENTAL_PROVIDER"], provider)

    def test_pull_and_tag_errors_do_not_load_or_restart(self):
        for operation in ("pull", "tag"):
            with self.subTest(operation=operation):
                self.config["runtime_failure"] = operation
                self.load_image(success=False)
                for name in ("mktemp", "kind", "kubectl"):
                    self.assertFalse(self.commands(name))

    def test_save_and_load_failures_remove_archive_without_restart(self):
        for failure in ("save", "load"):
            with self.subTest(failure=failure):
                self.config["runtime_failure"] = "save" if failure == "save" else ""
                self.config["kind_failure"] = failure == "load"
                self.load_image(success=False)
                self.assert_archive_cleaned(loaded=failure == "load")
                self.assertFalse(self.commands("kubectl"))

    def test_missing_deployment_skips_restart(self):
        self.config["deployment_exists"] = False
        result = self.load_image()
        self.assertEqual(self.commands("kubectl"), [DEPLOYMENT_CHECK])
        self.assertIn("does not exist yet", result.stdout + result.stderr)
        self.assert_archive_cleaned()

    def test_restart_and_deployment_check_failures_are_reported(self):
        for status, expected in (
            ("kubectl_status", [DEPLOYMENT_CHECK, RESTART]),
            ("kubectl_get_status", [DEPLOYMENT_CHECK]),
        ):
            with self.subTest(status=status):
                self.config.pop("kubectl_status", None)
                self.config.pop("kubectl_get_status", None)
                self.config[status] = 1
                self.load_image(success=False)
                self.assertEqual(self.commands("kubectl"), expected)
                self.assert_archive_cleaned()

    def test_image_reference_is_not_shell_source(self):
        self.load_image(image=HOSTILE)
        self.assertEqual(self.commands("docker")[:2], [
            ["pull", HOSTILE], ["tag", HOSTILE, LOCAL_IMAGE],
        ])
        self.assertFalse(self.commands("tilt"))

    def test_tilt_up_prebuilt_and_local_modes(self):
        for image in ("", IMAGE):
            with self.subTest(image=image):
                self.run_make("tilt-up", f"RHAII_IMAGE={image}", "TILT_PORT=10400")
                self.assertEqual(self.commands("setup-kind"), [[]])
                self.assertEqual(self.commands("tilt"), [["up", "--port", "10400"]])
                names = [name for name, _, _ in self.calls]
                for name in ("setup-kserve", "setup-hardware-profiles"):
                    self.assertEqual(self.commands(name), [[]])
                    self.assertLess(names.index(name), names.index("tilt"))
                self.assertEqual(self.calls[names.index("tilt")][2]["RHAII_IMAGE"], image)
                self.assertEqual(bool(self.commands("kind")), bool(image))
                self.assertEqual(bool(self.commands("docker")), bool(image))
                if image:
                    self.assert_archive_cleaned()
                    self.assertLess(names.index("kind"), names.index("tilt"))

    def test_missing_tilt_blocks_setup(self):
        (self.bins / "tilt").unlink()
        self.run_make("tilt-up", success=False)
        self.assertFalse(self.commands("setup-kind"))
        self.assertFalse(self.commands("setup-kserve"))

    def test_teardown_is_repeatable_and_matches_only_full_binary_path(self):
        self.config.update(tilt_status=1, pkill_status=1)
        # Regex metacharacters exercise escaping, not merely a leading ^.
        self.config["gopath"] = str(self.root / "go.[first]") + ":/unused/second"
        for system in ("Linux", "Darwin"):
            for gobin in ("", str(self.root / "custom.[bin]")):
                with self.subTest(system=system, gobin=gobin):
                    self.config.update(system=system, gobin=gobin)
                    bindir = gobin or self.config["gopath"].split(":")[0] + "/bin"
                    binary = str(Path(bindir) / "cloud-provider-kind")
                    for _ in range(2):
                        self.run_make("teardown")
                        self.assertEqual(self.commands("tilt"), [["down", "--context", "kind-rhaii-tilt"]])
                        pkill = self.commands("pkill")
                        self.assertEqual(len(pkill), 1)
                        self.assertEqual(pkill[0][0], "-f")
                        # pkill uses POSIX ERE; normalize its whitespace class
                        # before checking matching semantics with Python's re.
                        pattern = pkill[0][1].replace("[[:space:]]", r"\s")
                        self.assertTrue(pattern.startswith("^"))
                        self.assertIsNotNone(re.search(pattern, binary))
                        self.assertIsNotNone(re.search(pattern, binary + " --flag"))
                        for unrelated in ("wrapper " + binary, binary + "-other", "cloud-provider-kind"):
                            self.assertIsNone(re.search(pattern, unrelated))
                        self.assertEqual(bool(self.commands("sudo")), system == "Darwin")
                        self.assertEqual(self.commands("kind"), [["delete", "cluster", "--name", "rhaii-tilt"]])
                        names = [name for name, _, _ in self.calls]
                        self.assertLess(names.index("tilt"), names.index("pkill"))
                        self.assertLess(names.index("pkill"), names.index("kind"))

    def test_teardown_go_bin_dir_is_not_shell_source(self):
        self.config["pkill_status"] = 1
        # The payload would invoke the recorded kubectl fixture if parsed.
        self.config["gobin"] = str(self.root / 'custom"`kubectl injected`"bin')
        binary = self.config["gobin"] + "/cloud-provider-kind"
        self.run_make("teardown")
        self.assertFalse(self.commands("kubectl"))
        pkill = self.commands("pkill")
        self.assertEqual(len(pkill), 1)
        pattern = pkill[0][1].replace("[[:space:]]", r"\s")
        self.assertIsNotNone(re.fullmatch(pattern, binary))

    def test_teardown_without_tilt_still_deletes_cluster(self):
        (self.bins / "tilt").unlink()
        self.config["pkill_status"] = 1
        self.run_make("teardown")
        self.assertEqual(self.commands("kind"), [["delete", "cluster", "--name", "rhaii-tilt"]])

    def test_teardown_does_not_hide_kind_errors(self):
        self.config["kind_failure"] = True
        result = self.run_make("teardown", success=False)
        self.assertIn("fixture kind failure", result.stdout + result.stderr)


class DevelopmentConfigurationTest(unittest.TestCase):
    def test_tilt_prebuilt_skips_only_dashboard_build(self):
        for image in ("", IMAGE):
            with self.subTest(image=image):
                calls = []

                def stub(name):
                    def record(*args, **kwargs):
                        calls.append((name, args, kwargs))
                        return None
                    return record

                namespace = {
                    "__file__": str(DEVELOPING / "Tiltfile"),
                    "os": SimpleNamespace(path=os.path, environ={"RHAII_IMAGE": image}),
                }
                for name in (
                    "analytics_settings", "version_settings", "update_settings",
                    "allow_k8s_contexts", "docker_build", "k8s_yaml", "kustomize",
                    "k8s_resource", "port_forward", "local_resource", "probe",
                    "http_get_action", "print",
                ):
                    namespace[name] = stub(name)
                exec(compile((DEVELOPING / "Tiltfile").read_text(), "Tiltfile", "exec"), namespace)
                builds = [call for call in calls if call[0] == "docker_build"]
                if image:
                    self.assertFalse(builds)
                    self.assertTrue(any("make load-image" in str(args) for name, args, _ in calls if name == "print"))
                else:
                    self.assertEqual(len(builds), 1)
                    _, args, kwargs = builds[0]
                    self.assertEqual(args, ("rhaii-dashboard",))
                    self.assertEqual(kwargs["context"], namespace["repo_root"])
                    self.assertEqual(kwargs["dockerfile"], os.path.join(namespace["dist_root"], "Dockerfile"))
                    self.assertEqual(kwargs["build_args"], {
                        "MODEL_SERVING_REMOTE_ENTRY": "http://localhost:9109/remoteEntry.js",
                        "RHAII_TILT_FIXTURES": "true",
                    })
                    self.assertIn("node_modules", kwargs["ignore"])
                resources = [args[0] for name, args, _ in calls if name == "local_resource"]
                self.assertIn("model-serving-remote", resources)
                self.assertIn("workspace-install", resources)
                self.assertTrue(any(name == "k8s_yaml" for name, _, _ in calls))

    def test_raw_deployment_and_both_available_waits_precede_runtime_apply(self):
        script = (DEVELOPING / "scripts/setup-kserve.sh").read_text()
        patch = script.index("kubectl patch configmap inferenceservice-config")
        runtime = script.index('kubectl apply --server-side --force-conflicts -f "$KSERVE_RESOURCES_URL"')
        for controller in ("kserve-controller-manager", "llmisvc-controller-manager"):
            wait = script.index("kubectl wait deployment " + controller)
            end = script.index('\n\n', wait)
            self.assertIn("--for=condition=Available", script[wait:end])
            self.assertLess(patch, wait)
            self.assertLess(wait, runtime)


if __name__ == "__main__":
    unittest.main(verbosity=2)
