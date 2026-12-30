package api

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/opendatahub-io/data-connect-hub/bff/internal/config"
	"github.com/opendatahub-io/data-connect-hub/bff/internal/constants"
	k8s "github.com/opendatahub-io/data-connect-hub/bff/internal/integrations/kubernetes"
	"github.com/opendatahub-io/data-connect-hub/bff/internal/repositories"
	"github.com/stretchr/testify/require"
	corev1 "k8s.io/api/core/v1"
	metav1 "k8s.io/apimachinery/pkg/apis/meta/v1"
)

type namespaceAccessTestClient struct {
	namespaces        []corev1.Namespace
	namespacesErr     error
	allowedNamespaces map[string]bool
	checkErr          error
	namespaceDelays   map[string]time.Duration
	namespacesDelay   time.Duration
	adminDelay        time.Duration
}

func (c *namespaceAccessTestClient) GetNamespaces(ctx context.Context, _ *k8s.RequestIdentity) ([]corev1.Namespace, error) {
	if c.namespacesDelay > 0 {
		select {
		case <-ctx.Done():
			return nil, ctx.Err()
		case <-time.After(c.namespacesDelay):
		}
	}
	return c.namespaces, c.namespacesErr
}

func (c *namespaceAccessTestClient) CanAccessResource(ctx context.Context, _ *k8s.RequestIdentity, namespace, _, _, _ string) (bool, error) {
	if err := ctx.Err(); err != nil {
		return false, err
	}
	if delay := c.namespaceDelays[namespace]; delay > 0 {
		select {
		case <-ctx.Done():
			return false, ctx.Err()
		case <-time.After(delay):
		}
	}
	if c.checkErr != nil {
		return false, c.checkErr
	}
	return c.allowedNamespaces[namespace], nil
}

func (c *namespaceAccessTestClient) IsClusterAdmin(ctx context.Context, _ *k8s.RequestIdentity) (bool, error) {
	if c.adminDelay > 0 {
		select {
		case <-ctx.Done():
			return false, ctx.Err()
		case <-time.After(c.adminDelay):
		}
	}
	return false, nil
}

func (c *namespaceAccessTestClient) GetUser(*k8s.RequestIdentity) (string, error) {
	return "test-user", nil
}

func (c *namespaceAccessTestClient) SecretExists(context.Context, string, string) (bool, error) {
	return false, nil
}

func (c *namespaceAccessTestClient) GetSecretData(context.Context, string, string) (map[string]string, error) {
	return nil, nil
}

func (c *namespaceAccessTestClient) UpdateSecretData(context.Context, string, string, map[string]string) (string, map[string]string, error) {
	return "", nil, nil
}

func (c *namespaceAccessTestClient) RestoreSecretData(context.Context, string, string, string, map[string]string) error {
	return nil
}

func newNamespaceAccessRequest(t *testing.T, body string, withIdentity bool) (*httptest.ResponseRecorder, *http.Request) {
	t.Helper()
	ctx := context.Background()
	if withIdentity {
		identity := &k8s.RequestIdentity{UserID: "test-user", Token: "test-token"}
		ctx = context.WithValue(ctx, constants.RequestIdentityKey, identity)
	}
	request := httptest.NewRequest(http.MethodPost, "/api/v1/namespaces/access", bytes.NewBufferString(body))
	request = request.WithContext(ctx)
	request.Header.Set("Content-Type", "application/json")
	return httptest.NewRecorder(), request
}

func newNamespaceAccessApp(client k8s.KubernetesClientInterface) *App {
	return &App{
		logger:                  slog.Default(),
		kubernetesClientFactory: &authorizationTestFactory{client: client},
		repositories:            repositories.NewRepositories(),
	}
}

const validNamespaceAccessBody = `{"checks":[{"verb":"create","group":"dataconnecthub.opendatahub.io","resource":"data-connections"}]}`

func groupPtr(value string) *string {
	return &value
}

func TestGetNamespacesWithAccessHandlerFiltersNamespaces(t *testing.T) {
	client := &namespaceAccessTestClient{
		namespaces: []corev1.Namespace{
			{ObjectMeta: metav1.ObjectMeta{Name: "allowed"}},
			{ObjectMeta: metav1.ObjectMeta{Name: "denied"}},
		},
		allowedNamespaces: map[string]bool{"allowed": true},
	}
	app := newNamespaceAccessApp(client)
	response, request := newNamespaceAccessRequest(t, validNamespaceAccessBody, true)

	app.GetNamespacesWithAccessHandler(response, request, nil)

	require.Equal(t, http.StatusOK, response.Code)
	body, err := io.ReadAll(response.Body)
	require.NoError(t, err)
	var envelope NamespacesWithAccessEnvelope
	require.NoError(t, json.Unmarshal(body, &envelope))
	require.Len(t, envelope.Data, 1)
	require.Equal(t, "allowed", envelope.Data[0].Name)
	require.Empty(t, envelope.Metadata.FailedChecks)
}

func TestGetNamespacesWithAccessHandlerReportsCheckFailures(t *testing.T) {
	client := &namespaceAccessTestClient{
		namespaces: []corev1.Namespace{{ObjectMeta: metav1.ObjectMeta{Name: "erroring"}}},
		checkErr:   errors.New("access review unavailable"),
	}
	app := newNamespaceAccessApp(client)
	response, request := newNamespaceAccessRequest(t, validNamespaceAccessBody, true)

	app.GetNamespacesWithAccessHandler(response, request, nil)

	require.Equal(t, http.StatusOK, response.Code)
	body, err := io.ReadAll(response.Body)
	require.NoError(t, err)
	var envelope NamespacesWithAccessEnvelope
	require.NoError(t, json.Unmarshal(body, &envelope))
	require.Empty(t, envelope.Data)
	require.Len(t, envelope.Metadata.FailedChecks, 1)
	require.Equal(t, "erroring", envelope.Metadata.FailedChecks[0].Namespace)
	require.Equal(t, "access check could not be completed", envelope.Metadata.FailedChecks[0].Message)
	require.NotContains(t, string(body), "access review unavailable")
}

func TestGetNamespacesWithAccessHandlerRejectsInvalidRequests(t *testing.T) {
	app := newNamespaceAccessApp(&namespaceAccessTestClient{})

	testCases := map[string]struct {
		body         string
		withIdentity bool
		status       int
	}{
		"missing identity": {body: validNamespaceAccessBody, withIdentity: false, status: http.StatusBadRequest},
		"invalid json":     {body: `{`, withIdentity: true, status: http.StatusBadRequest},
		"no checks":        {body: `{"checks":[]}`, withIdentity: true, status: http.StatusBadRequest},
		"invalid verb": {
			body:         `{"checks":[{"verb":"watch","group":"dataconnecthub.opendatahub.io","resource":"data-connections"}]}`,
			withIdentity: true,
			status:       http.StatusBadRequest,
		},
		"unknown request field": {
			body:         `{"checks":[{"verb":"create","group":"dataconnecthub.opendatahub.io","resource":"data-connections"}],"namespace":"x"}`,
			withIdentity: true,
			status:       http.StatusBadRequest,
		},
		"unknown check field": {
			body:         `{"checks":[{"verb":"create","group":"dataconnecthub.opendatahub.io","resource":"data-connections","extra":"x"}]}`,
			withIdentity: true,
			status:       http.StatusBadRequest,
		},
	}
	for name, testCase := range testCases {
		t.Run(name, func(t *testing.T) {
			response, request := newNamespaceAccessRequest(t, testCase.body, testCase.withIdentity)
			app.GetNamespacesWithAccessHandler(response, request, nil)
			require.Equal(t, testCase.status, response.Code)
		})
	}
}

func TestGetNamespacesWithAccessHandlerReturnsServerErrorWhenListingFails(t *testing.T) {
	app := newNamespaceAccessApp(&namespaceAccessTestClient{namespacesErr: errors.New("list failed")})
	response, request := newNamespaceAccessRequest(t, validNamespaceAccessBody, true)

	app.GetNamespacesWithAccessHandler(response, request, nil)

	require.Equal(t, http.StatusInternalServerError, response.Code)
}

func TestToRepositoryAccessChecks(t *testing.T) {
	checks, err := toRepositoryAccessChecks(NamespaceAccessRequest{Checks: []NamespaceAccessCheck{
		{Verb: " create ", Group: groupPtr("dataconnecthub.opendatahub.io"), Resource: "data-connections"},
		{Verb: "get", Group: groupPtr("dataconnecthub.opendatahub.io"), Resource: "data-connection-types"},
	}})
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if len(checks) != 2 || checks[0].Verb != "create" || checks[1].Resource != "data-connection-types" {
		t.Fatalf("unexpected checks: %+v", checks)
	}
}

func TestToRepositoryAccessChecksCollapsesOnlyExactDuplicates(t *testing.T) {
	checks, err := toRepositoryAccessChecks(NamespaceAccessRequest{Checks: []NamespaceAccessCheck{
		{Verb: "get", Group: groupPtr("dataconnecthub.opendatahub.io"), Resource: "data-connection-types"},
		{Verb: "get", Group: groupPtr("dataconnecthub.opendatahub.io"), Resource: "data-connection-types"},
		{Verb: "get", Group: groupPtr("apps"), Resource: "data-connection-types"},
		{Verb: "get", Group: groupPtr("dataconnecthub.opendatahub.io"), Resource: "secrets"},
	}})
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if len(checks) != 3 {
		t.Fatalf("expected only the exact duplicate to collapse, got %+v", checks)
	}
	if checks[0].Group != "dataconnecthub.opendatahub.io" || checks[1].Group != "apps" || checks[2].Resource != "secrets" {
		t.Fatalf("unexpected check order or values: %+v", checks)
	}
}

func TestToRepositoryAccessChecksAllowsExplicitEmptyGroup(t *testing.T) {
	checks, err := toRepositoryAccessChecks(NamespaceAccessRequest{Checks: []NamespaceAccessCheck{
		{Verb: "get", Group: groupPtr(""), Resource: "secrets"},
	}})
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if len(checks) != 1 || checks[0].Group != "" || checks[0].Resource != "secrets" {
		t.Fatalf("expected the core API group to be preserved, got %+v", checks)
	}
}

func TestToRepositoryAccessChecksRejectsInvalidRequests(t *testing.T) {
	testCases := map[string]NamespaceAccessRequest{
		"no checks":       {},
		"too many checks": {Checks: make([]NamespaceAccessCheck, maxNamespaceAccessChecks+1)},
		"unsupported verb": {Checks: []NamespaceAccessCheck{
			{Verb: "watch", Group: groupPtr("dataconnecthub.opendatahub.io"), Resource: "data-connections"},
		}},
		"missing group": {Checks: []NamespaceAccessCheck{
			{Verb: "get", Resource: "data-connections"},
		}},
		"missing resource": {Checks: []NamespaceAccessCheck{
			{Verb: "get", Group: groupPtr("dataconnecthub.opendatahub.io")},
		}},
	}
	for name, request := range testCases {
		t.Run(name, func(t *testing.T) {
			if _, err := toRepositoryAccessChecks(request); err == nil {
				t.Fatal("expected validation error")
			}
		})
	}
}

func TestNamespaceAccessRequestTimeoutLeavesHTTPWriteMargin(t *testing.T) {
	if namespaceAccessRequestTimeout >= config.DefaultModuleProxyResponseTimeout {
		t.Fatalf(
			"request budget %s must stay below the module proxy response-header timeout %s",
			namespaceAccessRequestTimeout, config.DefaultModuleProxyResponseTimeout,
		)
	}
	if namespaceAccessRequestTimeout >= config.DefaultHTTPWriteTimeout {
		t.Fatalf(
			"request budget %s must stay below the HTTP write timeout %s",
			namespaceAccessRequestTimeout, config.DefaultHTTPWriteTimeout,
		)
	}
}

func TestGetNamespacesWithAccessHandlerWritesPartialResultsBeforeWriteTimeout(t *testing.T) {
	previousTimeout := namespaceAccessRequestTimeout
	namespaceAccessRequestTimeout = 200 * time.Millisecond
	defer func() { namespaceAccessRequestTimeout = previousTimeout }()

	client := &namespaceAccessTestClient{
		namespaces: []corev1.Namespace{
			{ObjectMeta: metav1.ObjectMeta{Name: "fast"}},
			{ObjectMeta: metav1.ObjectMeta{Name: "slow"}},
		},
		allowedNamespaces: map[string]bool{"fast": true, "slow": true},
		namespaceDelays:   map[string]time.Duration{"slow": 5 * time.Second},
	}
	app := newNamespaceAccessApp(client)

	handler := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		identity := &k8s.RequestIdentity{UserID: "test-user", Token: "test-token"}
		ctx := context.WithValue(r.Context(), constants.RequestIdentityKey, identity)
		app.GetNamespacesWithAccessHandler(w, r.WithContext(ctx), nil)
	})
	server := httptest.NewUnstartedServer(handler)
	server.Config.WriteTimeout = 2 * time.Second
	server.Start()
	defer server.Close()

	request, err := http.NewRequest(
		http.MethodPost, server.URL, bytes.NewBufferString(validNamespaceAccessBody),
	)
	require.NoError(t, err)
	request.Header.Set("Content-Type", "application/json")

	httpClient := &http.Client{Timeout: 5 * time.Second}
	response, err := httpClient.Do(request)
	require.NoError(t, err, "partial results must be written before the server write timeout")
	defer response.Body.Close()
	require.Equal(t, http.StatusOK, response.StatusCode)

	body, err := io.ReadAll(response.Body)
	require.NoError(t, err)
	var envelope NamespacesWithAccessEnvelope
	require.NoError(t, json.Unmarshal(body, &envelope))
	require.Len(t, envelope.Data, 1)
	require.Equal(t, "fast", envelope.Data[0].Name)
	require.Len(t, envelope.Metadata.FailedChecks, 1)
	require.Equal(t, "slow", envelope.Metadata.FailedChecks[0].Namespace)
}

func TestGetNamespacesWithAccessHandlerBoundsSlowAdminProbeByRequestBudget(t *testing.T) {
	previousTimeout := namespaceAccessRequestTimeout
	namespaceAccessRequestTimeout = 200 * time.Millisecond
	defer func() { namespaceAccessRequestTimeout = previousTimeout }()

	client := &namespaceAccessTestClient{
		namespaces: []corev1.Namespace{
			{ObjectMeta: metav1.ObjectMeta{Name: "alpha"}},
			{ObjectMeta: metav1.ObjectMeta{Name: "beta"}},
		},
		namespacesDelay: 120 * time.Millisecond,
		adminDelay:      5 * time.Second,
	}
	app := newNamespaceAccessApp(client)

	handler := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		identity := &k8s.RequestIdentity{UserID: "test-user", Token: "test-token"}
		ctx := context.WithValue(r.Context(), constants.RequestIdentityKey, identity)
		app.GetNamespacesWithAccessHandler(w, r.WithContext(ctx), nil)
	})
	server := httptest.NewUnstartedServer(handler)
	server.Config.WriteTimeout = 2 * time.Second
	server.Start()
	defer server.Close()

	start := time.Now()
	response, err := http.Post(
		server.URL+"/api/v1/namespaces/access",
		"application/json",
		bytes.NewBufferString(validNamespaceAccessBody),
	)
	if err != nil {
		t.Fatalf("unexpected request error: %v", err)
	}
	defer response.Body.Close()
	elapsed := time.Since(start)

	if response.StatusCode != http.StatusOK {
		t.Fatalf("expected 200 with partial results, got %d", response.StatusCode)
	}
	if elapsed > time.Second {
		t.Fatalf("expected the request budget to bound the admin probe, took %s", elapsed)
	}

	var body struct {
		Metadata struct {
			FailedChecks []json.RawMessage `json:"failedChecks"`
		} `json:"metadata"`
	}
	if err := json.NewDecoder(response.Body).Decode(&body); err != nil {
		t.Fatalf("failed to decode response: %v", err)
	}
	if len(body.Metadata.FailedChecks) != 2 {
		t.Fatalf("expected both namespaces reported as failed, got %+v", body.Metadata.FailedChecks)
	}
}
