# Manifest lint profile registry for kube-linter.
#
# Each target is one deployment context the dashboard controller renders:
# core, standalone modules, observability, MaaS Portal, the XKS/RHAII bundle,
# and the operator's Kustomize and Helm install paths. The authority for this
# list is dashboard-operator/internal/controller/support.go, actions.go,
# module_deploy.go, maas_portal.go, modules.go, and lifecycle_xks.go.

LINT_PROFILES := \
  core-odh \
  core-rhoai \
  module-agent-ops \
  module-automl \
  module-autorag \
  module-data-connect-hub-odh \
  module-data-connect-hub-rhoai \
  module-data-registry \
  module-eval-hub \
  module-gen-ai \
  module-maas \
  module-mlflow \
  module-model-registry \
  module-notebooks \
  observability-odh \
  observability-rhoai \
  maas-portal \
  rhaii-xks \
  operator-default \
  operator-webhook-enabled \
  operator-chart

.PHONY: lint-manifests print-lint-profiles test-lint-manifests $(addprefix lint-manifests/,$(LINT_PROFILES))

lint-manifests/core-odh: ## Lint the ODH core profile
	bash ./hack/lint-manifests.sh core-odh hack/lint-manifests/profiles/core-odh/kustomization.yaml \
	  sigs.k8s.io/kustomize/kustomize/v5@v5.4.1 build --enable-helm hack/lint-manifests/profiles/core-odh

lint-manifests/core-rhoai: ## Lint the self-managed RHOAI core profile
	bash ./hack/lint-manifests.sh core-rhoai hack/lint-manifests/profiles/core-rhoai/kustomization.yaml \
	  sigs.k8s.io/kustomize/kustomize/v5@v5.4.1 build --enable-helm hack/lint-manifests/profiles/core-rhoai

# The controller renders each module directory separately. Both ODH and RHOAI
# use the same namespace-free module root; the controller injects
# ApplicationsNamespace. Data Connect Hub needs two profiles because the
# controller selects and remaps a platform-specific gateway RBAC pair after
# rendering; the other modules have only namespace differences.
lint-manifests/module-agent-ops: ## Lint the agent-ops module profile
	bash ./hack/lint-manifests.sh module-agent-ops hack/lint-manifests/profiles/module-agent-ops/kustomization.yaml \
	  sigs.k8s.io/kustomize/kustomize/v5@v5.4.1 build --enable-helm hack/lint-manifests/profiles/module-agent-ops

lint-manifests/module-automl: ## Lint the automl module profile
	bash ./hack/lint-manifests.sh module-automl hack/lint-manifests/profiles/module-automl/kustomization.yaml \
	  sigs.k8s.io/kustomize/kustomize/v5@v5.4.1 build --enable-helm hack/lint-manifests/profiles/module-automl

lint-manifests/module-autorag: ## Lint the autorag module profile
	bash ./hack/lint-manifests.sh module-autorag hack/lint-manifests/profiles/module-autorag/kustomization.yaml \
	  sigs.k8s.io/kustomize/kustomize/v5@v5.4.1 build --enable-helm hack/lint-manifests/profiles/module-autorag

lint-manifests/module-data-connect-hub-odh: ## Lint the ODH data-connect-hub module profile
	bash ./hack/lint-manifests.sh module-data-connect-hub-odh hack/lint-manifests/profiles/module-data-connect-hub-odh/kustomization.yaml \
	  sigs.k8s.io/kustomize/kustomize/v5@v5.4.1 build --enable-helm hack/lint-manifests/profiles/module-data-connect-hub-odh

lint-manifests/module-data-connect-hub-rhoai: ## Lint the RHOAI data-connect-hub module profile
	bash ./hack/lint-manifests.sh module-data-connect-hub-rhoai hack/lint-manifests/profiles/module-data-connect-hub-rhoai/kustomization.yaml \
	  sigs.k8s.io/kustomize/kustomize/v5@v5.4.1 build --enable-helm hack/lint-manifests/profiles/module-data-connect-hub-rhoai

lint-manifests/module-data-registry: ## Lint the data-registry module profile
	bash ./hack/lint-manifests.sh module-data-registry hack/lint-manifests/profiles/module-data-registry/kustomization.yaml \
	  sigs.k8s.io/kustomize/kustomize/v5@v5.4.1 build --enable-helm hack/lint-manifests/profiles/module-data-registry

lint-manifests/module-eval-hub: ## Lint the eval-hub module profile
	bash ./hack/lint-manifests.sh module-eval-hub hack/lint-manifests/profiles/module-eval-hub/kustomization.yaml \
	  sigs.k8s.io/kustomize/kustomize/v5@v5.4.1 build --enable-helm hack/lint-manifests/profiles/module-eval-hub

lint-manifests/module-gen-ai: ## Lint the gen-ai module profile
	bash ./hack/lint-manifests.sh module-gen-ai hack/lint-manifests/profiles/module-gen-ai/kustomization.yaml \
	  sigs.k8s.io/kustomize/kustomize/v5@v5.4.1 build --enable-helm hack/lint-manifests/profiles/module-gen-ai

lint-manifests/module-maas: ## Lint the maas module profile
	bash ./hack/lint-manifests.sh module-maas hack/lint-manifests/profiles/module-maas/kustomization.yaml \
	  sigs.k8s.io/kustomize/kustomize/v5@v5.4.1 build --enable-helm hack/lint-manifests/profiles/module-maas

lint-manifests/module-mlflow: ## Lint the mlflow module profile
	bash ./hack/lint-manifests.sh module-mlflow hack/lint-manifests/profiles/module-mlflow/kustomization.yaml \
	  sigs.k8s.io/kustomize/kustomize/v5@v5.4.1 build --enable-helm hack/lint-manifests/profiles/module-mlflow

lint-manifests/module-model-registry: ## Lint the model-registry module profile
	bash ./hack/lint-manifests.sh module-model-registry hack/lint-manifests/profiles/module-model-registry/kustomization.yaml \
	  sigs.k8s.io/kustomize/kustomize/v5@v5.4.1 build --enable-helm hack/lint-manifests/profiles/module-model-registry

lint-manifests/module-notebooks: ## Lint the notebooks module profile
	bash ./hack/lint-manifests.sh module-notebooks hack/lint-manifests/profiles/module-notebooks/kustomization.yaml \
	  sigs.k8s.io/kustomize/kustomize/v5@v5.4.1 build --enable-helm hack/lint-manifests/profiles/module-notebooks

lint-manifests/observability-odh: ## Lint the ODH observability profile
	bash ./hack/lint-manifests.sh observability-odh hack/lint-manifests/profiles/observability-odh/kustomization.yaml \
	  sigs.k8s.io/kustomize/kustomize/v5@v5.4.1 build --enable-helm hack/lint-manifests/profiles/observability-odh

lint-manifests/observability-rhoai: ## Lint the RHOAI observability profile
	bash ./hack/lint-manifests.sh observability-rhoai hack/lint-manifests/profiles/observability-rhoai/kustomization.yaml \
	  sigs.k8s.io/kustomize/kustomize/v5@v5.4.1 build --enable-helm hack/lint-manifests/profiles/observability-rhoai

lint-manifests/maas-portal: ## Lint the MaaS Portal profile
	bash ./hack/lint-manifests.sh maas-portal hack/lint-manifests/profiles/maas-portal/kustomization.yaml \
	  sigs.k8s.io/kustomize/kustomize/v5@v5.4.1 build --enable-helm hack/lint-manifests/profiles/maas-portal

lint-manifests/rhaii-xks: ## Lint the XKS/RHAII standalone bundle
	bash ./hack/lint-manifests.sh rhaii-xks hack/lint-manifests/profiles/rhaii-xks/kustomization.yaml \
	  sigs.k8s.io/kustomize/kustomize/v5@v5.4.1 build --enable-helm hack/lint-manifests/profiles/rhaii-xks

lint-manifests/operator-default: ## Lint the default operator Kustomize install
	bash ./hack/lint-manifests.sh operator-default dashboard-operator/config/default/kustomization.yaml \
	  sigs.k8s.io/kustomize/kustomize/v5@v5.4.1 build --enable-helm dashboard-operator/config/default

lint-manifests/operator-webhook-enabled: ## Lint the webhook-enabled operator Kustomize install
	bash ./hack/lint-manifests.sh operator-webhook-enabled dashboard-operator/config/webhook-enabled/kustomization.yaml \
	  sigs.k8s.io/kustomize/kustomize/v5@v5.4.1 build --enable-helm dashboard-operator/config/webhook-enabled

lint-manifests/operator-chart: ## Lint the operator bootstrap Helm chart
	bash ./hack/lint-manifests.sh operator-chart dashboard-operator/charts/dashboard/Chart.yaml \
	  helm.sh/helm/v4/cmd/helm@v4.3.2 template dashboard dashboard-operator/charts/dashboard \
	  --namespace opendatahub --include-crds

lint-manifests: ## Lint every manifest profile (all run; fails afterwards)
	@helm_dir="$$(mktemp -d "$${TMPDIR:-/tmp}/kube-linter-helm.XXXXXX")" || exit 1; \
	  trap 'rm -rf -- "$$helm_dir"' EXIT; \
	  failed=0; for profile in $(LINT_PROFILES); do \
	    KUBE_LINTER_HELM_BIN_DIR="$$helm_dir" $(MAKE) --no-print-directory lint-manifests/$$profile || failed=1; done; exit $$failed

test-lint-manifests: ## Run lint engine regression tests
	bash ./hack/__tests__/lint-manifests.test.sh

print-lint-profiles: ## Print the lint profile list, one per line
	@printf '%s\n' $(LINT_PROFILES)
