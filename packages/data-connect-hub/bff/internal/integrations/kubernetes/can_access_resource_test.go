package kubernetes

import (
	"context"
	"log/slog"
	"strings"
	"testing"

	authv1 "k8s.io/api/authorization/v1"
	"k8s.io/apimachinery/pkg/runtime"
	"k8s.io/client-go/kubernetes/fake"
	k8stesting "k8s.io/client-go/testing"
)

// fixedAccessReviewReactor returns the same status for both SubjectAccessReview and
// SelfSubjectAccessReview create calls.
func fixedAccessReviewReactor(t *testing.T, status authv1.SubjectAccessReviewStatus) k8stesting.ReactionFunc {
	t.Helper()
	return func(action k8stesting.Action) (bool, runtime.Object, error) {
		createAction, ok := action.(k8stesting.CreateAction)
		if !ok {
			t.Fatalf("unexpected action type %T", action)
		}
		switch object := createAction.GetObject().(type) {
		case *authv1.SubjectAccessReview:
			return true, &authv1.SubjectAccessReview{Status: status}, nil
		case *authv1.SelfSubjectAccessReview:
			return true, &authv1.SelfSubjectAccessReview{Status: status}, nil
		default:
			t.Fatalf("unexpected object type %T", object)
		}
		return true, nil, nil
	}
}

func TestCanAccessResourceConclusiveAndInconclusiveStatus(t *testing.T) {
	tests := []struct {
		name        string
		status      authv1.SubjectAccessReviewStatus
		wantAllowed bool
		wantErr     bool
	}{
		{
			name:        "allowed",
			status:      authv1.SubjectAccessReviewStatus{Allowed: true},
			wantAllowed: true,
		},
		{
			name:   "denied without an evaluation error",
			status: authv1.SubjectAccessReviewStatus{Allowed: false},
		},
		{
			name:   "explicitly denied",
			status: authv1.SubjectAccessReviewStatus{Allowed: false, Denied: true},
		},
		{
			name:        "allowed with an evaluation diagnostic",
			status:      authv1.SubjectAccessReviewStatus{Allowed: true, EvaluationError: "partial authorizer failure"},
			wantAllowed: true,
		},
		{
			name:   "denied with an evaluation diagnostic",
			status: authv1.SubjectAccessReviewStatus{Allowed: false, Denied: true, EvaluationError: "partial authorizer failure"},
		},
		{
			name:    "inconclusive evaluation error",
			status:  authv1.SubjectAccessReviewStatus{Allowed: false, Denied: false, EvaluationError: "authorizer unavailable"},
			wantErr: true,
		},
	}

	for _, tt := range tests {
		t.Run("internal/"+tt.name, func(t *testing.T) {
			client := fake.NewSimpleClientset()
			client.PrependReactor("create", "subjectaccessreviews", fixedAccessReviewReactor(t, tt.status))
			k8sClient := &InternalKubernetesClient{
				SharedClientLogic: SharedClientLogic{Client: client, Logger: slog.Default()},
			}

			allowed, err := k8sClient.CanAccessResource(
				context.Background(), &RequestIdentity{UserID: "user"}, "project", "get", "group", "resource",
			)
			assertAccessResult(t, allowed, err, tt.wantAllowed, tt.wantErr)
		})

		t.Run("token/"+tt.name, func(t *testing.T) {
			client := fake.NewSimpleClientset()
			client.PrependReactor("create", "selfsubjectaccessreviews", fixedAccessReviewReactor(t, tt.status))
			k8sClient := &TokenKubernetesClient{
				SharedClientLogic: SharedClientLogic{Client: client, Logger: slog.Default()},
			}

			allowed, err := k8sClient.CanAccessResource(
				context.Background(), nil, "project", "get", "group", "resource",
			)
			assertAccessResult(t, allowed, err, tt.wantAllowed, tt.wantErr)
		})
	}
}

func assertAccessResult(t *testing.T, allowed bool, err error, wantAllowed, wantErr bool) {
	t.Helper()
	if wantErr {
		if err == nil {
			t.Fatal("expected an error for an inconclusive access review")
		}
		if allowed {
			t.Fatal("expected an inconclusive review to report no access")
		}
		if !strings.Contains(err.Error(), "evaluation") {
			t.Fatalf("expected the evaluation error to be surfaced, got %v", err)
		}
		return
	}
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if allowed != wantAllowed {
		t.Fatalf("allowed = %v, want %v", allowed, wantAllowed)
	}
}
