package kubernetes

import (
	"context"
	"fmt"
	"io"
	"log/slog"
	"testing"

	authnv1 "k8s.io/api/authentication/v1"
	authv1 "k8s.io/api/authorization/v1"
	"k8s.io/apimachinery/pkg/runtime"
	kubernetesfake "k8s.io/client-go/kubernetes/fake"
	k8stesting "k8s.io/client-go/testing"
)

func TestTokenKubernetesClientGetUserPreservesNamespaceQualifiedServiceAccount(t *testing.T) {
	const username = "system:serviceaccount:team-a:worker"
	clientset := kubernetesfake.NewSimpleClientset()
	clientset.PrependReactor("create", "selfsubjectreviews", func(k8stesting.Action) (bool, runtime.Object, error) {
		return true, &authnv1.SelfSubjectReview{
			Status: authnv1.SelfSubjectReviewStatus{
				UserInfo: authnv1.UserInfo{Username: username},
			},
		}, nil
	})

	client := &TokenKubernetesClient{
		SharedClientLogic: SharedClientLogic{
			Client: clientset,
			Logger: slog.New(slog.NewTextHandler(io.Discard, nil)),
		},
	}

	got, err := client.GetUser(nil)
	if err != nil {
		t.Fatalf("GetUser() error = %v", err)
	}
	if got != username {
		t.Fatalf("GetUser() = %q, want namespace-qualified identity %q", got, username)
	}
}

func TestGetRegistryAccessUsesProjectRegistryReviews(t *testing.T) {
	clientset := kubernetesfake.NewSimpleClientset()
	var verbs []string
	clientset.PrependReactor("create", "selfsubjectaccessreviews", func(action k8stesting.Action) (bool, runtime.Object, error) {
		createAction, ok := action.(k8stesting.CreateAction)
		if !ok {
			t.Fatalf("unexpected action %T", action)
		}
		sar, ok := createAction.GetObject().(*authv1.SelfSubjectAccessReview)
		if !ok || sar.Spec.ResourceAttributes == nil {
			t.Fatal("review did not include resource attributes")
		}
		attr := sar.Spec.ResourceAttributes
		if attr.Group != registryAPIGroup || attr.Resource != registryResource || attr.Namespace != "project-a" || attr.Name != "" || attr.Subresource != "" || attr.Version != "" {
			t.Fatalf("unexpected attributes: %#v", attr)
		}
		verbs = append(verbs, attr.Verb)
		sar.Status.Allowed = attr.Verb == "create"
		return true, sar, nil
	})

	client := &TokenKubernetesClient{
		SharedClientLogic: SharedClientLogic{
			Client: clientset,
			Logger: slog.New(slog.NewTextHandler(io.Discard, nil)),
		},
	}
	access, err := client.GetRegistryAccess(context.Background(), "project-a")
	if err != nil {
		t.Fatalf("GetRegistryAccess() error = %v", err)
	}
	if !access.Create || access.Patch || access.Delete {
		t.Fatalf("GetRegistryAccess() = %+v", access)
	}
	if len(verbs) != 3 || verbs[0] != "create" || verbs[1] != "patch" || verbs[2] != "delete" {
		t.Fatalf("review verbs = %v", verbs)
	}
}

func TestGetRegistryAccessStopsWhenAReviewFails(t *testing.T) {
	clientset := kubernetesfake.NewSimpleClientset()
	calls := 0
	clientset.PrependReactor("create", "selfsubjectaccessreviews", func(k8stesting.Action) (bool, runtime.Object, error) {
		calls++
		return true, nil, fmt.Errorf("apiserver unavailable")
	})
	client := &TokenKubernetesClient{
		SharedClientLogic: SharedClientLogic{
			Client: clientset,
			Logger: slog.New(slog.NewTextHandler(io.Discard, nil)),
		},
	}

	access, err := client.GetRegistryAccess(context.Background(), "project-a")
	if err == nil {
		t.Fatal("expected review failure")
	}
	if access != (RegistryAccess{}) {
		t.Fatalf("partial access returned: %+v", access)
	}
	if calls != 1 {
		t.Fatalf("review calls = %d, want 1", calls)
	}
}
