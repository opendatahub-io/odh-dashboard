# Export KIND_EXPERIMENTAL_PROVIDER to honor it if set in user's environment
# (e.g., KIND_EXPERIMENTAL_PROVIDER=podman for podman support)
export KIND_EXPERIMENTAL_PROVIDER

# Podman users: export DOCKER_BUILDKIT=0 before running tilt-up.
# See README.md for details.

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

# Local Segment is compiled into the Tilt image.
.PHONY: check-local-segment
check-local-segment:
	@if [ "$$RHAII_TILT_SEGMENT" = true ] && [ -n "$$RHAII_IMAGE" ]; then \
		echo "ERROR: RHAII_TILT_SEGMENT=true requires a local build. Unset RHAII_IMAGE."; exit 1; \
	fi

.PHONY: setup-kind
setup-kind: ## Create Kind cluster (idempotent)
	@./scripts/setup-kind.sh

API_TOKEN_DURATION ?= 4h
TILT_PORT ?= 10351

# Container runtime kind uses: podman when KIND_EXPERIMENTAL_PROVIDER=podman,
# else docker if available, else podman.
CONTAINER_RUNTIME ?= $(shell if [ "$$KIND_EXPERIMENTAL_PROVIDER" = "podman" ]; then echo podman; elif command -v docker >/dev/null 2>&1; then echo docker; else echo podman; fi)

# Same binary location setup-kserve.sh installs to: GOBIN if set, else the
# first GOPATH entry + /bin.
GO_BIN_DIR = $(strip $(shell p=$$(go env GOPATH 2>/dev/null || echo "$(HOME)/go"); d=$$(go env GOBIN 2>/dev/null); if [ -n "$$d" ]; then echo "$$d"; else echo "$${p%%:*}/bin"; fi))
UNAME_S := $(shell uname -s)

# Serial make is assumed: with -j the setup targets and load-image run
# concurrently after setup-kind (tolerable, but the documented order holds
# only for serial invocation).
ifdef RHAII_IMAGE
tilt-up-deps = check-tilt check-local-segment setup-kserve setup-hardware-profiles load-image
else
tilt-up-deps = check-tilt check-local-segment setup-kserve setup-hardware-profiles
endif

.PHONY: tilt-up
tilt-up: $(tilt-up-deps) ## Start the full RHAII stack, including model serving
	@echo "Starting Tilt..."
	@tilt up --port "$(TILT_PORT)"

.PHONY: load-image
load-image: $(if $(RHAII_IMAGE),setup-kind) ## Pull RHAII_IMAGE, retag as rhaii-dashboard:latest, and load it into Kind
ifndef RHAII_IMAGE
	@echo "ERROR: usage: make load-image RHAII_IMAGE=<image-reference> (or make tilt-up RHAII_IMAGE=<image-reference>)"
	@exit 1
endif
	@echo "Pulling $(RHAII_IMAGE)..."
	@if ! $(CONTAINER_RUNTIME) pull "$(RHAII_IMAGE)"; then \
		echo "Native pull failed; retrying for linux/amd64 (published RHAII images are amd64-only)..."; \
		$(CONTAINER_RUNTIME) pull --platform linux/amd64 "$(RHAII_IMAGE)" || exit 1; \
	fi
	@$(CONTAINER_RUNTIME) tag "$(RHAII_IMAGE)" docker.io/library/rhaii-dashboard:latest
	@TAR=$$(mktemp /tmp/rhaii-dashboard-prebuilt.XXXXXX) || exit 1; trap 'rm -f "$$TAR"' EXIT; \
	$(CONTAINER_RUNTIME) save docker.io/library/rhaii-dashboard:latest -o "$$TAR" && \
	kind load image-archive "$$TAR" --name rhaii-tilt
	@kubectl --context kind-rhaii-tilt rollout restart deployment/rhaii-dashboard -n redhat-ods-applications 2>/dev/null || true
	@echo "Loaded $(RHAII_IMAGE) as rhaii-dashboard:latest into Kind."

.PHONY: setup-kserve
setup-kserve: setup-kind ## Install KServe + LLMInferenceService dependencies into Kind (idempotent)
	@bash scripts/setup-kserve.sh

.PHONY: setup-hardware-profiles
setup-hardware-profiles: setup-kind ## Install the HardwareProfile CRD (idempotent)
	@bash scripts/setup-hardware-profiles.sh

.PHONY: tilt-down
tilt-down: check-tilt ## Stop Tilt
	@echo "Stopping Tilt..."
	@tilt down

.PHONY: teardown
teardown: ## Stop Tilt, kill cloud-provider-kind, and delete the Kind cluster
	@echo "Stopping Tilt..."
	@-tilt down 2>/dev/null || true
	@echo "Stopping cloud-provider-kind..."
	@if [ "$(UNAME_S)" = "Darwin" ]; then \
		sudo pkill -f "^$(GO_BIN_DIR)/cloud-provider-kind" || true; \
	else \
		pkill -f "^$(GO_BIN_DIR)/cloud-provider-kind" || true; \
	fi
	@echo "Deleting Kind cluster..."
	@kind delete cluster --name rhaii-tilt
	@echo "Teardown complete."

.PHONY: api-token
api-token: ## Generate a bearer token for the api-tester ServiceAccount (default 4h)
	@kubectl create token api-tester -n redhat-ods-applications --duration="$(API_TOKEN_DURATION)"
