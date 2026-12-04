# RHAII Local Development

Run the RHAII dashboard and KServe on a disposable Kind cluster, with a local federated Model Serving dev server. Use a local dashboard build for development or side-load a published image for testing.

> **Warning**: This environment uses the dashboard's dev-mode fallback identity and removes the production TLS/auth proxy. Use it only on a local development machine, not a shared or production cluster. Setup selects the `kind-rhaii-tilt` kubectl context.

## Prerequisites

Install these tools and put them on `PATH` before starting:

| Tool             | Requirement / purpose                                                                                   |
| ---------------- | ------------------------------------------------------------------------------------------------------- |
| Docker or Podman | Running container runtime for Kind and image builds; expose a Docker-compatible socket for Tilt.        |
| Kind             | Creates the local `rhaii-tilt` cluster.                                                                 |
| kubectl          | Configures and accesses the cluster.                                                                    |
| Tilt             | Version **>= 0.33.0**; orchestrates builds, resources, and port-forwards.                               |
| curl             | Downloads the pinned KServe installer.                                                                  |
| Go               | Installs `cloud-provider-kind`; allow Go to download its required toolchain.                            |
| Node.js          | Version **>= 22.18.0**; runs the Model Serving dev server.                                              |
| pnpm             | Version **11.22.0**, the version pinned at the repository root. Enable its shim with `corepack enable`. |

Run `corepack pnpm@11.22.0 --version` from the repository to check pnpm. Keep its shim on `PATH`: Tilt invokes `pnpm` directly. Setup needs internet access to download dependencies, images, and the workspace's Node packages. KServe's installer downloads its own Helm and yq binaries; they do not need to be installed separately.

### Podman configuration

Start Podman (including its VM on macOS) and configure its Docker-compatible socket for Tilt as appropriate for your installation, including `DOCKER_HOST` if needed. Export both variables in the terminal that runs Make:

```bash
export KIND_EXPERIMENTAL_PROVIDER=podman
export DOCKER_BUILDKIT=0
```

- `KIND_EXPERIMENTAL_PROVIDER` tells Kind to manage node containers through Podman.
- `DOCKER_BUILDKIT=0` disables Tilt's BuildKit gRPC build path. Podman's Docker-compatible socket does not support that protocol; without this setting local builds can fail with `unable to upgrade to h2c, received 404`.

Docker users do not need these Podman-specific exports.

## Quickstart

From the repository root:

```bash
cd distributions/rhaii/developing
# Podman only:
export KIND_EXPERIMENTAL_PROVIDER=podman
export DOCKER_BUILDKIT=0

make tilt-up
```

Run this from an interactive terminal, especially on macOS where setup requests sudo privileges. The first run downloads and builds dependencies and can take several minutes. Leave Tilt running, then open:

- Dashboard: <http://localhost:4000>
- Tilt UI and resource logs: <http://localhost:10351> (override with `TILT_PORT`)

Check readiness from another terminal after Tilt reports the dashboard ready:

```bash
curl --fail http://localhost:4000/healthcheck
```

Expect HTTP 200. Tilt forwards local port 4000 to the dashboard BFF's port 8080 in the `redhat-ods-applications` namespace. The federated Model Serving dev server runs on port 9109.

### What startup does

With serial Make (the documented flow), `make tilt-up` runs:

```text
check-tilt
setup-kind                         # shared prerequisite, runs once
  setup-kserve                     # KServe + LLMInferenceService infrastructure/controllers/runtimes
  setup-hardware-profiles          # HardwareProfile CRD
  load-image                       # only when RHAII_IMAGE is set
Tilt up                            # port 10351 by default
```

`setup-kind` creates the cluster if absent, or starts stopped node containers, waits for the Kubernetes API, and selects its context. KServe setup installs its pinned dependencies and starts `cloud-provider-kind` to supply external load-balancer addresses. It configures RawDeployment mode and waits for both controllers before applying cluster serving runtimes. These setup targets are intended to be safe to rerun.

Tilt then applies the local kustomization and starts the Model Serving dev server after installing workspace dependencies. By default it builds the dashboard image from the repository root and watches source changes to rebuild/redeploy it; Model Serving frontend changes use the dev server's hot reload. No production manifests are edited. With `make -j`, the setup targets and image loading can run concurrently after `setup-kind`; do not rely on the serial ordering above.

### macOS sudo prompt

`cloud-provider-kind` binds privileged ports and runs under sudo on macOS only. The setup script calls `sudo -v` several minutes into setup; a non-interactive terminal can prevent the prompt from working. Linux starts the daemon without sudo.

If sudo fails, use the recovery command printed by setup in another interactive terminal, then rerun `make tilt-up`. The script detects an already-running instance at the expected Go binary path. For a typical Podman installation, the manual equivalent is:

```bash
GO_BIN_DIR=$(go env GOBIN)
if [ -z "$GO_BIN_DIR" ]; then
  GO_PATH=$(go env GOPATH)
  GO_BIN_DIR="${GO_PATH%%:*}/bin"
fi
sudo env PATH="$PATH" HOME="$HOME" KIND_EXPERIMENTAL_PROVIDER=podman \
  "$GO_BIN_DIR/cloud-provider-kind"
```

The printed recovery command also preserves configured container socket/context variables (`DOCKER_HOST`, `DOCKER_CONTEXT`, `CONTAINER_HOST`); use it when your installation needs them. The detached daemon's log is `${TMPDIR:-/tmp}/rhaii-cloud-provider-kind.log`.

## Test a Pre-Built Image

Supply any compatible published RHAII image reference, including a CI/Konflux `odh-stable` or `odh-pr-<number>` tag, or a digest. For example:

```bash
make tilt-up RHAII_IMAGE=quay.io/opendatahub/rhaii-dashboard:odh-stable
```

This still creates the cluster and runs both setup targets. Before starting Tilt, `load-image`:

1. Pulls the requested image using Podman when `KIND_EXPERIMENTAL_PROVIDER=podman`, otherwise Docker if available, otherwise Podman. Override with `CONTAINER_RUNTIME=podman` or `CONTAINER_RUNTIME=docker` if needed; use the runtime that owns the Kind nodes.
2. Retries a failed native pull with `--platform linux/amd64` for amd64-only images.
3. Retags it as `docker.io/library/rhaii-dashboard:latest`, saves a temporary archive, and loads it into the `rhaii-tilt` Kind nodes. The fully qualified tag avoids Podman's `localhost/` short-name behavior.
4. Removes the archive even if saving/loading fails, then requests a dashboard rollout restart explicitly in `kind-rhaii-tilt`. The restart is skipped only when the deployment does not exist yet, as on a fresh cluster. Any other lookup or restart error fails the target; rerun `make load-image` so the running pod picks up the loaded image.

Tilt skips its dashboard `docker_build` when `RHAII_IMAGE` is set. The local manifests still reference `rhaii-dashboard:latest` with `IfNotPresent`, so they use the loaded image without a manifest change. The local Model Serving dev server still starts.

To swap images while Tilt remains in pre-built mode:

```bash
make load-image RHAII_IMAGE=quay.io/opendatahub/rhaii-dashboard:odh-stable
```

A bare `make load-image` prints a usage error without creating a cluster. `load-image` alone does not install KServe or start Tilt; use `tilt-up` for a fresh environment.

> **Note**: Set `RHAII_IMAGE` again on the next `make tilt-up`. Without it, Tilt resumes local builds and replaces the side-loaded dashboard image. There is no dashboard source reload in pre-built mode. The federated Model Serving UI may not load as expected with a pre-built image: its remote-entry URL is baked at build time, unlike the local build's explicit `http://localhost:9109/remoteEntry.js` URL.

### Apple Silicon

The local multi-stage build builds the UI and Go BFF for the selected container platform; it does not require a published arm64 dashboard image. Published RHAII images are currently amd64-only. Side-loading those images on an arm64 host requires QEMU emulation support in the container runtime/VM and is slower than a native local build. The amd64 pull fallback selects an image; it does not install emulation support.

## Cleanup

First stop the interactive `make tilt-up` with **Ctrl-C**. `tilt down` removes Kubernetes resources; it does not terminate a separate interactive Tilt process.

```bash
make teardown
```

This tolerantly runs `tilt down --context kind-rhaii-tilt` (so it never deletes resources from another active cluster), stops `cloud-provider-kind` by its anchored full binary path (sudo on macOS only), and deletes the `rhaii-tilt` cluster. It can be run twice in a row even after the cluster is gone. Kind deletion errors remain visible. Do not use an unanchored `pkill -f cloud-provider-kind`: it can match unrelated commands, log viewers, or the cleanup shell itself on Linux. The binary path must match setup's `go env GOBIN`, or the first `go env GOPATH` entry plus `/bin`.

To remove only Tilt-managed resources while retaining the cluster and load balancer, run `make tilt-down` instead. Neither cleanup target removes cached images or workspace dependencies.

## Troubleshooting

| Symptom                                                            | Action                                                                                                                                                                           |
| ------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Build fails with `unable to upgrade to h2c, received 404`          | With Podman, export `DOCKER_BUILDKIT=0` before `make tilt-up`. Verify Tilt can reach Podman's Docker-compatible socket.                                                          |
| sudo hangs or fails without a TTY                                  | Run from an interactive terminal. Use the setup script's printed recovery command in a separate terminal if needed.                                                              |
| KServe gateway never gets an external address                      | Check that `cloud-provider-kind` is running at the expected Go binary path and inspect its log. On macOS, check sudo succeeded and the container socket variables are preserved. |
| Stale cluster state, such as cert-manager Helm ownership conflicts | Stop Tilt, run `kind delete cluster --name rhaii-tilt`, and rerun `make tilt-up` with the same provider/image settings. Use `make teardown` for full cleanup.                    |
| Native image pull reports no matching arm64 manifest               | `load-image` retries with `--platform linux/amd64`. Ensure your runtime supports amd64 emulation before running the image.                                                       |
| Pre-built image is loaded but the pod reports `ErrImagePull`       | Use `make load-image`, which tags the image as `docker.io/library/rhaii-dashboard:latest`, and ensure `CONTAINER_RUNTIME` matches Kind's runtime.                                |

## Regression Tests

Run the orchestration tests without a cluster or container runtime:

```bash
python3 scripts/tests/test_development.py
```

These use isolated command fixtures to check image loading, teardown, and build selection. They also check that the RawDeployment patch and both controller readiness waits precede the serving-runtime apply. Verify full startup and `healthcheck` on a real development cluster before relying on a new container/runtime combination.
