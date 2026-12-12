package controller

import (
	"bufio"
	"bytes"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	rbacv1 "k8s.io/api/rbac/v1"
	utilyaml "k8s.io/apimachinery/pkg/util/yaml"
	"sigs.k8s.io/yaml"
)

// TestOperatorRoleCoversDeployedClusterRoles mirrors the API server's RBAC escalation
// check: the operator SA holds neither escalate nor bind, so every rule in a ClusterRole
// it applies must be covered by its own role, or the apply is rejected and the Dashboard
// never becomes ready. resourceNames matter: holding get on apiservers/cluster does not
// cover an unscoped get on apiservers (RHOAIENG-102323).
func TestOperatorRoleCoversDeployedClusterRoles(t *testing.T) {
	operatorRole := readClusterRole(t, filepath.Join("..", "..", "config", "rbac", "role.yaml"))

	roles := readManifestClusterRoles(t, filepath.Join("..", "..", "..", "manifests"))
	require.True(t, slices.ContainsFunc(roles, func(role *rbacv1.ClusterRole) bool {
		return role.Name == "odh-dashboard-notebooks"
	}), "notebooks ClusterRole not found")

	for _, role := range roles {
		// The RHAII access role is rendered only on XKS. Its narrowly scoped
		// synthetic permission belongs exclusively to the XKS Helm installation
		// path, which chart_sync_test.go verifies. It must not leak into the
		// generic Kustomize ClusterRole used by the other platforms.
		if role.Name == "rhaii-dashboard-access" {
			continue
		}
		t.Run(role.Name, func(t *testing.T) {
			assert.Empty(t, uncoveredPermissions(role.Rules, operatorRole.Rules),
				"operator role must hold these permissions to apply this ClusterRole")
		})
	}
}

// TestXKSAccessClusterRoleRequiresOnlyItsSyntheticPermission documents the one
// exception to the generic escalation contract. The chart test verifies that
// this precise permission is emitted only with xks.enabled=true.
func TestXKSAccessClusterRoleRequiresOnlyItsSyntheticPermission(t *testing.T) {
	roles := readManifestClusterRoles(t, filepath.Join("..", "..", "..", "manifests"))
	accessRole, found := findClusterRole(roles, "rhaii-dashboard-access")
	require.True(t, found, "RHAII access ClusterRole not found")

	xksGrant := rbacv1.PolicyRule{
		APIGroups: []string{"dashboard.opendatahub.io"},
		Resources: []string{"rhaii-dashboard-access"},
		Verbs:     []string{"list"},
	}
	assert.Empty(t, uncoveredPermissions(accessRole.Rules, []rbacv1.PolicyRule{xksGrant}),
		"XKS synthetic permission must cover the unbound RHAII access ClusterRole")
}

func TestModuleSecretRBACIsInstallerOwned(t *testing.T) {
	path := filepath.Join("..", "..", "config", "rbac", "module-secret-rbac.yaml")
	data, err := os.ReadFile(path)
	require.NoError(t, err)

	expectedRoles := map[string]bool{
		"dashboard-notebooks-secrets": false,
		"dashboard-gen-ai-secrets":    false,
		"dashboard-autorag-secrets":   false,
	}
	expectedBindings := map[string]bool{
		"dashboard-notebooks-secrets": false,
		"dashboard-gen-ai-secrets":    false,
		"dashboard-autorag-secrets":   false,
	}

	reader := utilyaml.NewYAMLReader(bufio.NewReader(bytes.NewReader(data)))
	for {
		doc, err := reader.Read()
		if errors.Is(err, io.EOF) {
			break
		}
		require.NoError(t, err)

		var parsed any
		require.NoError(t, yaml.Unmarshal(doc, &parsed))
		object, ok := parsed.(map[string]any)
		require.True(t, ok)
		kind, _ := object["kind"].(string)
		metadata, _ := object["metadata"].(map[string]any)
		name, _ := metadata["name"].(string)

		switch kind {
		case "ClusterRole":
			if _, wanted := expectedRoles[name]; !wanted {
				continue
			}
			var role rbacv1.ClusterRole
			require.NoError(t, yaml.Unmarshal(doc, &role))
			hasSecretRule := false
			for _, rule := range role.Rules {
				if slices.Contains(rule.Resources, "secrets") {
					hasSecretRule = true
					break
				}
			}
			assert.True(t, hasSecretRule, "installer-owned ClusterRole %s must grant Secret access", name)
			if name == "dashboard-notebooks-secrets" {
				for _, rule := range role.Rules {
					if slices.Contains(rule.Resources, "secrets") {
						assert.False(t, slices.Contains(rule.Verbs, "watch"),
							"notebooks does not watch Secrets and must not receive watch")
					}
				}
			}
			expectedRoles[name] = true
		case "ClusterRoleBinding":
			if _, wanted := expectedBindings[name]; !wanted {
				continue
			}
			expectedBindings[name] = true
		}
	}

	for name, found := range expectedRoles {
		assert.True(t, found, "expected installer-owned module Secret ClusterRole %s", name)
	}
	for name, found := range expectedBindings {
		assert.True(t, found, "expected installer-owned module Secret ClusterRoleBinding %s", name)
	}

	runtimeClusterRoles := readManifestClusterRoles(t, filepath.Join("..", "..", "..", "manifests"))
	for _, role := range runtimeClusterRoles {
		for _, rule := range role.Rules {
			assert.False(t, slices.Contains(rule.Resources, "secrets"),
				"runtime-applied module ClusterRole %s must not grant Secret access; installer-owned Secret RBAC must be used instead", role.Name)
		}
	}
}

func TestOperatorRoleDoesNotAllowImpersonation(t *testing.T) {
	operatorRole := readClusterRole(t, filepath.Join("..", "..", "config", "rbac", "role.yaml"))

	for _, rule := range operatorRole.Rules {
		assert.False(t, ruleAllowsImpersonation(rule),
			"operator ClusterRole must not grant impersonation; apiGroups=%v resources=%v resourceNames=%v",
			rule.APIGroups, rule.Resources, rule.ResourceNames)
	}
}

func TestRuleAllowsImpersonation(t *testing.T) {
	tests := []struct {
		name string
		rule rbacv1.PolicyRule
		want bool
	}{
		{
			name: "explicit impersonate",
			rule: rbacv1.PolicyRule{APIGroups: []string{"apps"}, Resources: []string{"deployments"}, Verbs: []string{"impersonate"}},
			want: true,
		},
		{
			name: "wildcard verb on core users",
			rule: rbacv1.PolicyRule{APIGroups: []string{""}, Resources: []string{"users"}, Verbs: []string{"*"}},
			want: true,
		},
		{
			name: "wildcard group and resource",
			rule: rbacv1.PolicyRule{APIGroups: []string{"*"}, Resources: []string{"*"}, Verbs: []string{"*"}},
			want: true,
		},
		{
			name: "wildcard verb on UID",
			rule: rbacv1.PolicyRule{APIGroups: []string{"authentication.k8s.io"}, Resources: []string{"uids"}, Verbs: []string{"*"}},
			want: true,
		},
		{
			name: "wildcard verb on user extra",
			rule: rbacv1.PolicyRule{APIGroups: []string{"authentication.k8s.io"}, Resources: []string{"userextras/scopes"}, Verbs: []string{"*"}},
			want: true,
		},
		{
			name: "wildcard verb on unrelated core resource",
			rule: rbacv1.PolicyRule{APIGroups: []string{""}, Resources: []string{"configmaps"}, Verbs: []string{"*"}},
		},
		{
			name: "wildcard verb on unrelated API group",
			rule: rbacv1.PolicyRule{APIGroups: []string{"apps"}, Resources: []string{"users"}, Verbs: []string{"*"}},
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			assert.Equal(t, tt.want, ruleAllowsImpersonation(tt.rule))
		})
	}
}

func ruleAllowsImpersonation(rule rbacv1.PolicyRule) bool {
	if slices.Contains(rule.Verbs, "impersonate") {
		return true
	}
	if !slices.Contains(rule.Verbs, "*") {
		return false
	}

	for _, resource := range rule.Resources {
		if containsOrWildcard(rule.APIGroups, "") &&
			(resource == "*" || slices.Contains([]string{"users", "groups", "serviceaccounts"}, resource)) {
			return true
		}
		if containsOrWildcard(rule.APIGroups, "authentication.k8s.io") &&
			(resource == "*" || resource == "uids" || strings.HasPrefix(resource, "userextras/")) {
			return true
		}
	}
	return false
}

func TestUncoveredPermissions(t *testing.T) {
	apiServers := func(verbs, names []string) rbacv1.PolicyRule {
		return rbacv1.PolicyRule{
			APIGroups: []string{"config.openshift.io"}, Resources: []string{"apiservers"},
			Verbs: verbs, ResourceNames: names,
		}
	}
	scopedGet := apiServers([]string{"get"}, []string{"cluster"})
	unscopedGet := apiServers([]string{"get"}, nil)
	metrics := rbacv1.PolicyRule{NonResourceURLs: []string{"/metrics"}, Verbs: []string{"get"}}

	tests := []struct {
		name  string
		grant rbacv1.PolicyRule
		held  []rbacv1.PolicyRule
		want  []string
	}{
		{name: "identical scoped grant", grant: scopedGet, held: []rbacv1.PolicyRule{scopedGet}},
		{name: "scoped grant from unscoped hold", grant: scopedGet, held: []rbacv1.PolicyRule{unscopedGet}},
		{
			name: "unscoped grant from scoped hold", grant: unscopedGet, held: []rbacv1.PolicyRule{scopedGet},
			want: []string{"get config.openshift.io/apiservers"},
		},
		{
			name: "other resource name", grant: apiServers([]string{"get"}, []string{"other"}), held: []rbacv1.PolicyRule{scopedGet},
			want: []string{"get config.openshift.io/apiservers/other"},
		},
		{
			name: "missing verb", grant: apiServers([]string{"list"}, nil), held: []rbacv1.PolicyRule{unscopedGet},
			want: []string{"list config.openshift.io/apiservers"},
		},
		{
			name: "wildcard hold", grant: unscopedGet,
			held: []rbacv1.PolicyRule{{APIGroups: []string{"*"}, Resources: []string{"*"}, Verbs: []string{"*"}}},
		},
		{name: "non-resource URL held", grant: metrics, held: []rbacv1.PolicyRule{metrics}},
		{
			name: "non-resource URL under held prefix", grant: metrics,
			held: []rbacv1.PolicyRule{{NonResourceURLs: []string{"/met*"}, Verbs: []string{"get"}}},
		},
		{
			name: "non-resource URL not held", grant: metrics,
			held: []rbacv1.PolicyRule{{NonResourceURLs: []string{"/healthz"}, Verbs: []string{"get"}}},
			want: []string{"get /metrics"},
		},
		{
			name: "non-resource URL missing verb", grant: metrics,
			held: []rbacv1.PolicyRule{{NonResourceURLs: []string{"/metrics"}, Verbs: []string{"post"}}},
			want: []string{"get /metrics"},
		},
		{
			name: "resource wildcard does not cover non-resource URL", grant: metrics,
			held: []rbacv1.PolicyRule{{APIGroups: []string{"*"}, Resources: []string{"*"}, Verbs: []string{"*"}}},
			want: []string{"get /metrics"},
		},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			assert.Equal(t, tt.want, uncoveredPermissions([]rbacv1.PolicyRule{tt.grant}, tt.held))
		})
	}
}

func readClusterRole(t *testing.T, path string) *rbacv1.ClusterRole {
	t.Helper()
	data, err := os.ReadFile(path)
	require.NoError(t, err)
	role := &rbacv1.ClusterRole{}
	require.NoError(t, yaml.Unmarshal(data, role))
	require.NotEmpty(t, role.Rules, "%s has no rules", path)
	return role
}

// readManifestClusterRoles returns every ClusterRole document under dir, including those in
// multi-document files. Kustomize JSON patches are lists, so they are skipped.
func readManifestClusterRoles(t *testing.T, dir string) []*rbacv1.ClusterRole {
	t.Helper()
	var roles []*rbacv1.ClusterRole
	err := filepath.WalkDir(dir, func(path string, entry fs.DirEntry, err error) error {
		if err != nil || entry.IsDir() || filepath.Ext(path) != ".yaml" {
			return err
		}
		data, err := os.ReadFile(path)
		if err != nil {
			return err
		}
		reader := utilyaml.NewYAMLReader(bufio.NewReader(bytes.NewReader(data)))
		for {
			doc, err := reader.Read()
			if errors.Is(err, io.EOF) {
				return nil
			}
			if err != nil {
				return fmt.Errorf("reading %s: %w", path, err)
			}
			var parsed any
			if err := yaml.Unmarshal(doc, &parsed); err != nil {
				return fmt.Errorf("parsing %s: %w", path, err)
			}
			if object, ok := parsed.(map[string]any); !ok || object["kind"] != "ClusterRole" {
				continue
			}
			role := &rbacv1.ClusterRole{}
			if err := yaml.Unmarshal(doc, role); err != nil {
				return fmt.Errorf("parsing %s: %w", path, err)
			}
			roles = append(roles, role)
		}
	})
	require.NoError(t, err)
	return roles
}

func findClusterRole(roles []*rbacv1.ClusterRole, name string) (*rbacv1.ClusterRole, bool) {
	for _, role := range roles {
		if role.Name == name {
			return role, true
		}
	}
	return nil, false
}

// uncoveredPermissions returns each permission in grants that held does not cover, one
// entry per verb/group/resource/resourceName or verb/URL so a failure names exactly what
// is missing.
func uncoveredPermissions(grants, held []rbacv1.PolicyRule) []string {
	var uncovered []string
	for _, grant := range grants {
		for _, verb := range grant.Verbs {
			for _, url := range grant.NonResourceURLs {
				covered := slices.ContainsFunc(held, func(rule rbacv1.PolicyRule) bool {
					return nonResourceRuleCovers(rule, verb, url)
				})
				if !covered {
					uncovered = append(uncovered, fmt.Sprintf("%s %s", verb, url))
				}
			}
		}
		names := grant.ResourceNames
		if len(names) == 0 {
			names = []string{""}
		}
		for _, verb := range grant.Verbs {
			for _, group := range grant.APIGroups {
				for _, resource := range grant.Resources {
					for _, name := range names {
						covered := slices.ContainsFunc(held, func(rule rbacv1.PolicyRule) bool {
							return ruleCovers(rule, verb, group, resource, name)
						})
						if covered {
							continue
						}
						permission := fmt.Sprintf("%s %s/%s", verb, group, resource)
						if name != "" {
							permission += "/" + name
						}
						uncovered = append(uncovered, permission)
					}
				}
			}
		}
	}
	return uncovered
}

// ruleCovers reports whether rule allows the permission. An empty name is a grant with no
// resourceNames, which only a rule that also has no resourceNames can cover.
func ruleCovers(rule rbacv1.PolicyRule, verb, group, resource, name string) bool {
	if !containsOrWildcard(rule.Verbs, verb) || !containsOrWildcard(rule.APIGroups, group) ||
		!containsOrWildcard(rule.Resources, resource) {
		return false
	}
	return len(rule.ResourceNames) == 0 || (name != "" && slices.Contains(rule.ResourceNames, name))
}

// nonResourceRuleCovers reports whether rule allows verb on url. Only nonResourceURLs can
// grant a URL, and as in the API server a trailing * matches any URL with that prefix.
func nonResourceRuleCovers(rule rbacv1.PolicyRule, verb, url string) bool {
	if !containsOrWildcard(rule.Verbs, verb) {
		return false
	}
	return slices.ContainsFunc(rule.NonResourceURLs, func(pattern string) bool {
		prefix, wildcard := strings.CutSuffix(pattern, "*")
		return pattern == url || (wildcard && strings.HasPrefix(url, prefix))
	})
}

func containsOrWildcard(values []string, value string) bool {
	return slices.Contains(values, "*") || slices.Contains(values, value)
}
