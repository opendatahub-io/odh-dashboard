//go:build e2e

package e2e

import (
	"os"
	"strings"
	"testing"

	dashboardv1alpha1 "github.com/opendatahub-io/odh-dashboard/dashboard-operator/api/v1alpha1"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	appsv1 "k8s.io/api/apps/v1"
	authorizationv1 "k8s.io/api/authorization/v1"
	corev1 "k8s.io/api/core/v1"
	"sigs.k8s.io/controller-runtime/pkg/client"
)

func TestE2E_DashboardOperatorSecretRBAC(t *testing.T) {
	unrelated := strings.TrimSpace(os.Getenv("TEST_SECRET_RBAC_UNRELATED_NAMESPACE"))
	expectedTargets := os.Getenv("TEST_SECRET_RBAC_EXPECT_TARGETS")
	if unrelated == "" {
		require.Empty(t, strings.TrimSpace(expectedTargets), "set TEST_SECRET_RBAC_UNRELATED_NAMESPACE when expecting targets")
		t.Skip("set TEST_SECRET_RBAC_UNRELATED_NAMESPACE to verify a rollout with scoped Secret RBAC")
	}
	require.Equal(t, fixtureModeExisting, testFixtureMode, "use the installed Dashboard for rollout verification")
	operatorNamespace := strings.TrimSpace(os.Getenv("TEST_OPERATOR_NAMESPACE"))
	require.NotEmpty(t, operatorNamespace, "set TEST_OPERATOR_NAMESPACE to the installed Dashboard Operator namespace")
	deploymentName := strings.TrimSpace(os.Getenv("TEST_OPERATOR_DEPLOYMENT"))
	if deploymentName == "" {
		deploymentName = defaultOperatorDeployment
	}

	ctx := t.Context()
	deployment := &appsv1.Deployment{}
	require.NoError(t, k8sClient.Get(ctx, client.ObjectKey{Namespace: operatorNamespace, Name: deploymentName}, deployment))
	require.Positive(t, deployment.Status.ReadyReplicas, "operator Deployment needs a ready replica")
	serviceAccount := deployment.Spec.Template.Spec.ServiceAccountName
	require.NotEmpty(t, serviceAccount, "operator Deployment must identify its service account")

	dashboard := &dashboardv1alpha1.Dashboard{}
	require.NoError(t, k8sClient.Get(ctx, client.ObjectKey{Name: dashboardv1alpha1.DashboardInstanceName}, dashboard))
	require.NoError(t, validateExpectedSecretRBACTargets(expectedTargets, dashboard.Spec))
	require.NoError(t, k8sClient.Get(ctx, client.ObjectKey{Name: unrelated}, &corev1.Namespace{}))
	for _, target := range []string{testNamespace, operatorNamespace, dashboard.Spec.NotebooksNamespace, dashboard.Spec.ModelRegistryNamespace} {
		require.NotEqual(t, target, unrelated, "the unrelated namespace must be outside the Dashboard's configured namespaces")
	}

	type permissionCheck struct {
		namespace string
		verbs     []string
		allowed   bool
	}
	checks := []permissionCheck{
		{testNamespace, []string{"get", "list", "create", "update", "patch", "delete"}, true},
	}
	if dashboard.Spec.NotebooksNamespace != "" {
		checks = append(checks, permissionCheck{dashboard.Spec.NotebooksNamespace, []string{"get", "create", "update"}, true})
	} else {
		t.Log("Dashboard has no configured notebooks namespace")
	}
	if dashboard.Spec.ModelRegistryNamespace != "" {
		checks = append(checks, permissionCheck{dashboard.Spec.ModelRegistryNamespace, []string{"get", "list", "create", "patch", "delete"}, true})
	} else {
		t.Log("Dashboard has no configured model-registry namespace")
	}

	secretVerbs := []string{"get", "list", "watch", "create", "update", "patch", "delete", "deletecollection"}
	for _, namespace := range []string{unrelated, ""} {
		checks = append(checks, permissionCheck{namespace, secretVerbs, false})
	}

	for _, check := range checks {
		for _, verb := range check.verbs {
			review := &authorizationv1.SubjectAccessReview{Spec: authorizationv1.SubjectAccessReviewSpec{
				User: "system:serviceaccount:" + operatorNamespace + ":" + serviceAccount,
				Groups: []string{
					"system:serviceaccounts", "system:serviceaccounts:" + operatorNamespace, "system:authenticated",
				},
				ResourceAttributes: &authorizationv1.ResourceAttributes{
					Namespace: check.namespace, Resource: "secrets", Verb: verb,
				},
			}}
			require.NoError(t, k8sClient.Create(ctx, review), "review Secret %s in scope %q", verb, check.namespace)
			require.Empty(t, review.Status.EvaluationError, "review Secret %s in scope %q", verb, check.namespace)
			assert.Equal(t, check.allowed, review.Status.Allowed, "%s Secret %s in scope %q (%s)",
				review.Spec.User, verb, check.namespace, review.Status.Reason)
		}
	}
}
