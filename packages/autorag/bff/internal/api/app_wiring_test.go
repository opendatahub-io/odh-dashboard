package api

import (
	"context"
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rand"
	"crypto/x509"
	"crypto/x509/pkix"
	"encoding/pem"
	"io"
	"log/slog"
	"math/big"
	"testing"
	"time"

	"github.com/opendatahub-io/autorag-library/bff/internal/config"
	k8s "github.com/opendatahub-io/autorag-library/bff/internal/integrations/kubernetes"
	maas "github.com/opendatahub-io/autorag-library/bff/internal/integrations/maas"
	"github.com/opendatahub-io/autorag-library/bff/internal/models"
	"github.com/opendatahub-io/autorag-library/bff/internal/repositories"
	corek8s "github.com/opendatahub-io/odh-dashboard/packages/autox-core/services/kubernetes"
	"github.com/stretchr/testify/require"
	corev1 "k8s.io/api/core/v1"
	metav1 "k8s.io/apimachinery/pkg/apis/meta/v1"
	"k8s.io/apimachinery/pkg/runtime"
	k8sclient "k8s.io/client-go/kubernetes"
	k8sfake "k8s.io/client-go/kubernetes/fake"
	"k8s.io/client-go/rest"
	k8stesting "k8s.io/client-go/testing"
)

func TestInitPortForwardManagerIsDevOnly(t *testing.T) {
	oldGetKubeconfig := getKubeconfig
	oldNewK8sClientset := newK8sClientset
	oldNewPortForwardManager := newPortForwardManager
	t.Cleanup(func() {
		getKubeconfig = oldGetKubeconfig
		newK8sClientset = oldNewK8sClientset
		newPortForwardManager = oldNewPortForwardManager
	})

	getKubeconfig = func() (*rest.Config, error) { return &rest.Config{}, nil }
	newK8sClientset = func(*rest.Config) (k8sclient.Interface, error) { return k8sfake.NewSimpleClientset(), nil }
	newPortForwardManager = func(*rest.Config, k8sclient.Interface, *slog.Logger) *k8s.PortForwardManager {
		return &k8s.PortForwardManager{}
	}
	logger := slog.New(slog.NewTextHandler(io.Discard, nil))

	if initPortForwardManager(config.EnvConfig{DevMode: true}, logger) == nil {
		t.Fatal("expected manager in DevMode")
	}
	if initPortForwardManager(config.EnvConfig{}, logger) != nil {
		t.Fatal("expected no manager outside DevMode")
	}
	if initPortForwardManager(config.EnvConfig{DevMode: true, MockK8sClient: true}, logger) != nil {
		t.Fatal("expected no manager with a mock Kubernetes client")
	}
}

func TestShouldConfigureMaaSGatewayResolverForLocalOverride(t *testing.T) {
	require.True(t, shouldConfigureMaaSGatewayResolver(config.EnvConfig{
		BFFMaaSDevURL: "http://localhost:8081/api/v1",
	}))
	require.True(t, shouldConfigureMaaSGatewayResolver(config.EnvConfig{
		PodNamespace:       "applications",
		BFFMaaSServiceName: "odh-dashboard-maas-ui",
	}))
	require.True(t, shouldConfigureMaaSGatewayResolver(config.EnvConfig{
		PodNamespace: "applications",
	}))
	require.False(t, shouldConfigureMaaSGatewayResolver(config.EnvConfig{}))
}

func TestRetryRouterCARefreshRetriesUntilSuccess(t *testing.T) {
	calls := 0
	refreshed := retryRouterCARefresh(context.Background(), func() bool {
		calls++
		return calls == 3
	}, []time.Duration{time.Millisecond, time.Millisecond})

	if !refreshed {
		t.Fatal("expected router CA refresh to succeed")
	}
	if calls != 3 {
		t.Fatalf("refresh calls = %d, want 3", calls)
	}
}

func TestRetryRouterCARefreshStopsWhenCanceled(t *testing.T) {
	ctx, cancel := context.WithCancel(context.Background())
	calls := 0
	refreshed := retryRouterCARefresh(ctx, func() bool {
		calls++
		cancel()
		return false
	}, []time.Duration{time.Hour})

	if refreshed {
		t.Fatal("expected canceled router CA refresh to stop")
	}
	if calls != 1 {
		t.Fatalf("refresh calls = %d, want 1", calls)
	}
}

func TestNewAppRejectsInsecureTLSOutsideDevMode(t *testing.T) {
	logger := slog.New(slog.NewTextHandler(io.Discard, nil))

	_, err := NewApp(config.EnvConfig{
		InsecureSkipVerify: true,
		BFFMaaSTLSEnabled:  true,
	}, logger)

	if err == nil {
		t.Fatal("expected insecure TLS configuration to be rejected outside DevMode")
	}
	if err.Error() != "insecure-skip-verify can only be enabled in development mode" {
		t.Fatalf("unexpected error: %v", err)
	}
}

func TestNewAppMockMaaSClientDisablesResponsesFactory(t *testing.T) {
	logger := slog.New(slog.NewTextHandler(io.Discard, nil))
	app, err := NewApp(config.EnvConfig{
		AuthMethod:     config.AuthMethodDisabled,
		DevMode:        true,
		MockK8sClient:  true,
		MockMaaSClient: true,
	}, logger)
	if err != nil {
		t.Fatalf("failed to create app: %v", err)
	}

	err = app.responses.repo.ValidateResponses(context.Background(), repositories.ResponsesParams{
		Namespace:      "my-project",
		DBSecretName:   "vector-db",
		MaasSecretName: "maas",
	}, &models.ResponsesRequest{
		Model: "test-model",
		Input: []models.InputMessage{{
			Role:    "user",
			Content: []models.InputContent{{Type: "input_text", Text: "hello"}},
		}},
		Tools: []models.FileSearchTool{{
			Type:           "file_search",
			VectorStoreIDs: []string{"collection"},
		}},
	})

	if err == nil {
		t.Fatal("expected the mock MaaS Responses factory to return an error")
	}
	if err.Error() != "MaaS Responses are unavailable with the mock MaaS client" {
		t.Fatalf("unexpected error: %v", err)
	}
}

func TestNewAppMockMaaSSubscriptionRunsUseMockGatewayAndTypedSecrets(t *testing.T) {
	logger := slog.New(slog.NewTextHandler(io.Discard, nil))
	app, err := NewApp(config.EnvConfig{
		AuthMethod:                 config.AuthMethodDisabled,
		DevMode:                    true,
		MockK8sClient:              true,
		MockMaaSClient:             true,
		MockPipelineServerClient:   true,
		MockS3Client:               true,
		AutoRAGPipelineNamePrefix:  "documents-rag-optimization-pipeline",
		IndexingPipelineNamePrefix: "documents-indexing-pipeline",
	}, logger)
	if err != nil {
		t.Fatalf("failed to create app: %v", err)
	}
	t.Cleanup(func() {
		if err := app.Shutdown(); err != nil {
			t.Errorf("failed to shut down app: %v", err)
		}
	})

	ctx := corek8s.ContextWithIdentity(context.Background(), &corek8s.RequestIdentity{
		UserID: "fake-user@example.com",
	})
	request := models.CreateAutoRAGRunRequest{
		DisplayName:         "mock-subscription-run",
		TestDataSecretName:  "data-connection",
		TestDataBucketName:  "autorag-data",
		TestDataKey:         "eval.json",
		InputDataSecretName: "data-connection",
		InputDataBucketName: "autorag-data",
		InputDataKeys:       []string{"documents"},
		MaaSSubscription:    "default-subscription",
		DBSecretName:        "vector-db",
		EmbeddingsModels:    []string{"embedding-model"},
		GenerationModels:    []string{"granite-3-8b-instruct"},
	}

	for run := 0; run < 2; run++ {
		if _, err := app.pipelines.repo.CreateRun(ctx, "my-project", request); err != nil {
			t.Fatalf("subscription run %d failed: %v", run+1, err)
		}
	}

	secrets, err := app.k8sService.GetSecrets(ctx, "my-project")
	if err != nil {
		t.Fatalf("failed to list mock Secrets: %v", err)
	}
	foundGenerated := false
	generatedKeyID := ""
	expectedSecretName := repositories.SubscriptionSecretNameForPrincipal(
		request.MaaSSubscription,
		"my-project",
		"fake-user@example.com",
	)
	for _, secret := range secrets {
		if secret.Name == expectedSecretName &&
			secret.Annotations["autorag.opendatahub.io/maas-generated"] == "true" {
			foundGenerated = true
			generatedKeyID = secret.Annotations["autorag.opendatahub.io/maas-key-id"]
			break
		}
	}
	if !foundGenerated {
		t.Fatalf("mock Secret list did not include generated subscription Secret %q with the AutoRAG marker", expectedSecretName)
	}
	if generatedKeyID != "fake-key-1" {
		t.Fatalf("second mock subscription run did not reuse the first key: %q", generatedKeyID)
	}
}

func TestSyncRouterCAOnceUsesPublicCertificateOnly(t *testing.T) {
	client := k8sfake.NewSimpleClientset(
		&corev1.Secret{
			ObjectMeta: metav1.ObjectMeta{Name: "router-ca", Namespace: "openshift-ingress-operator"},
			Data: map[string][]byte{
				"tls.crt": []byte("router-ca"),
				"tls.key": []byte("private-key"),
			},
		},
		&corev1.ConfigMap{ObjectMeta: metav1.ObjectMeta{Name: "autorag-router-ca-bundle", Namespace: "applications"}},
	)

	certificate := syncRouterCAOnce(context.Background(), "applications", client, slog.New(slog.NewTextHandler(io.Discard, nil)))
	if string(certificate) != "router-ca" {
		t.Fatalf("certificate = %q, want router-ca", certificate)
	}
	bundle, err := client.CoreV1().ConfigMaps("applications").Get(context.Background(), "autorag-router-ca-bundle", metav1.GetOptions{})
	if err != nil {
		t.Fatalf("failed to read synchronized bundle: %v", err)
	}
	if got := bundle.Data["ca-bundle.crt"]; got != "router-ca" {
		t.Fatalf("bundle certificate = %q, want router-ca", got)
	}
	if _, found := bundle.Data["tls.key"]; found {
		t.Fatal("router private key was copied into the bundle")
	}
}

func TestSyncRouterCAOnceContinuesWithoutSourceCertificate(t *testing.T) {
	client := k8sfake.NewSimpleClientset()
	certificate := syncRouterCAOnce(context.Background(), "applications", client, slog.New(slog.NewTextHandler(io.Discard, nil)))
	if certificate != nil {
		t.Fatalf("certificate = %q, want nil when source Secret is unavailable", certificate)
	}
}

func TestRouterCARefreshCancellationWaitsForInFlightSync(t *testing.T) {
	oldNewInClusterK8sClient := newInClusterK8sClient
	t.Cleanup(func() { newInClusterK8sClient = oldNewInClusterK8sClient })

	started := make(chan struct{})
	release := make(chan struct{})
	certificate := newRouterCATestCertificate(t)
	client := k8sfake.NewSimpleClientset()
	client.PrependReactor("get", "secrets", func(k8stesting.Action) (bool, runtime.Object, error) {
		close(started)
		<-release
		return true, &corev1.Secret{Data: map[string][]byte{"tls.crt": certificate}}, nil
	})
	newInClusterK8sClient = func() (k8sclient.Interface, error) { return client, nil }

	pool := maas.NewDynamicRootCAPool(x509.NewCertPool())
	cancel := startRouterCARefresh("applications", pool, slog.New(slog.NewTextHandler(io.Discard, nil)))
	<-started

	cancelDone := make(chan struct{})
	go func() {
		cancel()
		close(cancelDone)
	}()
	select {
	case <-cancelDone:
		t.Fatal("cancellation returned before the in-flight sync completed")
	case <-time.After(25 * time.Millisecond):
	}

	close(release)
	select {
	case <-cancelDone:
	case <-time.After(time.Second):
		t.Fatal("cancellation did not wait for the refresh goroutine")
	}
	block, _ := pem.Decode(certificate)
	require.NotNil(t, block)
	parsedCertificate, err := x509.ParseCertificate(block.Bytes)
	require.NoError(t, err)
	_, err = parsedCertificate.Verify(x509.VerifyOptions{
		Roots:     pool.Current(),
		DNSName:   "router-ca.test",
		KeyUsages: []x509.ExtKeyUsage{x509.ExtKeyUsageServerAuth},
	})
	if err == nil {
		t.Fatal("canceled refresh installed the router CA")
	}
}

func newRouterCATestCertificate(t *testing.T) []byte {
	t.Helper()
	privateKey, err := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	require.NoError(t, err)
	serialNumber, err := rand.Int(rand.Reader, new(big.Int).Lsh(big.NewInt(1), 128))
	require.NoError(t, err)
	template := &x509.Certificate{
		SerialNumber:          serialNumber,
		Subject:               pkix.Name{CommonName: "router-ca.test"},
		NotBefore:             time.Now().Add(-time.Minute),
		NotAfter:              time.Now().Add(time.Hour),
		KeyUsage:              x509.KeyUsageCertSign | x509.KeyUsageDigitalSignature,
		BasicConstraintsValid: true,
		IsCA:                  true,
	}
	der, err := x509.CreateCertificate(rand.Reader, template, template, &privateKey.PublicKey, privateKey)
	require.NoError(t, err)
	return pem.EncodeToMemory(&pem.Block{Type: "CERTIFICATE", Bytes: der})
}
