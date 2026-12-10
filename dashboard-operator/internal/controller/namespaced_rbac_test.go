package controller_test

import (
	"context"
	"errors"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	corev1 "k8s.io/api/core/v1"
	rbacv1 "k8s.io/api/rbac/v1"
	metav1 "k8s.io/apimachinery/pkg/apis/meta/v1"
	"k8s.io/apimachinery/pkg/types"
	"sigs.k8s.io/controller-runtime/pkg/client"
	"sigs.k8s.io/controller-runtime/pkg/client/fake"
	"sigs.k8s.io/controller-runtime/pkg/client/interceptor"

	"github.com/opendatahub-io/odh-platform-utilities/pkg/cluster"
	"github.com/opendatahub-io/odh-platform-utilities/pkg/metadata/labels"

	v1alpha1 "github.com/opendatahub-io/odh-dashboard/dashboard-operator/api/v1alpha1"
	ctrlpkg "github.com/opendatahub-io/odh-dashboard/dashboard-operator/internal/controller"
)

const (
	testAppNamespace    = "redhat-ods-applications"
	testNotebooksNS     = "rhods-notebooks"
	testModelRegistryNS = "rhoai-model-registries"
	managedLabel        = "dashboard.opendatahub.io/namespaced-rbac"
)

func newReconciler(t *testing.T, platform cluster.Platform, objects ...client.Object) (*ctrlpkg.DashboardReconciler, client.Client) {
	t.Helper()
	s := testScheme(t)
	baseObjects := []client.Object{
		optedInNamespace(testNotebooksNS),
		optedInNamespace(testModelRegistryNS),
	}
	baseObjects = append(baseObjects, objects...)
	cli := fake.NewClientBuilder().WithScheme(s).WithObjects(baseObjects...).Build()
	r := &ctrlpkg.DashboardReconciler{
		Client:                         cli,
		APIReader:                      cli,
		Scheme:                         s,
		ManifestsBasePath:              t.TempDir(),
		Platform:                       platform,
		Namespace:                      testNamespace,
		ApplicationsNamespace:          testAppNamespace,
		NamespacedRBACAdmissionEnabled: true,
		NamespacedRBACWebhookEnabled:   true,
	}
	return r, cli
}

func optedInNamespace(name string) *corev1.Namespace {
	return &corev1.Namespace{ObjectMeta: metav1.ObjectMeta{
		Name: name,
		Labels: map[string]string{
			v1alpha1.NamespacedRBACOptInLabel: "true",
		},
	}}
}

func newRBACDashboard(notebooksNS, modelRegistryNS string) *v1alpha1.Dashboard {
	return &v1alpha1.Dashboard{
		ObjectMeta: metav1.ObjectMeta{
			Name: v1alpha1.DashboardInstanceName,
		},
		Spec: v1alpha1.DashboardSpec{
			NotebooksNamespace:     notebooksNS,
			ModelRegistryNamespace: modelRegistryNS,
		},
	}
}

func namespacedRBACGrantInventory(t *testing.T, dashboard *v1alpha1.Dashboard) []string {
	t.Helper()
	inventory, err := ctrlpkg.NamespacedRBACGrantInventory(dashboard)
	require.NoError(t, err)
	return inventory
}

func managedRBACLabels() client.MatchingLabels {
	return client.MatchingLabels{
		managedLabel:          "true",
		labels.PlatformPartOf: "dashboard",
	}
}

func listRoles(t *testing.T, cli client.Client) []rbacv1.Role {
	t.Helper()
	var list rbacv1.RoleList
	require.NoError(t, cli.List(context.Background(), &list, managedRBACLabels()))
	return list.Items
}

func listRoleBindings(t *testing.T, cli client.Client) []rbacv1.RoleBinding {
	t.Helper()
	var list rbacv1.RoleBindingList
	require.NoError(t, cli.List(context.Background(), &list, managedRBACLabels()))
	return list.Items
}

func roleNames(roles []rbacv1.Role) []string {
	names := make([]string, 0, len(roles))
	for _, role := range roles {
		names = append(names, role.Name)
	}
	return names
}

func roleBindingNames(bindings []rbacv1.RoleBinding) []string {
	names := make([]string, 0, len(bindings))
	for _, binding := range bindings {
		names = append(names, binding.Name)
	}
	return names
}

func getRole(t *testing.T, cli client.Client, ns, name string) *rbacv1.Role {
	t.Helper()
	role := &rbacv1.Role{}
	err := cli.Get(context.Background(), types.NamespacedName{Namespace: ns, Name: name}, role)
	require.NoError(t, err)
	return role
}

func getRoleBinding(t *testing.T, cli client.Client, ns, name string) *rbacv1.RoleBinding {
	t.Helper()
	rb := &rbacv1.RoleBinding{}
	err := cli.Get(context.Background(), types.NamespacedName{Namespace: ns, Name: name}, rb)
	require.NoError(t, err)
	return rb
}

// TestDashboardSAName verifies platform-based SA name selection.
func TestDashboardSAName(t *testing.T) {
	tests := []struct {
		platform cluster.Platform
		want     string
	}{
		{cluster.SelfManagedRhoai, "rhods-dashboard"},
		{cluster.OpenDataHub, "odh-dashboard"},
		{cluster.XKS, "odh-dashboard"},
	}
	for _, tc := range tests {
		t.Run(string(tc.platform), func(t *testing.T) {
			assert.Equal(t, tc.want, ctrlpkg.DashboardSAName(tc.platform))
		})
	}
}

// TestReconcileNamespacedRBAC_BothNamespaces verifies that Roles and RoleBindings
// are created in both target namespaces when both spec fields are set.
func TestReconcileNamespacedRBAC_BothNamespaces(t *testing.T) {
	r, cli := newReconciler(t, cluster.SelfManagedRhoai)
	dashboard := newRBACDashboard(testNotebooksNS, testModelRegistryNS)

	err := r.ReconcileNamespacedRBAC(context.Background(), dashboard)
	require.NoError(t, err)

	// Expect 2 Roles and 2 RoleBindings
	roles := listRoles(t, cli)
	assert.Len(t, roles, 2)

	rbs := listRoleBindings(t, cli)
	assert.Len(t, rbs, 2)

	// Verify notebooks Role is in the right namespace with the right rules
	notebooksRole := getRole(t, cli, testNotebooksNS, "dashboard-notebooks-role")
	assert.Equal(t, testNotebooksNS, notebooksRole.Namespace)
	assert.Len(t, notebooksRole.Rules, 3)

	// Verify notebooks RoleBinding points to rhods-dashboard SA
	notebooksRB := getRoleBinding(t, cli, testNotebooksNS, "dashboard-notebooks-rolebinding")
	require.Len(t, notebooksRB.Subjects, 1)
	assert.Equal(t, "rhods-dashboard", notebooksRB.Subjects[0].Name)
	assert.Equal(t, testAppNamespace, notebooksRB.Subjects[0].Namespace)
	assert.Equal(t, "dashboard-notebooks-role", notebooksRB.RoleRef.Name)

	// Verify model-registry Role is in the right namespace
	mrRole := getRole(t, cli, testModelRegistryNS, "dashboard-model-registry-role")
	assert.Equal(t, testModelRegistryNS, mrRole.Namespace)
	assert.Len(t, mrRole.Rules, 2)

	// Verify model-registry RoleBinding
	mrRB := getRoleBinding(t, cli, testModelRegistryNS, "dashboard-model-registry-rolebinding")
	require.Len(t, mrRB.Subjects, 1)
	assert.Equal(t, "rhods-dashboard", mrRB.Subjects[0].Name)
}

// TestReconcileNamespacedRBAC_OnlyNotebooks verifies only notebooks RBAC is created
// when ModelRegistryNamespace is empty.
func TestReconcileNamespacedRBAC_OnlyNotebooks(t *testing.T) {
	r, cli := newReconciler(t, cluster.OpenDataHub)
	dashboard := newRBACDashboard(testNotebooksNS, "")

	err := r.ReconcileNamespacedRBAC(context.Background(), dashboard)
	require.NoError(t, err)

	roles := listRoles(t, cli)
	assert.Len(t, roles, 1)
	assert.Equal(t, testNotebooksNS, roles[0].Namespace)

	rbs := listRoleBindings(t, cli)
	assert.Len(t, rbs, 1)

	// ODH platform uses odh-dashboard SA
	rb := getRoleBinding(t, cli, testNotebooksNS, "dashboard-notebooks-rolebinding")
	assert.Equal(t, "odh-dashboard", rb.Subjects[0].Name)
}

// TestReconcileNamespacedRBAC_OnlyModelRegistry verifies only model-registry RBAC
// is created when NotebooksNamespace is empty.
func TestReconcileNamespacedRBAC_OnlyModelRegistry(t *testing.T) {
	r, cli := newReconciler(t, cluster.OpenDataHub)
	dashboard := newRBACDashboard("", testModelRegistryNS)

	err := r.ReconcileNamespacedRBAC(context.Background(), dashboard)
	require.NoError(t, err)

	roles := listRoles(t, cli)
	assert.Len(t, roles, 1)
	assert.Equal(t, testModelRegistryNS, roles[0].Namespace)

	rbs := listRoleBindings(t, cli)
	assert.Len(t, rbs, 1)
}

// TestReconcileNamespacedRBAC_NoNamespaces verifies nothing is created when both
// namespace fields are empty.
func TestReconcileNamespacedRBAC_NoNamespaces(t *testing.T) {
	r, cli := newReconciler(t, cluster.OpenDataHub)
	dashboard := newRBACDashboard("", "")

	err := r.ReconcileNamespacedRBAC(context.Background(), dashboard)
	require.NoError(t, err)

	assert.Empty(t, listRoles(t, cli))
	assert.Empty(t, listRoleBindings(t, cli))
}

const consoleNS = "openshift-console"

func consoleNamespace() *corev1.Namespace {
	return &corev1.Namespace{ObjectMeta: metav1.ObjectMeta{Name: consoleNS}}
}

func TestReconcileNamespacedRBAC_ConsoleConfig(t *testing.T) {
	for _, tc := range []struct {
		platform cluster.Platform
		saName   string
	}{
		{cluster.OpenDataHub, "odh-dashboard"},
		{cluster.SelfManagedRhoai, "rhods-dashboard"},
	} {
		t.Run(string(tc.platform), func(t *testing.T) {
			r, cli := newReconciler(t, tc.platform, consoleNamespace())
			require.NoError(t, r.ReconcileNamespacedRBAC(context.Background(), newRBACDashboard("", "")))

			role := getRole(t, cli, consoleNS, "dashboard-console-config-role")
			require.Equal(t, []rbacv1.PolicyRule{{
				APIGroups:     []string{""},
				Resources:     []string{"configmaps"},
				ResourceNames: []string{"console-config"},
				Verbs:         []string{"get"},
			}}, role.Rules)

			rb := getRoleBinding(t, cli, consoleNS, "dashboard-console-config-rolebinding")
			require.Equal(t, []rbacv1.Subject{{
				Kind:      rbacv1.ServiceAccountKind,
				Name:      tc.saName,
				Namespace: testAppNamespace,
			}}, rb.Subjects)
			assert.Equal(t, "dashboard-console-config-role", rb.RoleRef.Name)
		})
	}
}

func TestReconcileNamespacedRBAC_XKSSkipsConsoleConfig(t *testing.T) {
	r, cli := newReconciler(t, cluster.XKS, consoleNamespace())
	require.NoError(t, r.ReconcileNamespacedRBAC(context.Background(), newRBACDashboard(testNotebooksNS, "")))

	assert.ElementsMatch(t, []string{"dashboard-notebooks-role"}, roleNames(listRoles(t, cli)))
	assert.ElementsMatch(t, []string{"dashboard-notebooks-rolebinding"}, roleBindingNames(listRoleBindings(t, cli)))
}

func TestReconcileNamespacedRBAC_ConsoleNameConflict(t *testing.T) {
	ctx := context.Background()
	dashboard := newRBACDashboard(testNotebooksNS, "")
	t.Run("unmanaged role", func(t *testing.T) {
		role := &rbacv1.Role{
			ObjectMeta: metav1.ObjectMeta{Namespace: consoleNS, Name: "dashboard-console-config-role"},
			Rules:      []rbacv1.PolicyRule{{APIGroups: []string{""}, Resources: []string{"services"}, Verbs: []string{"get"}}},
		}
		r, cli := newReconciler(t, cluster.OpenDataHub, consoleNamespace(), role)
		require.ErrorContains(t, r.ReconcileNamespacedRBAC(ctx, dashboard.DeepCopy()), "Role openshift-console/dashboard-console-config-role is not managed")
		got := getRole(t, cli, role.Namespace, role.Name)
		assert.Equal(t, role.Rules, got.Rules)
		assert.Empty(t, got.Labels)
		getRoleBinding(t, cli, testNotebooksNS, "dashboard-notebooks-rolebinding")
	})
	t.Run("unmanaged binding", func(t *testing.T) {
		binding := &rbacv1.RoleBinding{
			ObjectMeta: metav1.ObjectMeta{Namespace: consoleNS, Name: "dashboard-console-config-rolebinding"},
			RoleRef:    rbacv1.RoleRef{APIGroup: rbacv1.GroupName, Kind: "Role", Name: "dashboard-console-config-role"},
			Subjects:   []rbacv1.Subject{{Kind: rbacv1.UserKind, Name: "existing-user"}},
		}
		r, cli := newReconciler(t, cluster.OpenDataHub, consoleNamespace(), binding)
		require.ErrorContains(t, r.ReconcileNamespacedRBAC(ctx, dashboard.DeepCopy()), "RoleBinding openshift-console/dashboard-console-config-rolebinding is not managed")
		got := getRoleBinding(t, cli, binding.Namespace, binding.Name)
		assert.Equal(t, binding.Subjects, got.Subjects)
		assert.Empty(t, got.Labels)
		getRoleBinding(t, cli, testNotebooksNS, "dashboard-notebooks-rolebinding")
		assert.ElementsMatch(t, []string{"dashboard-notebooks-role"}, roleNames(listRoles(t, cli)))
	})
}

func TestReconcileNamespacedRBAC_ConsoleUnavailable(t *testing.T) {
	ctx := context.Background()
	t.Run("missing namespace", func(t *testing.T) {
		r, cli := newReconciler(t, cluster.OpenDataHub)
		require.NoError(t, r.ReconcileNamespacedRBAC(ctx, newRBACDashboard(testNotebooksNS, testModelRegistryNS)))
		assert.Len(t, listRoles(t, cli), 2)
		getRole(t, cli, testNotebooksNS, "dashboard-notebooks-role")
		getRole(t, cli, testModelRegistryNS, "dashboard-model-registry-role")
	})
	t.Run("binding creation failure", func(t *testing.T) {
		r, cli := newReconciler(t, cluster.OpenDataHub, consoleNamespace())
		watchClient, ok := cli.(client.WithWatch)
		require.True(t, ok)
		r.Client = interceptor.NewClient(watchClient, interceptor.Funcs{
			Create: func(ctx context.Context, delegate client.WithWatch, obj client.Object, opts ...client.CreateOption) error {
				if obj.GetName() == "dashboard-console-config-rolebinding" {
					return assert.AnError
				}
				return delegate.Create(ctx, obj, opts...)
			},
		})
		require.ErrorIs(t, r.ReconcileNamespacedRBAC(ctx, newRBACDashboard(testNotebooksNS, testModelRegistryNS)), assert.AnError)
		getRoleBinding(t, cli, testNotebooksNS, "dashboard-notebooks-rolebinding")
		getRoleBinding(t, cli, testModelRegistryNS, "dashboard-model-registry-rolebinding")
	})
}

func TestReconcileNamespacedRBAC_MigratesInventoryOnlyOnce(t *testing.T) {
	r, cli := newReconciler(t, cluster.OpenDataHub)
	watchClient, ok := cli.(client.WithWatch)
	require.True(t, ok)
	roleLists := 0
	bindingLists := 0
	r.APIReader = interceptor.NewClient(watchClient, interceptor.Funcs{
		List: func(ctx context.Context, delegate client.WithWatch, list client.ObjectList, opts ...client.ListOption) error {
			switch list.(type) {
			case *rbacv1.RoleList:
				roleLists++
			case *rbacv1.RoleBindingList:
				bindingLists++
			}
			return delegate.List(ctx, list, opts...)
		},
	})
	dashboard := newRBACDashboard(testNotebooksNS, "")

	require.NoError(t, r.ReconcileNamespacedRBAC(context.Background(), dashboard))
	require.NoError(t, r.ReconcileNamespacedRBAC(context.Background(), dashboard))
	assert.Equal(t, 1, roleLists, "only the first reconcile performs the migration Role list")
	assert.Equal(t, 1, bindingLists, "healthy steady-state reconciliation performs no RoleBinding lists")
}

func TestReconcileNamespacedRBAC_DoesNotAdoptReservedNamesWithoutOwnershipLabels(t *testing.T) {
	foreignRole := &rbacv1.Role{ObjectMeta: metav1.ObjectMeta{Name: "dashboard-notebooks-role", Namespace: testNotebooksNS}}
	foreignBinding := &rbacv1.RoleBinding{
		ObjectMeta: metav1.ObjectMeta{Name: "dashboard-notebooks-rolebinding", Namespace: testNotebooksNS},
		RoleRef:    rbacv1.RoleRef{APIGroup: rbacv1.GroupName, Kind: "Role", Name: foreignRole.Name},
	}
	r, cli := newReconciler(t, cluster.OpenDataHub, foreignRole, foreignBinding)

	require.NoError(t, r.ReconcileNamespacedRBAC(context.Background(), newRBACDashboard("", "")))
	require.NoError(t, cli.Get(context.Background(), client.ObjectKeyFromObject(foreignRole), &rbacv1.Role{}))
	require.NoError(t, cli.Get(context.Background(), client.ObjectKeyFromObject(foreignBinding), &rbacv1.RoleBinding{}))
}

func TestReconcileNamespacedRBAC_DoesNotAdoptUnownedCurrentTarget(t *testing.T) {
	legacyRole := &rbacv1.Role{
		ObjectMeta: metav1.ObjectMeta{Name: "dashboard-notebooks-role", Namespace: testNotebooksNS},
		Rules:      []rbacv1.PolicyRule{{APIGroups: []string{""}, Resources: []string{"secrets"}, Verbs: []string{"get"}}},
	}
	replacement := &rbacv1.RoleBinding{
		ObjectMeta: metav1.ObjectMeta{Name: "replacement-dashboard-access", Namespace: testNotebooksNS},
		RoleRef:    rbacv1.RoleRef{APIGroup: rbacv1.GroupName, Kind: "Role", Name: legacyRole.Name},
		Subjects:   []rbacv1.Subject{{Kind: rbacv1.GroupKind, APIGroup: rbacv1.GroupName, Name: "legacy-dashboard-users"}},
	}
	r, cli := newReconciler(t, cluster.OpenDataHub, legacyRole, replacement)
	namespace := &corev1.Namespace{}
	require.NoError(t, cli.Get(context.Background(), types.NamespacedName{Name: testNotebooksNS}, namespace))
	delete(namespace.Labels, v1alpha1.NamespacedRBACOptInLabel)
	require.NoError(t, cli.Update(context.Background(), namespace))
	dashboard := newRBACDashboard(testNotebooksNS, "")

	err := r.ReconcileNamespacedRBAC(context.Background(), dashboard)
	require.ErrorContains(t, err, v1alpha1.NamespacedRBACOptInLabel+"=true")
	require.NoError(t, cli.Get(context.Background(), client.ObjectKeyFromObject(legacyRole), &rbacv1.Role{}))
	require.NoError(t, cli.Get(context.Background(), client.ObjectKeyFromObject(replacement), &rbacv1.RoleBinding{}))
	assert.Empty(t, namespacedRBACGrantInventory(t, dashboard))
}

func TestReconcileNamespacedRBAC_InventoryPersistenceFailurePreventsGrant(t *testing.T) {
	dashboard := newRBACDashboard(testNotebooksNS, "")
	dashboard.UID = types.UID("dashboard-uid")
	dashboard.Annotations = map[string]string{v1alpha1.NamespacedRBACConsentEnforcedAnnotation: "true"}
	r, cli := newReconciler(t, cluster.OpenDataHub, dashboard)
	patchErr := errors.New("injected Dashboard patch failure")
	watchClient, ok := cli.(client.WithWatch)
	require.True(t, ok)
	r.Client = interceptor.NewClient(watchClient, interceptor.Funcs{
		Patch: func(ctx context.Context, delegate client.WithWatch, obj client.Object, patch client.Patch, opts ...client.PatchOption) error {
			if _, isDashboard := obj.(*v1alpha1.Dashboard); isDashboard {
				return patchErr
			}
			return delegate.Patch(ctx, obj, patch, opts...)
		},
	})

	err := r.ReconcileNamespacedRBAC(context.Background(), dashboard)
	require.ErrorIs(t, err, patchErr)
	assert.Empty(t, listRoles(t, cli))
	assert.Empty(t, listRoleBindings(t, cli))
	assert.NotContains(t, dashboard.Annotations, "dashboard.opendatahub.io/namespaced-rbac-grants")
}

func TestReconcileNamespacedRBAC_StateReadFailureDoesNotTriggerMigration(t *testing.T) {
	dashboard := newRBACDashboard(testNotebooksNS, "")
	r, cli := newReconciler(t, cluster.OpenDataHub, dashboard)
	watchClient, ok := cli.(client.WithWatch)
	require.True(t, ok)
	stateErr := errors.New("state ConfigMap read timed out")
	r.APIReader = interceptor.NewClient(watchClient, interceptor.Funcs{
		Get: func(ctx context.Context, delegate client.WithWatch, key client.ObjectKey, obj client.Object, opts ...client.GetOption) error {
			if _, isConfigMap := obj.(*corev1.ConfigMap); isConfigMap {
				return stateErr
			}
			return delegate.Get(ctx, key, obj, opts...)
		},
	})

	err := r.ReconcileNamespacedRBAC(context.Background(), dashboard)
	require.ErrorIs(t, err, stateErr)
	assert.Empty(t, listRoles(t, cli))
	assert.Empty(t, listRoleBindings(t, cli))
}

func TestReconcileNamespacedRBAC_EnforcementDisabledPreservesLegacyGrant(t *testing.T) {
	unlabelled := &corev1.Namespace{ObjectMeta: metav1.ObjectMeta{Name: "legacy-notebooks"}}
	r, cli := newReconciler(t, cluster.SelfManagedRhoai, unlabelled)
	r.NamespacedRBACAdmissionEnabled = false
	err := r.ReconcileNamespacedRBAC(context.Background(), newRBACDashboard(unlabelled.Name, ""))
	require.NoError(t, err)
	assert.Len(t, listRoles(t, cli), 1)
	assert.Len(t, listRoleBindings(t, cli), 1)
}

func TestReconcileNamespacedRBAC_EnforcementCannotBeDowngradedAfterEnablement(t *testing.T) {
	r, cli := newReconciler(t, cluster.OpenDataHub)
	dashboard := newRBACDashboard(testNotebooksNS, "")
	require.NoError(t, r.ReconcileNamespacedRBAC(context.Background(), dashboard))
	assert.Equal(t, "true", dashboard.Annotations[v1alpha1.NamespacedRBACConsentEnforcedAnnotation])

	// Simulate an image/chart rollback that accidentally drops the flag after
	// the cluster has already entered enforced mode.
	r.NamespacedRBACAdmissionEnabled = false
	namespace := &corev1.Namespace{}
	require.NoError(t, cli.Get(context.Background(), types.NamespacedName{Name: testNotebooksNS}, namespace))
	delete(namespace.Labels, v1alpha1.NamespacedRBACOptInLabel)
	require.NoError(t, cli.Update(context.Background(), namespace))

	err := r.ReconcileNamespacedRBAC(context.Background(), dashboard)
	require.ErrorContains(t, err, v1alpha1.NamespacedRBACOptInLabel+"=true")
	assert.Empty(t, listRoles(t, cli))
	assert.Empty(t, listRoleBindings(t, cli))
}

func TestReconcileNamespacedRBAC_EnforcementSurvivesDashboardReplacement(t *testing.T) {
	r, cli := newReconciler(t, cluster.OpenDataHub)
	dashboard := newRBACDashboard(testNotebooksNS, "")
	require.NoError(t, r.ReconcileNamespacedRBAC(context.Background(), dashboard))

	state := &corev1.ConfigMap{}
	require.NoError(t, cli.Get(context.Background(), client.ObjectKey{
		Namespace: testNamespace,
		Name:      v1alpha1.NamespacedRBACStateConfigMapName,
	}, state))
	assert.Equal(t, "true", state.Data[v1alpha1.NamespacedRBACConsentEnforcedKey])
	assert.JSONEq(t, `["`+testNotebooksNS+`/notebooks"]`, state.Data[v1alpha1.NamespacedRBACGrantInventoryKey])
	role := getRole(t, cli, testNotebooksNS, "dashboard-notebooks-role")
	role.Labels = nil
	require.NoError(t, cli.Update(context.Background(), role))
	binding := getRoleBinding(t, cli, testNotebooksNS, "dashboard-notebooks-rolebinding")
	binding.Labels = nil
	require.NoError(t, cli.Update(context.Background(), binding))

	// Model deletion after finalizer cleanup followed by recreation without any
	// controller annotations and with the deployment flag accidentally removed.
	r.NamespacedRBACAdmissionEnabled = false
	replacement := newRBACDashboard(testNotebooksNS, "")
	namespace := &corev1.Namespace{}
	require.NoError(t, cli.Get(context.Background(), client.ObjectKey{Name: testNotebooksNS}, namespace))
	delete(namespace.Labels, v1alpha1.NamespacedRBACOptInLabel)
	require.NoError(t, cli.Update(context.Background(), namespace))

	err := r.ReconcileNamespacedRBAC(context.Background(), replacement)
	require.ErrorContains(t, err, v1alpha1.NamespacedRBACOptInLabel+"=true")
	assert.Equal(t, "true", replacement.Annotations[v1alpha1.NamespacedRBACConsentEnforcedAnnotation])
	assert.Empty(t, listRoles(t, cli))
	assert.Empty(t, listRoleBindings(t, cli))
}

func TestReconcileNamespacedRBAC_DisabledWebhookAfterEnablementFailsClosed(t *testing.T) {
	r, cli := newReconciler(t, cluster.OpenDataHub)
	dashboard := newRBACDashboard(testNotebooksNS, "")
	require.NoError(t, r.ReconcileNamespacedRBAC(context.Background(), dashboard))
	require.Len(t, listRoles(t, cli), 1)

	r.NamespacedRBACAdmissionEnabled = false
	r.NamespacedRBACWebhookEnabled = false
	replacement := newRBACDashboard(testNotebooksNS, "")
	err := r.ReconcileNamespacedRBAC(context.Background(), replacement)
	require.ErrorContains(t, err, "validating webhook is disabled")
	assert.Empty(t, listRoles(t, cli), "grants must be revoked when admission protection disappears")
	assert.Empty(t, listRoleBindings(t, cli))
}

func TestReconcileNamespacedRBAC_RejectsUnlabelledNamespace(t *testing.T) {
	unlabelled := &corev1.Namespace{ObjectMeta: metav1.ObjectMeta{Name: "arbitrary-namespace"}}
	r, cli := newReconciler(t, cluster.OpenDataHub, unlabelled)

	err := r.ReconcileNamespacedRBAC(context.Background(), newRBACDashboard(unlabelled.Name, ""))
	require.ErrorContains(t, err, "dashboard.opendatahub.io/allow-namespaced-rbac=true")
	assert.Empty(t, listRoles(t, cli))
	assert.Empty(t, listRoleBindings(t, cli))
}

func TestReconcileNamespacedRBAC_RejectsMissingNamespace(t *testing.T) {
	r, cli := newReconciler(t, cluster.OpenDataHub)

	err := r.ReconcileNamespacedRBAC(context.Background(), newRBACDashboard("missing-namespace", ""))
	require.ErrorContains(t, err, "getting target namespace")
	assert.Empty(t, listRoles(t, cli))
	assert.Empty(t, listRoleBindings(t, cli))
}

func TestReconcileNamespacedRBAC_MixedValidationAppliesOnlyOptedInTarget(t *testing.T) {
	unlabelled := &corev1.Namespace{ObjectMeta: metav1.ObjectMeta{Name: "arbitrary-registry"}}
	r, cli := newReconciler(t, cluster.OpenDataHub, unlabelled)

	err := r.ReconcileNamespacedRBAC(context.Background(), newRBACDashboard(testNotebooksNS, unlabelled.Name))
	require.ErrorContains(t, err, "model-registry namespace RBAC")

	roles := listRoles(t, cli)
	require.Len(t, roles, 1)
	assert.Equal(t, testNotebooksNS, roles[0].Namespace)
	bindings := listRoleBindings(t, cli)
	require.Len(t, bindings, 1)
	assert.Equal(t, testNotebooksNS, bindings[0].Namespace)
}

func TestReconcileNamespacedRBAC_RemovingOptInRevokesExistingGrant(t *testing.T) {
	r, cli := newReconciler(t, cluster.OpenDataHub)
	dashboard := newRBACDashboard(testNotebooksNS, "")
	require.NoError(t, r.ReconcileNamespacedRBAC(context.Background(), dashboard))
	require.Len(t, listRoles(t, cli), 1)

	namespace := &corev1.Namespace{}
	require.NoError(t, cli.Get(context.Background(), types.NamespacedName{Name: testNotebooksNS}, namespace))
	delete(namespace.Labels, v1alpha1.NamespacedRBACOptInLabel)
	require.NoError(t, cli.Update(context.Background(), namespace))

	err := r.ReconcileNamespacedRBAC(context.Background(), dashboard)
	require.ErrorContains(t, err, "dashboard.opendatahub.io/allow-namespaced-rbac=true")
	assert.Empty(t, listRoles(t, cli))
	assert.Empty(t, listRoleBindings(t, cli))
}

func TestReconcileNamespacedRBAC_RevocationReachesWriteFreeSteadyState(t *testing.T) {
	dashboard := newRBACDashboard(testNotebooksNS, "")
	dashboard.UID = types.UID("persisted-dashboard")
	r, cli := newReconciler(t, cluster.OpenDataHub, dashboard)
	require.NoError(t, r.ReconcileNamespacedRBAC(context.Background(), dashboard))

	namespace := &corev1.Namespace{}
	require.NoError(t, cli.Get(context.Background(), client.ObjectKey{Name: testNotebooksNS}, namespace))
	delete(namespace.Labels, v1alpha1.NamespacedRBACOptInLabel)
	require.NoError(t, cli.Update(context.Background(), namespace))
	require.ErrorContains(t, r.ReconcileNamespacedRBAC(context.Background(), dashboard), v1alpha1.NamespacedRBACOptInLabel+"=true")

	watchClient, ok := cli.(client.WithWatch)
	require.True(t, ok)
	dashboardPatches := 0
	r.Client = interceptor.NewClient(watchClient, interceptor.Funcs{
		Patch: func(ctx context.Context, delegate client.WithWatch, obj client.Object, patch client.Patch, opts ...client.PatchOption) error {
			if _, isDashboard := obj.(*v1alpha1.Dashboard); isDashboard {
				dashboardPatches++
			}
			return delegate.Patch(ctx, obj, patch, opts...)
		},
	})

	require.ErrorContains(t, r.ReconcileNamespacedRBAC(context.Background(), dashboard), v1alpha1.NamespacedRBACOptInLabel+"=true")
	assert.Zero(t, dashboardPatches, "a cleaned unconsented target must not be re-added to inventory")
	assert.Empty(t, namespacedRBACGrantInventory(t, dashboard))
}

func TestReconcileNamespacedRBAC_RepairsCorruptInventoryBeforeRevocation(t *testing.T) {
	for _, corrupt := range []string{"not-json", "[]"} {
		t.Run(corrupt, func(t *testing.T) {
			dashboard := newRBACDashboard(testNotebooksNS, "")
			dashboard.UID = types.UID("persisted-dashboard")
			r, cli := newReconciler(t, cluster.OpenDataHub, dashboard)
			require.NoError(t, r.ReconcileNamespacedRBAC(context.Background(), dashboard))
			dashboard.Annotations[v1alpha1.NamespacedRBACInventoryAnnotation] = corrupt
			require.NoError(t, cli.Update(context.Background(), dashboard))

			namespace := &corev1.Namespace{}
			require.NoError(t, cli.Get(context.Background(), types.NamespacedName{Name: testNotebooksNS}, namespace))
			delete(namespace.Labels, v1alpha1.NamespacedRBACOptInLabel)
			require.NoError(t, cli.Update(context.Background(), namespace))

			err := r.ReconcileNamespacedRBAC(context.Background(), dashboard)
			require.ErrorContains(t, err, v1alpha1.NamespacedRBACOptInLabel+"=true")
			assert.Empty(t, listRoles(t, cli))
			assert.Empty(t, listRoleBindings(t, cli))
			assert.Empty(t, namespacedRBACGrantInventory(t, dashboard))
		})
	}
}

func TestReconcileNamespacedRBAC_RemovingOptInRevokesGrantAfterLabelsAreStripped(t *testing.T) {
	r, cli := newReconciler(t, cluster.OpenDataHub)
	dashboard := newRBACDashboard(testNotebooksNS, "")
	require.NoError(t, r.ReconcileNamespacedRBAC(context.Background(), dashboard))

	role := getRole(t, cli, testNotebooksNS, "dashboard-notebooks-role")
	role.Labels = nil
	require.NoError(t, cli.Update(context.Background(), role))
	binding := getRoleBinding(t, cli, testNotebooksNS, "dashboard-notebooks-rolebinding")
	binding.Labels = nil
	require.NoError(t, cli.Update(context.Background(), binding))

	namespace := &corev1.Namespace{}
	require.NoError(t, cli.Get(context.Background(), types.NamespacedName{Name: testNotebooksNS}, namespace))
	delete(namespace.Labels, v1alpha1.NamespacedRBACOptInLabel)
	require.NoError(t, cli.Update(context.Background(), namespace))

	err := r.ReconcileNamespacedRBAC(context.Background(), dashboard)
	require.ErrorContains(t, err, v1alpha1.NamespacedRBACOptInLabel+"=true")
	assert.True(t, k8sNotFound(t, cli, context.Background(), &rbacv1.Role{}, testNotebooksNS, role.Name))
	assert.True(t, k8sNotFound(t, cli, context.Background(), &rbacv1.RoleBinding{}, testNotebooksNS, binding.Name))
}

func TestReconcileNamespacedRBAC_RemovingOptInRevokesEquivalentUserSubject(t *testing.T) {
	r, cli := newReconciler(t, cluster.OpenDataHub)
	dashboard := newRBACDashboard(testNotebooksNS, "")
	require.NoError(t, r.ReconcileNamespacedRBAC(context.Background(), dashboard))

	role := getRole(t, cli, testNotebooksNS, "dashboard-notebooks-role")
	role.Labels = nil
	require.NoError(t, cli.Update(context.Background(), role))
	binding := getRoleBinding(t, cli, testNotebooksNS, "dashboard-notebooks-rolebinding")
	binding.Labels = nil
	binding.Subjects = []rbacv1.Subject{{
		Kind:     rbacv1.UserKind,
		APIGroup: rbacv1.GroupName,
		Name:     "system:serviceaccount:" + testAppNamespace + ":odh-dashboard",
	}}
	require.NoError(t, cli.Update(context.Background(), binding))

	namespace := &corev1.Namespace{}
	require.NoError(t, cli.Get(context.Background(), types.NamespacedName{Name: testNotebooksNS}, namespace))
	delete(namespace.Labels, v1alpha1.NamespacedRBACOptInLabel)
	require.NoError(t, cli.Update(context.Background(), namespace))

	err := r.ReconcileNamespacedRBAC(context.Background(), dashboard)
	require.ErrorContains(t, err, v1alpha1.NamespacedRBACOptInLabel+"=true")
	assert.True(t, k8sNotFound(t, cli, context.Background(), &rbacv1.Role{}, testNotebooksNS, role.Name))
	assert.True(t, k8sNotFound(t, cli, context.Background(), &rbacv1.RoleBinding{}, testNotebooksNS, binding.Name))
}

func TestReconcileNamespacedRBAC_RemovingOptInRevokesReplacementBinding(t *testing.T) {
	r, cli := newReconciler(t, cluster.OpenDataHub)
	dashboard := newRBACDashboard(testNotebooksNS, "")
	require.NoError(t, r.ReconcileNamespacedRBAC(context.Background(), dashboard))
	require.Equal(t, []string{testNotebooksNS + "/notebooks"}, namespacedRBACGrantInventory(t, dashboard))

	role := getRole(t, cli, testNotebooksNS, "dashboard-notebooks-role")
	role.Labels = nil
	require.NoError(t, cli.Update(context.Background(), role))
	original := getRoleBinding(t, cli, testNotebooksNS, "dashboard-notebooks-rolebinding")
	require.NoError(t, cli.Delete(context.Background(), original))
	replacement := &rbacv1.RoleBinding{
		ObjectMeta: metav1.ObjectMeta{Name: "replacement-dashboard-access", Namespace: testNotebooksNS},
		RoleRef:    rbacv1.RoleRef{APIGroup: rbacv1.GroupName, Kind: "Role", Name: role.Name},
		Subjects: []rbacv1.Subject{{
			Kind:      rbacv1.ServiceAccountKind,
			Name:      "odh-dashboard",
			Namespace: testAppNamespace,
		}},
	}
	require.NoError(t, cli.Create(context.Background(), replacement))

	namespace := &corev1.Namespace{}
	require.NoError(t, cli.Get(context.Background(), types.NamespacedName{Name: testNotebooksNS}, namespace))
	delete(namespace.Labels, v1alpha1.NamespacedRBACOptInLabel)
	require.NoError(t, cli.Update(context.Background(), namespace))

	err := r.ReconcileNamespacedRBAC(context.Background(), dashboard)
	require.ErrorContains(t, err, v1alpha1.NamespacedRBACOptInLabel+"=true")
	assert.True(t, k8sNotFound(t, cli, context.Background(), &rbacv1.Role{}, testNotebooksNS, role.Name))
	assert.True(t, k8sNotFound(t, cli, context.Background(), &rbacv1.RoleBinding{}, testNotebooksNS, replacement.Name))
	assert.Empty(t, namespacedRBACGrantInventory(t, dashboard))
}

func TestReconcileNamespacedRBAC_FinalizedRoleIsNeutralizedBeforeDeletion(t *testing.T) {
	r, cli := newReconciler(t, cluster.OpenDataHub)
	dashboard := newRBACDashboard(testNotebooksNS, "")
	require.NoError(t, r.ReconcileNamespacedRBAC(context.Background(), dashboard))

	role := getRole(t, cli, testNotebooksNS, "dashboard-notebooks-role")
	role.Finalizers = []string{"test.dashboard.opendatahub.io/hold"}
	require.NoError(t, cli.Update(context.Background(), role))
	namespace := &corev1.Namespace{}
	require.NoError(t, cli.Get(context.Background(), types.NamespacedName{Name: testNotebooksNS}, namespace))
	delete(namespace.Labels, v1alpha1.NamespacedRBACOptInLabel)
	require.NoError(t, cli.Update(context.Background(), namespace))

	err := r.ReconcileNamespacedRBAC(context.Background(), dashboard)
	require.ErrorContains(t, err, "waiting for stale Role")
	pending := getRole(t, cli, testNotebooksNS, role.Name)
	assert.Empty(t, pending.Rules, "a terminating Role must be ineffective while its finalizer blocks deletion")
	assert.NotNil(t, pending.DeletionTimestamp)
	assert.True(t, k8sNotFound(t, cli, context.Background(), &rbacv1.RoleBinding{}, testNotebooksNS, "dashboard-notebooks-rolebinding"))
	require.Equal(t, []string{testNotebooksNS + "/notebooks"}, namespacedRBACGrantInventory(t, dashboard))

	pending.Finalizers = nil
	require.NoError(t, cli.Update(context.Background(), pending))
	err = r.ReconcileNamespacedRBAC(context.Background(), dashboard)
	require.ErrorContains(t, err, v1alpha1.NamespacedRBACOptInLabel+"=true")
	assert.True(t, k8sNotFound(t, cli, context.Background(), &rbacv1.Role{}, testNotebooksNS, role.Name))
	assert.Empty(t, namespacedRBACGrantInventory(t, dashboard))
}

func TestReconcileNamespacedRBAC_FinalizedRoleBindingRetainsInventoryAndRetries(t *testing.T) {
	r, cli := newReconciler(t, cluster.OpenDataHub)
	dashboard := newRBACDashboard(testNotebooksNS, "")
	require.NoError(t, r.ReconcileNamespacedRBAC(context.Background(), dashboard))

	binding := getRoleBinding(t, cli, testNotebooksNS, "dashboard-notebooks-rolebinding")
	binding.Finalizers = []string{"test.dashboard.opendatahub.io/hold"}
	require.NoError(t, cli.Update(context.Background(), binding))
	namespace := &corev1.Namespace{}
	require.NoError(t, cli.Get(context.Background(), types.NamespacedName{Name: testNotebooksNS}, namespace))
	delete(namespace.Labels, v1alpha1.NamespacedRBACOptInLabel)
	require.NoError(t, cli.Update(context.Background(), namespace))

	err := r.ReconcileNamespacedRBAC(context.Background(), dashboard)
	require.ErrorContains(t, err, "waiting for stale RoleBindings")
	assert.True(t, k8sNotFound(t, cli, context.Background(), &rbacv1.Role{}, testNotebooksNS, "dashboard-notebooks-role"))
	pending := getRoleBinding(t, cli, testNotebooksNS, binding.Name)
	assert.NotNil(t, pending.DeletionTimestamp)
	require.Equal(t, []string{testNotebooksNS + "/notebooks"}, namespacedRBACGrantInventory(t, dashboard))

	pending.Finalizers = nil
	require.NoError(t, cli.Update(context.Background(), pending))
	err = r.ReconcileNamespacedRBAC(context.Background(), dashboard)
	require.ErrorContains(t, err, v1alpha1.NamespacedRBACOptInLabel+"=true")
	assert.True(t, k8sNotFound(t, cli, context.Background(), &rbacv1.RoleBinding{}, testNotebooksNS, binding.Name))
	assert.Empty(t, namespacedRBACGrantInventory(t, dashboard))
}

func TestReconcileNamespacedRBAC_RoleBindingListFailurePreservesBindingForRetry(t *testing.T) {
	r, cli := newReconciler(t, cluster.OpenDataHub)
	dashboard := newRBACDashboard(testNotebooksNS, "")
	require.NoError(t, r.ReconcileNamespacedRBAC(context.Background(), dashboard))

	role := getRole(t, cli, testNotebooksNS, "dashboard-notebooks-role")
	role.Labels = nil
	require.NoError(t, cli.Update(context.Background(), role))
	binding := getRoleBinding(t, cli, testNotebooksNS, "dashboard-notebooks-rolebinding")
	binding.Labels = nil
	require.NoError(t, cli.Update(context.Background(), binding))

	namespace := &corev1.Namespace{}
	require.NoError(t, cli.Get(context.Background(), types.NamespacedName{Name: testNotebooksNS}, namespace))
	delete(namespace.Labels, v1alpha1.NamespacedRBACOptInLabel)
	require.NoError(t, cli.Update(context.Background(), namespace))

	listErr := errors.New("injected RoleBinding list failure")
	watchClient, ok := cli.(client.WithWatch)
	require.True(t, ok)
	r.APIReader = interceptor.NewClient(watchClient, interceptor.Funcs{
		List: func(ctx context.Context, delegate client.WithWatch, list client.ObjectList, opts ...client.ListOption) error {
			if _, isRoleBindingList := list.(*rbacv1.RoleBindingList); isRoleBindingList {
				return listErr
			}
			return delegate.List(ctx, list, opts...)
		},
	})

	err := r.ReconcileNamespacedRBAC(context.Background(), dashboard)
	require.ErrorIs(t, err, listErr)
	assert.True(t, k8sNotFound(t, cli, context.Background(), &rbacv1.Role{}, testNotebooksNS, role.Name))
	require.NoError(t, cli.Get(context.Background(), client.ObjectKeyFromObject(binding), &rbacv1.RoleBinding{}),
		"the inventory keeps the binding discoverable for the next retry")

	r.APIReader = cli
	err = r.ReconcileNamespacedRBAC(context.Background(), dashboard)
	require.ErrorContains(t, err, v1alpha1.NamespacedRBACOptInLabel+"=true")
	assert.True(t, k8sNotFound(t, cli, context.Background(), &rbacv1.Role{}, testNotebooksNS, role.Name))
	assert.True(t, k8sNotFound(t, cli, context.Background(), &rbacv1.RoleBinding{}, testNotebooksNS, binding.Name))
}

func TestReconcileNamespacedRBAC_NamespaceLookupFailurePreservesExistingGrant(t *testing.T) {
	r, cli := newReconciler(t, cluster.OpenDataHub)
	dashboard := newRBACDashboard(testNotebooksNS, "")
	require.NoError(t, r.ReconcileNamespacedRBAC(context.Background(), dashboard))

	lookupErr := errors.New("injected namespace lookup failure")
	watchClient, ok := cli.(client.WithWatch)
	require.True(t, ok)
	r.APIReader = interceptor.NewClient(watchClient, interceptor.Funcs{
		Get: func(ctx context.Context, delegate client.WithWatch, key client.ObjectKey, obj client.Object, opts ...client.GetOption) error {
			if _, isNamespace := obj.(*corev1.Namespace); isNamespace && key.Name == testNotebooksNS {
				return lookupErr
			}
			return delegate.Get(ctx, key, obj, opts...)
		},
	})

	err := r.ReconcileNamespacedRBAC(context.Background(), dashboard)
	require.ErrorIs(t, err, lookupErr)
	assert.Len(t, listRoles(t, cli), 1)
	assert.Len(t, listRoleBindings(t, cli), 1)
}

func TestReconcileNamespacedRBAC_ApplyFailureDoesNotSkipStaleGrantGC(t *testing.T) {
	const newTarget = "new-notebooks-target"
	r, cli := newReconciler(t, cluster.OpenDataHub, optedInNamespace(newTarget))
	dashboard := newRBACDashboard(testNotebooksNS, testModelRegistryNS)
	require.NoError(t, r.ReconcileNamespacedRBAC(context.Background(), dashboard))
	require.Len(t, listRoles(t, cli), 2)

	applyErr := errors.New("injected Role create failure")
	watchClient, ok := cli.(client.WithWatch)
	require.True(t, ok)
	r.Client = interceptor.NewClient(watchClient, interceptor.Funcs{
		Create: func(ctx context.Context, delegate client.WithWatch, obj client.Object, opts ...client.CreateOption) error {
			if role, isRole := obj.(*rbacv1.Role); isRole && role.Namespace == newTarget {
				return applyErr
			}
			return delegate.Create(ctx, obj, opts...)
		},
	})
	dashboard.Spec.NotebooksNamespace = newTarget
	dashboard.Spec.ModelRegistryNamespace = ""

	err := r.ReconcileNamespacedRBAC(context.Background(), dashboard)
	require.ErrorIs(t, err, applyErr)
	assert.Empty(t, listRoles(t, cli))
	assert.Empty(t, listRoleBindings(t, cli))
}

func TestReconcileNamespacedRBAC_ApplyFailureKeepsValidatedGrant(t *testing.T) {
	r, cli := newReconciler(t, cluster.OpenDataHub)
	dashboard := newRBACDashboard(testNotebooksNS, testModelRegistryNS)
	require.NoError(t, r.ReconcileNamespacedRBAC(context.Background(), dashboard))

	role := getRole(t, cli, testNotebooksNS, "dashboard-notebooks-role")
	role.Rules = []rbacv1.PolicyRule{{APIGroups: []string{""}, Resources: []string{"pods"}, Verbs: []string{"get"}}}
	require.NoError(t, cli.Update(context.Background(), role))

	applyErr := errors.New("injected Role update failure")
	watchClient, ok := cli.(client.WithWatch)
	require.True(t, ok)
	r.Client = interceptor.NewClient(watchClient, interceptor.Funcs{
		Update: func(ctx context.Context, delegate client.WithWatch, obj client.Object, opts ...client.UpdateOption) error {
			if updatedRole, isRole := obj.(*rbacv1.Role); isRole && updatedRole.Namespace == testNotebooksNS {
				return applyErr
			}
			return delegate.Update(ctx, obj, opts...)
		},
	})
	dashboard.Spec.ModelRegistryNamespace = ""

	err := r.ReconcileNamespacedRBAC(context.Background(), dashboard)
	require.ErrorIs(t, err, applyErr)
	roles := listRoles(t, cli)
	require.Len(t, roles, 1)
	assert.Equal(t, testNotebooksNS, roles[0].Namespace, "a validated target remains desired during a transient apply failure")
	bindings := listRoleBindings(t, cli)
	require.Len(t, bindings, 1)
	assert.Equal(t, testNotebooksNS, bindings[0].Namespace)
}

// TestReconcileNamespacedRBAC_Idempotent verifies that reconciling twice produces
// the same result (no duplicate resources, update path works).
func TestReconcileNamespacedRBAC_Idempotent(t *testing.T) {
	r, cli := newReconciler(t, cluster.SelfManagedRhoai)
	dashboard := newRBACDashboard(testNotebooksNS, testModelRegistryNS)

	require.NoError(t, r.ReconcileNamespacedRBAC(context.Background(), dashboard))
	require.NoError(t, r.ReconcileNamespacedRBAC(context.Background(), dashboard))

	// Should still be exactly 2 of each
	assert.Len(t, listRoles(t, cli), 2)
	assert.Len(t, listRoleBindings(t, cli), 2)
}

// TestReconcileNamespacedRBAC_UpdateExistingRole verifies that reconcile updates
// an existing Role rather than failing on conflict.
func TestReconcileNamespacedRBAC_UpdateExistingRole(t *testing.T) {
	// Pre-create a Role with different rules
	existingRole := &rbacv1.Role{
		ObjectMeta: metav1.ObjectMeta{
			Name:      "dashboard-notebooks-role",
			Namespace: testNotebooksNS,
			Labels: map[string]string{
				managedLabel:          "true",
				labels.PlatformPartOf: "dashboard",
			},
		},
		Rules: []rbacv1.PolicyRule{
			{APIGroups: []string{""}, Resources: []string{"pods"}, Verbs: []string{"get"}},
		},
	}

	r, cli := newReconciler(t, cluster.OpenDataHub, existingRole)
	dashboard := newRBACDashboard(testNotebooksNS, "")

	err := r.ReconcileNamespacedRBAC(context.Background(), dashboard)
	require.NoError(t, err)

	// Rules should be updated to the canonical notebooks rules
	role := getRole(t, cli, testNotebooksNS, "dashboard-notebooks-role")
	assert.Len(t, role.Rules, 3, "rules should be updated to the canonical notebooks set")

	// Verify the specific resources are present
	resources := make([]string, 0, 3)
	for _, rule := range role.Rules {
		resources = append(resources, rule.Resources...)
	}
	assert.Contains(t, resources, "persistentvolumeclaims")
	assert.Contains(t, resources, "configmaps")
	assert.Contains(t, resources, "secrets")
}

// TestReconcileNamespacedRBAC_GCStaleOnNamespaceChange verifies that when the
// NotebooksNamespace changes from ns-a to ns-b, the old resources in ns-a are removed.
func TestReconcileNamespacedRBAC_GCStaleOnNamespaceChange(t *testing.T) {
	oldNS := "old-notebooks-ns"
	newNS := "new-notebooks-ns"
	r, cli := newReconciler(t, cluster.SelfManagedRhoai, optedInNamespace(oldNS), optedInNamespace(newNS))

	// First reconcile with old namespace
	dashboard := newRBACDashboard(oldNS, "")
	require.NoError(t, r.ReconcileNamespacedRBAC(context.Background(), dashboard))

	// Verify old resources exist
	assert.Len(t, listRoles(t, cli), 1)
	getRole(t, cli, oldNS, "dashboard-notebooks-role")

	// Second reconcile with new namespace
	dashboard.Spec.NotebooksNamespace = newNS
	require.NoError(t, r.ReconcileNamespacedRBAC(context.Background(), dashboard))

	// Old namespace resources should be gone
	roles := listRoles(t, cli)
	assert.Len(t, roles, 1, "should have exactly one role (in new namespace)")
	assert.Equal(t, newNS, roles[0].Namespace)

	rbs := listRoleBindings(t, cli)
	assert.Len(t, rbs, 1)
	assert.Equal(t, newNS, rbs[0].Namespace)
}

// TestReconcileNamespacedRBAC_GCStaleOnNamespaceRemoved verifies that when both
// namespace fields are cleared, all managed resources are removed.
func TestReconcileNamespacedRBAC_GCStaleOnNamespaceRemoved(t *testing.T) {
	r, cli := newReconciler(t, cluster.OpenDataHub)
	dashboard := newRBACDashboard(testNotebooksNS, testModelRegistryNS)

	require.NoError(t, r.ReconcileNamespacedRBAC(context.Background(), dashboard))
	assert.Len(t, listRoles(t, cli), 2)

	// Clear both namespaces
	dashboard.Spec.NotebooksNamespace = ""
	dashboard.Spec.ModelRegistryNamespace = ""
	require.NoError(t, r.ReconcileNamespacedRBAC(context.Background(), dashboard))

	assert.Empty(t, listRoles(t, cli))
	assert.Empty(t, listRoleBindings(t, cli))
}

// TestCleanupNamespacedRBAC verifies that cleanup deletes all managed resources
// cluster-wide, regardless of namespace.
func TestCleanupNamespacedRBAC(t *testing.T) {
	r, cli := newReconciler(t, cluster.SelfManagedRhoai)
	dashboard := newRBACDashboard(testNotebooksNS, testModelRegistryNS)

	require.NoError(t, r.ReconcileNamespacedRBAC(context.Background(), dashboard))
	assert.Len(t, listRoles(t, cli), 2)

	err := r.CleanupNamespacedRBAC(context.Background())
	require.NoError(t, err)

	assert.Empty(t, listRoles(t, cli))
	assert.Empty(t, listRoleBindings(t, cli))
}

func TestCleanupNamespacedRBAC_RemovesConsoleConfig(t *testing.T) {
	r, cli := newReconciler(t, cluster.OpenDataHub, consoleNamespace())
	require.NoError(t, r.ReconcileNamespacedRBAC(context.Background(), newRBACDashboard(testNotebooksNS, "")))
	getRole(t, cli, consoleNS, "dashboard-console-config-role")

	require.NoError(t, r.CleanupNamespacedRBAC(context.Background()))

	assert.Empty(t, listRoles(t, cli))
	assert.Empty(t, listRoleBindings(t, cli))
}

func TestCleanupNamespacedRBAC_PreservesUnmanagedConsoleObjects(t *testing.T) {
	for _, platform := range []cluster.Platform{cluster.OpenDataHub, cluster.XKS} {
		t.Run(string(platform), func(t *testing.T) {
			role := &rbacv1.Role{ObjectMeta: metav1.ObjectMeta{Namespace: consoleNS, Name: "dashboard-console-config-role"}}
			binding := &rbacv1.RoleBinding{ObjectMeta: metav1.ObjectMeta{Namespace: role.Namespace, Name: "dashboard-console-config-rolebinding"}}
			r, cli := newReconciler(t, platform, consoleNamespace(), role, binding)

			require.NoError(t, r.CleanupNamespacedRBAC(context.Background()))

			getRole(t, cli, role.Namespace, role.Name)
			getRoleBinding(t, cli, binding.Namespace, binding.Name)
		})
	}
}

// TestCleanupNamespacedRBAC_AlreadyGone verifies that cleanup is idempotent when
// resources don't exist (NotFound is tolerated).
func TestCleanupNamespacedRBAC_AlreadyGone(t *testing.T) {
	r, _ := newReconciler(t, cluster.OpenDataHub)

	err := r.CleanupNamespacedRBAC(context.Background())
	require.NoError(t, err)
}

// TestGCStaleNamespacedRBAC_OnlyRemovesNonDesired verifies that GC leaves desired
// namespaces untouched and only removes resources in non-desired namespaces.
func TestGCStaleNamespacedRBAC_OnlyRemovesNonDesired(t *testing.T) {
	r, cli := newReconciler(t, cluster.SelfManagedRhoai)
	dashboard := newRBACDashboard(testNotebooksNS, testModelRegistryNS)

	require.NoError(t, r.ReconcileNamespacedRBAC(context.Background(), dashboard))
	assert.Len(t, listRoles(t, cli), 2)

	// GC keeping only model-registry namespace (key is "ns/suffix", matching namespacedRBACKey)
	desired := map[string]bool{testModelRegistryNS + "/model-registry": true}
	err := r.GCStaleNamespacedRBAC(context.Background(), dashboard, desired)
	require.NoError(t, err)

	roles := listRoles(t, cli)
	require.Len(t, roles, 1)
	assert.Equal(t, testModelRegistryNS, roles[0].Namespace)

	rbs := listRoleBindings(t, cli)
	require.Len(t, rbs, 1)
	assert.Equal(t, testModelRegistryNS, rbs[0].Namespace)
}

// TestGCStaleNamespacedRBAC_EmptyDesiredDeletesAll verifies that passing an empty
// desired set removes all managed resources.
func TestGCStaleNamespacedRBAC_EmptyDesiredDeletesAll(t *testing.T) {
	r, cli := newReconciler(t, cluster.OpenDataHub)
	dashboard := newRBACDashboard(testNotebooksNS, testModelRegistryNS)

	require.NoError(t, r.ReconcileNamespacedRBAC(context.Background(), dashboard))
	assert.Len(t, listRoles(t, cli), 2)

	err := r.GCStaleNamespacedRBAC(context.Background(), dashboard, map[string]bool{})
	require.NoError(t, err)

	assert.Empty(t, listRoles(t, cli))
	assert.Empty(t, listRoleBindings(t, cli))
}

// TestReconcileNamespacedRBAC_DoesNotTouchUnmanagedRoles verifies that Roles
// without the managed label are not touched by GC or cleanup.
func TestReconcileNamespacedRBAC_DoesNotTouchUnmanagedRoles(t *testing.T) {
	// A pre-existing Role in testNotebooksNS that we do NOT own
	foreignRole := &rbacv1.Role{
		ObjectMeta: metav1.ObjectMeta{
			Name:      "some-other-role",
			Namespace: testNotebooksNS,
		},
		Rules: []rbacv1.PolicyRule{
			{APIGroups: []string{""}, Resources: []string{"pods"}, Verbs: []string{"get"}},
		},
	}

	r, cli := newReconciler(t, cluster.OpenDataHub, foreignRole)

	// GC with empty desired — should not delete the foreign role
	err := r.GCStaleNamespacedRBAC(context.Background(), newRBACDashboard("", ""), map[string]bool{})
	require.NoError(t, err)

	// Foreign role is still there
	var remaining rbacv1.RoleList
	require.NoError(t, cli.List(context.Background(), &remaining, client.InNamespace(testNotebooksNS)))
	require.Len(t, remaining.Items, 1)
	assert.Equal(t, "some-other-role", remaining.Items[0].Name)

	// No managed RBAC was created
	assert.Empty(t, listRoles(t, cli))
}

// TestReconcileNamespacedRBAC_Labels verifies that created resources carry the
// expected managed label so future label-based GC can find them.
func TestReconcileNamespacedRBAC_Labels(t *testing.T) {
	r, cli := newReconciler(t, cluster.SelfManagedRhoai)
	dashboard := newRBACDashboard(testNotebooksNS, "")

	require.NoError(t, r.ReconcileNamespacedRBAC(context.Background(), dashboard))

	role := getRole(t, cli, testNotebooksNS, "dashboard-notebooks-role")
	assert.Equal(t, "true", role.Labels[managedLabel])
	assert.Equal(t, "dashboard", role.Labels[labels.PlatformPartOf])

	rb := getRoleBinding(t, cli, testNotebooksNS, "dashboard-notebooks-rolebinding")
	assert.Equal(t, "true", rb.Labels[managedLabel])
	assert.Equal(t, "dashboard", rb.Labels[labels.PlatformPartOf])
}

// TestReconcileNamespacedRBAC_RoleRefIsRole verifies RoleBindings reference a Role
// (not ClusterRole) in the same namespace.
func TestReconcileNamespacedRBAC_RoleRefIsRole(t *testing.T) {
	r, cli := newReconciler(t, cluster.OpenDataHub)
	dashboard := newRBACDashboard(testNotebooksNS, testModelRegistryNS)

	require.NoError(t, r.ReconcileNamespacedRBAC(context.Background(), dashboard))

	notebooksRB := getRoleBinding(t, cli, testNotebooksNS, "dashboard-notebooks-rolebinding")
	assert.Equal(t, "Role", notebooksRB.RoleRef.Kind)
	assert.Equal(t, "rbac.authorization.k8s.io", notebooksRB.RoleRef.APIGroup)

	mrRB := getRoleBinding(t, cli, testModelRegistryNS, "dashboard-model-registry-rolebinding")
	assert.Equal(t, "Role", mrRB.RoleRef.Kind)
}

// TestReconcileNamespacedRBAC_NotebooksRules verifies the exact RBAC rules for the
// notebooks namespace match what the dashboard app needs.
func TestReconcileNamespacedRBAC_NotebooksRules(t *testing.T) {
	r, cli := newReconciler(t, cluster.OpenDataHub)
	dashboard := newRBACDashboard(testNotebooksNS, "")

	require.NoError(t, r.ReconcileNamespacedRBAC(context.Background(), dashboard))

	role := getRole(t, cli, testNotebooksNS, "dashboard-notebooks-role")
	require.Len(t, role.Rules, 3)

	// Build a map of resource → verbs for easy assertion
	ruleMap := map[string][]string{}
	for _, rule := range role.Rules {
		for _, res := range rule.Resources {
			ruleMap[res] = rule.Verbs
		}
	}

	assert.ElementsMatch(t, []string{"create", "get"}, ruleMap["persistentvolumeclaims"])
	assert.ElementsMatch(t, []string{"create", "get", "update"}, ruleMap["configmaps"])
	assert.ElementsMatch(t, []string{"create", "get", "update"}, ruleMap["secrets"])
}

// TestReconcileNamespacedRBAC_ModelRegistryRules verifies the exact RBAC rules for
// the model-registry namespace.
func TestReconcileNamespacedRBAC_ModelRegistryRules(t *testing.T) {
	r, cli := newReconciler(t, cluster.OpenDataHub)
	dashboard := newRBACDashboard("", testModelRegistryNS)

	require.NoError(t, r.ReconcileNamespacedRBAC(context.Background(), dashboard))

	role := getRole(t, cli, testModelRegistryNS, "dashboard-model-registry-role")
	require.Len(t, role.Rules, 2)

	ruleMap := map[string][]string{}
	for _, rule := range role.Rules {
		for _, res := range rule.Resources {
			ruleMap[res] = rule.Verbs
		}
	}

	assert.ElementsMatch(t, []string{"create", "delete", "get", "list", "patch"}, ruleMap["secrets"])
	assert.ElementsMatch(t, []string{"create", "list"}, ruleMap["configmaps"])
}

// TestReconcileNamespacedRBAC_SameNamespaceBothComponents covers the edge case where
// both namespace fields point to the same namespace. Should create 2 separate Role/RB pairs
// both in that namespace (no collision since names differ).
func TestReconcileNamespacedRBAC_SameNamespaceBothComponents(t *testing.T) {
	sharedNS := "shared-namespace"
	r, cli := newReconciler(t, cluster.OpenDataHub, optedInNamespace(sharedNS))
	dashboard := newRBACDashboard(sharedNS, sharedNS)

	err := r.ReconcileNamespacedRBAC(context.Background(), dashboard)
	require.NoError(t, err)

	roles := listRoles(t, cli)
	assert.Len(t, roles, 2)

	// Both roles in the shared namespace
	getRole(t, cli, sharedNS, "dashboard-notebooks-role")
	getRole(t, cli, sharedNS, "dashboard-model-registry-role")
}
