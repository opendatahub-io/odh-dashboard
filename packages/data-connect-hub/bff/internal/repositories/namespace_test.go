package repositories

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"reflect"
	"sort"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/opendatahub-io/data-connect-hub/bff/internal/config"
	k8s "github.com/opendatahub-io/data-connect-hub/bff/internal/integrations/kubernetes"
	authv1 "k8s.io/api/authorization/v1"
	corev1 "k8s.io/api/core/v1"
	metav1 "k8s.io/apimachinery/pkg/apis/meta/v1"
	"k8s.io/apimachinery/pkg/runtime"
	"k8s.io/client-go/kubernetes/fake"
	k8stesting "k8s.io/client-go/testing"
)

type fakeNamespaceAccessClient struct {
	namespaces      []corev1.Namespace
	namespacesErr   error
	clusterAdmin    bool
	clusterAdminErr error
	allowed         map[string]bool
	checkErrors     map[string]error
	callInterval    time.Duration
	namespaceDelays map[string]time.Duration
	namespacesDelay time.Duration
	adminDelay      time.Duration

	mu             sync.Mutex
	canAccessCalls []string
	nextCall       time.Time
}

func (f *fakeNamespaceAccessClient) GetNamespaces(ctx context.Context, _ *k8s.RequestIdentity) ([]corev1.Namespace, error) {
	if f.namespacesDelay > 0 {
		select {
		case <-ctx.Done():
			return nil, ctx.Err()
		case <-time.After(f.namespacesDelay):
		}
	}
	return f.namespaces, f.namespacesErr
}

func (f *fakeNamespaceAccessClient) waitForRateLimit(ctx context.Context) error {
	if f.callInterval <= 0 {
		return nil
	}
	f.mu.Lock()
	defer f.mu.Unlock()
	if now := time.Now(); now.Before(f.nextCall) {
		timer := time.NewTimer(time.Until(f.nextCall))
		defer timer.Stop()
		select {
		case <-ctx.Done():
			return ctx.Err()
		case <-timer.C:
		}
	}
	f.nextCall = time.Now().Add(f.callInterval)
	return nil
}

func (f *fakeNamespaceAccessClient) CanAccessResource(ctx context.Context, _ *k8s.RequestIdentity, namespace, verb, group, resource string) (bool, error) {
	if err := ctx.Err(); err != nil {
		return false, err
	}
	if err := f.waitForRateLimit(ctx); err != nil {
		return false, err
	}
	if delay := f.namespaceDelays[namespace]; delay > 0 {
		select {
		case <-ctx.Done():
			return false, ctx.Err()
		case <-time.After(delay):
		}
	}
	key := accessKey(namespace, verb, group, resource)
	f.mu.Lock()
	f.canAccessCalls = append(f.canAccessCalls, key)
	f.mu.Unlock()
	if err := f.checkErrors[namespace]; err != nil {
		return false, err
	}
	return f.allowed[key], nil
}

func (f *fakeNamespaceAccessClient) IsClusterAdmin(ctx context.Context, _ *k8s.RequestIdentity) (bool, error) {
	if f.adminDelay > 0 {
		select {
		case <-ctx.Done():
			return false, ctx.Err()
		case <-time.After(f.adminDelay):
		}
	}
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
	if len(failures) != 1 || failures[0].Namespace != "erroring" {
		t.Fatalf("expected one failure for the erroring namespace, got %+v", failures)
	}
	if failures[0].Message != namespaceAccessCheckFailedMessage {
		t.Fatalf("expected the public message, got %q", failures[0].Message)
	}
	if failures[0].Detail != "api unavailable" {
		t.Fatalf("expected the raw error only in the detail, got %q", failures[0].Detail)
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

func TestGetNamespacesWithAccessHandlesLargeRateLimitedList(t *testing.T) {
	namespaces := make([]string, 0, 100)
	allowed := make(map[string]bool, 200)
	for index := 0; index < 100; index++ {
		name := fmt.Sprintf("project-%03d", index)
		namespaces = append(namespaces, name)
		allowed[accessKey(name, "create", "dataconnecthub.opendatahub.io", "data-connections")] = true
		allowed[accessKey(name, "get", "dataconnecthub.opendatahub.io", "data-connection-types")] = true
	}
	client := &fakeNamespaceAccessClient{
		namespaces:   namespaceList(namespaces...),
		allowed:      allowed,
		callInterval: 2 * time.Millisecond,
	}
	repository := NewNamespaceRepository()

	result, failures, err := repository.GetNamespacesWithAccess(context.Background(), client, &k8s.RequestIdentity{}, connectionChecks)
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if len(result) != 100 {
		t.Fatalf("expected all 100 namespaces, got %d", len(result))
	}
	if len(failures) != 0 {
		t.Fatalf("expected no failures, got %+v", failures)
	}
}

func TestGetNamespacesWithAccessReportsUnfinishedNamespacesAtDeadline(t *testing.T) {
	previousTimeout := namespaceAccessTimeout
	namespaceAccessTimeout = 100 * time.Millisecond
	defer func() { namespaceAccessTimeout = previousTimeout }()

	namespaces := make([]string, 0, 50)
	for index := 0; index < 50; index++ {
		namespaces = append(namespaces, fmt.Sprintf("project-%03d", index))
	}
	allowed := make(map[string]bool, len(namespaces)*2)
	for _, name := range namespaces {
		allowed[accessKey(name, "create", "dataconnecthub.opendatahub.io", "data-connections")] = true
		allowed[accessKey(name, "get", "dataconnecthub.opendatahub.io", "data-connection-types")] = true
	}
	client := &fakeNamespaceAccessClient{
		namespaces:   namespaceList(namespaces...),
		allowed:      allowed,
		callInterval: 20 * time.Millisecond,
	}
	repository := NewNamespaceRepository()

	result, failures, err := repository.GetNamespacesWithAccess(context.Background(), client, &k8s.RequestIdentity{}, connectionChecks)
	if err != nil {
		t.Fatalf("internal deadline should return partial results, got error: %v", err)
	}
	if len(failures) == 0 {
		t.Fatal("expected unfinished namespaces to be reported")
	}
	if len(result)+len(failures) != 50 {
		t.Fatalf("expected every namespace to be completed or reported, got %d results and %d failures", len(result), len(failures))
	}
	for _, failure := range failures {
		if failure.Message != "access checks did not complete before the timeout" &&
			failure.Message != namespaceAccessCheckFailedMessage {
			t.Fatalf("unexpected failure message: %q", failure.Message)
		}
	}
}

func TestGetNamespacesWithAccessPreservesCompletedNamespacesAtDeadline(t *testing.T) {
	previousTimeout := namespaceAccessTimeout
	namespaceAccessTimeout = 100 * time.Millisecond
	defer func() { namespaceAccessTimeout = previousTimeout }()

	client := &fakeNamespaceAccessClient{
		namespaces: namespaceList("alpha", "beta"),
		allowed: map[string]bool{
			accessKey("alpha", "create", "dataconnecthub.opendatahub.io", "data-connections"):   true,
			accessKey("alpha", "get", "dataconnecthub.opendatahub.io", "data-connection-types"): true,
			accessKey("beta", "create", "dataconnecthub.opendatahub.io", "data-connections"):    true,
			accessKey("beta", "get", "dataconnecthub.opendatahub.io", "data-connection-types"):  true,
		},
		namespaceDelays: map[string]time.Duration{"beta": 5 * time.Second},
	}
	repository := NewNamespaceRepository()

	result, failures, err := repository.GetNamespacesWithAccess(context.Background(), client, &k8s.RequestIdentity{}, connectionChecks)
	if err != nil {
		t.Fatalf("internal deadline should return partial results, got error: %v", err)
	}
	if len(result) != 1 || result[0].Name != "alpha" {
		t.Fatalf("expected the completed namespace alpha, got %+v", result)
	}
	if len(failures) != 1 || failures[0].Namespace != "beta" {
		t.Fatalf("expected one failure for beta, got %+v", failures)
	}
}

func TestGetNamespacesWithAccessFailsWhenParentContextIsCanceled(t *testing.T) {
	client := &fakeNamespaceAccessClient{
		namespaces: namespaceList("alpha"),
	}
	repository := NewNamespaceRepository()
	ctx, cancel := context.WithCancel(context.Background())
	cancel()

	_, _, err := repository.GetNamespacesWithAccess(ctx, client, &k8s.RequestIdentity{}, connectionChecks)
	if err == nil {
		t.Fatal("expected an error when the parent request is canceled")
	}
}

func TestNamespaceAccessTimeoutLeavesHTTPWriteMargin(t *testing.T) {
	if namespaceAccessTimeout >= config.DefaultModuleProxyResponseTimeout {
		t.Fatalf(
			"namespace access timeout %s must stay below the module proxy response-header timeout %s",
			namespaceAccessTimeout, config.DefaultModuleProxyResponseTimeout,
		)
	}
	if namespaceAccessTimeout >= config.DefaultHTTPWriteTimeout {
		t.Fatalf(
			"namespace access timeout %s must stay below the HTTP write timeout %s",
			namespaceAccessTimeout, config.DefaultHTTPWriteTimeout,
		)
	}
}

func TestGetNamespacesWithAccessReportsInconclusiveReviewsAsFailures(t *testing.T) {
	clientset := fake.NewSimpleClientset(
		&corev1.Namespace{ObjectMeta: metav1.ObjectMeta{Name: "alpha"}},
		&corev1.Namespace{ObjectMeta: metav1.ObjectMeta{Name: "beta"}},
	)
	clientset.PrependReactor("create", "selfsubjectaccessreviews", func(action k8stesting.Action) (bool, runtime.Object, error) {
		sar := action.(k8stesting.CreateAction).GetObject().(*authv1.SelfSubjectAccessReview)
		// The cluster-admin probe uses wildcard attributes; report a conclusive non-admin result so
		// the repository falls through to the per-namespace checks.
		if sar.Spec.ResourceAttributes != nil && sar.Spec.ResourceAttributes.Verb == "*" {
			return true, &authv1.SelfSubjectAccessReview{
				Status: authv1.SubjectAccessReviewStatus{Allowed: false},
			}, nil
		}
		return true, &authv1.SelfSubjectAccessReview{
			Status: authv1.SubjectAccessReviewStatus{
				Allowed:         false,
				Denied:          false,
				EvaluationError: "authorizer unavailable",
			},
		}, nil
	})
	client := &k8s.TokenKubernetesClient{
		SharedClientLogic: k8s.SharedClientLogic{Client: clientset, Logger: slog.Default()},
	}

	result, failures, err := NewNamespaceRepository().GetNamespacesWithAccess(
		context.Background(), client, &k8s.RequestIdentity{}, connectionChecks,
	)
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if len(result) != 0 {
		t.Fatalf("expected no allowed namespaces, got %+v", result)
	}
	if len(failures) != 2 {
		t.Fatalf("expected a failure per namespace, got %+v", failures)
	}
	names := []string{failures[0].Namespace, failures[1].Namespace}
	sort.Strings(names)
	if !reflect.DeepEqual(names, []string{"alpha", "beta"}) {
		t.Fatalf("expected alpha and beta failures, got %v", names)
	}
	for _, failure := range failures {
		if failure.Message != namespaceAccessCheckFailedMessage {
			t.Fatalf("expected the public failure message, got %q", failure.Message)
		}
		if !strings.Contains(failure.Detail, "authorizer unavailable") {
			t.Fatalf("expected the evaluation error in the detail, got %q", failure.Detail)
		}
	}
}

func TestGetNamespacesWithAccessKeepsNamespacesAllowedDespiteDiagnostic(t *testing.T) {
	clientset := fake.NewSimpleClientset(
		&corev1.Namespace{ObjectMeta: metav1.ObjectMeta{Name: "alpha"}},
	)
	clientset.PrependReactor("create", "selfsubjectaccessreviews", func(action k8stesting.Action) (bool, runtime.Object, error) {
		sar := action.(k8stesting.CreateAction).GetObject().(*authv1.SelfSubjectAccessReview)
		if sar.Spec.ResourceAttributes != nil && sar.Spec.ResourceAttributes.Verb == "*" {
			return true, &authv1.SelfSubjectAccessReview{
				Status: authv1.SubjectAccessReviewStatus{Allowed: false},
			}, nil
		}
		// A conclusive allow can still carry an evaluation diagnostic; it must remain allowed.
		return true, &authv1.SelfSubjectAccessReview{
			Status: authv1.SubjectAccessReviewStatus{
				Allowed:         true,
				EvaluationError: "partial authorizer failure",
			},
		}, nil
	})
	client := &k8s.TokenKubernetesClient{
		SharedClientLogic: k8s.SharedClientLogic{Client: clientset, Logger: slog.Default()},
	}

	result, failures, err := NewNamespaceRepository().GetNamespacesWithAccess(
		context.Background(), client, &k8s.RequestIdentity{}, connectionChecks,
	)
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if len(result) != 1 || result[0].Name != "alpha" {
		t.Fatalf("expected the allowed namespace to be kept, got %+v", result)
	}
	if len(failures) != 0 {
		t.Fatalf("expected no failures for a conclusive allow, got %+v", failures)
	}
}

func TestGetNamespacesWithAccessBoundsSlowAdminProbeByRequestContext(t *testing.T) {
	requestCtx, cancel := context.WithTimeout(context.Background(), 200*time.Millisecond)
	defer cancel()

	client := &fakeNamespaceAccessClient{
		namespaces:      namespaceList("alpha", "beta"),
		namespacesDelay: 120 * time.Millisecond,
		adminDelay:      5 * time.Second,
	}

	start := time.Now()
	result, failures, err := NewNamespaceRepository().GetNamespacesWithAccess(
		requestCtx, client, &k8s.RequestIdentity{}, connectionChecks,
	)
	elapsed := time.Since(start)
	if err != nil {
		t.Fatalf("expected partial results once the request budget expires, got error: %v", err)
	}
	if elapsed > time.Second {
		t.Fatalf("expected the request budget to bound the admin probe, took %s", elapsed)
	}
	if len(result) != 0 {
		t.Fatalf("expected no allowed namespaces, got %+v", result)
	}
	if len(failures) != 2 {
		t.Fatalf("expected every namespace reported as unfinished, got %+v", failures)
	}
}
