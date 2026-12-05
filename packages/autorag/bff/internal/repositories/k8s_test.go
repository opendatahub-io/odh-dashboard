package repositories

import (
	"context"
	"encoding/base64"
	"fmt"
	"testing"

	kubernetes "github.com/opendatahub-io/odh-dashboard/packages/autox-core/services/kubernetes"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	v1 "k8s.io/api/core/v1"
	metav1 "k8s.io/apimachinery/pkg/apis/meta/v1"
	"k8s.io/apimachinery/pkg/apis/meta/v1/unstructured"
	"k8s.io/apimachinery/pkg/runtime/schema"
	"k8s.io/apimachinery/pkg/types"
)

// mockK8sService stubs the kubernetes.Service interface for repository tests.
type mockK8sService struct {
	getSecretInfosFn            func(ctx context.Context, namespace string) ([]kubernetes.SecretInfo, error)
	getSecretsFn                func(ctx context.Context, namespace string) ([]v1.Secret, error)
	getSecretFn                 func(ctx context.Context, namespace, name string) (*v1.Secret, error)
	canAccessResourceFn         func(ctx context.Context, namespace, verb, group, resource, name string) (bool, error)
	getResourceFn               func(ctx context.Context, gvr schema.GroupVersionResource, namespace, name string) (*unstructured.Unstructured, error)
	createResourceFn            func(ctx context.Context, gvr schema.GroupVersionResource, namespace string, obj *unstructured.Unstructured) (*unstructured.Unstructured, error)
	patchResourceFn             func(ctx context.Context, gvr schema.GroupVersionResource, namespace, name string, patchType types.PatchType, patchData []byte) (*unstructured.Unstructured, error)
	deleteResourceFn            func(ctx context.Context, gvr schema.GroupVersionResource, namespace, name string) error
	deleteResourceWithVersionFn func(ctx context.Context, gvr schema.GroupVersionResource, namespace, name, resourceVersion string) error
}

func (m *mockK8sService) GetSecretInfos(ctx context.Context, namespace string) ([]kubernetes.SecretInfo, error) {
	return m.getSecretInfosFn(ctx, namespace)
}

// Unused — satisfy kubernetes.Service
func (m *mockK8sService) GetNamespaces(context.Context) ([]v1.Namespace, error) {
	return nil, nil
}
func (m *mockK8sService) GetNamespaceInfos(context.Context) ([]kubernetes.NamespaceInfo, error) {
	return nil, nil
}
func (m *mockK8sService) GetAccessibleNamespaces(context.Context) ([]v1.Namespace, error) {
	return nil, nil
}
func (m *mockK8sService) GetAccessibleNamespaceInfos(context.Context) ([]kubernetes.NamespaceInfo, error) {
	return nil, nil
}
func (m *mockK8sService) GetPods(context.Context, string) (*v1.PodList, error) {
	return nil, nil
}
func (m *mockK8sService) GetSecrets(ctx context.Context, namespace string) ([]v1.Secret, error) {
	if m.getSecretsFn != nil {
		return m.getSecretsFn(ctx, namespace)
	}
	return nil, nil
}
func (m *mockK8sService) GetSecret(ctx context.Context, namespace, name string) (*v1.Secret, error) {
	if m.getSecretFn != nil {
		return m.getSecretFn(ctx, namespace, name)
	}
	return nil, nil
}
func (m *mockK8sService) GetUser(context.Context) (string, error) { return "", nil }
func (m *mockK8sService) IsClusterAdmin(context.Context) (bool, error) {
	return false, nil
}
func (m *mockK8sService) GetUserInfo(context.Context) (*kubernetes.UserInfo, error) {
	return nil, nil
}
func (m *mockK8sService) CanAccessResource(
	ctx context.Context,
	namespace,
	verb,
	group,
	resource,
	name string,
) (bool, error) {
	if m.canAccessResourceFn != nil {
		return m.canAccessResourceFn(ctx, namespace, verb, group, resource, name)
	}
	return true, nil
}
func (m *mockK8sService) ListResources(context.Context, schema.GroupVersionResource, string) (*unstructured.UnstructuredList, error) {
	return nil, nil
}
func (m *mockK8sService) GetResource(ctx context.Context, gvr schema.GroupVersionResource, namespace, name string) (*unstructured.Unstructured, error) {
	if m.getResourceFn != nil {
		return m.getResourceFn(ctx, gvr, namespace, name)
	}
	return nil, nil
}
func (m *mockK8sService) CreateResource(ctx context.Context, gvr schema.GroupVersionResource, namespace string, obj *unstructured.Unstructured) (*unstructured.Unstructured, error) {
	if m.createResourceFn != nil {
		return m.createResourceFn(ctx, gvr, namespace, obj)
	}
	return nil, nil
}
func (m *mockK8sService) PatchResource(ctx context.Context, gvr schema.GroupVersionResource, namespace, name string, patchType types.PatchType, patchData []byte) (*unstructured.Unstructured, error) {
	if m.patchResourceFn != nil {
		return m.patchResourceFn(ctx, gvr, namespace, name, patchType, patchData)
	}
	return nil, nil
}
func (m *mockK8sService) DeleteResource(ctx context.Context, gvr schema.GroupVersionResource, namespace, name string) error {
	if m.deleteResourceFn != nil {
		return m.deleteResourceFn(ctx, gvr, namespace, name)
	}
	return fmt.Errorf("guarded delete callback is not configured")
}
func (m *mockK8sService) DeleteResourceWithResourceVersion(
	ctx context.Context,
	gvr schema.GroupVersionResource,
	namespace,
	name,
	resourceVersion string,
) error {
	if m.deleteResourceWithVersionFn != nil {
		return m.deleteResourceWithVersionFn(ctx, gvr, namespace, name, resourceVersion)
	}
	return fmt.Errorf("guarded delete callback is not configured")
}
func (m *mockK8sService) PatchDeployment(_ context.Context, _, _ string, _ types.PatchType, _ []byte) error {
	return nil
}
func (m *mockK8sService) DiscoverResourceGVR(context.Context, string, string, string, []string) (schema.GroupVersionResource, error) {
	return schema.GroupVersionResource{}, nil
}

// --- Test data builders ---

func s3Secret(name string) kubernetes.SecretInfo {
	return kubernetes.SecretInfo{
		UUID: "uid-" + name, Name: name,
		DisplayName: name + " display",
		Description: name + " desc",
		Data: map[string]string{
			"AWS_ACCESS_KEY_ID":     "AKIA",
			"AWS_SECRET_ACCESS_KEY": "secret",
			"AWS_S3_ENDPOINT":       "https://s3.example.com",
			"AWS_S3_BUCKET":         "my-bucket",
		},
	}
}

func ogxSecret(name string) kubernetes.SecretInfo {
	return kubernetes.SecretInfo{
		UUID: "uid-" + name, Name: name,
		Data: map[string]string{
			"OGX_CLIENT_API_KEY":  "key-123",
			"OGX_CLIENT_BASE_URL": "https://ogx.example.com",
		},
	}
}

func maasSecret(name string) kubernetes.SecretInfo {
	return kubernetes.SecretInfo{
		UUID: "uid-" + name, Name: name,
		Data: map[string]string{
			"MAAS_BASE_URL": "https://maas.example.com",
			"MAAS_API_KEY":  "key-123",
		},
	}
}

func vectorDBSecret(name string, data map[string]string) kubernetes.SecretInfo {
	return kubernetes.SecretInfo{UUID: "uid-" + name, Name: name, Data: data}
}

func plainSecret(name string) kubernetes.SecretInfo {
	return kubernetes.SecretInfo{
		UUID: "uid-" + name, Name: name,
		Data: map[string]string{
			"username": "admin",
			"password": "pass",
		},
	}
}

func annotatedSecret(name, connType string, data map[string]string) kubernetes.SecretInfo {
	return kubernetes.SecretInfo{
		UUID: "uid-" + name, Name: name, Type: connType, Data: data,
	}
}

func TestMatchingDatabaseProvidersRequiresNonEmptyValues(t *testing.T) {
	tests := []struct {
		name     string
		provider string
		data     map[string]string
		want     bool
	}{
		{name: "valid Milvus", provider: "milvus", data: map[string]string{"MILVUS_URI": "https://milvus.example.com"}, want: true},
		{name: "empty Milvus URI", provider: "milvus", data: map[string]string{"MILVUS_URI": ""}},
		{name: "whitespace Milvus URI", provider: "milvus", data: map[string]string{"MILVUS_URI": "  \t"}},
		{name: "valid PGVector", provider: "pgvector", data: map[string]string{
			"PGVECTOR_HOST": "host", "PGVECTOR_PORT": "5432", "PGVECTOR_DB": "db", "PGVECTOR_USER": "user", "PGVECTOR_PASSWORD": "password",
		}, want: true},
		{name: "valid Neo4j", provider: "neo4j", data: map[string]string{"NEO4J_URI": "neo4j://example", "NEO4J_PASSWORD": "password"}, want: true},
		{name: "empty Neo4j URI", provider: "neo4j", data: map[string]string{"NEO4J_URI": "", "NEO4J_PASSWORD": "password"}},
		{name: "empty Neo4j password", provider: "neo4j", data: map[string]string{"NEO4J_URI": "neo4j://example", "NEO4J_PASSWORD": ""}},
		{name: "whitespace Neo4j URI", provider: "neo4j", data: map[string]string{"NEO4J_URI": "\t", "NEO4J_PASSWORD": "password"}},
		{name: "whitespace Neo4j password", provider: "neo4j", data: map[string]string{"NEO4J_URI": "neo4j://example", "NEO4J_PASSWORD": " \t"}},
	}
	pgvectorKeys := []string{"PGVECTOR_HOST", "PGVECTOR_PORT", "PGVECTOR_DB", "PGVECTOR_USER", "PGVECTOR_PASSWORD"}
	validPGVector := map[string]string{
		"PGVECTOR_HOST": "host", "PGVECTOR_PORT": "5432", "PGVECTOR_DB": "db", "PGVECTOR_USER": "user", "PGVECTOR_PASSWORD": "password",
	}
	for _, key := range pgvectorKeys {
		for _, value := range []struct {
			name  string
			value string
		}{
			{name: "empty", value: ""},
			{name: "whitespace", value: " \t"},
		} {
			data := make(map[string]string, len(validPGVector))
			for requiredKey, requiredValue := range validPGVector {
				data[requiredKey] = requiredValue
			}
			data[key] = value.value
			tests = append(tests, struct {
				name     string
				provider string
				data     map[string]string
				want     bool
			}{name: value.name + " PGVector " + key, provider: "pgvector", data: data})
		}
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			providers := matchingDatabaseProviders(vectorDBSecret(tt.name, tt.data))
			got := false
			for _, provider := range providers {
				if provider == tt.provider {
					got = true
				}
			}
			if got != tt.want {
				t.Errorf("matchingDatabaseProviders() = %v, want provider %q present: %v", providers, tt.provider, tt.want)
			}
		})
	}
}

// === detectType ===

func TestDetectType(t *testing.T) {
	t.Run("annotation type takes precedence", func(t *testing.T) {
		secret := annotatedSecret("s", "custom-type", map[string]string{"AWS_ACCESS_KEY_ID": "x"})
		if got := detectType(secret, "storage"); got != "custom-type" {
			t.Errorf("got %q, want annotation type", got)
		}
	})

	t.Run("ogx filter returns ogx", func(t *testing.T) {
		secret := ogxSecret("s")
		if got := detectType(secret, "ogx"); got != "ogx" {
			t.Errorf("got %q, want ogx", got)
		}
	})

	t.Run("storage filter falls back to key-based s3", func(t *testing.T) {
		secret := s3Secret("s")
		if got := detectType(secret, "storage"); got != "s3" {
			t.Errorf("got %q, want s3", got)
		}
	})

	t.Run("empty filter prioritizes ogx over storage", func(t *testing.T) {
		secret := kubernetes.SecretInfo{
			Data: map[string]string{
				"OGX_CLIENT_API_KEY":  "k",
				"OGX_CLIENT_BASE_URL": "u",
				"AWS_ACCESS_KEY_ID":   "a",
			},
		}
		if got := detectType(secret, ""); got != "ogx" {
			t.Errorf("got %q, want ogx (prioritized over storage)", got)
		}
	})

	t.Run("empty filter falls back to storage when no ogx keys", func(t *testing.T) {
		secret := s3Secret("s")
		if got := detectType(secret, ""); got != "s3" {
			t.Errorf("got %q, want s3 fallback", got)
		}
	})

	t.Run("empty filter no match returns empty", func(t *testing.T) {
		secret := plainSecret("s")
		if got := detectType(secret, ""); got != "" {
			t.Errorf("got %q, want empty", got)
		}
	})
}

// === GetFilteredSecrets ===

func TestGetFilteredSecrets(t *testing.T) {
	allSecrets := []kubernetes.SecretInfo{
		s3Secret("aws-conn"),
		ogxSecret("ogx-conn"),
		plainSecret("db-creds"),
	}

	k8s := &mockK8sService{
		getSecretInfosFn: func(ctx context.Context, namespace string) ([]kubernetes.SecretInfo, error) {
			return allSecrets, nil
		},
	}
	repo := NewK8sRepository()

	t.Run("empty type returns all secrets", func(t *testing.T) {
		result, err := repo.GetFilteredSecrets(k8s, context.Background(), "ns", "")
		if err != nil {
			t.Fatal(err)
		}
		if len(result) != 3 {
			t.Fatalf("expected 3, got %d", len(result))
		}
	})

	t.Run("storage type filters to S3 secrets", func(t *testing.T) {
		result, err := repo.GetFilteredSecrets(k8s, context.Background(), "ns", "storage")
		if err != nil {
			t.Fatal(err)
		}
		if len(result) != 1 {
			t.Fatalf("expected 1 storage secret, got %d", len(result))
		}
		if result[0].Name != "aws-conn" {
			t.Errorf("Name = %q", result[0].Name)
		}
		if result[0].Type != "s3" {
			t.Errorf("Type = %q, want key-based s3 detection", result[0].Type)
		}
	})

	t.Run("ogx type filters to OGX secrets", func(t *testing.T) {
		result, err := repo.GetFilteredSecrets(k8s, context.Background(), "ns", "ogx")
		if err != nil {
			t.Fatal(err)
		}
		if len(result) != 1 {
			t.Fatalf("expected 1 ogx secret, got %d", len(result))
		}
		if result[0].Name != "ogx-conn" {
			t.Errorf("Name = %q", result[0].Name)
		}
		if result[0].Type != "ogx" {
			t.Errorf("Type = %q, want ogx", result[0].Type)
		}
	})

	t.Run("maas type filters by key presence and redacts credentials", func(t *testing.T) {
		mixed := maasSecret("mixed")
		mixed.Data["MAAS_BASE_URL"] = ""
		mixed.Data["OGX_CLIENT_API_KEY"] = "ogx-key"
		allSecrets := []kubernetes.SecretInfo{maasSecret("maas"), mixed, ogxSecret("ogx")}
		k8s := &mockK8sService{
			getSecretInfosFn: func(ctx context.Context, namespace string) ([]kubernetes.SecretInfo, error) {
				return allSecrets, nil
			},
		}
		result, err := repo.GetFilteredSecrets(k8s, context.Background(), "ns", "maas")
		if err != nil {
			t.Fatal(err)
		}
		if len(result) != 2 || result[0].Name != "maas" || result[1].Name != "mixed" {
			t.Fatalf("unexpected MaaS secrets: %+v", result)
		}
		if result[0].Data["MAAS_BASE_URL"] != "[REDACTED]" || result[0].Data["MAAS_API_KEY"] != "[REDACTED]" {
			t.Errorf("MaaS credentials were not redacted: %+v", result[0].Data)
		}
	})

	t.Run("preserves generated MaaS ownership metadata without credentials", func(t *testing.T) {
		generated := maasSecret("generated-maas")
		generatedAnnotations := map[string]string{
			maasGeneratedAnnotation:    maasGeneratedValue,
			maasSubscriptionAnnotation: "enterprise",
		}
		generated.Annotations = generatedAnnotations
		k8s := &mockK8sService{
			getSecretInfosFn: func(context.Context, string) ([]kubernetes.SecretInfo, error) {
				return []kubernetes.SecretInfo{generated}, nil
			},
		}
		result, err := repo.GetFilteredSecrets(k8s, context.Background(), "ns", "maas")
		require.NoError(t, err)
		require.Len(t, result, 1)
		assert.Equal(t, "autorag", result[0].GeneratedBy)
		assert.Equal(t, "enterprise", result[0].MaaSSubscription)
		assert.Equal(t, "[REDACTED]", result[0].Data["MAAS_API_KEY"])
	})

	t.Run("preserves generated MaaS ownership metadata for unfiltered callers", func(t *testing.T) {
		generated := maasSecret("generated-unfiltered")
		generated.Annotations = map[string]string{
			maasGeneratedAnnotation:    maasGeneratedValue,
			maasSubscriptionAnnotation: "enterprise",
		}
		k8s := &mockK8sService{
			getSecretInfosFn: func(context.Context, string) ([]kubernetes.SecretInfo, error) {
				return []kubernetes.SecretInfo{generated}, nil
			},
		}

		result, err := repo.GetFilteredSecrets(k8s, context.Background(), "ns", "")
		require.NoError(t, err)
		require.Len(t, result, 1)
		assert.Equal(t, "autorag", result[0].GeneratedBy)
		assert.Equal(t, "enterprise", result[0].MaaSSubscription)
	})

	t.Run("hides rollback snapshots and does not infer subscription metadata for manual secrets", func(t *testing.T) {
		live := maasSecret("live")
		live.Annotations = map[string]string{
			maasGeneratedAnnotation:    maasGeneratedValue,
			maasSubscriptionAnnotation: "enterprise",
		}
		snapshot := maasSecret("snapshot")
		snapshot.Annotations = map[string]string{
			maasGeneratedAnnotation:        maasGeneratedValue,
			maasSubscriptionAnnotation:     "enterprise",
			maasRollbackSnapshotAnnotation: maasRollbackSnapshotValue,
		}
		manual := maasSecret("manual")
		manual.Annotations = map[string]string{
			maasSubscriptionAnnotation: "stale",
		}
		k8s := &mockK8sService{
			getSecretInfosFn: func(context.Context, string) ([]kubernetes.SecretInfo, error) {
				return []kubernetes.SecretInfo{live, snapshot, manual}, nil
			},
		}

		result, err := repo.GetFilteredSecrets(k8s, context.Background(), "ns", "maas")
		require.NoError(t, err)
		require.Len(t, result, 2)
		assert.Equal(t, "live", result[0].Name)
		assert.Equal(t, "enterprise", result[0].MaaSSubscription)
		assert.Equal(t, "manual", result[1].Name)
		assert.Empty(t, result[1].MaaSSubscription)
	})

	t.Run("vector-db type is a deduplicated union and redacts credentials", func(t *testing.T) {
		mixed := vectorDBSecret("mixed-vector-db", map[string]string{
			"MILVUS_URI":        "",
			"PGVECTOR_HOST":     "host",
			"PGVECTOR_PORT":     "",
			"PGVECTOR_DB":       "db",
			"PGVECTOR_USER":     "user",
			"PGVECTOR_PASSWORD": "password",
		})
		allSecrets := []kubernetes.SecretInfo{
			vectorDBSecret("vector-db", map[string]string{
				"MILVUS_URI": "https://milvus.example.com",
			}),
			vectorDBSecret("legacy-milvus", map[string]string{
				"MILVUS_URI":         "https://milvus.example.com",
				"MILVUS_SERVER_CERT": "legacy-cert",
			}),
			mixed,
			vectorDBSecret("pgvector-legacy-key", map[string]string{
				"PGVECTOR_HOST":      "host",
				"PGVECTOR_PORT":      "5432",
				"PGVECTOR_DB":        "db",
				"PGVECTOR_USER":      "user",
				"PGVECTOR_PASSWORD":  "password",
				"MILVUS_SERVER_CERT": "legacy-cert",
			}),
			maasSecret("maas"),
		}
		k8s := &mockK8sService{
			getSecretInfosFn: func(ctx context.Context, namespace string) ([]kubernetes.SecretInfo, error) {
				return allSecrets, nil
			},
		}
		result, err := repo.GetFilteredSecrets(k8s, context.Background(), "ns", "vector-db")
		if err != nil {
			t.Fatal(err)
		}
		if len(result) != 3 || result[0].Name != "vector-db" || result[1].Name != "legacy-milvus" || result[2].Name != "pgvector-legacy-key" {
			t.Fatalf("unexpected vector-db secrets: %+v", result)
		}
		if result[0].Data["MILVUS_URI"] != "[REDACTED]" {
			t.Errorf("vector-db credentials were not redacted: %+v", result[0].Data)
		}
	})

	t.Run("database filters out Neo4j URI-only secrets", func(t *testing.T) {
		k8s := &mockK8sService{
			getSecretInfosFn: func(ctx context.Context, namespace string) ([]kubernetes.SecretInfo, error) {
				return []kubernetes.SecretInfo{
					vectorDBSecret("uri-only", map[string]string{"NEO4J_URI": "neo4j://neo4j.example.com:7687"}),
				}, nil
			},
		}
		result, err := repo.GetFilteredSecretsByProvider(k8s, context.Background(), "ns", "database", "neo4j")
		if err != nil {
			t.Fatal(err)
		}
		if len(result) != 0 {
			t.Fatalf("expected URI-only Neo4j secret to be excluded, got %+v", result)
		}
	})

	t.Run("database filters out Neo4j secrets with an empty password", func(t *testing.T) {
		k8s := &mockK8sService{
			getSecretInfosFn: func(ctx context.Context, namespace string) ([]kubernetes.SecretInfo, error) {
				return []kubernetes.SecretInfo{
					vectorDBSecret("empty-password", map[string]string{
						"NEO4J_URI":      "neo4j://neo4j.example.com:7687",
						"NEO4J_PASSWORD": "",
					}),
				}, nil
			},
		}
		result, err := repo.GetFilteredSecretsByProvider(k8s, context.Background(), "ns", "database", "neo4j")
		if err != nil {
			t.Fatal(err)
		}
		if len(result) != 0 {
			t.Fatalf("expected empty-password Neo4j secret to be excluded, got %+v", result)
		}
	})

	t.Run("database provider filters Neo4j credentials", func(t *testing.T) {
		allSecrets := []kubernetes.SecretInfo{
			vectorDBSecret("vector-db", map[string]string{"MILVUS_URI": "https://milvus.example.com"}),
			vectorDBSecret("neo4j", map[string]string{
				"NEO4J_URI":      "neo4j://neo4j.example.com:7687",
				"NEO4J_USERNAME": "neo4j",
				"NEO4J_PASSWORD": "password",
			}),
			vectorDBSecret("neo4j-legacy-key", map[string]string{
				"NEO4J_URI":          "neo4j://neo4j.example.com:7687",
				"NEO4J_PASSWORD":     "password",
				"MILVUS_SERVER_CERT": "legacy-cert",
			}),
		}
		k8s := &mockK8sService{
			getSecretInfosFn: func(ctx context.Context, namespace string) ([]kubernetes.SecretInfo, error) {
				return allSecrets, nil
			},
		}
		result, err := repo.GetFilteredSecretsByProvider(k8s, context.Background(), "ns", "database", "neo4j")
		if err != nil {
			t.Fatal(err)
		}
		if len(result) != 2 || result[0].Name != "neo4j" || result[0].Type != "neo4j" || result[1].Name != "neo4j-legacy-key" || result[1].Type != "neo4j" {
			t.Fatalf("unexpected Neo4j secrets: %+v", result)
		}
	})

	t.Run("database filtering excludes mixed-provider secrets and preserves annotations", func(t *testing.T) {
		mixed := vectorDBSecret("mixed-database", map[string]string{
			"MILVUS_URI":     "https://milvus.example.com",
			"NEO4J_URI":      "neo4j://neo4j.example.com:7687",
			"NEO4J_PASSWORD": "password",
		})
		annotated := annotatedSecret("annotated-neo4j", "database", map[string]string{
			"NEO4J_URI":      "neo4j://neo4j.example.com:7687",
			"NEO4J_PASSWORD": "password",
		})
		k8s := &mockK8sService{
			getSecretInfosFn: func(ctx context.Context, namespace string) ([]kubernetes.SecretInfo, error) {
				return []kubernetes.SecretInfo{mixed, annotated}, nil
			},
		}

		result, err := repo.GetFilteredSecrets(k8s, context.Background(), "ns", "database")
		if err != nil {
			t.Fatal(err)
		}
		if len(result) != 1 || result[0].Name != "annotated-neo4j" || result[0].Type != "database" {
			t.Fatalf("unexpected database secrets: %+v", result)
		}
	})

	t.Run("invalid type returns error", func(t *testing.T) {
		_, err := repo.GetFilteredSecrets(k8s, context.Background(), "ns", "invalid")
		if err == nil {
			t.Error("expected error")
		}
	})

	t.Run("redaction: only AWS_S3_BUCKET visible", func(t *testing.T) {
		result, err := repo.GetFilteredSecrets(k8s, context.Background(), "ns", "storage")
		if err != nil {
			t.Fatal(err)
		}
		s := result[0]
		if s.Data["AWS_ACCESS_KEY_ID"] != "[REDACTED]" {
			t.Errorf("AWS_ACCESS_KEY_ID = %q, want [REDACTED]", s.Data["AWS_ACCESS_KEY_ID"])
		}
		if s.Data["AWS_SECRET_ACCESS_KEY"] != "[REDACTED]" {
			t.Errorf("AWS_SECRET_ACCESS_KEY = %q, want [REDACTED]", s.Data["AWS_SECRET_ACCESS_KEY"])
		}
		if s.Data["AWS_S3_BUCKET"] != "my-bucket" {
			t.Errorf("AWS_S3_BUCKET = %q, want visible", s.Data["AWS_S3_BUCKET"])
		}
	})

	t.Run("maps to SecretListItem with display name and description", func(t *testing.T) {
		result, err := repo.GetFilteredSecrets(k8s, context.Background(), "ns", "storage")
		if err != nil {
			t.Fatal(err)
		}
		s := result[0]
		if s.UUID != "uid-aws-conn" {
			t.Errorf("UUID = %q", s.UUID)
		}
		if s.DisplayName != "aws-conn display" {
			t.Errorf("DisplayName = %q", s.DisplayName)
		}
		if s.Description != "aws-conn desc" {
			t.Errorf("Description = %q", s.Description)
		}
	})

	t.Run("annotation type preserved", func(t *testing.T) {
		k8sAnnotated := &mockK8sService{
			getSecretInfosFn: func(ctx context.Context, namespace string) ([]kubernetes.SecretInfo, error) {
				return []kubernetes.SecretInfo{
					annotatedSecret("annotated", "custom-s3", map[string]string{
						"AWS_ACCESS_KEY_ID": "a", "AWS_SECRET_ACCESS_KEY": "s", "AWS_S3_ENDPOINT": "e",
					}),
				}, nil
			},
		}
		result, err := repo.GetFilteredSecrets(k8sAnnotated, context.Background(), "ns", "storage")
		if err != nil {
			t.Fatal(err)
		}
		if len(result) != 1 || result[0].Type != "custom-s3" {
			t.Errorf("expected annotation type custom-s3, got %v", result)
		}
	})

	t.Run("annotation does not replace required filter keys", func(t *testing.T) {
		k8sAnnotated := &mockK8sService{
			getSecretInfosFn: func(ctx context.Context, namespace string) ([]kubernetes.SecretInfo, error) {
				return []kubernetes.SecretInfo{
					annotatedSecret("incomplete", "storage", map[string]string{
						"AWS_ACCESS_KEY_ID": "a",
					}),
				}, nil
			},
		}
		result, err := repo.GetFilteredSecrets(k8sAnnotated, context.Background(), "ns", "storage")
		if err != nil {
			t.Fatal(err)
		}
		if len(result) != 0 {
			t.Fatalf("expected annotated secret without required keys to be excluded, got %v", result)
		}
	})

	t.Run("k8s service error propagated", func(t *testing.T) {
		failing := &mockK8sService{
			getSecretInfosFn: func(ctx context.Context, namespace string) ([]kubernetes.SecretInfo, error) {
				return nil, fmt.Errorf("forbidden")
			},
		}
		_, err := repo.GetFilteredSecrets(failing, context.Background(), "ns", "")
		if err == nil {
			t.Error("expected error")
		}
	})

	t.Run("empty secrets list", func(t *testing.T) {
		empty := &mockK8sService{
			getSecretInfosFn: func(ctx context.Context, namespace string) ([]kubernetes.SecretInfo, error) {
				return []kubernetes.SecretInfo{}, nil
			},
		}
		result, err := repo.GetFilteredSecrets(empty, context.Background(), "ns", "ogx")
		if err != nil {
			t.Fatal(err)
		}
		if len(result) != 0 {
			t.Errorf("expected 0, got %d", len(result))
		}
	})

	t.Run("ogx keys redacted except allowed", func(t *testing.T) {
		result, err := repo.GetFilteredSecrets(k8s, context.Background(), "ns", "ogx")
		if err != nil {
			t.Fatal(err)
		}
		s := result[0]
		if s.Data["OGX_CLIENT_API_KEY"] != "[REDACTED]" {
			t.Errorf("OGX_CLIENT_API_KEY = %q, want [REDACTED]", s.Data["OGX_CLIENT_API_KEY"])
		}
		if s.Data["OGX_CLIENT_BASE_URL"] != "[REDACTED]" {
			t.Errorf("OGX_CLIENT_BASE_URL = %q, want [REDACTED]", s.Data["OGX_CLIENT_BASE_URL"])
		}
	})
}

// === GetSecretCredentials ===

func TestGetSecretCredentials(t *testing.T) {
	repo := NewK8sRepository()

	t.Run("returns base64-encoded OGX keys", func(t *testing.T) {
		k8s := &mockK8sService{
			getSecretFn: func(_ context.Context, _, _ string) (*v1.Secret, error) {
				return &v1.Secret{
					ObjectMeta: metav1.ObjectMeta{Name: "my-ogx-secret", Namespace: "ns"},
					Data: map[string][]byte{
						"OGX_CLIENT_API_KEY":  []byte("sk-test-api-key-123"),
						"OGX_CLIENT_BASE_URL": []byte("https://ogx.example.com"),
					},
				}, nil
			},
		}

		result, err := repo.GetSecretCredentials(k8s, context.Background(), "ns", "my-ogx-secret")
		if err != nil {
			t.Fatal(err)
		}
		if len(result) != 2 {
			t.Fatalf("expected 2 keys, got %d", len(result))
		}
		if result["OGX_CLIENT_API_KEY"] != base64.StdEncoding.EncodeToString([]byte("sk-test-api-key-123")) {
			t.Errorf("OGX_CLIENT_API_KEY = %q", result["OGX_CLIENT_API_KEY"])
		}
		if result["OGX_CLIENT_BASE_URL"] != base64.StdEncoding.EncodeToString([]byte("https://ogx.example.com")) {
			t.Errorf("OGX_CLIENT_BASE_URL = %q", result["OGX_CLIENT_BASE_URL"])
		}
	})

	t.Run("filters to only OGX keys from mixed secret", func(t *testing.T) {
		k8s := &mockK8sService{
			getSecretFn: func(_ context.Context, _, _ string) (*v1.Secret, error) {
				return &v1.Secret{
					ObjectMeta: metav1.ObjectMeta{Name: "mixed-secret", Namespace: "ns"},
					Data: map[string][]byte{
						"OGX_CLIENT_API_KEY":    []byte("sk-test-key"),
						"OGX_CLIENT_BASE_URL":   []byte("https://ogx.example.com"),
						"AWS_ACCESS_KEY_ID":     []byte("AKIAIOSFODNN7EXAMPLE"),
						"AWS_SECRET_ACCESS_KEY": []byte("wJalrXUtnFEMI/K7MDENG"),
						"OTHER_FIELD":           []byte("should-not-appear"),
					},
				}, nil
			},
		}

		result, err := repo.GetSecretCredentials(k8s, context.Background(), "ns", "mixed-secret")
		if err != nil {
			t.Fatal(err)
		}
		if len(result) != 2 {
			t.Fatalf("expected 2 keys, got %d", len(result))
		}
		if _, ok := result["AWS_ACCESS_KEY_ID"]; ok {
			t.Error("AWS_ACCESS_KEY_ID should not be present")
		}
		if _, ok := result["OTHER_FIELD"]; ok {
			t.Error("OTHER_FIELD should not be present")
		}
	})

	t.Run("empty secret returns empty map", func(t *testing.T) {
		k8s := &mockK8sService{
			getSecretFn: func(_ context.Context, _, _ string) (*v1.Secret, error) {
				return &v1.Secret{
					ObjectMeta: metav1.ObjectMeta{Name: "empty-secret", Namespace: "ns"},
					Data:       map[string][]byte{},
				}, nil
			},
		}

		result, err := repo.GetSecretCredentials(k8s, context.Background(), "ns", "empty-secret")
		if err != nil {
			t.Fatal(err)
		}
		if len(result) != 0 {
			t.Errorf("expected empty map, got %d keys", len(result))
		}
	})

	t.Run("service error propagated", func(t *testing.T) {
		k8s := &mockK8sService{
			getSecretFn: func(_ context.Context, _, _ string) (*v1.Secret, error) {
				return nil, fmt.Errorf("not found")
			},
		}

		_, err := repo.GetSecretCredentials(k8s, context.Background(), "ns", "missing")
		if err == nil {
			t.Error("expected error")
		}
	})
}
