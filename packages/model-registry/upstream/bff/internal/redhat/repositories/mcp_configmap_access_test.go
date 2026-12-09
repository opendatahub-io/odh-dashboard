package repositories

import (
	"context"
	"errors"
	"testing"

	k8s "github.com/kubeflow/hub/ui/bff/internal/integrations/kubernetes"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	authv1 "k8s.io/api/authorization/v1"
	"k8s.io/apimachinery/pkg/runtime"
	kubefake "k8s.io/client-go/kubernetes/fake"
	authorizationv1 "k8s.io/client-go/kubernetes/typed/authorization/v1"
	k8stesting "k8s.io/client-go/testing"
)

func newFakeMcpConfigMapAccessChecker(reviewErr error, allowed bool) (*McpConfigMapAccessChecker, *kubefake.Clientset) {
	clientset := kubefake.NewSimpleClientset()
	clientset.PrependReactor("create", "*", func(action k8stesting.Action) (bool, runtime.Object, error) {
		if reviewErr != nil {
			return true, nil, reviewErr
		}
		switch review := action.(k8stesting.CreateAction).GetObject().(type) {
		case *authv1.SubjectAccessReview:
			review.Status.Allowed = allowed
			return true, review, nil
		case *authv1.SelfSubjectAccessReview:
			review.Status.Allowed = allowed
			return true, review, nil
		}
		return false, nil, nil
	})
	checker := NewMcpConfigMapAccessChecker()
	checker.authorizationClientFor = func(k8s.KubernetesClientInterface) (authorizationv1.AuthorizationV1Interface, error) {
		return clientset.AuthorizationV1(), nil
	}
	return checker, clientset
}

func sentReview(t *testing.T, clientset *kubefake.Clientset) runtime.Object {
	t.Helper()
	require.Len(t, clientset.Actions(), 1)
	return clientset.Actions()[0].(k8stesting.CreateAction).GetObject()
}

func TestUserCanVerbConfigMapsSendsSubjectAccessReview(t *testing.T) {
	for _, allowed := range []bool{true, false} {
		checker, clientset := newFakeMcpConfigMapAccessChecker(nil, allowed)
		identity := &k8s.RequestIdentity{UserID: "alice", Groups: []string{"team-a", "system:authenticated"}}

		got, err := checker.UserCanVerbConfigMaps(context.Background(), nil, identity, "team-ns", "create")
		require.NoError(t, err)
		assert.Equal(t, allowed, got)

		review, ok := sentReview(t, clientset).(*authv1.SubjectAccessReview)
		require.True(t, ok, "a review about another user is a SubjectAccessReview")
		assert.Equal(t, authv1.SubjectAccessReviewSpec{
			User:   "alice",
			Groups: []string{"team-a", "system:authenticated"},
			ResourceAttributes: &authv1.ResourceAttributes{
				Verb:      "create",
				Group:     "",
				Resource:  "configmaps",
				Namespace: "team-ns",
			},
		}, review.Spec)
	}
}

func TestUserCanVerbConfigMapsNeedsAUser(t *testing.T) {
	for name, identity := range map[string]*k8s.RequestIdentity{
		"no identity": nil,
		"no user":     {Groups: []string{"team-a"}},
	} {
		t.Run(name, func(t *testing.T) {
			checker, clientset := newFakeMcpConfigMapAccessChecker(nil, true)

			got, err := checker.UserCanVerbConfigMaps(context.Background(), nil, identity, "team-ns", "create")
			require.Error(t, err)
			assert.False(t, got)
			assert.Empty(t, clientset.Actions(), "no review is sent without a user to ask about")
		})
	}
}

func TestCallerCanVerbConfigMapsSendsSelfSubjectAccessReview(t *testing.T) {
	for _, allowed := range []bool{true, false} {
		checker, clientset := newFakeMcpConfigMapAccessChecker(nil, allowed)

		got, err := checker.CallerCanVerbConfigMaps(context.Background(), nil, "team-ns", "create")
		require.NoError(t, err)
		assert.Equal(t, allowed, got)

		review, ok := sentReview(t, clientset).(*authv1.SelfSubjectAccessReview)
		require.True(t, ok, "a review about the token's owner is a SelfSubjectAccessReview")
		assert.Equal(t, authv1.SelfSubjectAccessReviewSpec{
			ResourceAttributes: &authv1.ResourceAttributes{
				Verb:      "create",
				Group:     "",
				Resource:  "configmaps",
				Namespace: "team-ns",
			},
		}, review.Spec)
	}
}

func TestConfigMapAccessReviewFailureIsNotADenial(t *testing.T) {
	checker, _ := newFakeMcpConfigMapAccessChecker(errors.New("connection reset"), true)

	_, err := checker.UserCanVerbConfigMaps(context.Background(), nil, &k8s.RequestIdentity{UserID: "alice"}, "team-ns", "create")
	assert.ErrorContains(t, err, "failed to check ConfigMap access: connection reset")

	_, err = checker.CallerCanVerbConfigMaps(context.Background(), nil, "team-ns", "create")
	assert.ErrorContains(t, err, "failed to check ConfigMap access: connection reset")
}

func TestConfigMapAccessCheckerClientFailure(t *testing.T) {
	checker := NewMcpConfigMapAccessChecker()
	checker.authorizationClientFor = func(k8s.KubernetesClientInterface) (authorizationv1.AuthorizationV1Interface, error) {
		return nil, errors.New("no config")
	}

	_, err := checker.CallerCanVerbConfigMaps(context.Background(), nil, "team-ns", "create")
	assert.EqualError(t, err, "no config")
}
