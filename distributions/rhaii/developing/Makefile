# Export KIND_EXPERIMENTAL_PROVIDER to honor it if set in user's environment
# (e.g., KIND_EXPERIMENTAL_PROVIDER=podman for podman support)
# Podman also requires DOCKER_BUILDKIT=0 for Tilt's Docker-compatible builds.
export KIND_EXPERIMENTAL_PROVIDER
export RHAII_IMAGE

CONTAINER_RUNTIME ?= $(if $(filter podman,$(KIND_EXPERIMENTAL_PROVIDER)),podman,$(shell command -v docker >/dev/null 2>&1 && echo docker || echo podman))

.PHONY: help
help: ## Display this help.
	@awk 'BEGIN {FS = ":.*##"; printf "\nUsage:\n  make \033[36m<target>\033[0m\n"} /^[a-zA-Z_0-9-]+:.*?##/ { printf "  \033[36m%-30s\033[0m %s\n", $$1, $$2 } /^##@/ { printf "\n\033[1m%s\033[0m\n", substr($$0, 5) } ' $(MAKEFILE_LIST)

##@ Development Environment

.PHONY: check-tilt
check-tilt:
	@if ! command -v tilt >/dev/null 2>&1; then \
		echo "ERROR: tilt is not installed. Install instructions: https://docs.tilt.dev/install.html"; \
		exit 1; \
	fi

.PHONY: setup-kind
setup-kind: ## Create Kind cluster (idempotent)
	@./scripts/setup-kind.sh

API_TOKEN_DURATION ?= 4h
TILT_PORT ?= 10351

.PHONY: tilt-up
# Prerequisite ordering assumes serial make; with -j, setup and image loading
# can run concurrently after setup-kind completes.
tilt-up: check-tilt setup-kserve setup-hardware-profiles $(if $(RHAII_IMAGE),load-image) ## Start the full RHAII stack, including model serving
	@echo "Starting Tilt..."
	@tilt up --port "$(TILT_PORT)"

.PHONY: setup-kserve
setup-kserve: setup-kind ## Install KServe + LLMInferenceService dependencies into Kind (idempotent)
	@bash scripts/setup-kserve.sh

.PHONY: setup-hardware-profiles
setup-hardware-profiles: setup-kind ## Install the HardwareProfile CRD (idempotent)
	@bash scripts/setup-hardware-profiles.sh

.PHONY: load-image
load-image: $(if $(RHAII_IMAGE),setup-kind) ## Load a pre-built dashboard image (RHAII_IMAGE=<reference>)
ifndef RHAII_IMAGE
	@echo "ERROR: Set RHAII_IMAGE, e.g. make load-image RHAII_IMAGE=quay.io/opendatahub/rhaii-dashboard:odh-stable" >&2
	@exit 1
else
# Use the exported shell variable so the image reference stays data.
	@$(CONTAINER_RUNTIME) pull "$$RHAII_IMAGE" || $(CONTAINER_RUNTIME) pull --platform linux/amd64 "$$RHAII_IMAGE"
	@$(CONTAINER_RUNTIME) tag "$$RHAII_IMAGE" docker.io/library/rhaii-dashboard:latest
	@TAR=$$(mktemp /tmp/rhaii-dashboard-prebuilt.XXXXXX) || exit 1; \
		trap 'rm -f "$$TAR"' EXIT; \
		$(CONTAINER_RUNTIME) save docker.io/library/rhaii-dashboard:latest -o "$$TAR" && \
		kind load image-archive "$$TAR" --name rhaii-tilt
# Skip the restart only when the deployment does not exist yet (fresh cluster).
	@deployment=$$(kubectl --context kind-rhaii-tilt get deployment/rhaii-dashboard -n redhat-ods-applications --ignore-not-found -o name) || { \
			echo "ERROR: Could not check deployment/rhaii-dashboard; the loaded image is not running yet. Rerun make load-image." >&2; \
			exit 1; \
		}; \
		if [ -n "$$deployment" ]; then \
			kubectl --context kind-rhaii-tilt rollout restart deployment/rhaii-dashboard -n redhat-ods-applications; \
		else \
			echo "deployment/rhaii-dashboard does not exist yet; Tilt will deploy the loaded image."; \
		fi
endif

.PHONY: tilt-down
tilt-down: check-tilt ## Remove Tilt-managed Kubernetes resources (leave the cluster and load balancer running)
	@echo "Stopping Tilt..."
	@tilt down

.PHONY: teardown
teardown: ## Remove Tilt resources, stop cloud-provider-kind, and delete the Kind cluster
	@-tilt down --context kind-rhaii-tilt 2>/dev/null || true
# Match setup-kserve.sh: GOBIN, or the first GOPATH entry's bin directory.
	@bin_dir=$$(go env GOBIN 2>/dev/null) || bin_dir=; \
		if [ -z "$$bin_dir" ]; then \
			go_path=$$(go env GOPATH 2>/dev/null) || go_path=; \
			bin_dir="$${go_path%%:*}/bin"; \
		fi; \
		binary=$$(printf '%s\n' "$$bin_dir/cloud-provider-kind" | sed 's/[][\\.^$$*+?(){}|]/\\&/g'); \
		if [ "$$(uname -s)" = Darwin ]; then \
			sudo pkill -f "^$$binary([[:space:]]|$$)" || true; \
		else \
			pkill -f "^$$binary([[:space:]]|$$)" || true; \
		fi
	@kind delete cluster --name rhaii-tilt

.PHONY: api-token
api-token: ## Generate a bearer token for the api-tester ServiceAccount (default 4h)
	@kubectl create token api-tester -n redhat-ods-applications --duration="$(API_TOKEN_DURATION)"
