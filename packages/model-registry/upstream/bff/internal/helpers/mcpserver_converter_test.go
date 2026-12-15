package helper

import (
	"encoding/json"
	"math"
	"slices"
	"strings"
	"testing"

	"github.com/kubeflow/hub/ui/bff/internal/models"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func ptr[T any](v T) *T { return &v }

func TestConvertToMCPServer_Basic(t *testing.T) {
	metadata := &models.McpRuntimeMetadata{
		DefaultPort: ptr(int32(9090)),
		McpPath:     ptr("/sse"),
		DefaultArgs: []string{"--verbose"},
	}

	result := ConvertToMCPServer(metadata, ConversionOptions{
		Name:           "my-server",
		ContainerImage: "ghcr.io/example/server:v1",
	})

	cr := result.MCPServer
	assert.Equal(t, "mcp.x-k8s.io/v1", cr.APIVersion)
	assert.Equal(t, "MCPServer", cr.Kind)
	assert.Equal(t, "my-server", cr.Metadata.Name)
	assert.Empty(t, cr.Metadata.Namespace)
	assert.Equal(t, "ContainerImage", cr.Spec.Source.Type)
	assert.Equal(t, "ghcr.io/example/server:v1", cr.Spec.Source.ContainerImage.Ref)
	assert.Equal(t, int32(9090), cr.Spec.Config.Port)
	assert.Equal(t, "/sse", cr.Spec.Config.Path)
	assert.Equal(t, []string{"--verbose"}, cr.Spec.Config.Arguments)
}

func TestConvertToMCPServer_DefaultPort(t *testing.T) {
	result := ConvertToMCPServer(nil, ConversionOptions{
		Name:           "plain-server",
		ContainerImage: "ghcr.io/example/plain:latest",
	})

	assert.Equal(t, int32(8080), result.MCPServer.Spec.Config.Port)
	assert.Equal(t, "/mcp", result.MCPServer.Spec.Config.Path)
	assert.Equal(t, "ghcr.io/example/plain:latest", result.MCPServer.Spec.Source.ContainerImage.Ref)
}

func TestConvertToMCPServer_NoNamespaceInCR(t *testing.T) {
	metadata := &models.McpRuntimeMetadata{
		DefaultPort: ptr(int32(9090)),
	}

	result := ConvertToMCPServer(metadata, ConversionOptions{
		Name:           "test",
		ContainerImage: "img:v1",
	})

	assert.Empty(t, result.MCPServer.Metadata.Namespace)
}

func TestExtractContainerImage_OciPrefixStripped(t *testing.T) {
	artifacts := []models.McpArtifact{
		{URI: "oci://quay.io/my-org/my-mcp:0.1.0"},
	}

	result := ExtractContainerImage(artifacts)
	assert.Equal(t, "quay.io/my-org/my-mcp:0.1.0", result)
}

func TestExtractContainerImage_NoPrefix(t *testing.T) {
	artifacts := []models.McpArtifact{
		{URI: "ghcr.io/example/plain:latest"},
	}

	result := ExtractContainerImage(artifacts)
	assert.Equal(t, "ghcr.io/example/plain:latest", result)
}

func TestExtractContainerImage_Empty(t *testing.T) {
	result := ExtractContainerImage(nil)
	assert.Equal(t, "", result)
}

func TestConvertToMCPServer_RequiredEnvVars(t *testing.T) {
	metadata := &models.McpRuntimeMetadata{
		RequiredEnvironmentVariables: []models.McpEnvVarMetadata{
			{Name: "API_KEY", Description: "API key for auth", Example: ptr("sk-xxx")},
			{Name: "ENDPOINT", Description: "Endpoint URL"},
		},
	}

	result := ConvertToMCPServer(metadata, ConversionOptions{Name: "env-test", ContainerImage: "img:v1"})

	assert.Len(t, result.MCPServer.Spec.Config.Env, 2)
	assert.Equal(t, "API_KEY", result.MCPServer.Spec.Config.Env[0].Name)
	assert.Equal(t, "<API_KEY>", result.MCPServer.Spec.Config.Env[0].Value)

	assert.Contains(t, result.EnvComments, "Required environment variables:")
	assert.Contains(t, result.EnvComments, "  - API_KEY: API key for auth")
	assert.Contains(t, result.EnvComments, "    Example: sk-xxx")
}

func TestConvertToMCPServer_OptionalEnvVars(t *testing.T) {
	metadata := &models.McpRuntimeMetadata{
		OptionalEnvironmentVariables: []models.McpEnvVarMetadata{
			{Name: "LOG_LEVEL", Description: "Log level", DefaultValue: ptr("info")},
			{Name: "TIMEOUT", Description: "Timeout in seconds"},
		},
	}

	result := ConvertToMCPServer(metadata, ConversionOptions{Name: "opt-test", ContainerImage: "img:v1"})

	assert.Len(t, result.OptionalEnvVars, 2)
	assert.Equal(t, "LOG_LEVEL", result.OptionalEnvVars[0].Name)
	assert.Equal(t, "info", result.OptionalEnvVars[0].Value)
	assert.Equal(t, "TIMEOUT", result.OptionalEnvVars[1].Name)
	assert.Equal(t, "<TIMEOUT>", result.OptionalEnvVars[1].Value)
	// A default is written into the CR; an optional variable without one is left out.
	assert.Equal(t, []models.MCPEnvVar{{Name: "LOG_LEVEL", Value: "info"}}, result.MCPServer.Spec.Config.Env)
}

// The three catalog lists are hand-written and can disagree; the CR must match what the modal shows.
func TestConvertToMCPServer_MergesTheVariableLists(t *testing.T) {
	tests := []struct {
		name     string
		metadata models.McpRuntimeMetadata
		want     []models.MCPEnvVar
	}{
		{
			name: "a required variable with a default gets the default",
			metadata: models.McpRuntimeMetadata{
				RequiredEnvironmentVariables: []models.McpEnvVarMetadata{
					{Name: "HOME", Description: "Home directory", DefaultValue: ptr("/tmp")},
				},
			},
			want: []models.MCPEnvVar{{Name: "HOME", Value: "/tmp"}},
		},
		{
			name: "a variable only in the prerequisites list is used",
			metadata: models.McpRuntimeMetadata{
				Prerequisites: &models.McpPrerequisites{
					EnvironmentVariables: []models.McpEnvVarMetadata{
						{Name: "FASTMCP_HOST", Description: "Bind address", Required: ptr(true), DefaultValue: ptr("0.0.0.0")},
						{Name: "FASTMCP_TRANSPORT", Description: "Transport", Required: ptr(true)},
						{Name: "PROXY_URL", Description: "Proxy"},
					},
				},
			},
			want: []models.MCPEnvVar{
				{Name: "FASTMCP_HOST", Value: "0.0.0.0"},
				{Name: "FASTMCP_TRANSPORT", Value: "<FASTMCP_TRANSPORT>"},
			},
		},
		{
			name: "the prerequisites list decides when the lists disagree",
			metadata: models.McpRuntimeMetadata{
				RequiredEnvironmentVariables: []models.McpEnvVarMetadata{
					{Name: "DB_HOST", Description: "Host", Required: ptr(true)},
					{Name: "DB_NAME", Description: "Database", Required: ptr(true)},
				},
				OptionalEnvironmentVariables: []models.McpEnvVarMetadata{
					{Name: "TRANSPORT", Description: "Transport"},
				},
				Prerequisites: &models.McpPrerequisites{
					EnvironmentVariables: []models.McpEnvVarMetadata{
						{Name: "DB_HOST", Description: "Host", Required: ptr(true)},
						{Name: "DB_NAME", Description: "Database", Required: ptr(false)},
						{Name: "TRANSPORT", Description: "Transport", Required: ptr(true)},
					},
				},
			},
			want: []models.MCPEnvVar{
				{Name: "DB_HOST", Value: "<DB_HOST>"},
				{Name: "TRANSPORT", Value: "<TRANSPORT>"},
			},
		},
		{
			name: "an entry's own flag decides when the prerequisites list does not have it",
			metadata: models.McpRuntimeMetadata{
				RequiredEnvironmentVariables: []models.McpEnvVarMetadata{
					{Name: "NOT_REALLY", Description: "In the required list, flagged optional", Required: ptr(false)},
				},
				OptionalEnvironmentVariables: []models.McpEnvVarMetadata{
					{Name: "REALLY", Description: "In the optional list, flagged required", Required: ptr(true)},
				},
			},
			want: []models.MCPEnvVar{{Name: "REALLY", Value: "<REALLY>"}},
		},
		{
			name: "a prerequisites entry that leaves the flag out does not make a variable optional",
			metadata: models.McpRuntimeMetadata{
				RequiredEnvironmentVariables: []models.McpEnvVarMetadata{
					{Name: "API_KEY", Description: "Key"},
					{Name: "REGION", Description: "Region", Required: ptr(false)},
				},
				Prerequisites: &models.McpPrerequisites{
					EnvironmentVariables: []models.McpEnvVarMetadata{
						{Name: "API_KEY", Description: "Key for the upstream API"},
						{Name: "REGION", Description: "Region"},
					},
				},
			},
			want: []models.MCPEnvVar{{Name: "API_KEY", Value: "<API_KEY>"}},
		},
		{
			name: "an empty default is no default",
			metadata: models.McpRuntimeMetadata{
				RequiredEnvironmentVariables: []models.McpEnvVarMetadata{
					{Name: "API_TOKEN", Description: "Token", DefaultValue: ptr("")},
				},
				OptionalEnvironmentVariables: []models.McpEnvVarMetadata{
					{Name: "PROXY", Description: "Proxy", DefaultValue: ptr("")},
					{Name: "API_TOKEN", Description: "Token", DefaultValue: ptr("")},
				},
			},
			want: []models.MCPEnvVar{{Name: "API_TOKEN", Value: "<API_TOKEN>"}},
		},
		{
			name: "a default from any list is used",
			metadata: models.McpRuntimeMetadata{
				OptionalEnvironmentVariables: []models.McpEnvVarMetadata{
					{Name: "TRANSPORT", Description: "Transport", DefaultValue: ptr("streamable-http")},
				},
				Prerequisites: &models.McpPrerequisites{
					EnvironmentVariables: []models.McpEnvVarMetadata{
						{Name: "TRANSPORT", Description: "Transport", Required: ptr(true)},
					},
				},
			},
			want: []models.MCPEnvVar{{Name: "TRANSPORT", Value: "streamable-http"}},
		},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			result := ConvertToMCPServer(&tt.metadata, ConversionOptions{Name: "merge-test", ContainerImage: "img:v1"})
			assert.Equal(t, tt.want, result.MCPServer.Spec.Config.Env)
		})
	}
}

func TestConvertToMCPServer_ListsEachVariableTheUserSetsOnce(t *testing.T) {
	envVar := func(name, description string, required bool) models.McpEnvVarMetadata {
		return models.McpEnvVarMetadata{Name: name, Description: description, Required: ptr(required)}
	}
	tests := []struct {
		name           string
		metadata       *models.McpRuntimeMetadata
		want           []models.McpEnvVarMetadata
		wantSetFromKey []string
	}{
		{
			name:     "nothing without metadata",
			metadata: nil,
			want:     []models.McpEnvVarMetadata{},
		},
		{
			name: "the required and optional lists alone",
			metadata: &models.McpRuntimeMetadata{
				RequiredEnvironmentVariables: []models.McpEnvVarMetadata{{Name: "URL", Description: "Address"}},
				OptionalEnvironmentVariables: []models.McpEnvVarMetadata{{Name: "TIMEOUT", Description: "Timeout"}},
			},
			want: []models.McpEnvVarMetadata{envVar("URL", "Address", true), envVar("TIMEOUT", "Timeout", false)},
		},
		{
			name: "the prerequisites list first, in its order and with its wording and flags",
			metadata: &models.McpRuntimeMetadata{
				RequiredEnvironmentVariables: []models.McpEnvVarMetadata{
					{Name: "HOME", Description: "Home directory"},
					{Name: "TENANT", Description: "Tenant, from the required list"},
				},
				OptionalEnvironmentVariables: []models.McpEnvVarMetadata{
					{Name: "MODE", Description: "Mode", Required: ptr(true)},
					{Name: "LOG_LEVEL", Description: "Log level"},
				},
				Prerequisites: &models.McpPrerequisites{
					EnvironmentVariables: []models.McpEnvVarMetadata{
						{Name: "LOG_LEVEL", Description: "Verbosity", Required: ptr(true)},
						{Name: "TENANT", Description: "Tenant", Required: ptr(false)},
						{Name: "LOG_LEVEL", Description: "Listed twice", Required: ptr(true)},
					},
				},
			},
			want: []models.McpEnvVarMetadata{
				envVar("LOG_LEVEL", "Listed twice", true),
				envVar("TENANT", "Tenant", false),
				envVar("HOME", "Home directory", true),
				envVar("MODE", "Mode", true),
			},
		},
		{
			name: "a variable a Secret or ConfigMap key supplies is left out",
			metadata: &models.McpRuntimeMetadata{
				RequiredEnvironmentVariables: []models.McpEnvVarMetadata{
					{Name: "DB_USER", Description: "User"},
					{Name: "DB_HOST", Description: "Host"},
				},
				OptionalEnvironmentVariables: []models.McpEnvVarMetadata{{Name: "LOG_LEVEL", Description: "Log level"}},
				Prerequisites: &models.McpPrerequisites{
					EnvironmentVariables: []models.McpEnvVarMetadata{
						{Name: "DB_USER", Description: "User", Required: ptr(true)},
						{Name: "DB_HOST", Description: "Host", Required: ptr(true)},
					},
					Secrets: []models.McpSecretRequirement{{
						Name: "db-credentials",
						Keys: []models.McpSecretKey{{Key: "db-user", EnvVarName: ptr("DB_USER")}},
					}},
					ConfigMaps: []models.McpConfigMapRequirement{{
						Name: "db-settings",
						Keys: []models.McpConfigMapKey{{Key: "LOG_LEVEL"}},
					}},
				},
			},
			want:           []models.McpEnvVarMetadata{envVar("DB_HOST", "Host", true)},
			wantSetFromKey: []string{"DB_USER", "LOG_LEVEL"},
		},
		{
			name: "nothing when every variable is supplied",
			metadata: &models.McpRuntimeMetadata{
				RequiredEnvironmentVariables: []models.McpEnvVarMetadata{{Name: "DB_USER", Description: "User"}},
				Prerequisites: &models.McpPrerequisites{
					Secrets: []models.McpSecretRequirement{{
						Name: "db-credentials",
						Keys: []models.McpSecretKey{{Key: "db-user", EnvVarName: ptr("DB_USER")}},
					}},
				},
			},
			want:           []models.McpEnvVarMetadata{},
			wantSetFromKey: []string{"DB_USER"},
		},
		{
			name: "a variable named like a key of a Secret mounted as files is still listed",
			metadata: &models.McpRuntimeMetadata{
				RequiredEnvironmentVariables: []models.McpEnvVarMetadata{{Name: "TLS_CERT", Description: "Certificate path"}},
				Prerequisites: &models.McpPrerequisites{
					Secrets: []models.McpSecretRequirement{{
						Name:        "tls",
						MountAsFile: ptr(true),
						Keys:        []models.McpSecretKey{{Key: "TLS_CERT"}},
					}},
				},
			},
			want: []models.McpEnvVarMetadata{envVar("TLS_CERT", "Certificate path", true)},
		},
		{
			name: "a variable named like a key of a ConfigMap mounted as files is still listed",
			metadata: &models.McpRuntimeMetadata{
				RequiredEnvironmentVariables: []models.McpEnvVarMetadata{{Name: "CONFIG_FILE", Description: "Settings path"}},
				Prerequisites: &models.McpPrerequisites{
					ConfigMaps: []models.McpConfigMapRequirement{{
						Name:        "settings",
						MountAsFile: ptr(true),
						Keys:        []models.McpConfigMapKey{{Key: "CONFIG_FILE"}},
					}},
				},
			},
			want: []models.McpEnvVarMetadata{envVar("CONFIG_FILE", "Settings path", true)},
		},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			result := ConvertToMCPServer(tt.metadata, ConversionOptions{Name: "list-test", ContainerImage: "img:v1"})
			assert.Equal(t, tt.want, result.EnvironmentVariables)
			// Leaving a variable out of the list must not take it out of the CR.
			for _, name := range tt.wantSetFromKey {
				i := slices.IndexFunc(result.MCPServer.Spec.Config.Env, func(e models.MCPEnvVar) bool { return e.Name == name })
				if assert.GreaterOrEqual(t, i, 0, "%s is not in the CR", name) {
					assert.NotNil(t, result.MCPServer.Spec.Config.Env[i].ValueFrom, "%s is not set from a key", name)
				}
			}
		})
	}
}

func TestConvertToMCPServer_ServiceAccountPrerequisite(t *testing.T) {
	metadata := &models.McpRuntimeMetadata{
		Prerequisites: &models.McpPrerequisites{
			ServiceAccount: &models.McpServiceAccountRequirement{
				Required:      ptr(true),
				SuggestedName: ptr("my-sa"),
				Hint:          ptr("Needs cluster-reader role"),
			},
		},
	}

	result := ConvertToMCPServer(metadata, ConversionOptions{
		Name:           "sa-test",
		ContainerImage: "img:v1",
	})

	assert.NotNil(t, result.MCPServer.Spec.Runtime)
	assert.NotNil(t, result.MCPServer.Spec.Runtime.Security)
	assert.Equal(t, "my-sa", result.MCPServer.Spec.Runtime.Security.ServiceAccountName)
	assert.Contains(t, result.PrereqComments, "ServiceAccount:")
	assert.Contains(t, result.PrereqComments, "  RBAC hint: Needs cluster-reader role")
}

func TestConvertToMCPServer_SecretAsEnvVar(t *testing.T) {
	metadata := &models.McpRuntimeMetadata{
		Prerequisites: &models.McpPrerequisites{
			Secrets: []models.McpSecretRequirement{
				{
					Name:        "api-credentials",
					Description: "API credentials",
					Keys: []models.McpSecretKey{
						{Key: "token", Description: "Auth token", EnvVarName: ptr("AUTH_TOKEN"), Required: ptr(true)},
					},
				},
			},
		},
	}

	result := ConvertToMCPServer(metadata, ConversionOptions{Name: "secret-test", ContainerImage: "img:v1"})

	found := false
	for _, env := range result.MCPServer.Spec.Config.Env {
		if env.Name == "AUTH_TOKEN" && env.ValueFrom != nil && env.ValueFrom.SecretKeyRef != nil {
			assert.Equal(t, "api-credentials", env.ValueFrom.SecretKeyRef.Name)
			assert.Equal(t, "token", env.ValueFrom.SecretKeyRef.Key)
			found = true
		}
	}
	assert.True(t, found, "expected env var AUTH_TOKEN with secretKeyRef")
}

func TestConvertToMCPServer_SecretMountedAsFile(t *testing.T) {
	metadata := &models.McpRuntimeMetadata{
		Prerequisites: &models.McpPrerequisites{
			Secrets: []models.McpSecretRequirement{
				{
					Name:        "tls-cert",
					Description: "TLS certificate",
					MountAsFile: ptr(true),
					MountPath:   ptr("/etc/tls"),
				},
			},
		},
	}

	result := ConvertToMCPServer(metadata, ConversionOptions{Name: "file-mount-test", ContainerImage: "img:v1"})

	assert.Len(t, result.MCPServer.Spec.Config.Storage, 1)
	s := result.MCPServer.Spec.Config.Storage[0]
	assert.Equal(t, "/etc/tls", s.Path)
	assert.Equal(t, "Secret", s.Source.Type)
	assert.Equal(t, "tls-cert", (*s.Source.Secret)["secretName"])
}

func TestConvertToMCPServer_ConfigMapAsEnvVar(t *testing.T) {
	metadata := &models.McpRuntimeMetadata{
		Prerequisites: &models.McpPrerequisites{
			ConfigMaps: []models.McpConfigMapRequirement{
				{
					Name:        "app-config",
					Description: "Application config",
					Keys: []models.McpConfigMapKey{
						{Key: "config.yaml", Description: "Main config", EnvVarName: ptr("APP_CONFIG")},
					},
				},
			},
		},
	}

	result := ConvertToMCPServer(metadata, ConversionOptions{Name: "cm-env-test", ContainerImage: "img:v1"})

	found := false
	for _, env := range result.MCPServer.Spec.Config.Env {
		if env.Name == "APP_CONFIG" && env.ValueFrom != nil && env.ValueFrom.ConfigMapKeyRef != nil {
			assert.Equal(t, "app-config", env.ValueFrom.ConfigMapKeyRef.Name)
			assert.Equal(t, "config.yaml", env.ValueFrom.ConfigMapKeyRef.Key)
			found = true
		}
	}
	assert.True(t, found, "expected env var APP_CONFIG with configMapKeyRef")
}

func TestConvertToMCPServer_ConfigMapMountedAsFile(t *testing.T) {
	metadata := &models.McpRuntimeMetadata{
		Prerequisites: &models.McpPrerequisites{
			ConfigMaps: []models.McpConfigMapRequirement{
				{
					Name:        "rules",
					Description: "Alert rules",
					MountAsFile: ptr(true),
					MountPath:   ptr("/etc/rules"),
				},
			},
		},
	}

	result := ConvertToMCPServer(metadata, ConversionOptions{Name: "cm-mount-test", ContainerImage: "img:v1"})

	assert.Len(t, result.MCPServer.Spec.Config.Storage, 1)
	s := result.MCPServer.Spec.Config.Storage[0]
	assert.Equal(t, "/etc/rules", s.Path)
	assert.Equal(t, "ConfigMap", s.Source.Type)
	assert.Equal(t, "rules", (*s.Source.ConfigMap)["name"])
}

func TestConvertToMCPServer_ExplicitStorageOverridesPrerequisiteMount(t *testing.T) {
	configMap := &map[string]interface{}{
		"name":        "rules",
		"items":       []interface{}{map[string]interface{}{"key": "rules.yaml", "path": "active.yaml"}},
		"defaultMode": float64(0440),
	}
	metadata := &models.McpRuntimeMetadata{
		Prerequisites: &models.McpPrerequisites{
			ConfigMaps: []models.McpConfigMapRequirement{
				{Name: "rules", MountAsFile: ptr(true), MountPath: ptr("/etc/rules")},
				{Name: "settings", MountAsFile: ptr(true), MountPath: ptr("/etc/settings")},
			},
		},
		Storage: []models.McpStorageMount{
			{
				Path:        "/etc/rules",
				Permissions: ptr(models.McpStoragePermissionsReadOnly),
				Source:      models.McpStorageSource{Type: "ConfigMap", ConfigMap: configMap},
			},
			{
				Path:        "/app/logs",
				Permissions: ptr(models.McpStoragePermissionsReadWrite),
				Source:      models.McpStorageSource{Type: "EmptyDir", EmptyDir: &map[string]interface{}{}},
			},
		},
	}

	result := ConvertToMCPServer(metadata, ConversionOptions{Name: "storage-override", ContainerImage: "img:v1"})

	assert.Equal(t, []models.MCPStorageMount{
		{
			Path:        "/etc/rules",
			Permissions: "ReadOnly",
			Source:      models.MCPStorageSource{Type: "ConfigMap", ConfigMap: configMap},
		},
		{
			Path: "/etc/settings",
			Source: models.MCPStorageSource{
				Type:      "ConfigMap",
				ConfigMap: &map[string]interface{}{"name": "settings"},
			},
		},
		{
			Path:        "/app/logs",
			Permissions: "ReadWrite",
			Source:      models.MCPStorageSource{Type: "EmptyDir", EmptyDir: &map[string]interface{}{}},
		},
	}, result.MCPServer.Spec.Config.Storage)
}

func TestConvertToMCPServer_StorageEmptyDir(t *testing.T) {
	metadata := &models.McpRuntimeMetadata{
		Storage: []models.McpStorageMount{
			{
				Path:        "/app/logs",
				Permissions: ptr(models.McpStoragePermissionsReadWrite),
				Source: models.McpStorageSource{
					Type:     "EmptyDir",
					EmptyDir: &map[string]interface{}{},
				},
			},
		},
	}

	result := ConvertToMCPServer(metadata, ConversionOptions{Name: "storage-test", ContainerImage: "img:v1"})

	assert.Len(t, result.MCPServer.Spec.Config.Storage, 1)
	s := result.MCPServer.Spec.Config.Storage[0]
	assert.Equal(t, "/app/logs", s.Path)
	assert.Equal(t, "ReadWrite", s.Permissions)
	assert.Equal(t, "EmptyDir", s.Source.Type)
	assert.NotNil(t, s.Source.EmptyDir)
}

func TestConvertToMCPServer_RequiresFileSystemAddsTmpEmptyDir(t *testing.T) {
	metadata := &models.McpRuntimeMetadata{
		Capabilities: &models.McpRuntimeMetadataCapabilities{
			RequiresFileSystem: ptr(true),
		},
	}

	result := ConvertToMCPServer(metadata, ConversionOptions{Name: "fs-test", ContainerImage: "img:v1"})

	assert.Len(t, result.MCPServer.Spec.Config.Storage, 1)
	s := result.MCPServer.Spec.Config.Storage[0]
	assert.Equal(t, "/tmp", s.Path)
	assert.Equal(t, "ReadWrite", s.Permissions)
	assert.Equal(t, "EmptyDir", s.Source.Type)
	assert.NotNil(t, s.Source.EmptyDir)
}

func TestConvertToMCPServer_RequiresFileSystemDoesNotDuplicateExplicitTmp(t *testing.T) {
	metadata := &models.McpRuntimeMetadata{
		Capabilities: &models.McpRuntimeMetadataCapabilities{
			RequiresFileSystem: ptr(true),
		},
		Storage: []models.McpStorageMount{
			{
				Path:        "/tmp",
				Permissions: ptr(models.McpStoragePermissionsReadWrite),
				Source: models.McpStorageSource{
					Type:     "EmptyDir",
					EmptyDir: &map[string]interface{}{},
				},
			},
		},
	}

	result := ConvertToMCPServer(metadata, ConversionOptions{Name: "fs-dup-test", ContainerImage: "img:v1"})

	assert.Len(t, result.MCPServer.Spec.Config.Storage, 1, "explicit /tmp mount should not be duplicated")
}

func TestConvertToMCPServer_RequiresFileSystemFalseAddsNoStorage(t *testing.T) {
	metadata := &models.McpRuntimeMetadata{
		Capabilities: &models.McpRuntimeMetadataCapabilities{
			RequiresFileSystem: ptr(false),
		},
	}

	result := ConvertToMCPServer(metadata, ConversionOptions{Name: "fs-off-test", ContainerImage: "img:v1"})

	assert.Empty(t, result.MCPServer.Spec.Config.Storage)
}

func TestConvertToMCPServer_NilMetadata(t *testing.T) {
	result := ConvertToMCPServer(nil, ConversionOptions{Name: "no-rt", ContainerImage: "img:v1"})
	assert.Equal(t, int32(8080), result.MCPServer.Spec.Config.Port)
	assert.Equal(t, "/mcp", result.MCPServer.Spec.Config.Path)
	assert.Nil(t, result.EnvComments)
	assert.Nil(t, result.OptionalEnvVars)
	assert.Nil(t, result.PrereqComments)
}

func TestConvertToMCPServer_RecommendedResourcesBecomeRequestsAndLimits(t *testing.T) {
	tests := []struct {
		name      string
		resources *models.McpResourceRecommendation
		// Empty when the CR must have no runtime at all.
		wantRuntime string
	}{
		{
			name: "only the recommended tier is used",
			resources: &models.McpResourceRecommendation{
				Minimal:     &models.McpResourceTier{CPU: ptr("100m"), Memory: ptr("256Mi")},
				Recommended: &models.McpResourceTier{CPU: ptr("500m"), Memory: ptr("1Gi")},
				High:        &models.McpResourceTier{CPU: ptr("2"), Memory: ptr("4Gi")},
			},
			wantRuntime: `{"resources": {
				"requests": {"cpu": "500m", "memory": "1Gi"},
				"limits": {"cpu": "500m", "memory": "1Gi"}
			}}`,
		},
		{
			name:        "only cpu",
			resources:   &models.McpResourceRecommendation{Recommended: &models.McpResourceTier{CPU: ptr("500m")}},
			wantRuntime: `{"resources": {"requests": {"cpu": "500m"}, "limits": {"cpu": "500m"}}}`,
		},
		{
			name:        "an invalid quantity is left out",
			resources:   &models.McpResourceRecommendation{Recommended: &models.McpResourceTier{CPU: ptr("500m"), Memory: ptr("plenty")}},
			wantRuntime: `{"resources": {"requests": {"cpu": "500m"}, "limits": {"cpu": "500m"}}}`,
		},
		{
			name:        "a negative quantity is left out",
			resources:   &models.McpResourceRecommendation{Recommended: &models.McpResourceTier{CPU: ptr("-1"), Memory: ptr("1Gi")}},
			wantRuntime: `{"resources": {"requests": {"memory": "1Gi"}, "limits": {"memory": "1Gi"}}}`,
		},
		{
			name:      "nothing valid",
			resources: &models.McpResourceRecommendation{Recommended: &models.McpResourceTier{CPU: ptr(""), Memory: ptr("1 Gi")}},
		},
		{
			name: "no fallback to another tier",
			resources: &models.McpResourceRecommendation{
				Minimal: &models.McpResourceTier{CPU: ptr("100m"), Memory: ptr("256Mi")},
				High:    &models.McpResourceTier{CPU: ptr("2"), Memory: ptr("4Gi")},
			},
		},
		{name: "no recommended resources"},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			result := ConvertToMCPServer(
				&models.McpRuntimeMetadata{RecommendedResources: tt.resources},
				ConversionOptions{Name: "sized", ContainerImage: "img:v1"},
			)
			if tt.wantRuntime == "" {
				assert.Nil(t, result.MCPServer.Spec.Runtime)
				return
			}
			data, err := json.Marshal(result.MCPServer.Spec.Runtime)
			require.NoError(t, err)
			assert.JSONEq(t, tt.wantRuntime, string(data))
		})
	}
}

func TestConvertToMCPServer_SizesSitBesideTheServiceAccount(t *testing.T) {
	result := ConvertToMCPServer(&models.McpRuntimeMetadata{
		RecommendedResources: &models.McpResourceRecommendation{
			Recommended: &models.McpResourceTier{CPU: ptr("250m"), Memory: ptr("512Mi")},
		},
		Prerequisites: &models.McpPrerequisites{
			ServiceAccount: &models.McpServiceAccountRequirement{Required: ptr(true), SuggestedName: ptr("my-sa")},
		},
	}, ConversionOptions{Name: "sized", ContainerImage: "img:v1"})

	data, err := json.Marshal(result.MCPServer.Spec.Runtime)
	require.NoError(t, err)
	assert.JSONEq(t, `{
		"security": {"serviceAccountName": "my-sa"},
		"resources": {
			"requests": {"cpu": "250m", "memory": "512Mi"},
			"limits": {"cpu": "250m", "memory": "512Mi"}
		}
	}`, string(data))
}

func TestConvertToMCPServer_StorageJSONRoundTrip(t *testing.T) {
	const catalogJSON = `{"storage":[
		{"path":"/tmp","source":{"type":"EmptyDir","emptyDir":{}}},
		{"path":"/cache","permissions":"ReadWrite","source":{"type":"EmptyDir","emptyDir":{"medium":"Memory","sizeLimit":"64Mi"}}},
		{"path":"/config","permissions":"ReadOnly","source":{"type":"ConfigMap","configMap":{"name":"settings","items":[{"key":"settings.yaml","path":"active.yaml"}],"defaultMode":288,"optional":false}}},
		{"path":"/secrets","source":{"type":"Secret","secret":{"secretName":"credentials","optional":true}}}
	]}`
	var metadata models.McpRuntimeMetadata
	require.NoError(t, json.Unmarshal([]byte(catalogJSON), &metadata))
	result := ConvertToMCPServer(&metadata, ConversionOptions{Name: "storage-json", ContainerImage: "img:v1"})
	require.Len(t, result.MCPServer.Spec.Config.Storage, 4)
	assert.Empty(t, result.MCPServer.Spec.Config.Storage[0].Permissions)
	data, err := json.Marshal(result.MCPServer.Spec.Config.Storage)
	require.NoError(t, err)
	var original map[string]json.RawMessage
	require.NoError(t, json.Unmarshal([]byte(catalogJSON), &original))
	assert.JSONEq(t, string(original["storage"]), string(data))
}

func TestConvertToMCPServer_OptionalSecretKeyIsAnOptionalReference(t *testing.T) {
	metadata := &models.McpRuntimeMetadata{
		Prerequisites: &models.McpPrerequisites{
			Secrets: []models.McpSecretRequirement{
				{
					Name: "credentials",
					Keys: []models.McpSecretKey{
						{Key: "token", EnvVarName: ptr("TOKEN"), Required: ptr(true)},
						{Key: "client-id", EnvVarName: ptr("CLIENT_ID"), Required: ptr(false)},
						{Key: "client-secret", EnvVarName: ptr("CLIENT_SECRET")},
					},
				},
			},
		},
	}

	result := ConvertToMCPServer(metadata, ConversionOptions{Name: "optional-key", ContainerImage: "img:v1"})

	optional := map[string]*bool{}
	for _, env := range result.MCPServer.Spec.Config.Env {
		require.NotNil(t, env.ValueFrom)
		require.NotNil(t, env.ValueFrom.SecretKeyRef)
		optional[env.Name] = env.ValueFrom.SecretKeyRef.Optional
	}
	// A required key stays a hard reference, so a missing one is reported before the pod starts.
	assert.Nil(t, optional["TOKEN"])
	assert.Equal(t, ptr(true), optional["CLIENT_ID"])
	assert.Equal(t, ptr(true), optional["CLIENT_SECRET"])

	raw, err := json.Marshal(result.MCPServer.Spec.Config.Env)
	require.NoError(t, err)
	assert.Equal(t, 2, strings.Count(string(raw), `"optional":true`))
}

func TestConvertToMCPServer_OptionalConfigMapKeyIsAnOptionalReference(t *testing.T) {
	metadata := &models.McpRuntimeMetadata{
		Prerequisites: &models.McpPrerequisites{
			ConfigMaps: []models.McpConfigMapRequirement{
				{
					Name: "settings",
					Keys: []models.McpConfigMapKey{
						{Key: "mode", EnvVarName: ptr("MODE"), Required: ptr(true)},
						{Key: "log-level", EnvVarName: ptr("LOG_LEVEL"), Required: ptr(false)},
						{Key: "region", EnvVarName: ptr("REGION")},
					},
				},
			},
		},
	}

	result := ConvertToMCPServer(metadata, ConversionOptions{Name: "optional-key", ContainerImage: "img:v1"})

	optional := map[string]*bool{}
	for _, env := range result.MCPServer.Spec.Config.Env {
		require.NotNil(t, env.ValueFrom)
		require.NotNil(t, env.ValueFrom.ConfigMapKeyRef)
		optional[env.Name] = env.ValueFrom.ConfigMapKeyRef.Optional
	}
	assert.Nil(t, optional["MODE"])
	assert.Equal(t, ptr(true), optional["LOG_LEVEL"])
	assert.Equal(t, ptr(true), optional["REGION"])
}

func TestServerJSONEnvDefaults(t *testing.T) {
	tests := []struct {
		name       string
		serverJSON map[string]interface{}
		want       map[string]string
	}{
		{name: "no server.json", serverJSON: nil, want: map[string]string{}},
		{
			name: "defaults of the variables that have one",
			serverJSON: map[string]interface{}{
				"packages": []interface{}{
					map[string]interface{}{
						"environmentVariables": []interface{}{
							map[string]interface{}{"name": "HOST", "default": "0.0.0.0"},
							map[string]interface{}{"name": "PORT", "default": float64(3306)},
							map[string]interface{}{"name": "MAX_BODY_BYTES", "default": float64(1048576)},
							map[string]interface{}{"name": "RATIO", "default": 0.25},
							map[string]interface{}{"name": "READ_ONLY", "default": true},
							map[string]interface{}{"name": "EMPTY_DEFAULT", "default": ""},
							map[string]interface{}{"name": "NO_DEFAULT"},
							map[string]interface{}{"name": "NULL_DEFAULT", "default": nil},
							map[string]interface{}{"default": "nameless"},
						},
					},
				},
			},
			want: map[string]string{
				"HOST": "0.0.0.0", "PORT": "3306", "MAX_BODY_BYTES": "1048576", "RATIO": "0.25", "READ_ONLY": "true",
			},
		},
		{
			name: "the first package to give a default wins",
			serverJSON: map[string]interface{}{
				"packages": []interface{}{
					map[string]interface{}{
						"environmentVariables": []interface{}{map[string]interface{}{"name": "MODE", "default": ""}},
					},
					map[string]interface{}{
						"environmentVariables": []interface{}{map[string]interface{}{"name": "MODE", "default": "http"}},
					},
					map[string]interface{}{
						"environmentVariables": []interface{}{map[string]interface{}{"name": "MODE", "default": "stdio"}},
					},
				},
			},
			want: map[string]string{"MODE": "http"},
		},
		{
			name: "a part of an unexpected shape does not hide the rest",
			serverJSON: map[string]interface{}{
				"packages": []interface{}{
					"not a package",
					map[string]interface{}{"environmentVariables": "not a list"},
					map[string]interface{}{"environmentVariables": []interface{}{
						"not a variable",
						map[string]interface{}{"name": float64(5), "default": "nameless"},
						map[string]interface{}{"name": "MODE", "default": "http"},
					}},
				},
			},
			want: map[string]string{"MODE": "http"},
		},
		{name: "packages that are not a list", serverJSON: map[string]interface{}{"packages": "none"}, want: map[string]string{}},
		{
			name:       "a server.json that cannot be written as JSON",
			serverJSON: map[string]interface{}{"packages": []interface{}{math.Inf(1)}},
			want:       map[string]string{},
		},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			assert.Equal(t, tt.want, ServerJSONEnvDefaults(tt.serverJSON))
		})
	}
}

func TestConvertToMCPServer_FallsBackToServerJSONDefaults(t *testing.T) {
	metadata := &models.McpRuntimeMetadata{
		RequiredEnvironmentVariables: []models.McpEnvVarMetadata{
			{Name: "TRANSPORT"},
			{Name: "ENDPOINT"},
			{Name: "LEVEL", DefaultValue: ptr("info")},
		},
		OptionalEnvironmentVariables: []models.McpEnvVarMetadata{
			{Name: "PORT"},
			{Name: "TIMEOUT"},
		},
	}

	result := ConvertToMCPServer(metadata, ConversionOptions{
		Name:           "defaults",
		ContainerImage: "img:v1",
		EnvDefaults: map[string]string{
			"TRANSPORT": "http",
			"LEVEL":     "debug",
			"PORT":      "3306",
			"UNLISTED":  "ignored",
		},
	})

	assert.Equal(t, []models.MCPEnvVar{
		{Name: "TRANSPORT", Value: "http"},
		{Name: "ENDPOINT", Value: "<ENDPOINT>"},
		// The runtime metadata's own default wins.
		{Name: "LEVEL", Value: "info"},
		{Name: "PORT", Value: "3306"},
	}, result.MCPServer.Spec.Config.Env)
}

func TestConvertToMCPServer_MountIsOptionalWhenNoListedKeyIsRequired(t *testing.T) {
	secretKeys := func(required ...*bool) []models.McpSecretKey {
		keys := make([]models.McpSecretKey, 0, len(required))
		for _, flag := range required {
			keys = append(keys, models.McpSecretKey{Key: "tls.crt", Required: flag})
		}
		return keys
	}
	configMapKeys := func(required ...*bool) []models.McpConfigMapKey {
		keys := make([]models.McpConfigMapKey, 0, len(required))
		for _, flag := range required {
			keys = append(keys, models.McpConfigMapKey{Key: "config.toml", Required: flag})
		}
		return keys
	}
	tests := []struct {
		name         string
		required     []*bool
		wantOptional bool
	}{
		{name: "every key optional", required: []*bool{ptr(false), nil}, wantOptional: true},
		{name: "one key required", required: []*bool{ptr(false), ptr(true)}},
		{name: "no keys listed", required: nil},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			metadata := &models.McpRuntimeMetadata{
				Prerequisites: &models.McpPrerequisites{
					Secrets: []models.McpSecretRequirement{{
						Name: "tls-files", MountAsFile: ptr(true), MountPath: ptr("/etc/tls"), Keys: secretKeys(tt.required...),
					}},
					ConfigMaps: []models.McpConfigMapRequirement{{
						Name: "settings", MountAsFile: ptr(true), MountPath: ptr("/etc/settings"), Keys: configMapKeys(tt.required...),
					}},
				},
			}

			result := ConvertToMCPServer(metadata, ConversionOptions{Name: "mounts", ContainerImage: "img:v1"})

			wantSecret := map[string]interface{}{"secretName": "tls-files"}
			wantConfigMap := map[string]interface{}{"name": "settings"}
			if tt.wantOptional {
				wantSecret["optional"] = true
				wantConfigMap["optional"] = true
			}
			storage := result.MCPServer.Spec.Config.Storage
			require.Len(t, storage, 2)
			assert.Equal(t, &wantSecret, storage[0].Source.Secret)
			assert.Equal(t, &wantConfigMap, storage[1].Source.ConfigMap)
			assert.Empty(t, result.MCPServer.Spec.Config.Env, "a mounted object's keys are not variables")
		})
	}
}
