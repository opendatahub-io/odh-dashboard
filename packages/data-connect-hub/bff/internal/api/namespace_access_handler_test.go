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
}

func (c *namespaceAccessTestClient) GetNamespaces(context.Context, *k8s.RequestIdentity) ([]corev1.Namespace, error) {
	return c.namespaces, c.namespacesErr
}

func (c *namespaceAccessTestClient) CanAccessResource(_ context.Context, _ *k8s.RequestIdentity, namespace, _, _, _ string) (bool, error) {
	if c.checkErr != nil {
		return false, c.checkErr
	}
	return c.allowedNamespaces[namespace], nil
}

func (c *namespaceAccessTestClient) IsClusterAdmin(*k8s.RequestIdentity) (bool, error) {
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
	require.Equal(t, "access review unavailable", envelope.Metadata.FailedChecks[0].Message)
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
		{Verb: " create ", Group: "dataconnecthub.opendatahub.io", Resource: "data-connections"},
		{Verb: "get", Group: "dataconnecthub.opendatahub.io", Resource: "data-connection-types"},
	}})
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if len(checks) != 2 || checks[0].Verb != "create" || checks[1].Resource != "data-connection-types" {
		t.Fatalf("unexpected checks: %+v", checks)
	}
}

func TestToRepositoryAccessChecksDeduplicates(t *testing.T) {
	checks, err := toRepositoryAccessChecks(NamespaceAccessRequest{Checks: []NamespaceAccessCheck{
		{Verb: "get", Group: "dataconnecthub.opendatahub.io", Resource: "data-connection-types"},
		{Verb: "get", Group: "dataconnecthub.opendatahub.io", Resource: "data-connection-types"},
	}})
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if len(checks) != 1 {
		t.Fatalf("expected duplicate checks to collapse, got %+v", checks)
	}
}

func TestToRepositoryAccessChecksKeepsDistinctChecksThatShareSeparators(t *testing.T) {
	checks, err := toRepositoryAccessChecks(NamespaceAccessRequest{Checks: []NamespaceAccessCheck{
		{Verb: "get", Group: "a|b", Resource: "c"},
		{Verb: "get", Group: "a", Resource: "b|c"},
	}})
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if len(checks) != 2 {
		t.Fatalf("expected distinct checks to remain distinct, got %+v", checks)
	}
}

func TestToRepositoryAccessChecksRejectsInvalidRequests(t *testing.T) {
	testCases := map[string]NamespaceAccessRequest{
		"no checks":       {},
		"too many checks": {Checks: make([]NamespaceAccessCheck, maxNamespaceAccessChecks+1)},
		"unsupported verb": {Checks: []NamespaceAccessCheck{
			{Verb: "watch", Group: "dataconnecthub.opendatahub.io", Resource: "data-connections"},
		}},
		"missing group": {Checks: []NamespaceAccessCheck{
			{Verb: "get", Resource: "data-connections"},
		}},
		"missing resource": {Checks: []NamespaceAccessCheck{
			{Verb: "get", Group: "dataconnecthub.opendatahub.io"},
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
