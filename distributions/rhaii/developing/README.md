# RHAII Local Development Environment

Run the RHAII dashboard against a local [Kind](https://kind.sigs.k8s.io/) cluster with [Tilt](https://tilt.dev/) for live rebuilds. The stack includes KServe, LLMInferenceService controllers, and a demo LLMInferenceService so model serving works end to end.

## Prerequisites

| Tool | Version | Notes |
|------|---------|-------|
| Docker **or** Podman | — | Container runtime for Kind |
| `kind` | — | Kubernetes in Docker |
| `kubectl` | — | Cluster setup and API access |
| `tilt` | >= 0.33.0 | Live-reload dev loop |
| `curl` | — | Used by setup scripts |
| `go` | — | Builds `cloud-provider-kind` |
| Node.js | >= 22.18.0 | Model-serving dev server and workspace install |
| `pnpm` | 11.22.0 | `corepack enable` installs it |

## Podman users

Two environment variables are required before running `make tilt-up`:

```bash
export KIND_EXPERIMENTAL_PROVIDER=podman
export DOCKER_BUILDKIT=0
```

- `KIND_EXPERIMENTAL_PROVIDER=podman` tells Kind to manage node containers through Podman.
- `DOCKER_BUILDKIT=0` disables the BuildKit protocol for image builds. Tilt's `docker_build` speaks BuildKit gRPC by default; Podman's Docker-compatible socket does not support it and the build fails with `unable to upgrade to h2c, received 404`.

## Quickstart

1. (Podman only) Export the two variables above.
2. From this directory, run:

   ```bash
   make tilt-up
   ```

   This creates the Kind cluster, installs KServe and the HardwareProfile CRD, and starts Tilt.
3. On macOS, the setup prompts for your `sudo` password partway through — see [macOS sudo requirement](#macos-sudo-requirement).
4. Open the dashboard at http://localhost:4000 and the Tilt UI at http://localhost:10351.

## What `make tilt-up` does

`tilt-up` chains the setup targets, each of which is idempotent:

```
tilt-up
├── check-tilt                # verifies tilt is on PATH
├── setup-kserve
│   └── setup-kind            # creates/reuses the rhaii-tilt cluster
├── setup-hardware-profiles
│   └── setup-kind
└── load-image                # only when RHAII_IMAGE is set
    └── setup-kind
```

Tilt then builds the `rhaii-dashboard` image from `distributions/rhaii/Dockerfile`, deploys it, runs the model-serving dev server on port 9109 (the federated remote entry), and port-forwards `localhost:4000` to the pod's port 8443.

## Available targets

Run `make help` for the full list. The key targets:

| Target | Description |
|--------|-------------|
| `setup-kind` | Create the Kind cluster (idempotent) |
| `setup-kserve` | Install KServe + LLMInferenceService controllers |
| `setup-hardware-profiles` | Install the HardwareProfile CRD |
| `tilt-up` | Start the full RHAII stack |
| `tilt-up RHAII_IMAGE=<ref>` | Start the stack with a pre-built image instead of a local build |
| `load-image RHAII_IMAGE=<ref>` | Pull, retag, and load a pre-built image into Kind |
| `tilt-down` | Stop Tilt |
| `teardown` | Stop Tilt, kill `cloud-provider-kind`, delete the cluster |
| `api-token` | Generate a bearer token for the `api-tester` ServiceAccount |

## macOS sudo requirement

`cloud-provider-kind` (installed by `setup-kserve`) provides the load balancer for Kind. On macOS it binds privileged ports and therefore runs under `sudo` — the setup script calls `sudo -v` when it reaches that step, several minutes into the run. Run `make tilt-up` from an interactive terminal so the password prompt can appear. If the prompt fails (for example in a non-TTY environment), start `cloud-provider-kind` manually in another terminal first; the script prints the exact command on failure.

## Testing a pre-built image

By default Tilt builds the dashboard image from your working tree for live reload. To run a pre-built image instead — for example, the Konflux `odh-stable` image from main, or a `odh-pr-<number>` image from a pull request — pass `RHAII_IMAGE`:

```bash
make tilt-up RHAII_IMAGE=quay.io/opendatahub/odh-rhaii-dashboard:odh-stable
```

This pulls the image, retags it as `rhaii-dashboard:latest`, loads it into the Kind cluster, and skips the local build. To swap the image while Tilt is already down between runs:

```bash
make load-image RHAII_IMAGE=quay.io/opendatahub/odh-rhaii-dashboard:odh-pr-10797
```

Notes:

- Without `RHAII_IMAGE`, everything behaves as before: local build with live reload.
- The next `make tilt-up` needs `RHAII_IMAGE` set again — otherwise Tilt rebuilds locally and the deployment rolls back onto the locally built image.
- The federated model-serving UI depends on a remote entry URL baked in at build time, so it may not load against a pre-built image; the dashboard itself and its API work normally.
- Use this to verify what CI produced. Use the default local build for day-to-day development.

## Apple Silicon (arm64)

The normal Tilt flow builds the image locally, and the Dockerfile cross-compiles, so arm64 Macs work out of the box. However, **published RHAII images on quay.io are linux/amd64 only**. `make load-image` handles this automatically: if a native pull fails, it retries with `--platform linux/amd64`, and the image runs under QEMU emulation on the arm64 Kind node — slower than native but functional.

## Cleanup

Stop your running `make tilt-up` first (Ctrl-C in its terminal) — `teardown` removes the Kubernetes resources but does not kill an interactive Tilt process or its model-serving dev server.

`make tilt-down` only stops Tilt. `cloud-provider-kind` runs as a detached background process and the Kind cluster keeps running. To remove everything:

```bash
make teardown
```

Or manually:

```bash
make tilt-down
sudo pkill -f "^$(go env GOPATH 2>/dev/null || echo ~/go)/bin/cloud-provider-kind"   # drop sudo on Linux
kind delete cluster --name rhaii-tilt
```

The `cloud-provider-kind` log is at `$TMPDIR/rhaii-cloud-provider-kind.log`.

## Troubleshooting

| Symptom | Fix |
|---------|-----|
| `unable to upgrade to h2c, received 404` during image build | Podman + BuildKit incompatibility — `export DOCKER_BUILDKIT=0` |
| `sudo -v` hangs or fails | Run from an interactive terminal, or start `cloud-provider-kind` manually first |
| KServe gateway never gets an external address | Check `cloud-provider-kind` is running: `pgrep -f cloud-provider-kind` |
| `cert-manager installation not managed by Helm` | Stale cluster state — `kind delete cluster --name rhaii-tilt` and rerun `make tilt-up` |
