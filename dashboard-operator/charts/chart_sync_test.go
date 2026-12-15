package charts_test

import (
	"bytes"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	appsv1 "k8s.io/api/apps/v1"
	rbacv1 "k8s.io/api/rbac/v1"
	metav1 "k8s.io/apimachinery/pkg/apis/meta/v1"
	"k8s.io/apimachinery/pkg/apis/meta/v1/unstructured"
	"k8s.io/apimachinery/pkg/util/sets"
	"k8s.io/apimachinery/pkg/util/yaml"
	"sigs.k8s.io/kustomize/api/krusty"
	"sigs.k8s.io/kustomize/kyaml/filesys"

	"github.com/opendatahub-io/odh-platform-utilities/pkg/render/kustomize"
)

func TestDashboardChartCRDInSync(t *testing.T) {
	root := ".."
	tests := []struct {
		name    string
		input   struct{ sourcePath, chartPath string }
		wantErr bool
	}{
		{
			name: "dashboard CRD matches generated source",
			input: struct{ sourcePath, chartPath string }{
				sourcePath: filepath.Join(root, "config", "crd", "bases", "components.platform.opendatahub.io_dashboards.yaml"),
				chartPath:  filepath.Join(root, "charts", "dashboard", "crds", "components.platform.opendatahub.io_dashboards.yaml"),
			},
		},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			source, err := os.ReadFile(tt.input.sourcePath)
			if err != nil {
				if tt.wantErr {
					return
				}
				t.Fatalf("read source CRD: %v", err)
			}

			chart, err := os.ReadFile(tt.input.chartPath)
			if err != nil {
				if tt.wantErr {
					return
				}
				t.Fatalf("read chart CRD: %v", err)
			}

			if tt.wantErr {
				if bytes.Equal(source, chart) {
					t.Fatal("expected CRD drift, but files match")
				}
				return
			}

			if !bytes.Equal(source, chart) {
				t.Fatalf("chart CRD is out of sync with %s; run 'make sync-chart-crds'", tt.input.sourcePath)
			}
		})
	}
}

func TestDashboardChartWebhookCertManagerTemplatesOffline(t *testing.T) {
	if _, err := exec.LookPath("helm"); err != nil {
		t.Skip("helm not installed")
	}

	root := ".."
	chartDir := filepath.Join(root, "charts", "dashboard")
	const webhookTLSSecret = "dashboard-operator-webhook-tls"

	t.Run("operator values render cert-manager TLS contract", func(t *testing.T) {
		output, err := renderChartTemplate(
			chartDir,
			"--namespace", "opendatahub",
			"--set", "namePrefix=",
			"--set", "webhook.enabled=true",
			"--set", "webhook.certManager.enabled=true",
			"--set", "webhook.enforceNamespacedRBACConsent=true",
			"--set", "webhook.namespacedRBACWriters[0]=system:serviceaccount:opendatahub:operator",
		)
		if err != nil {
			t.Fatalf("render chart: %v", err)
		}

		certificate, issuer := findWebhookCertManagerResources(t, output)
		if certificate.Metadata.Name != "dashboard-operator-webhook-cert" {
			t.Fatalf("expected Certificate metadata.name dashboard-operator-webhook-cert, got %q", certificate.Metadata.Name)
		}
		if certificate.Spec.SecretName != webhookTLSSecret {
			t.Fatalf("expected Certificate spec.secretName %q, got %q", webhookTLSSecret, certificate.Spec.SecretName)
		}
		if issuer.Metadata.Name != "dashboard-operator-selfsigned" {
			t.Fatalf("expected Issuer metadata.name dashboard-operator-selfsigned, got %q", issuer.Metadata.Name)
		}

		deploymentSecret := findDeploymentWebhookSecretName(t, output)
		if deploymentSecret != webhookTLSSecret {
			t.Fatalf("expected Deployment webhook-certs secretName %q, got %q", webhookTLSSecret, deploymentSecret)
		}
		if !strings.Contains(output, "--namespaced-rbac-writers=system:serviceaccount:opendatahub:operator") {
			t.Fatal("expected rendered manager args to include namespaced RBAC writer identity")
		}
		if !strings.Contains(output, "--enforce-namespaced-rbac-consent") {
			t.Fatal("expected rendered manager args to enable namespaced RBAC consent enforcement")
		}
		if !strings.Contains(output, "- CREATE\n          - UPDATE") {
			t.Fatal("expected webhook to validate both CREATE and UPDATE operations")
		}
		if !strings.Contains(output, "- CREATE\n          - UPDATE\n        resources:\n          - namespaces") {
			t.Fatal("expected webhook to protect namespace consent-label creates and updates")
		}
		if !strings.Contains(output, "name: namespaced-rbac-target-fields-changed") ||
			!strings.Contains(output, "object.?spec.notebooksNamespace.orValue('')") ||
			!strings.Contains(output, "name: namespaced-rbac-consent-label-changed") ||
			!strings.Contains(output, "oldObject == null") ||
			!strings.Contains(output, "object.?metadata.labels['dashboard.opendatahub.io/allow-namespaced-rbac'].orValue('')") {
			t.Fatal("expected webhook to filter unrelated Dashboard and namespace updates in the API server")
		}
	})

	t.Run("consent enforcement rejects incomplete webhook configuration", func(t *testing.T) {
		_, err := renderChartTemplate(
			chartDir,
			"--set", "webhook.enforceNamespacedRBACConsent=true",
		)
		if err == nil {
			t.Fatalf("expected enforcement configuration error, got %v", err)
		}
	})

	t.Run("cert-manager disabled omits Issuer and Certificate", func(t *testing.T) {
		output, err := renderChartTemplate(
			chartDir,
			"--namespace", "opendatahub",
			"--set", "webhook.certManager.enabled=false",
		)
		if err != nil {
			t.Fatalf("render chart: %v", err)
		}

		if strings.Contains(output, "kind: Certificate") || strings.Contains(output, "kind: Issuer") {
			t.Fatal("expected cert-manager resources to be omitted when webhook.certManager.enabled=false")
		}
	})

	t.Run("legacy webhook mode omits writer-only image arguments", func(t *testing.T) {
		output, err := renderChartTemplate(
			chartDir,
			"--set", "webhook.enabled=true",
			"--set", "webhook.namespacedRBACWriters[0]=system:serviceaccount:opendatahub:operator",
		)
		if err != nil {
			t.Fatalf("render chart: %v", err)
		}
		if strings.Contains(output, "--namespaced-rbac-writers") {
			t.Fatal("legacy mode must not pass an argument unknown to an older manager image")
		}
	})
}

// The controller Deployment itself carries the Dashboard management label, but
// its Pods must not. Teardown selects operand Pods by that label and must never
// wait for the controller it is intentionally preserving.
func TestDashboardChartControllerPodsAreNotDashboardManaged(t *testing.T) {
	if _, err := exec.LookPath("helm"); err != nil {
		t.Skip("helm not installed")
	}

	output, err := renderChartTemplate(filepath.Join("..", "charts", "dashboard"))
	if err != nil {
		t.Fatalf("render chart: %v", err)
	}

	for _, doc := range strings.Split(output, "---") {
		doc = strings.TrimSpace(doc)
		if doc == "" || !strings.Contains(doc, "kind: Deployment") {
			continue
		}

		var deployment appsv1.Deployment
		if err := yaml.Unmarshal([]byte(doc), &deployment); err != nil {
			t.Fatalf("parse Deployment: %v", err)
		}
		if deployment.Spec.Template.Labels["platform.opendatahub.io/part-of"] == "dashboard" {
			t.Fatal("controller Pod template must not carry the Dashboard management label")
		}
		return
	}

	t.Fatal("expected controller Deployment in rendered chart output")
}

type webhookCertificate struct {
	Metadata struct {
		Name string `yaml:"name"`
	} `yaml:"metadata"`
	Spec struct {
		SecretName string `yaml:"secretName"`
	} `yaml:"spec"`
}

type webhookIssuer struct {
	Metadata struct {
		Name string `yaml:"name"`
	} `yaml:"metadata"`
}

func findWebhookCertManagerResources(t *testing.T, rendered string) (webhookCertificate, webhookIssuer) {
	t.Helper()

	var certificate webhookCertificate
	var issuer webhookIssuer
	foundCert := false
	foundIssuer := false

	for _, doc := range strings.Split(rendered, "---") {
		doc = strings.TrimSpace(doc)
		if doc == "" {
			continue
		}

		if strings.Contains(doc, "kind: Certificate") {
			if err := yaml.Unmarshal([]byte(doc), &certificate); err != nil {
				t.Fatalf("parse Certificate: %v", err)
			}
			foundCert = true
			continue
		}

		if strings.Contains(doc, "kind: Issuer") {
			if err := yaml.Unmarshal([]byte(doc), &issuer); err != nil {
				t.Fatalf("parse Issuer: %v", err)
			}
			foundIssuer = true
		}
	}

	if !foundCert {
		t.Fatal("expected Certificate in rendered chart output")
	}
	if !foundIssuer {
		t.Fatal("expected Issuer in rendered chart output")
	}

	return certificate, issuer
}

func findDeploymentWebhookSecretName(t *testing.T, rendered string) string {
	t.Helper()

	for _, doc := range strings.Split(rendered, "---") {
		doc = strings.TrimSpace(doc)
		if doc == "" || !strings.Contains(doc, "kind: Deployment") {
			continue
		}

		var deployment appsv1.Deployment
		if err := yaml.Unmarshal([]byte(doc), &deployment); err != nil {
			t.Fatalf("parse Deployment: %v", err)
		}

		for _, volume := range deployment.Spec.Template.Spec.Volumes {
			if volume.Name == "webhook-certs" && volume.Secret != nil {
				return volume.Secret.SecretName
			}
		}
	}

	t.Fatal("expected Deployment volume webhook-certs with secretName")
	return ""
}

func TestDashboardChartRBACInSync(t *testing.T) {
	if _, err := exec.LookPath("helm"); err != nil {
		t.Skip("helm not installed")
	}

	root := ".."
	tests := []struct {
		name    string
		input   struct{ rolePath, chartDir string }
		wantErr bool
	}{
		{
			name: "chart ClusterRole rules match config/rbac/role.yaml",
			input: struct{ rolePath, chartDir string }{
				rolePath: filepath.Join(root, "config", "rbac", "role.yaml"),
				chartDir: filepath.Join(root, "charts", "dashboard"),
			},
		},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			sourceRole, err := loadClusterRoleRules(tt.input.rolePath)
			if err != nil {
				t.Fatalf("load source ClusterRole: %v", err)
			}

			chartRole, err := renderChartClusterRoleRules(tt.input.chartDir)
			if err != nil {
				t.Fatalf("render chart ClusterRole: %v", err)
			}

			if tt.wantErr {
				if rulesEqual(sourceRole, chartRole) {
					t.Fatal("expected RBAC drift, but rules match")
				}
				return
			}

			if !rulesEqual(sourceRole, chartRole) {
				t.Fatalf("chart ClusterRole rules differ from %s; update charts/dashboard/templates/rbac.yaml", tt.input.rolePath)
			}

			for _, rule := range chartRole {
				if (stringSliceContains(rule.APIGroups, "") || stringSliceContains(rule.APIGroups, "*")) &&
					(stringSliceContains(rule.Resources, "secrets") || stringSliceContains(rule.Resources, "*")) {
					t.Fatal("chart ClusterRole must not grant Secret access; keep Secret access in the namespaced operator Roles")
				}
			}
		})
	}
}

func TestDashboardOperatorRBACAllowsWarningEvents(t *testing.T) {
	rules, err := loadClusterRoleRules(filepath.Join("..", "config", "rbac", "role.yaml"))
	if err != nil {
		t.Fatal(err)
	}
	for _, verb := range []string{"create", "patch"} {
		allowed := false
		for _, rule := range rules {
			if stringSliceContains(rule.APIGroups, "events.k8s.io") && stringSliceContains(rule.Resources, "events") && stringSliceContains(rule.Verbs, verb) && len(rule.ResourceNames) == 0 {
				allowed = true
				break
			}
		}
		if !allowed {
			t.Errorf("operator needs %s on events.events.k8s.io for ConfigMap warnings", verb)
		}
	}
}

func TestDashboardChartOperatorSecretRoles(t *testing.T) {
	if _, err := exec.LookPath("helm"); err != nil {
		t.Skip("helm not installed")
	}

	chart := filepath.Join("..", "charts", "dashboard")
	output, err := renderChartTemplate(chart,
		"--set", "namePrefix=", "--set", "namespace=platform-applications",
		"--set", "notebooksNamespace=target-notebooks",
		"--set", "modelRegistryNamespace=target-registry")
	require.NoError(t, err)
	assertInstallerSecretRBAC(t, []byte(output), "", "platform-applications", map[string]string{
		"applications": "platform-applications", "notebooks": "target-notebooks", "model-registry": "target-registry",
	}, true, true)

	// The platform can stage the scoped operator grants without applying the
	// narrowed ClusterRole, workload, or other chart resources.
	output, err = renderChartTemplate(chart,
		"--set", "namePrefix=", "--set", "namespace=platform-applications",
		"--set", "notebooksNamespace=replacement-notebooks",
		"--show-only", "templates/operator-secret-rbac.yaml")
	require.NoError(t, err)
	expected := map[string]string{
		"Role/dashboard-operator-applications-secret-role":               "platform-applications",
		"RoleBinding/dashboard-operator-applications-secret-rolebinding": "platform-applications",
		"Role/dashboard-operator-notebooks-secret-role":                  "replacement-notebooks",
		"RoleBinding/dashboard-operator-notebooks-secret-rolebinding":    "replacement-notebooks",
	}
	actual := map[string]string{}
	for _, doc := range strings.Split(output, "---") {
		var resource unstructured.Unstructured
		require.NoError(t, yaml.Unmarshal([]byte(doc), &resource))
		if resource.GetKind() != "" {
			actual[resource.GetKind()+"/"+resource.GetName()] = resource.GetNamespace()
		}
	}
	assert.Equal(t, expected, actual)
}

func TestDashboardChartSecretRBACRequiresExplicitUpgradeTargets(t *testing.T) {
	if _, err := exec.LookPath("helm"); err != nil {
		t.Skip("helm not installed")
	}

	chart := filepath.Join("..", "charts", "dashboard")
	tests := []struct {
		name        string
		release     string
		args        []string
		wantBlocked bool
	}{
		{
			name: "older platform installer", release: "dashboard-operator",
			args: []string{"--set", "namePrefix="}, wantBlocked: true,
		},
		{
			name: "incomplete platform values", release: "dashboard-operator",
			args: []string{"--set-string", "namePrefix=,notebooksNamespace=target-notebooks"}, wantBlocked: true,
		},
		{
			name: "platform explicitly disables both targets", release: "dashboard-operator",
			args: []string{"--set-string", "namePrefix=,notebooksNamespace=,modelRegistryNamespace="},
		},
		{
			name: "platform sets both targets", release: "dashboard-operator",
			args: []string{"--set-string", "namePrefix=,notebooksNamespace=target-notebooks,modelRegistryNamespace=target-registry"},
		},
		{
			name: "XKS platform without DSC targets", release: "dashboard-operator",
			args: []string{"--set", "namePrefix=,xks.enabled=true,applicationsNamespace=helm-applications"},
		},
		{
			name: "standalone install", release: "dashboard",
		},
		{
			name: "standalone upgrade without target values", release: "dashboard",
			args: []string{"--is-upgrade"}, wantBlocked: true,
		},
		{
			name: "standalone upgrade with explicit targets", release: "dashboard",
			args: []string{"--is-upgrade", "--set-string", "notebooksNamespace=target-notebooks,modelRegistryNamespace="},
		},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			args := append([]string{"template", tt.release, chart}, tt.args...)
			cmd := exec.Command("helm", args...)
			output, err := cmd.CombinedOutput()
			if tt.wantBlocked {
				require.Error(t, err)
				assert.Contains(t, string(output), "requires explicit notebooksNamespace and modelRegistryNamespace")
				return
			}
			require.NoError(t, err, "%s", output)
		})
	}
}

func TestDashboardChartInstallerSecretRBAC(t *testing.T) {
	if _, err := exec.LookPath("helm"); err != nil {
		t.Skip("helm not installed")
	}

	chart := filepath.Join("..", "charts", "dashboard")
	t.Run("co-located", func(t *testing.T) {
		output, err := renderChartTemplate(chart, "--set", "namespace=helm-applications")
		require.NoError(t, err)
		assertInstallerSecretRBAC(t, []byte(output), "odh-", "helm-applications",
			map[string]string{"applications": "helm-applications"}, true, true)
	})
	t.Run("numeric applications namespace", func(t *testing.T) {
		output, err := renderChartTemplate(chart, "--set", "namespace=helm-operator",
			"--set-string", "applicationsNamespace=123")
		require.NoError(t, err)
		assertInstallerSecretRBAC(t, []byte(output), "odh-", "helm-operator",
			map[string]string{"applications": "123"}, true, true)
	})
	t.Run("split XKS namespaces", func(t *testing.T) {
		output, err := renderChartTemplate(chart, "--set", "xks.enabled=true",
			"--set", "namespace=helm-operator", "--set", "applicationsNamespace=helm-applications")
		require.NoError(t, err)
		assertInstallerSecretRBAC(t, []byte(output), "odh-", "helm-operator",
			map[string]string{"applications": "helm-applications"}, true, false)
	})
}

func TestKustomizeSecretRBAC(t *testing.T) {
	tests := []struct {
		path, prefix, operatorNS, applicationsNS string
		targets                                  map[string]string
	}{
		{"default", "odh-", "opendatahub", "opendatahub", nil},
		{"webhook-enabled", "odh-", "opendatahub", "opendatahub", nil},
		{
			filepath.Join("secret-rbac", "testdata", "split"), "review-odh-",
			"real-rbac-operator", "integration-test",
			map[string]string{"notebooks": "real-rbac-notebooks", "model-registry": "real-rbac-model-registry"},
		},
	}
	for _, tt := range tests {
		t.Run(tt.path, func(t *testing.T) {
			engine := krusty.MakeKustomizer(krusty.MakeDefaultOptions())
			rendered, err := engine.Run(filesys.MakeFsOnDisk(), filepath.Join("..", "config", tt.path))
			require.NoError(t, err)
			data, err := rendered.AsYaml()
			require.NoError(t, err)

			namespaces := map[string]string{"applications": tt.applicationsNS}
			for scope, namespace := range tt.targets {
				namespaces[scope] = namespace
			}
			assertInstallerSecretRBAC(t, data, tt.prefix, tt.operatorNS, namespaces, false, true)
		})
	}
}

func assertInstallerSecretRBAC(t *testing.T, data []byte, prefix, operatorNS string, namespaces map[string]string, expectChartLabels, expectModuleGrants bool) {
	t.Helper()
	moduleRules := map[string][]rbacv1.PolicyRule{
		"notebooks": {
			{APIGroups: []string{""}, Resources: []string{"secrets"}, Verbs: []string{"get", "list", "create", "update", "patch", "delete"}},
		},
		"gen-ai": {
			{APIGroups: []string{""}, Resources: []string{"secrets"}, ResourceNames: []string{"router-ca"}, Verbs: []string{"get"}},
			{APIGroups: []string{""}, Resources: []string{"secrets"}, Verbs: []string{"create"}},
			{APIGroups: []string{""}, Resources: []string{"secrets"}, ResourceNames: []string{"genai-pgvector-credentials", "genai-pgvector-init", "genai-pgvector-storage", "genai-pgvector"}, Verbs: []string{"get", "update", "delete"}},
		},
		"autorag": {
			{APIGroups: []string{""}, Resources: []string{"secrets"}, ResourceNames: []string{"router-ca"}, Verbs: []string{"get"}},
		},
	}
	roleByName := map[string]rbacv1.Role{}
	bindingByName := map[string]rbacv1.RoleBinding{}
	clusterRoleByName := map[string]rbacv1.ClusterRole{}
	clusterBindingByName := map[string]rbacv1.ClusterRoleBinding{}
	for _, doc := range strings.Split(string(data), "---") {
		var typeMeta metav1.TypeMeta
		require.NoError(t, yaml.Unmarshal([]byte(doc), &typeMeta))
		switch typeMeta.Kind {
		case "Role":
			var role rbacv1.Role
			require.NoError(t, yaml.Unmarshal([]byte(doc), &role))
			roleByName[role.Name] = role
		case "RoleBinding":
			var binding rbacv1.RoleBinding
			require.NoError(t, yaml.Unmarshal([]byte(doc), &binding))
			bindingByName[binding.Name] = binding
		case "ClusterRole":
			var role rbacv1.ClusterRole
			require.NoError(t, yaml.Unmarshal([]byte(doc), &role))
			clusterRoleByName[role.Name] = role
		case "ClusterRoleBinding":
			var binding rbacv1.ClusterRoleBinding
			require.NoError(t, yaml.Unmarshal([]byte(doc), &binding))
			clusterBindingByName[binding.Name] = binding
		}
	}

	operatorVerbs := map[string][]string{
		"applications":   {"get", "list", "create", "update", "patch", "delete"},
		"notebooks":      {"create", "get", "update"},
		"model-registry": {"create", "delete", "get", "list", "patch"},
	}
	operator := rbacv1.Subject{Kind: rbacv1.ServiceAccountKind, Name: prefix + "dashboard-operator", Namespace: operatorNS}
	for _, scope := range []string{"applications", "notebooks", "model-registry"} {
		roleName := operator.Name + "-" + scope + "-secret-role"
		bindingName := roleName + "binding"
		namespace, enabled := namespaces[scope]
		if !enabled {
			assert.NotContains(t, roleByName, roleName)
			assert.NotContains(t, bindingByName, bindingName)
			continue
		}
		assert.Equal(t, namespace, roleByName[roleName].Namespace, roleName)
		assert.Equal(t, []rbacv1.PolicyRule{{
			APIGroups: []string{""}, Resources: []string{"secrets"}, Verbs: operatorVerbs[scope],
		}}, roleByName[roleName].Rules, roleName)
		binding := bindingByName[bindingName]
		assert.Equal(t, namespace, binding.Namespace, bindingName)
		assert.Equal(t, rbacv1.RoleRef{APIGroup: rbacv1.GroupName, Kind: "Role", Name: roleName}, binding.RoleRef)
		assert.Equal(t, []rbacv1.Subject{operator}, binding.Subjects)
	}

	modulePrefix := prefix
	if expectChartLabels {
		modulePrefix = "odh-"
	}
	for module, rules := range moduleRules {
		name := modulePrefix + "dashboard-" + module + "-secrets"
		if !expectModuleGrants {
			assert.NotContains(t, clusterRoleByName, name)
			assert.NotContains(t, clusterBindingByName, name)
			continue
		}
		assert.True(t, rulesEqual(rules, clusterRoleByName[name].Rules), "%s rules: %+v", name, clusterRoleByName[name].Rules)
		binding := clusterBindingByName[name]
		if expectChartLabels {
			for _, metadata := range []map[string]string{clusterRoleByName[name].Labels, binding.Labels} {
				assert.Equal(t, "dashboard", metadata["platform.opendatahub.io/part-of"], name)
				assert.Equal(t, "opendatahub-operator", metadata["components.platform.opendatahub.io/managed-by"], name)
			}
		}
		assert.Equal(t, rbacv1.RoleRef{APIGroup: rbacv1.GroupName, Kind: "ClusterRole", Name: name}, binding.RoleRef)
		assert.Equal(t, []rbacv1.Subject{{
			Kind:      rbacv1.ServiceAccountKind,
			Name:      "odh-dashboard-" + module,
			Namespace: namespaces["applications"],
		}}, binding.Subjects)
	}
}

func TestDashboardChartRBACAllowsCustomRouteHosts(t *testing.T) {
	if _, err := exec.LookPath("helm"); err != nil {
		t.Skip("helm not installed")
	}

	rules, err := renderChartClusterRoleRules(filepath.Join("..", "charts", "dashboard"))
	if err != nil {
		t.Fatalf("render chart ClusterRole: %v", err)
	}

	for _, rule := range rules {
		if stringSliceContains(rule.APIGroups, "route.openshift.io") &&
			stringSliceContains(rule.Resources, "routes/custom-host") &&
			stringSliceContains(rule.Verbs, "create") {
			return
		}
	}

	t.Fatal("expected create permission for route.openshift.io routes/custom-host")
}

func TestDashboardChartXKSCertificateRBACIsNamespaceAndNameScoped(t *testing.T) {
	if _, err := exec.LookPath("helm"); err != nil {
		t.Skip("helm not installed")
	}

	output, err := renderChartTemplate(
		filepath.Join("..", "charts", "dashboard"),
		"--namespace", "operator-namespace",
		"--set", "namePrefix=",
		"--set", "namespace=operator-namespace",
		"--set", "applicationsNamespace=applications-namespace",
		"--set", "xks.enabled=true",
	)
	if err != nil {
		t.Fatalf("render chart: %v", err)
	}

	role, binding := findXKSCertificateRBAC(t, output)
	if role.Namespace != "applications-namespace" {
		t.Fatalf("expected Certificate Role in applications namespace, got %q", role.Namespace)
	}
	if len(role.Rules) != 2 {
		t.Fatalf("expected two Certificate Role rules, got %d", len(role.Rules))
	}
	namedRule, createRule := role.Rules[0], role.Rules[1]
	if !policyRuleEqual(namedRule, rbacv1.PolicyRule{
		APIGroups:     []string{"cert-manager.io"},
		Resources:     []string{"certificates"},
		ResourceNames: []string{"rhaii-dashboard-tls"},
		Verbs:         []string{"get", "list", "watch", "update", "patch", "delete"},
	}) {
		t.Fatalf("unexpected fixed Certificate rule: %#v", namedRule)
	}
	if !policyRuleEqual(createRule, rbacv1.PolicyRule{
		APIGroups: []string{"cert-manager.io"},
		Resources: []string{"certificates"},
		Verbs:     []string{"create"},
	}) {
		t.Fatalf("unexpected Certificate create rule: %#v", createRule)
	}
	if binding.Namespace != "applications-namespace" || binding.RoleRef.Name != role.Name {
		t.Fatalf("RoleBinding must reference the applications-namespace Certificate Role: %#v", binding)
	}
	if len(binding.Subjects) != 1 || binding.Subjects[0].Name != "dashboard-operator" || binding.Subjects[0].Namespace != "operator-namespace" {
		t.Fatalf("RoleBinding must bind the operator ServiceAccount from its namespace: %#v", binding.Subjects)
	}

	clusterRules, err := findChartClusterRoleRules(output, "dashboard-operator-role")
	if err != nil {
		t.Fatalf("render ClusterRole: %v", err)
	}
	for _, rule := range clusterRules {
		if (stringSliceContains(rule.APIGroups, "") || stringSliceContains(rule.APIGroups, "*")) &&
			(stringSliceContains(rule.Resources, "secrets") || stringSliceContains(rule.Resources, "*")) {
			t.Fatal("XKS ClusterRole must not grant Secret access")
		}
		if stringSliceContains(rule.APIGroups, "cert-manager.io") && stringSliceContains(rule.Resources, "certificates") {
			t.Fatal("ClusterRole must not retain Certificate permissions")
		}
	}
	if !containsPolicyRule(clusterRules, rbacv1.PolicyRule{
		APIGroups: []string{"dashboard.opendatahub.io"},
		Resources: []string{"rhaii-dashboard-access"},
		Verbs:     []string{"list"},
	}) {
		t.Fatal("XKS ClusterRole must allow creation of the unbound dashboard access ClusterRole")
	}

	defaultOutput, err := renderChartTemplate(filepath.Join("..", "charts", "dashboard"))
	if err != nil {
		t.Fatalf("render default chart: %v", err)
	}
	if strings.Contains(defaultOutput, "xks-certificate") || strings.Contains(defaultOutput, "rhaii-dashboard-access") {
		t.Fatal("default chart must not render XKS-only RBAC")
	}
}

func TestDashboardChartXKSClusterRBACMatchesRenderedRHAIIBundle(t *testing.T) {
	if _, err := exec.LookPath("helm"); err != nil {
		t.Skip("helm not installed")
	}

	chartDir := filepath.Join("..", "charts", "dashboard")
	output, err := renderChartTemplate(chartDir, "--set", "xks.enabled=true")
	if err != nil {
		t.Fatalf("render XKS chart: %v", err)
	}
	xksRules, err := findChartClusterRoleRules(output, "odh-dashboard-operator-role")
	if err != nil {
		t.Fatalf("render XKS ClusterRole: %v", err)
	}
	defaultOutput, err := renderChartTemplate(chartDir)
	if err != nil {
		t.Fatalf("render default chart: %v", err)
	}
	defaultRules, err := findChartClusterRoleRules(defaultOutput, "odh-dashboard-operator-role")
	if err != nil {
		t.Fatalf("render default ClusterRole: %v", err)
	}

	expected := map[string]sets.Set[string]{"clusterroles": sets.New[string](), "clusterrolebindings": sets.New[string]()}
	kindToResource := map[string]string{"ClusterRole": "clusterroles", "ClusterRoleBinding": "clusterrolebindings"}
	rendered, err := kustomize.NewEngine().Render(filepath.Join("..", "..", "manifests", "distributions", "rhaii"), kustomize.WithNamespace("dashboard-test"))
	if err != nil {
		t.Fatalf("render RHAII bundle: %v", err)
	}
	for _, obj := range rendered {
		if resource, ok := kindToResource[obj.GetKind()]; ok && obj.GetAPIVersion() == rbacv1.SchemeGroupVersion.String() {
			expected[resource].Insert(obj.GetName())
		}
	}

	defaultGrants := clusterRBACMutationGrants(t, defaultRules)
	xksGrants := clusterRBACMutationGrants(t, xksRules)
	for resource := range expected {
		verbs := sets.New[string]()
		for verb := range defaultGrants[resource] {
			verbs.Insert(verb)
		}
		for verb := range xksGrants[resource] {
			verbs.Insert(verb)
		}
		for verb := range verbs {
			want := sets.New[string]()
			if verb == "create" || verb == "patch" || verb == "delete" {
				want = expected[resource]
			}
			got := xksGrants[resource][verb].Difference(defaultGrants[resource][verb])
			if !want.Equal(got) {
				t.Errorf("unexpected XKS-only %s %q grants: want %v, got %v", resource, verb, want, got)
			}
		}
	}
}

func clusterRBACMutationGrants(t *testing.T, rules []rbacv1.PolicyRule) map[string]map[string]sets.Set[string] {
	t.Helper()
	grants := map[string]map[string]sets.Set[string]{
		"clusterroles":        {},
		"clusterrolebindings": {},
	}
	for _, rule := range rules {
		if !stringSliceContains(rule.APIGroups, rbacv1.GroupName) && !stringSliceContains(rule.APIGroups, "*") {
			continue
		}
		for resource, verbs := range grants {
			if !stringSliceContains(rule.Resources, resource) {
				if !stringSliceContains(rule.Resources, "*") {
					continue
				}
				t.Errorf("Cluster RBAC mutation rule must not use wildcard resources: %#v", rule)
			}
			if stringSliceContains(rule.APIGroups, "*") {
				t.Errorf("Cluster RBAC mutation rule must not use wildcard API groups: %#v", rule)
			}
			for _, verb := range rule.Verbs {
				if verb == "get" || verb == "list" || verb == "watch" {
					continue
				}
				if verb == "*" {
					t.Errorf("Cluster RBAC mutation rule must not use wildcard verbs: %#v", rule)
					continue
				}
				if len(rule.ResourceNames) == 0 {
					t.Errorf("Cluster RBAC mutation rule must be name-scoped: %#v", rule)
					continue
				}
				if verbs[verb] == nil {
					verbs[verb] = sets.New[string]()
				}
				verbs[verb].Insert(rule.ResourceNames...)
			}
		}
	}
	return grants
}

func findXKSCertificateRBAC(t *testing.T, rendered string) (rbacv1.Role, rbacv1.RoleBinding) {
	t.Helper()
	var role rbacv1.Role
	var binding rbacv1.RoleBinding
	for _, doc := range strings.Split(rendered, "---") {
		doc = strings.TrimSpace(doc)
		if doc == "" {
			continue
		}
		if strings.Contains(doc, "kind: Role\n") && strings.Contains(doc, "xks-certificate") {
			if err := yaml.Unmarshal([]byte(doc), &role); err != nil {
				t.Fatalf("parse XKS Certificate Role: %v", err)
			}
		}
		if strings.Contains(doc, "kind: RoleBinding") && strings.Contains(doc, "xks-certificate") {
			if err := yaml.Unmarshal([]byte(doc), &binding); err != nil {
				t.Fatalf("parse XKS Certificate RoleBinding: %v", err)
			}
		}
	}
	if role.Name == "" || binding.Name == "" {
		t.Fatal("expected XKS Certificate Role and RoleBinding")
	}
	return role, binding
}

func loadClusterRoleRules(path string) ([]rbacv1.PolicyRule, error) {
	data, err := os.ReadFile(path)
	if err != nil {
		return nil, err
	}

	var role rbacv1.ClusterRole
	if err := yaml.Unmarshal(data, &role); err != nil {
		return nil, err
	}

	return role.Rules, nil
}

func renderChartTemplate(chartDir string, extraArgs ...string) (string, error) {
	args := append([]string{"template", "dashboard", chartDir}, extraArgs...)
	cmd := exec.Command("helm", args...)
	output, err := cmd.Output()
	if err != nil {
		return "", err
	}
	return string(output), nil
}

func renderChartClusterRoleRules(chartDir string) ([]rbacv1.PolicyRule, error) {
	output, err := renderChartTemplate(chartDir, "--namespace", "opendatahub")
	if err != nil {
		return nil, err
	}
	return findChartClusterRoleRules(output, "odh-dashboard-operator-role")
}

func findChartClusterRoleRules(output, name string) ([]rbacv1.PolicyRule, error) {
	for _, doc := range strings.Split(output, "---") {
		doc = strings.TrimSpace(doc)
		if doc == "" || !strings.Contains(doc, "kind: ClusterRole") {
			continue
		}

		var role rbacv1.ClusterRole
		if err := yaml.Unmarshal([]byte(doc), &role); err != nil {
			return nil, err
		}
		if role.Kind == "ClusterRole" && role.Name == name {
			return role.Rules, nil
		}
	}

	return nil, os.ErrNotExist
}

func rulesEqual(a, b []rbacv1.PolicyRule) bool {
	if len(a) != len(b) {
		return false
	}
	for i := range a {
		if !policyRuleEqual(a[i], b[i]) {
			return false
		}
	}
	return true
}

func policyRuleEqual(a, b rbacv1.PolicyRule) bool {
	return stringSliceEqual(a.APIGroups, b.APIGroups) &&
		stringSliceEqual(a.Resources, b.Resources) &&
		stringSliceEqual(a.Verbs, b.Verbs) &&
		stringSliceEqual(a.ResourceNames, b.ResourceNames)
}

func containsPolicyRule(rules []rbacv1.PolicyRule, expected rbacv1.PolicyRule) bool {
	for _, rule := range rules {
		if policyRuleEqual(rule, expected) {
			return true
		}
	}
	return false
}

func stringSliceEqual(a, b []string) bool {
	if len(a) != len(b) {
		return false
	}
	for i := range a {
		if a[i] != b[i] {
			return false
		}
	}
	return true
}

func stringSliceContains(values []string, expected string) bool {
	for _, value := range values {
		if value == expected {
			return true
		}
	}
	return false
}
