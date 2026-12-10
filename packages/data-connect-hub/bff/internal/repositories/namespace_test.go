package repositories

import (
	"context"
	"errors"
	"reflect"
	"sort"
	"strings"
	"sync"
	"testing"

	k8s "github.com/opendatahub-io/data-connect-hub/bff/internal/integrations/kubernetes"
	corev1 "k8s.io/api/core/v1"
	metav1 "k8s.io/apimachinery/pkg/apis/meta/v1"
)

type fakeNamespaceAccessClient struct {
	namespaces      []corev1.Namespace
	clusterAdmin    bool
	clusterAdminErr error
	allowed         map[string]bool
	checkErr        error

	mu             sync.Mutex
	canAccessCalls []string
}

func (f *fakeNamespaceAccessClient) GetNamespaces(context.Context, *k8s.RequestIdentity) ([]corev1.Namespace, error) {
	return f.namespaces, nil
}

func (f *fakeNamespaceAccessClient) CanAccessResource(_ context.Context, _ *k8s.RequestIdentity, namespace, verb, group, resource string) (bool, error) {
	f.mu.Lock()
	f.canAccessCalls = append(f.canAccessCalls, strings.Join([]string{namespace, verb, group, resource}, "|"))
	f.mu.Unlock()
	if f.checkErr != nil {
		return false, f.checkErr
	}
	return f.allowed[strings.Join([]string{namespace, verb, group, resource}, "|")], nil
}

func (f *fakeNamespaceAccessClient) IsClusterAdmin(*k8s.RequestIdentity) (bool, error) {
	return f.clusterAdmin, f.clusterAdminErr
}

func (f *fakeNamespaceAccessClient) GetUser(*k8s.RequestIdentity) (string, error) { return "user", nil }

func (f *fakeNamespaceAccessClient) SecretExists(context.Context, string, string) (bool, error) {
	return false, nil
}

func (f *fakeNamespaceAccessClient) GetSecretData(context.Context, string, string) (map[string]string, error) {
	return nil, nil
}

func (f *fakeNamespaceAccessClient) UpdateSecretData(context.Context, string, string, map[string]string) (string, map[string]string, error) {
	return "", nil, nil
}

func (f *fakeNamespaceAccessClient) RestoreSecretData(context.Context, string, string, string, map[string]string) error {
	return nil
}

func (f *fakeNamespaceAccessClient) calls() []string {
	f.mu.Lock()
	defer f.mu.Unlock()
	calls := append([]string{}, f.canAccessCalls...)
	sort.Strings(calls)
	return calls
}

func namespaceList(names ...string) []corev1.Namespace {
	namespaces := make([]corev1.Namespace, 0, len(names))
	for _, name := range names {
		namespaces = append(namespaces, corev1.Namespace{ObjectMeta: metav1.ObjectMeta{Name: name}})
	}
	return namespaces
}

func accessKey(namespace, verb, resource string) string {
	return strings.Join([]string{namespace, verb, "dataconnecthub.opendatahub.io", resource}, "|")
}

var connectionChecks = []NamespaceAccessCheck{
	{Verb: "create", Group: "dataconnecthub.opendatahub.io", Resource: "data-connections"},
	{Verb: "get", Group: "dataconnecthub.opendatahub.io", Resource: "data-connection-types"},
}

func TestGetNamespacesWithAccessClusterAdminSkipsChecks(t *testing.T) {
	client := &fakeNamespaceAccessClient{
		namespaces:   namespaceList("zeta", "alpha"),
		clusterAdmin: true,
	}
	repository := NewNamespaceRepository()

	result, err := repository.GetNamespacesWithAccess(context.Background(), client, &k8s.RequestIdentity{}, connectionChecks)
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if got := []string{result[0].Name, result[1].Name}; !reflect.DeepEqual(got, []string{"zeta", "alpha"}) {
		t.Fatalf("expected all namespaces in original order, got %v", got)
	}
	if calls := client.calls(); len(calls) != 0 {
		t.Fatalf("expected no access checks for cluster admin, got %v", calls)
	}
}

func TestGetNamespacesWithAccessFiltersByAllChecks(t *testing.T) {
	client := &fakeNamespaceAccessClient{
		namespaces: namespaceList("allowed", "partial", "denied"),
		allowed: map[string]bool{
			accessKey("allowed", "create", "data-connections"):   true,
			accessKey("allowed", "get", "data-connection-types"): true,
			accessKey("partial", "create", "data-connections"):   true,
			accessKey("partial", "get", "data-connection-types"): false,
			accessKey("denied", "create", "data-connections"):    false,
		},
	}
	repository := NewNamespaceRepository()

	result, err := repository.GetNamespacesWithAccess(context.Background(), client, &k8s.RequestIdentity{}, connectionChecks)
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if len(result) != 1 || result[0].Name != "allowed" {
		t.Fatalf("expected only the fully allowed namespace, got %+v", result)
	}
}

func TestGetNamespacesWithAccessTreatsCheckErrorsAsDenied(t *testing.T) {
	client := &fakeNamespaceAccessClient{
		namespaces: namespaceList("erroring"),
		checkErr:   errors.New("api unavailable"),
	}
	repository := NewNamespaceRepository()

	result, err := repository.GetNamespacesWithAccess(context.Background(), client, &k8s.RequestIdentity{}, connectionChecks)
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if len(result) != 0 {
		t.Fatalf("expected no namespaces when checks error, got %+v", result)
	}
}

func TestGetNamespacesWithAccessRequiresChecks(t *testing.T) {
	repository := NewNamespaceRepository()
	_, err := repository.GetNamespacesWithAccess(
		context.Background(),
		&fakeNamespaceAccessClient{namespaces: namespaceList("alpha")},
		&k8s.RequestIdentity{},
		nil,
	)
	if err == nil {
		t.Fatal("expected an error when no checks are provided")
	}
}
