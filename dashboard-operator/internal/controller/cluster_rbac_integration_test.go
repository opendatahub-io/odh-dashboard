//go:build integration

package controller_test

import (
	"bytes"
	"context"
	"os"
	"path/filepath"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	corev1 "k8s.io/api/core/v1"
	rbacv1 "k8s.io/api/rbac/v1"
	apierrors "k8s.io/apimachinery/pkg/api/errors"
	metav1 "k8s.io/apimachinery/pkg/apis/meta/v1"
	"k8s.io/apimachinery/pkg/types"
	utilyaml "k8s.io/apimachinery/pkg/util/yaml"
	"sigs.k8s.io/controller-runtime/pkg/client"
	"sigs.k8s.io/controller-runtime/pkg/envtest"
	"sigs.k8s.io/yaml"

	"github.com/opendatahub-io/odh-platform-utilities/pkg/metadata/labels"
	"github.com/opendatahub-io/odh-platform-utilities/pkg/resources"

	v1alpha1 "github.com/opendatahub-io/odh-dashboard/dashboard-operator/api/v1alpha1"
)

func TestIntegration_ClusterRBACWithOperatorPermissions(t *testing.T) {
	ctx := context.Background()
	operator := clusterRBACOperatorClient(t)

	const moduleName = "odh-dashboard-model-registry"
	const unknownName = "unrelated-cluster-rbac"
	moduleKey := client.ObjectKey{Name: moduleName}
	legacyBuildsRole := &rbacv1.ClusterRole{ObjectMeta: metav1.ObjectMeta{Name: "dsg-cluster-roles"}}
	legacyBuildsBinding := &rbacv1.RoleBinding{
		ObjectMeta: metav1.ObjectMeta{Name: "builds-and-images", Namespace: integrationNamespace},
		RoleRef:    rbacv1.RoleRef{APIGroup: rbacv1.GroupName, Kind: "ClusterRole", Name: legacyBuildsRole.Name},
	}
	seedLegacyMonitoringBindings(t)
	unrelatedMetadata := metav1.ObjectMeta{
		Name:   unknownName,
		Labels: map[string]string{labels.PlatformPartOf: "dashboard", "app.kubernetes.io/component": "model-registry"},
	}
	unrelatedRole := &rbacv1.ClusterRole{ObjectMeta: *unrelatedMetadata.DeepCopy()}
	unrelatedBinding := &rbacv1.ClusterRoleBinding{
		ObjectMeta: *unrelatedMetadata.DeepCopy(),
		RoleRef:    rbacv1.RoleRef{APIGroup: rbacv1.GroupName, Kind: "ClusterRole", Name: unknownName},
	}
	for _, obj := range []client.Object{legacyBuildsRole, legacyBuildsBinding, unrelatedRole, unrelatedBinding} {
		require.NoError(t, k8sClient.Create(ctx, obj))
		t.Cleanup(func() { deleteIgnoreNotFound(t, obj) })
	}

	manifests := createIntegrationManifests(t, []string{"model-registry"})
	source := filepath.Join("..", "..", "..", "manifests")
	core := filepath.Join(manifests, "odh")
	module := filepath.Join(manifests, "modules", "model-registry")
	rbacManifests := []struct{ source, dir, file string }{
		{"base/rbac/all-users", core, "fetch-builds-and-images.rbac.yaml"},
		{"modules/model-registry", module, "cluster-role.yaml"},
		{"modules/model-registry", module, "cluster-role-binding.yaml"},
	}
	for _, manifest := range rbacManifests {
		content, err := os.ReadFile(filepath.Join(source, manifest.source, manifest.file))
		require.NoError(t, err)
		require.NoError(t, os.WriteFile(filepath.Join(manifest.dir, manifest.file), content, 0644))
	}
	require.NoError(t, os.WriteFile(filepath.Join(core, "kustomization.yaml"), []byte(`apiVersion: kustomize.config.k8s.io/v1beta1
kind: Kustomization
resources: [configmap.yaml, fetch-builds-and-images.rbac.yaml]
`), 0644))
	require.NoError(t, os.WriteFile(filepath.Join(module, "kustomization.yaml"), []byte(`apiVersion: kustomize.config.k8s.io/v1beta1
kind: Kustomization
resources: [deployment.yaml, service.yaml, cluster-role.yaml, cluster-role-binding.yaml]
`), 0644))

	dashboard := newDashboard(v1alpha1.DashboardSpec{
		Gateway: &v1alpha1.GatewaySpec{Domain: "test.example.com"},
		Modules: disableAllModulesExcept("modelRegistry"),
	})
	require.NoError(t, k8sClient.Create(ctx, dashboard))
	t.Cleanup(func() {
		deleteDashboard(t)
		cleanupModuleResources(t)
		deleteIgnoreNotFound(t,
			&rbacv1.ClusterRole{ObjectMeta: metav1.ObjectMeta{Name: moduleName}},
			&rbacv1.ClusterRoleBinding{ObjectMeta: metav1.ObjectMeta{Name: moduleName}},
		)
	})
	r := newReconcilerWithClient(operator, manifests)
	reconcile(t, r)
	reconcile(t, r)

	role := &rbacv1.ClusterRole{}
	binding := &rbacv1.ClusterRoleBinding{}
	require.NoError(t, k8sClient.Get(ctx, moduleKey, role), "named apply must create a ClusterRole")
	require.NoError(t, k8sClient.Get(ctx, moduleKey, binding), "named apply must create a ClusterRoleBinding")
	originalRules, originalSubjects := role.Rules, binding.Subjects
	require.NotEmpty(t, originalRules)
	require.NotEmpty(t, originalSubjects)

	// An admin changes fields owned by the operator. Its next apply must repair both objects.
	role.Rules, binding.Subjects = nil, nil
	require.NoError(t, k8sClient.Update(ctx, role))
	require.NoError(t, k8sClient.Update(ctx, binding))
	reconcile(t, r)
	require.NoError(t, k8sClient.Get(ctx, moduleKey, role))
	require.NoError(t, k8sClient.Get(ctx, moduleKey, binding))
	assert.Equal(t, originalRules, role.Rules)
	assert.Equal(t, originalSubjects, binding.Subjects)

	grantKey := client.ObjectKey{Name: "dashboard-builds-and-images", Namespace: integrationNamespace}
	assertExists(t, &rbacv1.Role{}, grantKey)
	grant := &rbacv1.RoleBinding{}
	require.NoError(t, k8sClient.Get(ctx, grantKey, grant))
	assert.Equal(t, rbacv1.RoleRef{APIGroup: rbacv1.GroupName, Kind: "Role", Name: grantKey.Name}, grant.RoleRef)
	assertGone(t, &rbacv1.ClusterRole{}, client.ObjectKeyFromObject(legacyBuildsRole))
	assertGone(t, &rbacv1.RoleBinding{}, client.ObjectKeyFromObject(legacyBuildsBinding))
	assertGone(t, &rbacv1.ClusterRoleBinding{}, client.ObjectKey{Name: "odh-dashboard-monitoring"})
	assertGone(t, &rbacv1.ClusterRoleBinding{}, client.ObjectKey{Name: "rhods-dashboard-monitoring"})

	for _, obj := range []client.Object{unrelatedRole, unrelatedBinding} {
		require.True(t, apierrors.IsForbidden(operator.Update(ctx, obj)), "arbitrary update of %T must be denied", obj)
		require.True(t, apierrors.IsForbidden(operator.Patch(ctx, obj, client.RawPatch(types.MergePatchType, []byte(`{}`)))), "arbitrary patch of %T must be denied", obj)
		require.True(t, apierrors.IsForbidden(operator.Delete(ctx, obj)), "arbitrary delete of %T must be denied", obj)

		missing := obj.DeepCopyObject().(client.Object)
		missing.SetName(unknownName + "-new")
		missing.SetResourceVersion("")
		missing.SetUID("")
		missing.SetManagedFields(nil)
		require.True(t, apierrors.IsForbidden(resources.Apply(ctx, operator, missing, client.FieldOwner("test"))),
			"arbitrary apply-to-create of %T must be denied", obj)
	}
	// Even allowlisted object names cannot be used in a collection POST.
	for _, obj := range []client.Object{
		&rbacv1.ClusterRole{ObjectMeta: metav1.ObjectMeta{Name: "maas-portal"}},
		&rbacv1.ClusterRoleBinding{
			ObjectMeta: metav1.ObjectMeta{Name: "maas-portal"},
			RoleRef:    rbacv1.RoleRef{APIGroup: rbacv1.GroupName, Kind: "ClusterRole", Name: moduleName},
		},
	} {
		require.True(t, apierrors.IsForbidden(operator.Create(ctx, obj)), "collection POST of %T must be denied", obj)
	}

	dashboard = getDashboard(t)
	dashboard.Spec.Modules["modelRegistry"] = v1alpha1.ModuleOverride{State: v1alpha1.ModuleDisabled}
	require.NoError(t, k8sClient.Update(ctx, dashboard))
	reconcile(t, r)
	assertGone(t, &rbacv1.ClusterRole{}, moduleKey)
	assertGone(t, &rbacv1.ClusterRoleBinding{}, moduleKey)

	dashboard = getDashboard(t)
	delete(dashboard.Spec.Modules, "modelRegistry")
	require.NoError(t, k8sClient.Update(ctx, dashboard))
	reconcile(t, r)
	assertExists(t, &rbacv1.ClusterRole{}, moduleKey)
	assertExists(t, &rbacv1.ClusterRoleBinding{}, moduleKey)

	dashboard = getDashboard(t)
	dashboard.Spec.ManagementState = "Removed"
	require.NoError(t, k8sClient.Update(ctx, dashboard))
	reconcile(t, r)
	reconcile(t, r)
	assertGone(t, &rbacv1.ClusterRole{}, moduleKey)
	assertGone(t, &rbacv1.ClusterRoleBinding{}, moduleKey)
	assertGone(t, &rbacv1.Role{}, grantKey)
	assertGone(t, &rbacv1.RoleBinding{}, grantKey)
	assertExists(t, &rbacv1.ClusterRole{}, client.ObjectKeyFromObject(unrelatedRole))
	assertExists(t, &rbacv1.ClusterRoleBinding{}, client.ObjectKeyFromObject(unrelatedBinding))
	assertExists(t, &rbacv1.ClusterRole{}, client.ObjectKey{Name: "dashboard-operator-role"})
	assertExists(t, &rbacv1.ClusterRoleBinding{}, client.ObjectKey{Name: "dashboard-operator-rolebinding"})
}

func clusterRBACOperatorClient(t *testing.T) client.Client {
	t.Helper()
	ctx := context.Background()
	role := &rbacv1.ClusterRole{}
	binding := &rbacv1.ClusterRoleBinding{}
	config := filepath.Join("..", "..", "config", "rbac")
	for file, obj := range map[string]client.Object{"role.yaml": role, "role_binding.yaml": binding} {
		data, err := os.ReadFile(filepath.Join(config, file))
		require.NoError(t, err)
		require.NoError(t, yaml.Unmarshal(data, obj))
	}
	// Install the applications Secret grant alongside the operator ClusterRole,
	// using the same test namespace as the emulated operator ServiceAccount.
	secretRole := &rbacv1.Role{}
	secretBinding := &rbacv1.RoleBinding{}
	data, err := os.ReadFile(filepath.Join(config, "namespaced_role_applications.yaml"))
	require.NoError(t, err)
	decoder := utilyaml.NewYAMLOrJSONDecoder(bytes.NewReader(data), 4096)
	require.NoError(t, decoder.Decode(secretRole))
	require.NoError(t, decoder.Decode(secretBinding))
	secretRole.Namespace = integrationNamespace
	secretBinding.Namespace = integrationNamespace

	require.Len(t, binding.Subjects, 1)
	require.Len(t, secretBinding.Subjects, 1)
	binding.Subjects[0].Namespace = integrationNamespace
	secretBinding.Subjects[0].Namespace = integrationNamespace
	for _, obj := range []client.Object{role, binding, secretRole, secretBinding} {
		obj.SetLabels(map[string]string{labels.PlatformPartOf: "dashboard"})
		require.NoError(t, k8sClient.Create(ctx, obj))
		t.Cleanup(func() { deleteIgnoreNotFound(t, obj) })
	}

	user, err := testEnv.AddUser(envtest.User{
		Name:   "system:serviceaccount:" + integrationNamespace + ":" + binding.Subjects[0].Name,
		Groups: []string{"system:serviceaccounts", "system:serviceaccounts:" + integrationNamespace},
	}, nil)
	require.NoError(t, err)
	operator, err := client.New(user.Config(), client.Options{Scheme: k8sClient.Scheme()})
	require.NoError(t, err)
	require.Eventually(t, func() bool {
		return operator.Get(ctx, client.ObjectKeyFromObject(role), &rbacv1.ClusterRole{}) == nil &&
			operator.List(ctx, &corev1.SecretList{}, client.InNamespace(integrationNamespace)) == nil
	}, 5*time.Second, 100*time.Millisecond, "operator RBAC must become active")
	return operator
}
