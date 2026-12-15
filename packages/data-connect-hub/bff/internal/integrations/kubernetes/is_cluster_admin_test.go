package kubernetes

import (
	"context"
	"log/slog"
	"testing"

	authv1 "k8s.io/api/authorization/v1"
	"k8s.io/apimachinery/pkg/runtime"
	"k8s.io/client-go/kubernetes/fake"
	k8stesting "k8s.io/client-go/testing"
)

// coreOnlyWildcardAuthorizer simulates a user with wildcard access in the core API group only:
// group "" is allowed, but group "*" (all groups) is denied.
func coreOnlyWildcardAuthorizer(t *testing.T, captured **authv1.ResourceAttributes) k8stesting.ReactionFunc {
	t.Helper()
	return func(action k8stesting.Action) (bool, runtime.Object, error) {
		createAction, ok := action.(k8stesting.CreateAction)
		if !ok {
			t.Fatalf("unexpected action type %T", action)
		}
		switch sar := createAction.GetObject().(type) {
		case *authv1.SubjectAccessReview:
			*captured = sar.Spec.ResourceAttributes
			return true, &authv1.SubjectAccessReview{
				Status: authv1.SubjectAccessReviewStatus{
					Allowed: sar.Spec.ResourceAttributes.Group != "*",
				},
			}, nil
		case *authv1.SelfSubjectAccessReview:
			*captured = sar.Spec.ResourceAttributes
			return true, &authv1.SelfSubjectAccessReview{
				Status: authv1.SubjectAccessReviewStatus{
					Allowed: sar.Spec.ResourceAttributes.Group != "*",
				},
			}, nil
		default:
			t.Fatalf("unexpected object type %T", sar)
		}
		return true, nil, nil
	}
}

func assertWildcardResourceAttributes(t *testing.T, attributes *authv1.ResourceAttributes) {
	t.Helper()
	if attributes == nil {
		t.Fatal("expected resource attributes in the access review")
	}
	if attributes.Verb != "*" || attributes.Group != "*" || attributes.Resource != "*" {
		t.Fatalf("expected wildcard verb/group/resource, got %+v", attributes)
	}
}

func TestInternalIsClusterAdminRequiresEveryAPIGroup(t *testing.T) {
	client := fake.NewSimpleClientset()
	var captured *authv1.ResourceAttributes
	client.PrependReactor(
		"create", "subjectaccessreviews", coreOnlyWildcardAuthorizer(t, &captured),
	)
	k8sClient := &InternalKubernetesClient{
		SharedClientLogic: SharedClientLogic{Client: client, Logger: slog.Default()},
	}

	allowed, err := k8sClient.IsClusterAdmin(context.Background(), &RequestIdentity{UserID: "core-wildcard-user"})
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if allowed {
		t.Fatal("a wildcard core-group user must not be treated as a cluster admin")
	}
	assertWildcardResourceAttributes(t, captured)
}

func TestTokenIsClusterAdminRequiresEveryAPIGroup(t *testing.T) {
	client := fake.NewSimpleClientset()
	var captured *authv1.ResourceAttributes
	client.PrependReactor(
		"create", "selfsubjectaccessreviews", coreOnlyWildcardAuthorizer(t, &captured),
	)
	k8sClient := &TokenKubernetesClient{
		SharedClientLogic: SharedClientLogic{Client: client, Logger: slog.Default()},
	}

	allowed, err := k8sClient.IsClusterAdmin(context.Background(), nil)
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if allowed {
		t.Fatal("a wildcard core-group user must not be treated as a cluster admin")
	}
	assertWildcardResourceAttributes(t, captured)
}

func TestIsClusterAdminAllowsWildcardAllGroups(t *testing.T) {
	client := fake.NewSimpleClientset()
	client.PrependReactor("create", "subjectaccessreviews", func(action k8stesting.Action) (bool, runtime.Object, error) {
		createAction := action.(k8stesting.CreateAction)
		sar := createAction.GetObject().(*authv1.SubjectAccessReview)
		return true, &authv1.SubjectAccessReview{
			Status: authv1.SubjectAccessReviewStatus{
				Allowed: sar.Spec.ResourceAttributes.Group == "*",
			},
		}, nil
	})
	k8sClient := &InternalKubernetesClient{
		SharedClientLogic: SharedClientLogic{Client: client, Logger: slog.Default()},
	}

	allowed, err := k8sClient.IsClusterAdmin(context.Background(), &RequestIdentity{UserID: "cluster-admin"})
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if !allowed {
		t.Fatal("expected a wildcard all-groups user to be treated as a cluster admin")
	}
}
