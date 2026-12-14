package controller

import (
	"path/filepath"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	rbacv1 "k8s.io/api/rbac/v1"
	"k8s.io/apimachinery/pkg/util/sets"

	"github.com/opendatahub-io/odh-platform-utilities/pkg/render/kustomize"
)

func TestOperatorClusterRBACMatchesRenderedOperands(t *testing.T) {
	manifests := filepath.Join("..", "..", "..", "manifests")
	paths := map[string]string{
		"odh": "", "rhoai": "", "observability/odh": "", "observability/rhoai": "",
		"distributions/maas-portal": maasPortalDeploymentName,
	}
	for _, module := range moduleRegistry {
		paths[filepath.Join("modules", module.ManifestSlug)] = module.clusterRBACName()
	}

	kindToResource := map[string]string{"ClusterRole": "clusterroles", "ClusterRoleBinding": "clusterrolebindings"}
	renderedNames := map[string]sets.Set[string]{"clusterroles": sets.New[string](), "clusterrolebindings": sets.New[string]()}
	for path, expectedName := range paths {
		t.Run(path, func(t *testing.T) {
			rendered, err := kustomize.NewEngine().Render(filepath.Join(manifests, path), kustomize.WithNamespace("dashboard-test"))
			require.NoError(t, err)
			for _, obj := range rendered {
				resource, isClusterRBAC := kindToResource[obj.GetKind()]
				if !isClusterRBAC || obj.GetAPIVersion() != rbacv1.SchemeGroupVersion.String() {
					continue
				}
				name := obj.GetName()
				renderedNames[resource].Insert(name)
				if expectedName != "" {
					assert.Equal(t, expectedName, name, "cleanup must target this exact RBAC name")
				}
				if path != "distributions/maas-portal" {
					assert.True(t, dashboardClusterRBACName(obj.GetKind(), name), "core teardown must recognize %s %s", obj.GetKind(), name)
				}
			}
		})
	}

	legacyNames := map[string][]string{
		"clusterroles":        {"dsg-cluster-roles", legacyMaaSPortalName, "odh-dashboard-modules"},
		"clusterrolebindings": {legacyMaaSPortalName, "odh-dashboard-modules", "odh-dashboard-monitoring", "rhods-dashboard-monitoring"},
	}
	operatorRole := readClusterRole(t, filepath.Join("..", "..", "config", "rbac", "role.yaml"))
	for _, resource := range kindToResource {
		expected := map[string]sets.Set[string]{
			"create": renderedNames[resource],
			"patch":  renderedNames[resource],
			"delete": renderedNames[resource].Union(sets.New(legacyNames[resource]...)),
		}
		actual := map[string]sets.Set[string]{
			"create": sets.New[string](), "patch": sets.New[string](), "delete": sets.New[string](),
		}
		for _, rule := range operatorRole.Rules {
			if !containsOrWildcard(rule.APIGroups, rbacv1.GroupName) || !containsOrWildcard(rule.Resources, resource) {
				continue
			}
			for _, verb := range rule.Verbs {
				switch verb {
				case "get", "list", "watch":
					continue
				case "create", "patch", "delete":
					assert.NotEmpty(t, rule.ResourceNames, "%s %s must be scoped", verb, resource)
					actual[verb].Insert(rule.ResourceNames...)
				default:
					t.Errorf("unexpected verb %q for %s", verb, resource)
				}
			}
		}
		assert.Equal(t, expected, actual, "cluster RBAC grants for %s", resource)
	}
}

func TestDashboardClusterRBACNameRecognizesRHAIIBundle(t *testing.T) {
	manifests := filepath.Join("..", "..", "..", "manifests", "distributions", "rhaii")
	rendered, err := kustomize.NewEngine().Render(manifests, kustomize.WithNamespace("dashboard-test"))
	require.NoError(t, err)

	for _, obj := range rendered {
		if obj.GetAPIVersion() != rbacv1.SchemeGroupVersion.String() ||
			(obj.GetKind() != "ClusterRole" && obj.GetKind() != "ClusterRoleBinding") {
			continue
		}
		assert.True(t, dashboardClusterRBACName(obj.GetKind(), obj.GetName()),
			"core teardown must recognize %s %s", obj.GetKind(), obj.GetName())
	}
}

func TestDashboardClusterRBACNameRespectsRHAIIResourceKinds(t *testing.T) {
	tests := []struct {
		kind string
		name string
		want bool
	}{
		{kind: "ClusterRole", name: "rhaii-dashboard", want: true},
		{kind: "ClusterRoleBinding", name: "rhaii-dashboard", want: true},
		{kind: "ClusterRole", name: "rhaii-dashboard-access", want: true},
		{kind: "ClusterRoleBinding", name: "rhaii-dashboard-access", want: false},
		{kind: "ClusterRole", name: "rhaii-dashboard-gateway-reader", want: true},
		{kind: "ClusterRoleBinding", name: "rhaii-dashboard-gateway-reader", want: false},
	}

	for _, tt := range tests {
		t.Run(tt.kind+"/"+tt.name, func(t *testing.T) {
			assert.Equal(t, tt.want, dashboardClusterRBACName(tt.kind, tt.name))
		})
	}
}
