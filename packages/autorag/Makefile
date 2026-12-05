DEFAULT_ENV_FILE := .env
ifneq ("$(wildcard $(DEFAULT_ENV_FILE))","")
include ${DEFAULT_ENV_FILE}
export $(shell sed 's/=.*//' ${DEFAULT_ENV_FILE})
endif

DEV_ENV_FILE := .env.development
ifneq ("$(wildcard $(DEV_ENV_FILE))","")
include ${DEV_ENV_FILE}
export $(shell sed 's/=.*//' ${DEV_ENV_FILE})
endif

ENV_FILE := .env.local
ifneq ("$(wildcard $(ENV_FILE))","")
include ${ENV_FILE}
export $(shell sed 's/=.*//' ${ENV_FILE})
endif

.PHONY: all
all: build

.PHONY: help
help: ## Display this help.
	@awk 'BEGIN {FS = ":.*##"; printf "\nUsage:\n  make \033[36m<target>\033[0m\n"} /^[a-zA-Z_0-9-]+:.*?##/ { printf "  \033[36m%-15s\033[0m %s\n", $$1, $$2 } /^##@/ { printf "\n\033[1m%s\033[0m\n", substr($$0, 5) } ' $(MAKEFILE_LIST)


############ Dev Environment ############

.PHONY: dev-install-dependencies
dev-install-dependencies:
	@echo "Dependencies are installed by pnpm install at the repository root."

.PHONY: dev-bff-mock
dev-bff-mock: ## Run BFF with all mocks enabled
	cd bff && make run PORT=4001 LOG_LEVEL=debug DEV_MODE=true MOCK_K8S_CLIENT=true MOCK_MAAS_CLIENT=true MOCK_S3_CLIENT=true MOCK_PIPELINE_SERVER_CLIENT=true AUTH_METHOD=internal DEPLOYMENT_MODE=standalone

.PHONY: dev-bff-mock-debug
dev-bff-mock-debug: ## Run BFF with all mocks and debug logging
	cd bff && make run PORT=4001 LOG_LEVEL=debug DEV_MODE=true MOCK_K8S_CLIENT=true MOCK_MAAS_CLIENT=true MOCK_S3_CLIENT=true MOCK_PIPELINE_SERVER_CLIENT=true AUTH_METHOD=internal DEPLOYMENT_MODE=standalone

.PHONY: dev-bff
dev-bff:
	trap 'exit 0' INT; \
	cd bff && make run PORT=4001 MOCK_K8S_CLIENT=true MOCK_MAAS_CLIENT=true DEV_MODE=true DEPLOYMENT_MODE=standalone

.PHONY: dev-frontend
dev-frontend:
	cd frontend && DEPLOYMENT_MODE=standalone STYLE_THEME=mui-theme pnpm run start:dev

.PHONY: dev-start-mock
dev-start-mock: ## Run frontend and BFF with all mocks in development mode
	make -j 2 dev-bff-mock dev-frontend

.PHONY: dev-start-mock-debug
dev-start-mock-debug: ## Run frontend and BFF with all mocks and debug logging
	make -j 2 dev-bff-mock-debug dev-frontend

.PHONY: dev-start
dev-start:
	@trap 'exit 0' INT; \
	make -j 2 dev-bff dev-frontend

########### Dev Kubeflow ############
.PHONY: dev-start-kubeflow
dev-start-kubeflow:
	@trap 'exit 0' INT; \
	make -j 2 dev-bff-kubeflow dev-frontend-kubeflow

.PHONY: dev-frontend-kubeflow
dev-frontend-kubeflow:
	cd frontend && DEPLOYMENT_MODE=kubeflow STYLE_THEME=mui-theme pnpm run start:dev

.PHONY: dev-bff-kubeflow
dev-bff-kubeflow:
	cd bff && make run PORT=4001 MOCK_K8S_CLIENT=false DEV_MODE=true DEPLOYMENT_MODE=kubeflow DEV_MODE_CLIENT_PORT=8085

########### Dev Federated ###########
# Note: BFF runs on port 4001 to avoid conflict with ODH backend (port 4000)
# Frontend proxies /api to BFF via PROXY_PORT=4001
.PHONY: dev-start-federated
dev-start-federated:
	@trap 'exit 0' INT; \
	make -j 2 dev-bff-federated dev-frontend-federated

.PHONY: dev-frontend-federated
dev-frontend-federated:
	cd frontend && AUTH_METHOD=user_token DEPLOYMENT_MODE=federated STYLE_THEME=patternfly PORT=9107 PROXY_PORT=4001 pnpm run start:dev

.PHONY: dev-bff-federated
dev-bff-federated:
	cd bff && make run PORT=4001 MOCK_K8S_CLIENT=false DEV_MODE=true DEPLOYMENT_MODE=federated AUTH_METHOD=user_token AUTH_TOKEN_HEADER=x-forwarded-access-token AUTH_TOKEN_PREFIX="" INSECURE_SKIP_VERIFY=true

############ MaaS Development (Inter-BFF Architecture) ############
# AutoRAG communicates with MaaS through the local MaaS BFF on :8081.
# MAAS_URL is passed to the MaaS package as MAAS_API_URL; when omitted,
# the MaaS target retains its existing cluster-route auto-detection.

.PHONY: dev-maas-bff
dev-maas-bff: ## Run the MaaS BFF on :8081 for local AutoRAG development
	cd ../maas && make dev-bff-federated MAAS_API_URL="$(MAAS_URL)"

.PHONY: dev-bff-maas
dev-bff-maas: ## Run AutoRAG BFF on :4001 against the local MaaS BFF
	cd bff && make run PORT=4001 MOCK_K8S_CLIENT=false DEV_MODE=true DEPLOYMENT_MODE=federated AUTH_METHOD=user_token AUTH_TOKEN_HEADER=x-forwarded-access-token AUTH_TOKEN_PREFIX="" INSECURE_SKIP_VERIFY=true BFF_MAAS_DEV_URL=http://localhost:8081/api/v1

.PHONY: dev-start-maas
dev-start-maas: ## Run MaaS BFF (:8081), AutoRAG BFF (:4001), and frontend (:9107)
	@trap 'exit 0' INT; \
	make -j 3 dev-maas-bff dev-bff-maas dev-frontend-federated

########### Dev Federated Mock ###########
# Same as dev-start-federated but with mock pipeline server client enabled.
# Use this when developing without a real KFP cluster.
.PHONY: dev-start-federated-mock
dev-start-federated-mock:
	@trap 'exit 0' INT; \
	make -j 2 dev-bff-federated-mock dev-frontend-federated

.PHONY: dev-bff-federated-mock
dev-bff-federated-mock:
	cd bff && make run PORT=4001 MOCK_K8S_CLIENT=true MOCK_MAAS_CLIENT=true MOCK_PIPELINE_SERVER_CLIENT=true DEV_MODE=true DEPLOYMENT_MODE=federated AUTH_METHOD=user_token AUTH_TOKEN_HEADER=x-forwarded-access-token AUTH_TOKEN_PREFIX="" INSECURE_SKIP_VERIFY=true

############ E2E Test Targets ############
# These targets are used by the GitHub Actions e2e workflow to start BFFs
# Port is configurable via E2E_BFF_PORT environment variable for parallel runner support

E2E_BFF_PORT ?= 4001

.PHONY: dev-bff-e2e-mock
dev-bff-e2e-mock: ## Run BFF for e2e tests (mock mode, no cluster required)
	cd bff && make run PORT=$(E2E_BFF_PORT) LOG_LEVEL=info MOCK_K8S_CLIENT=true MOCK_MAAS_CLIENT=true DEV_MODE=true DEPLOYMENT_MODE=federated

.PHONY: dev-bff-e2e-cluster
dev-bff-e2e-cluster: ## Run BFF for e2e tests (federated mode, connected to cluster)
	cd bff && make run PORT=$(E2E_BFF_PORT) LOG_LEVEL=info MOCK_K8S_CLIENT=false DEV_MODE=true DEPLOYMENT_MODE=federated AUTH_METHOD=user_token AUTH_TOKEN_HEADER=Authorization AUTH_TOKEN_PREFIX="Bearer " INSECURE_SKIP_VERIFY=true

############ Build ############

.PHONY: docker-build
docker-build:
	$(CONTAINER_TOOL) build --build-arg DEPLOYMENT_MODE=kubeflow --build-arg STYLE_THEME=mui-theme -f Dockerfile.workspace -t ${IMG_UI} ../..

.PHONY: docker-build-standalone
docker-build-standalone:
	$(CONTAINER_TOOL) build --build-arg DEPLOYMENT_MODE=standalone --build-arg STYLE_THEME=mui-theme -f Dockerfile.workspace -t ${IMG_UI_STANDALONE} ../..

.PHONY: docker-build-federated
docker-build-federated:
	$(CONTAINER_TOOL) build --build-arg DEPLOYMENT_MODE=federated --build-arg STYLE_THEME=patternfly -f Dockerfile.workspace -t ${IMG_UI_FEDERATED} ../..

.PHONY: docker-buildx
docker-buildx:
	docker buildx build --build-arg DEPLOYMENT_MODE=kubeflow --build-arg STYLE_THEME=mui-theme --platform ${PLATFORM} -f Dockerfile.workspace -t ${IMG_UI} --push ../..

.PHONY: docker-buildx-standalone
docker-buildx-standalone:
	docker buildx build --build-arg DEPLOYMENT_MODE=standalone --build-arg STYLE_THEME=mui-theme --platform ${PLATFORM} -f Dockerfile.workspace -t ${IMG_UI_STANDALONE} --push ../..

.PHONY: docker-buildx-federated
docker-buildx-federated:
	docker buildx build --build-arg DEPLOYMENT_MODE=federated --build-arg STYLE_THEME=patternfly --platform ${PLATFORM} -f Dockerfile.workspace -t ${IMG_UI_FEDERATED} --push ../..

############ Push ############

.PHONY: docker-push
docker-push:
	${CONTAINER_TOOL} push ${IMG_UI}

.PHONY: docker-push-standalone
docker-push-standalone:
	${CONTAINER_TOOL} push ${IMG_UI_STANDALONE}

.PHONY: docker-push-federated
docker-push-federated:
	${CONTAINER_TOOL} push ${IMG_UI_FEDERATED}

############ Deployment ############

.PHONY: kind-deployment
kind-deployment:
	./scripts/deploy_kind_cluster.sh

.PHONY: kubeflow-deployment
kubeflow-deployment:
	./scripts/deploy_kubeflow_cluster.sh

############ Build ############
.PHONY: frontend-build
frontend-build:
	cd frontend && DEPLOYMENT_MODE=kubeflow pnpm run build:prod

.PHONY: frontend-build-standalone
frontend-build-standalone:
	cd frontend && DEPLOYMENT_MODE=standalone pnpm run build:prod

.PHONY: bff-build
bff-build:
	cd bff && make build

.PHONY: build
build: frontend-build bff-build

############ Run mocked ########
.PHONY: run-local-mocked
run-local-mocked: frontend-build-standalone bff-build
	rm -rf ./bff/static-local-run && cp -r ./frontend/dist/ ./bff/static-local-run/ && cd bff && make run LOG_LEVEL=debug STATIC_ASSETS_DIR=./static-local-run DEV_MODE=true MOCK_K8S_CLIENT=true MOCK_MAAS_CLIENT=true MOCK_S3_CLIENT=true MOCK_PIPELINE_SERVER_CLIENT=true AUTH_METHOD=disabled DEPLOYMENT_MODE=standalone
