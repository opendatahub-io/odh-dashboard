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
	namespacesErr   error
	clusterAdmin    bool
	clusterAdminErr error
	allowed         map[string]bool
	checkErrors     map[string]error

	mu             sync.Mutex
	canAccessCalls []string
}

func (f *fakeNamespaceAccessClient) GetNamespaces(context.Context, *k8s.RequestIdentity) ([]corev1.Namespace, error) {
	return f.namespaces, f.namespacesErr
}

func (f *fakeNamespaceAccessClient) CanAccessResource(_ context.Context, _ *k8s.RequestIdentity, namespace, verb, group, resource string) (bool, error) {
	key := accessKey(namespace, verb, group, resource)
	f.mu.Lock()
	f.canAccessCalls = append(f.canAccessCalls, key)
	f.mu.Unlock()
	if err := f.checkErrors[namespace]; err != nil {
		return false, err
	}
	return f.allowed[key], nil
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

func accessKey(namespace, verb, group, resource string) string {
	return strings.Join([]string{namespace, verb, group, resource}, "|")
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

	result, failures, err := repository.GetNamespacesWithAccess(context.Background(), client, &k8s.RequestIdentity{}, connectionChecks)
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if got := []string{result[0].Name, result[1].Name}; !reflect.DeepEqual(got, []string{"alpha", "zeta"}) {
		t.Fatalf("expected sorted namespaces, got %v", got)
	}
	if len(failures) != 0 {
		t.Fatalf("expected no failures, got %+v", failures)
	}
	if calls := client.calls(); len(calls) != 0 {
		t.Fatalf("expected no access checks for cluster admin, got %v", calls)
	}
}

func TestGetNamespacesWithAccessFiltersByAllChecks(t *testing.T) {
	client := &fakeNamespaceAccessClient{
		namespaces: namespaceList("allowed", "partial", "denied"),
		allowed: map[string]bool{
			accessKey("allowed", "create", "dataconnecthub.opendatahub.io", "data-connections"):   true,
			accessKey("allowed", "get", "dataconnecthub.opendatahub.io", "data-connection-types"): true,
			accessKey("partial", "create", "dataconnecthub.opendatahub.io", "data-connections"):   true,
		},
	}
	repository := NewNamespaceRepository()

	result, failures, err := repository.GetNamespacesWithAccess(context.Background(), client, &k8s.RequestIdentity{}, connectionChecks)
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if len(result) != 1 || result[0].Name != "allowed" {
		t.Fatalf("expected only the fully allowed namespace, got %+v", result)
	}
	if len(failures) != 0 {
		t.Fatalf("denied checks are not failures, got %+v", failures)
	}
}

func TestGetNamespacesWithAccessReportsCheckErrorsAsFailures(t *testing.T) {
	client := &fakeNamespaceAccessClient{
		namespaces:  namespaceList("erroring", "allowed"),
		checkErrors: map[string]error{"erroring": errors.New("api unavailable")},
		allowed: map[string]bool{
			accessKey("allowed", "create", "dataconnecthub.opendatahub.io", "data-connections"):   true,
			accessKey("allowed", "get", "dataconnecthub.opendatahub.io", "data-connection-types"): true,
		},
	}
	repository := NewNamespaceRepository()

	result, failures, err := repository.GetNamespacesWithAccess(context.Background(), client, &k8s.RequestIdentity{}, connectionChecks)
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if len(result) != 1 || result[0].Name != "allowed" {
		t.Fatalf("expected only the namespace whose checks succeeded, got %+v", result)
	}
	if len(failures) != 1 || failures[0].Namespace != "erroring" || failures[0].Message != "api unavailable" {
		t.Fatalf("expected one failure for the erroring namespace, got %+v", failures)
	}
}

func TestGetNamespacesWithAccessReturnsErrorWhenListingFails(t *testing.T) {
	repository := NewNamespaceRepository()
	_, _, err := repository.GetNamespacesWithAccess(
		context.Background(),
		&fakeNamespaceAccessClient{namespacesErr: errors.New("list failed")},
		&k8s.RequestIdentity{},
		connectionChecks,
	)
	if err == nil {
		t.Fatal("expected a listing error")
	}
}

func TestGetNamespacesWithAccessRequiresChecks(t *testing.T) {
	repository := NewNamespaceRepository()
	_, _, err := repository.GetNamespacesWithAccess(
		context.Background(),
		&fakeNamespaceAccessClient{namespaces: namespaceList("alpha")},
		&k8s.RequestIdentity{},
		nil,
	)
	if err == nil {
		t.Fatal("expected an error when no checks are provided")
	}
}
