package repositories

import (
	"bytes"
	"context"
	"errors"
	"log/slog"
	"sync/atomic"
	"testing"
	"time"

	k8s "github.com/kubeflow/hub/ui/bff/internal/integrations/kubernetes"
	"github.com/kubeflow/hub/ui/bff/internal/models"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	apierrors "k8s.io/apimachinery/pkg/api/errors"
	metav1 "k8s.io/apimachinery/pkg/apis/meta/v1"
	"k8s.io/apimachinery/pkg/runtime"
	"k8s.io/apimachinery/pkg/runtime/schema"
	"k8s.io/client-go/metadata"
	metadatafake "k8s.io/client-go/metadata/fake"
	"k8s.io/client-go/rest"
	k8stesting "k8s.io/client-go/testing"
)

func objectMetadata(kind, namespace, name string) *metav1.PartialObjectMetadata {
	return &metav1.PartialObjectMetadata{
		TypeMeta:   metav1.TypeMeta{APIVersion: "v1", Kind: kind},
		ObjectMeta: metav1.ObjectMeta{Namespace: namespace, Name: name},
	}
}

func withFakeMetadata(t *testing.T, repo *McpDeploymentRepository, objects ...runtime.Object) *metadatafake.FakeMetadataClient {
	t.Helper()
	scheme := runtime.NewScheme()
	require.NoError(t, metav1.AddMetaToScheme(scheme))
	fake := metadatafake.NewSimpleMetadataClient(scheme, objects...)
	repo.metadataClientFor = func(k8s.KubernetesClientInterface) (metadata.Interface, error) { return fake, nil }
	return fake
}

// stubMetadata, unlike the fake, lets lookups overlap and passes them their context.
type stubMetadata struct {
	metadata.ResourceInterface
	get func(ctx context.Context, name string) error
}

func (m stubMetadata) Resource(schema.GroupVersionResource) metadata.Getter { return m }

func (m stubMetadata) Namespace(string) metadata.ResourceInterface { return m }

func (m stubMetadata) Get(ctx context.Context, name string, _ metav1.GetOptions, _ ...string) (*metav1.PartialObjectMetadata, error) {
	return nil, m.get(ctx, name)
}

func withStubMetadata(repo *McpDeploymentRepository, get func(ctx context.Context, name string) error) {
	repo.metadataClientFor = func(k8s.KubernetesClientInterface) (metadata.Interface, error) {
		return stubMetadata{get: get}, nil
	}
}

func withLookupTimeout(t *testing.T, timeout time.Duration) {
	t.Helper()
	original := mcpPrerequisiteLookupTimeout
	mcpPrerequisiteLookupTimeout = timeout
	t.Cleanup(func() { mcpPrerequisiteLookupTimeout = original })
}

func withLogs(repo *McpDeploymentRepository) *bytes.Buffer {
	var logs bytes.Buffer
	repo.logger = slog.New(slog.NewTextHandler(&logs, &slog.HandlerOptions{Level: slog.LevelDebug}))
	return &logs
}

func TestMcpDeployPrerequisitesStatus(t *testing.T) {
	repo, dyn := newFakeMcpDeploymentRepo(t)
	logs := withLogs(repo)
	ctx := context.Background()
	meta := withFakeMetadata(t, repo,
		objectMetadata("ServiceAccount", "team-ns", "mcp-viewer"),
		objectMetadata("ConfigMap", "other-ns", "openshift-mcp-server-config"),
		objectMetadata("Secret", "team-ns", "mariadb-credentials"),
	)
	meta.PrependReactor("get", "configmaps", func(action k8stesting.Action) (bool, runtime.Object, error) {
		if action.(k8stesting.GetAction).GetName() == "locked" {
			return true, nil, apierrors.NewForbidden(configMapGVR.GroupResource(), "locked", errors.New("no access"))
		}
		return false, nil, nil
	})

	got, err := repo.PrerequisitesStatus(ctx, nil, "team-ns", models.McpPrerequisiteNames{
		ServiceAccounts: []string{"mcp-viewer", "other-sa"},
		ConfigMaps:      []string{"openshift-mcp-server-config", "locked"},
		Secrets:         []string{"mariadb-credentials", "other-secret"},
	})
	require.NoError(t, err)
	assert.Equal(t, models.McpDeployPrerequisitesStatus{
		ServiceAccounts: []models.McpPrerequisiteStatus{
			{Name: "mcp-viewer", State: models.McpPrerequisiteFound},
			{Name: "other-sa", State: models.McpPrerequisiteMissing},
		},
		ConfigMaps: []models.McpPrerequisiteStatus{
			{Name: "openshift-mcp-server-config", State: models.McpPrerequisiteMissing},
			{Name: "locked", State: models.McpPrerequisiteUnknown},
		},
		Secrets: []models.McpPrerequisiteStatus{
			{Name: "mariadb-credentials", State: models.McpPrerequisiteFound},
			{Name: "other-secret", State: models.McpPrerequisiteMissing},
		},
	}, got)
	assert.Empty(t, dyn.Actions(), "nothing is read through the client that returns whole objects")
	assert.Contains(t, logs.String(), "level=DEBUG", "a name the caller may not read is not worth a warning")
	assert.NotContains(t, logs.String(), "level=WARN")

	empty, err := repo.PrerequisitesStatus(ctx, nil, "team-ns", models.McpPrerequisiteNames{})
	require.NoError(t, err)
	assert.Equal(t, models.McpDeployPrerequisitesStatus{
		ServiceAccounts: []models.McpPrerequisiteStatus{},
		ConfigMaps:      []models.McpPrerequisiteStatus{},
		Secrets:         []models.McpPrerequisiteStatus{},
	}, empty)
}

func TestMcpDeployPrerequisitesStatusReportsAFailedLookupAsUnknown(t *testing.T) {
	withLookupTimeout(t, 20*time.Millisecond)
	failures := map[string]error{
		"internal-error": apierrors.NewInternalError(errors.New("etcd is down")),
		"server-timeout": apierrors.NewServerTimeout(secretGVR.GroupResource(), "get", 1),
		"plain-error":    errors.New("connection reset"),
	}
	repo, _ := newFakeMcpDeploymentRepo(t)
	logs := withLogs(repo)
	withStubMetadata(repo, func(ctx context.Context, name string) error {
		if name == "no-answer" {
			<-ctx.Done()
			return ctx.Err()
		}
		return failures[name]
	})

	got, err := repo.PrerequisitesStatus(context.Background(), nil, "team-ns", models.McpPrerequisiteNames{
		Secrets: []string{"there", "internal-error", "server-timeout", "plain-error", "no-answer"},
	})
	require.NoError(t, err)
	assert.Equal(t, []models.McpPrerequisiteStatus{
		{Name: "there", State: models.McpPrerequisiteFound},
		{Name: "internal-error", State: models.McpPrerequisiteUnknown},
		{Name: "server-timeout", State: models.McpPrerequisiteUnknown},
		{Name: "plain-error", State: models.McpPrerequisiteUnknown},
		{Name: "no-answer", State: models.McpPrerequisiteUnknown},
	}, got.Secrets)
	assert.Contains(t, logs.String(), "level=WARN")
}

func TestMcpDeployPrerequisitesStatusLooksNamesUpTogether(t *testing.T) {
	// One at a time, the first lookup would wait out this deadline and come back unknown.
	withLookupTimeout(t, time.Second)
	names := models.McpPrerequisiteNames{
		ServiceAccounts: []string{"sa-1", "sa-2"},
		ConfigMaps:      []string{"cm-1", "cm-2"},
		Secrets:         []string{"secret-1", "secret-2"},
	}
	const total = 6
	var started atomic.Int32
	allStarted := make(chan struct{})
	repo, _ := newFakeMcpDeploymentRepo(t)
	withStubMetadata(repo, func(ctx context.Context, _ string) error {
		if started.Add(1) == total {
			close(allStarted)
		}
		select {
		case <-allStarted:
			return nil
		case <-ctx.Done():
			return ctx.Err()
		}
	})

	got, err := repo.PrerequisitesStatus(context.Background(), nil, "team-ns", names)
	require.NoError(t, err)
	for _, statuses := range [][]models.McpPrerequisiteStatus{got.ServiceAccounts, got.ConfigMaps, got.Secrets} {
		require.Len(t, statuses, 2)
		for _, status := range statuses {
			assert.Equal(t, models.McpPrerequisiteFound, status.State, status.Name)
		}
	}
}

func prerequisitesStatusSoon(t *testing.T, repo *McpDeploymentRepository, ctx context.Context, names models.McpPrerequisiteNames) (models.McpDeployPrerequisitesStatus, error) {
	t.Helper()
	withLookupTimeout(t, time.Minute)
	type answer struct {
		status models.McpDeployPrerequisitesStatus
		err    error
	}
	done := make(chan answer, 1)
	go func() {
		status, err := repo.PrerequisitesStatus(ctx, nil, "team-ns", names)
		done <- answer{status, err}
	}()
	select {
	case got := <-done:
		return got.status, got.err
	case <-time.After(2 * time.Second):
		t.Fatal("the check is still waiting for lookups that should have been stopped")
		return models.McpDeployPrerequisitesStatus{}, nil
	}
}

func TestMcpDeployPrerequisitesStatusStopsWhenTheCallerGoesAway(t *testing.T) {
	repo, _ := newFakeMcpDeploymentRepo(t)
	logs := withLogs(repo)
	ctx, cancel := context.WithCancel(context.Background())
	withStubMetadata(repo, func(lookup context.Context, name string) error {
		if name == "first" {
			cancel()
		}
		<-lookup.Done()
		return lookup.Err()
	})

	_, err := prerequisitesStatusSoon(t, repo, ctx, models.McpPrerequisiteNames{
		Secrets: []string{"first", "second", "third"},
	})
	require.ErrorIs(t, err, context.Canceled)
	assert.Empty(t, logs.String(), "a request nobody waits for is not a failed check")
}

func TestMcpDeployPrerequisitesStatusFailsAtOnceForAnInvalidToken(t *testing.T) {
	repo, _ := newFakeMcpDeploymentRepo(t)
	logs := withLogs(repo)
	withStubMetadata(repo, func(lookup context.Context, name string) error {
		if name == "mcp-viewer" {
			return apierrors.NewUnauthorized("invalid token")
		}
		<-lookup.Done()
		return lookup.Err()
	})

	_, err := prerequisitesStatusSoon(t, repo, context.Background(), models.McpPrerequisiteNames{
		ServiceAccounts: []string{"mcp-viewer"},
		ConfigMaps:      []string{"server-config"},
		Secrets:         []string{"mariadb-credentials", "other-secret"},
	})
	require.Error(t, err)
	assert.True(t, apierrors.IsUnauthorized(err))
	assert.Empty(t, logs.String(), "the lookups it stopped are not failed checks")
}

func TestMcpDeployPrerequisitesStatusSurvivesALookupThatPanics(t *testing.T) {
	repo, _ := newFakeMcpDeploymentRepo(t)
	logs := withLogs(repo)
	withStubMetadata(repo, func(_ context.Context, name string) error {
		if name == "broken" {
			panic("lookup blew up")
		}
		return nil
	})

	got, err := repo.PrerequisitesStatus(context.Background(), nil, "team-ns", models.McpPrerequisiteNames{
		Secrets: []string{"first", "broken", "third"},
	})
	require.NoError(t, err)
	assert.Equal(t, []models.McpPrerequisiteStatus{
		{Name: "first", State: models.McpPrerequisiteFound},
		{Name: "broken", State: models.McpPrerequisiteUnknown},
		{Name: "third", State: models.McpPrerequisiteFound},
	}, got.Secrets)
	assert.Contains(t, logs.String(), "level=ERROR")
	assert.Contains(t, logs.String(), "lookup blew up")
}

func TestPrerequisiteLookupConfigLetsEveryLookupOfOneCheckStartAtOnce(t *testing.T) {
	callers := &rest.Config{Host: "https://cluster.example"}

	cfg, err := prerequisiteLookupConfig(&fakeK8sClient{cfg: callers})
	require.NoError(t, err)
	assert.Equal(t, callers.Host, cfg.Host)
	assert.Equal(t, float32(3*MaxMcpPrerequisiteNamesPerKind), cfg.QPS)
	assert.Equal(t, 3*MaxMcpPrerequisiteNamesPerKind, cfg.Burst)
	assert.Zero(t, callers.QPS, "the caller's own config keeps its limits")
	assert.Zero(t, callers.Burst)
}
