//go:build integration

package controller_test

import (
	"bytes"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	authorizationv1 "k8s.io/api/authorization/v1"
	corev1 "k8s.io/api/core/v1"
	rbacv1 "k8s.io/api/rbac/v1"
	apierrors "k8s.io/apimachinery/pkg/api/errors"
	metav1 "k8s.io/apimachinery/pkg/apis/meta/v1"
	"k8s.io/apimachinery/pkg/apis/meta/v1/unstructured"
	"k8s.io/apimachinery/pkg/types"
	utilyaml "k8s.io/apimachinery/pkg/util/yaml"
	"k8s.io/client-go/rest"
	"k8s.io/client-go/tools/clientcmd"
	clientcmdapi "k8s.io/client-go/tools/clientcmd/api"
	ctrl "sigs.k8s.io/controller-runtime"
	"sigs.k8s.io/controller-runtime/pkg/client"
	"sigs.k8s.io/kustomize/api/krusty"
	"sigs.k8s.io/kustomize/kyaml/filesys"
	"sigs.k8s.io/yaml"

	"github.com/opendatahub-io/odh-platform-utilities/api/common"
	"github.com/opendatahub-io/odh-platform-utilities/pkg/controller/conditions"

	v1alpha1 "github.com/opendatahub-io/odh-dashboard/dashboard-operator/api/v1alpha1"
)

const (
	realRBACNotebooksNS   = "real-rbac-notebooks"
	realRBACRegistryNS    = "real-rbac-model-registry"
	realRBACOperatorNS    = "real-rbac-operator"
	realRBACUserProjectNS = "real-rbac-unrelated"
	realRBACIngressNS     = "openshift-ingress-operator"
)

func TestIntegration_NamespacedRBACUnderOperatorPermissions(t *testing.T) {
	ctx := t.Context()
	admin := newIsolatedClient(t)
	for _, namespace := range []string{realRBACNotebooksNS, realRBACRegistryNS, realRBACOperatorNS, realRBACUserProjectNS, realRBACIngressNS} {
		ns := &corev1.Namespace{ObjectMeta: metav1.ObjectMeta{Name: namespace}}
		if namespace == realRBACNotebooksNS || namespace == realRBACRegistryNS {
			ns.Labels = map[string]string{v1alpha1.NamespacedRBACOptInLabel: "true"}
		}
		require.NoError(t, admin.Create(ctx, ns))
		t.Cleanup(func() { deleteIgnoreNotFound(t, ns) })
	}

	t.Run("Helm upgrade", func(t *testing.T) {
		if _, err := exec.LookPath("helm"); err != nil {
			t.Skip("helm not installed")
		}

		defaultRBAC := renderedInstallerRBAC(t, renderIntegrationHelm(t), integrationNamespace)
		configuredRBAC := renderedInstallerRBAC(t, renderIntegrationHelm(t,
			"--set", "notebooksNamespace="+realRBACNotebooksNS,
			"--set", "modelRegistryNamespace="+realRBACRegistryNS), integrationNamespace)
		require.Empty(t, defaultRBAC.targetGrants)
		testRenderedSecretPermissions(t, admin, defaultRBAC, configuredRBAC.targetGrants)
	})

	t.Run("Kustomize split namespace overlay", func(t *testing.T) {
		engine := krusty.MakeKustomizer(krusty.MakeDefaultOptions())
		rendered, err := engine.Run(filesys.MakeFsOnDisk(),
			filepath.Join("..", "..", "config", "secret-rbac", "testdata", "split"))
		require.NoError(t, err)
		data, err := rendered.AsYaml()
		require.NoError(t, err)
		installerRBAC := renderedInstallerRBAC(t, data, realRBACOperatorNS)
		testRenderedSecretPermissions(t, admin, installerRBAC, installerRBAC.targetGrants)
	})
}

func TestIntegration_HelmAdoptsStagedOperatorSecretGrants(t *testing.T) {
	if _, err := exec.LookPath("helm"); err != nil {
		t.Skip("helm not installed")
	}

	const (
		release   = "helm-secret-rbac"
		notebooks = "123"
		registry  = "helm-secret-registry"
	)
	ctx := t.Context()
	for _, name := range []string{release, notebooks, registry} {
		namespace := &corev1.Namespace{ObjectMeta: metav1.ObjectMeta{Name: name}}
		require.NoError(t, k8sClient.Create(ctx, namespace))
		t.Cleanup(func() { deleteIgnoreNotFound(t, namespace) })
	}
	kubeconfig := filepath.Join(t.TempDir(), "kubeconfig.yaml")
	config := clientcmdapi.Config{
		Clusters: map[string]*clientcmdapi.Cluster{
			"envtest": {Server: restCfg.Host, CertificateAuthorityData: restCfg.CAData},
		},
		AuthInfos: map[string]*clientcmdapi.AuthInfo{
			"envtest": {ClientCertificateData: restCfg.CertData, ClientKeyData: restCfg.KeyData},
		},
		Contexts: map[string]*clientcmdapi.Context{
			"envtest": {Cluster: "envtest", AuthInfo: "envtest"},
		},
		CurrentContext: "envtest",
	}
	require.NoError(t, clientcmd.WriteToFile(config, kubeconfig))
	t.Setenv("HELM_DRIVER", "configmap")

	chart := filepath.Join("..", "..", "charts", "dashboard")
	base := []string{release, chart, "--namespace", release, "--kubeconfig", kubeconfig,
		"--set-string", "namespace=" + release + ",namePrefix=helm-adoption-"}
	helm := func(action string, extraArgs ...string) []byte {
		t.Helper()
		args := append([]string{action}, base...)
		output, err := exec.CommandContext(ctx, "helm", append(args, extraArgs...)...).CombinedOutput()
		require.NoError(t, err, "%s", output)
		return output
	}
	// The initial release has no scoped RBAC in its manifest. The same
	// adoption check applies when upgrading from a release with a broad role.
	helm("install", "--skip-crds", "--set", "rbac.create=false")
	t.Cleanup(func() {
		output, err := exec.Command("helm", "uninstall", release, "--namespace", release, "--kubeconfig", kubeconfig).CombinedOutput()
		assert.NoError(t, err, "%s", output)
	})

	targets := "notebooksNamespace=" + notebooks + ",modelRegistryNamespace=" + registry
	staged := helm("template", "--set-string", targets, "--is-upgrade", "--show-only", "templates/operator-secret-rbac.yaml")
	decoder := utilyaml.NewYAMLOrJSONDecoder(bytes.NewReader(staged), 4096)
	var grants []*unstructured.Unstructured
	for {
		object := &unstructured.Unstructured{}
		if err := decoder.Decode(object); err == io.EOF {
			break
		} else {
			require.NoError(t, err)
		}
		if object.GetKind() == "" {
			continue
		}
		require.Contains(t, []string{"Role", "RoleBinding"}, object.GetKind())
		require.Equal(t, release, object.GetAnnotations()["meta.helm.sh/release-name"])
		require.Equal(t, release, object.GetAnnotations()["meta.helm.sh/release-namespace"])
		require.Equal(t, "Helm", object.GetLabels()["app.kubernetes.io/managed-by"])
		require.NoError(t, k8sClient.Create(ctx, object))
		grants = append(grants, object)
	}
	require.Len(t, grants, 6)

	helm("upgrade", "--set-string", targets)
	for _, grant := range grants {
		live := &unstructured.Unstructured{}
		live.SetGroupVersionKind(grant.GroupVersionKind())
		require.NoError(t, k8sClient.Get(ctx, client.ObjectKeyFromObject(grant), live))
		assert.Equal(t, grant.GetUID(), live.GetUID(), "%s %s should be adopted in place", grant.GetKind(), grant.GetName())
	}
}

func renderIntegrationHelm(t *testing.T, extraArgs ...string) []byte {
	t.Helper()
	args := []string{
		"template", "dashboard", filepath.Join("..", "..", "charts", "dashboard"),
		"--namespace", integrationNamespace, "--set", "namespace=" + integrationNamespace,
	}
	output, err := exec.Command("helm", append(args, extraArgs...)...).Output()
	require.NoError(t, err)
	return output
}

type renderedSecretRBAC struct {
	operator     types.NamespacedName
	base         []client.Object
	targetGrants []client.Object
}

func renderedInstallerRBAC(t *testing.T, data []byte, operatorNamespace string) renderedSecretRBAC {
	t.Helper()
	var result renderedSecretRBAC
	decoder := utilyaml.NewYAMLOrJSONDecoder(bytes.NewReader(data), 4096)
	for {
		object := &unstructured.Unstructured{}
		if err := decoder.Decode(object); err == io.EOF {
			break
		} else {
			require.NoError(t, err)
		}
		switch object.GetKind() {
		case "Deployment":
			name, found, err := unstructured.NestedString(object.Object, "spec", "template", "spec", "serviceAccountName")
			require.NoError(t, err)
			require.True(t, found)
			result.operator = types.NamespacedName{Namespace: operatorNamespace, Name: name}
		case "Role", "RoleBinding", "ClusterRole", "ClusterRoleBinding", "ServiceAccount":
			switch object.GetNamespace() {
			case realRBACNotebooksNS, realRBACRegistryNS:
				result.targetGrants = append(result.targetGrants, object)
			default:
				result.base = append(result.base, object)
			}
		}
	}
	require.NotEmpty(t, result.operator.Name)
	return result
}

func testRenderedSecretPermissions(t *testing.T, admin client.Client, installer renderedSecretRBAC, targetGrants []client.Object) {
	t.Helper()
	ctx := t.Context()
	for _, object := range installer.base {
		require.NoError(t, admin.Create(ctx, object))
		t.Cleanup(func() { deleteIgnoreNotFound(t, object) })
	}
	var operatorSA corev1.ServiceAccount
	require.NoError(t, admin.Get(ctx, installer.operator, &operatorSA))
	restricted := clientForServiceAccount(t, installer.operator)
	waitForEffectiveRBAC(t, restricted, authorizationv1.ResourceAttributes{
		Group: v1alpha1.GroupVersion.Group, Resource: "dashboards",
	}, "get")
	waitForEffectiveRBAC(t, restricted, authorizationv1.ResourceAttributes{
		Namespace: integrationNamespace, Resource: "secrets",
	}, "get", "list", "create", "update", "patch", "delete")
	dashboard := newDashboard(v1alpha1.DashboardSpec{
		ManagementSpec:         common.ManagementSpec{ManagementState: "Managed"},
		NotebooksNamespace:     realRBACNotebooksNS,
		ModelRegistryNamespace: realRBACRegistryNS,
		Modules:                disableAllModulesExcept("notebooks", "genAi", "autorag"),
	})
	require.NoError(t, admin.Create(ctx, dashboard))
	t.Cleanup(func() {
		deleteDashboard(t)
		cleanupModuleResources(t)
		for namespace, scope := range map[string]string{realRBACNotebooksNS: "notebooks", realRBACRegistryNS: "model-registry"} {
			role := &rbacv1.Role{ObjectMeta: metav1.ObjectMeta{Name: "dashboard-" + scope + "-role", Namespace: namespace}}
			binding := &rbacv1.RoleBinding{ObjectMeta: metav1.ObjectMeta{Name: "dashboard-" + scope + "-rolebinding", Namespace: namespace}}
			deleteIgnoreNotFound(t, binding, role)
		}
		deleteIgnoreNotFound(t, &corev1.ConfigMap{ObjectMeta: metav1.ObjectMeta{
			Name:      v1alpha1.NamespacedRBACStateConfigMapName,
			Namespace: installer.operator.Namespace,
		}})
	})

	r := newReconcilerWithClient(restricted, createIntegrationManifests(t, []string{"notebooks", "gen-ai", "autorag"}))
	r.Namespace = installer.operator.Namespace
	r.NamespacedRBACAdmissionEnabled = true
	r.NamespacedRBACWebhookEnabled = true

	// Exercise an existing Dashboard whose targets have not yet been passed to
	// the installer. The controller reports the missing grant and recovers once
	// the installer applies the configured RBAC.
	reconcile(t, r)
	_, err := r.Reconcile(ctx, ctrl.Request{NamespacedName: client.ObjectKeyFromObject(dashboard)})
	require.ErrorContains(t, err, "check the installer-owned operator Secret Role and RoleBinding")
	ready := assertConditionStatus(t, getDashboard(t), common.ConditionTypeReady, metav1.ConditionFalse)
	assert.Equal(t, "NamespacedRBACFailed", ready.Reason)
	assert.Contains(t, ready.Message, realRBACNotebooksNS)
	assert.Contains(t, ready.Message, realRBACRegistryNS)

	for _, object := range targetGrants {
		require.NoError(t, admin.Create(ctx, object))
		t.Cleanup(func() { deleteIgnoreNotFound(t, object) })
	}
	waitForEffectiveRBAC(t, restricted, authorizationv1.ResourceAttributes{
		Namespace: realRBACNotebooksNS, Resource: "secrets",
	}, "create", "get", "update")
	waitForEffectiveRBAC(t, restricted, authorizationv1.ResourceAttributes{
		Namespace: realRBACRegistryNS, Resource: "secrets",
	}, "create", "delete", "get", "list", "patch")
	reconcile(t, r)
	ready = conditions.FindStatusCondition(getDashboard(t), string(common.ConditionTypeReady))
	require.NotNil(t, ready)
	assert.NotEqual(t, "NamespacedRBACFailed", ready.Reason)

	for _, namespace := range []string{integrationNamespace, realRBACNotebooksNS, realRBACRegistryNS} {
		secret := &corev1.Secret{ObjectMeta: metav1.ObjectMeta{Name: "dry-run", Namespace: namespace}}
		require.NoError(t, restricted.Create(ctx, secret, client.DryRunAll), "namespace: %s", namespace)
	}
	denied := &corev1.Secret{ObjectMeta: metav1.ObjectMeta{Name: "denied", Namespace: realRBACUserProjectNS}}
	assert.True(t, apierrors.IsForbidden(restricted.Create(ctx, denied, client.DryRunAll)))
	assertModuleSecretPermissions(t, admin)
	for _, tt := range []struct {
		namespace string
		role      string
		binding   string
		rule      rbacv1.PolicyRule
	}{
		{
			namespace: realRBACNotebooksNS,
			role:      "dashboard-notebooks-role",
			binding:   "dashboard-notebooks-rolebinding",
			rule: rbacv1.PolicyRule{
				APIGroups: []string{""},
				Resources: []string{"secrets"},
				Verbs:     []string{"create", "get", "update"},
			},
		},
		{
			namespace: realRBACRegistryNS,
			role:      "dashboard-model-registry-role",
			binding:   "dashboard-model-registry-rolebinding",
			rule: rbacv1.PolicyRule{
				APIGroups: []string{""},
				Resources: []string{"secrets"},
				Verbs:     []string{"create", "delete", "get", "list", "patch"},
			},
		},
	} {
		role := &rbacv1.Role{}
		require.NoError(t, admin.Get(ctx, types.NamespacedName{Namespace: tt.namespace, Name: tt.role}, role), "namespace: %s", tt.namespace)
		assert.Contains(t, role.Rules, tt.rule, "namespace: %s", tt.namespace)

		binding := &rbacv1.RoleBinding{}
		require.NoError(t, admin.Get(ctx, types.NamespacedName{Namespace: tt.namespace, Name: tt.binding}, binding), "namespace: %s", tt.namespace)
		assert.Equal(t, "Role", binding.RoleRef.Kind)
		assert.Equal(t, tt.role, binding.RoleRef.Name)
	}

}

func waitForEffectiveRBAC(t *testing.T, operator client.Client, resource authorizationv1.ResourceAttributes, verbs ...string) {
	t.Helper()
	require.EventuallyWithT(t, func(collect *assert.CollectT) {
		for _, verb := range verbs {
			attributes := resource
			attributes.Verb = verb
			review := &authorizationv1.SelfSubjectAccessReview{
				Spec: authorizationv1.SelfSubjectAccessReviewSpec{ResourceAttributes: &attributes},
			}
			if assert.NoError(collect, operator.Create(t.Context(), review)) {
				assert.Empty(collect, review.Status.EvaluationError)
				assert.True(collect, review.Status.Allowed, "%s %s in namespace %q", verb, resource.Resource, resource.Namespace)
			}
		}
	}, 5*time.Second, 100*time.Millisecond)
}

func clientForServiceAccount(t *testing.T, account types.NamespacedName) client.Client {
	t.Helper()
	cfg := rest.CopyConfig(restCfg)
	cfg.Impersonate = rest.ImpersonationConfig{
		UserName: "system:serviceaccount:" + account.Namespace + ":" + account.Name,
		Groups:   []string{"system:serviceaccounts", "system:serviceaccounts:" + account.Namespace, "system:authenticated"},
	}
	result, err := client.New(cfg, client.Options{Scheme: k8sClient.Scheme()})
	require.NoError(t, err)
	return result
}

func assertModuleSecretPermissions(t *testing.T, admin client.Client) {
	t.Helper()
	policies := []struct {
		module, verb, namespace, secret string
		allowed                         bool
	}{
		{"notebooks", "create", realRBACUserProjectNS, "", true},
		{"notebooks", "list", realRBACUserProjectNS, "", true},
		{"notebooks", "watch", realRBACUserProjectNS, "", false},
		{"gen-ai", "create", realRBACUserProjectNS, "", true},
		{"gen-ai", "update", realRBACUserProjectNS, "genai-pgvector-credentials", true},
		{"gen-ai", "get", realRBACIngressNS, "router-ca", true},
		{"gen-ai", "get", realRBACUserProjectNS, "unrelated-secret", false},
		{"autorag", "get", realRBACIngressNS, "router-ca", true},
		{"autorag", "get", realRBACIngressNS, "unrelated-secret", false},
		{"autorag", "create", realRBACUserProjectNS, "", false},
	}
	clients := map[string]client.Client{}
	for _, policy := range policies {
		moduleClient, found := clients[policy.module]
		if !found {
			path := filepath.Join("..", "..", "..", "manifests", "modules", policy.module, "service-account.yaml")
			data, err := os.ReadFile(path)
			require.NoError(t, err)
			account := &corev1.ServiceAccount{}
			require.NoError(t, yaml.Unmarshal(data, account))
			account.Namespace = integrationNamespace
			require.NoError(t, admin.Create(t.Context(), account))
			t.Cleanup(func() { deleteIgnoreNotFound(t, account) })
			moduleClient = clientForServiceAccount(t, client.ObjectKeyFromObject(account))
			clients[policy.module] = moduleClient
		}
		review := &authorizationv1.SelfSubjectAccessReview{
			Spec: authorizationv1.SelfSubjectAccessReviewSpec{
				ResourceAttributes: &authorizationv1.ResourceAttributes{
					Verb: policy.verb, Namespace: policy.namespace, Resource: "secrets", Name: policy.secret,
				},
			},
		}
		require.NoError(t, moduleClient.Create(t.Context(), review))
		assert.Equal(t, policy.allowed, review.Status.Allowed, "%s %s secrets %s/%s",
			policy.module, policy.verb, policy.namespace, policy.secret)
	}
}
