package repositories

import (
	"context"
	"errors"
	"testing"

	"github.com/opendatahub-io/ai-safety/bff/internal/models"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	corev1 "k8s.io/api/core/v1"
	apierrors "k8s.io/apimachinery/pkg/api/errors"
)

const validConfigYAML = "passthrough: true\nrails:\n  input:\n    flows:\n      - mask sensitive data on input\n"

func TestCreateConfiguration(t *testing.T) {
	client := &fakeGuardrailsClient{}
	repo := NewGuardrailsRepository(nil)

	template, err := repo.CreateConfiguration(client, context.Background(), models.GuardrailConfigurationUpsertRequest{
		Name:        "my-template",
		Namespace:   "test-ns",
		Description: "  My custom guardrail  ",
		ConfigYAML:  validConfigYAML,
	})
	require.NoError(t, err)

	assert.Equal(t, "my-template", template.Name)
	assert.Equal(t, "test-ns", template.Namespace)
	assert.Equal(t, "user", template.Source)
	assert.Equal(t, "My custom guardrail", template.Description)
	assert.Equal(t, []string{"config.yaml"}, template.Keys)

	require.Len(t, client.createdConfigMaps, 1)
	created := client.createdConfigMaps[0]
	assert.Equal(t, "true", created.Labels["nemo-guardrails-config"])
	assert.Equal(t, "true", created.Labels["opendatahub.io/dashboard"])
	assert.Equal(t, "My custom guardrail", created.Annotations["guardrail-description"])
	assert.Equal(t, validConfigYAML, created.Data["config.yaml"])
}

func TestCreateConfigurationInvalidName(t *testing.T) {
	client := &fakeGuardrailsClient{}
	repo := NewGuardrailsRepository(nil)

	_, err := repo.CreateConfiguration(client, context.Background(), models.GuardrailConfigurationUpsertRequest{
		Name:       "Invalid Name",
		Namespace:  "test-ns",
		ConfigYAML: validConfigYAML,
	})
	require.Error(t, err)
	assert.Contains(t, err.Error(), "invalid template name")
}

func TestCreateConfigurationInvalidYAML(t *testing.T) {
	tests := []struct {
		name       string
		configYAML string
	}{
		{name: "empty", configYAML: "  "},
		{name: "unparsable", configYAML: "\tinvalid: [yaml"},
		{name: "not a mapping", configYAML: "- just\n- a\n- list\n"},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			client := &fakeGuardrailsClient{}
			repo := NewGuardrailsRepository(nil)

			_, err := repo.CreateConfiguration(client, context.Background(), models.GuardrailConfigurationUpsertRequest{
				Name:       "my-template",
				Namespace:  "test-ns",
				ConfigYAML: tt.configYAML,
			})
			require.Error(t, err)
		})
	}
}

func dashboardManagedUserTemplate() *fakeGuardrailsClient {
	return &fakeGuardrailsClient{
		configMaps: []corev1.ConfigMap{
			testConfigMap("test-ns", "my-template", map[string]string{
				"nemo-guardrails-config":   "true",
				"opendatahub.io/dashboard": "true",
			}, map[string]string{
				"config.yaml": validConfigYAML,
				"rails.co":    "define flow",
			}),
		},
	}
}

func TestUpdateConfiguration(t *testing.T) {
	client := dashboardManagedUserTemplate()
	repo := NewGuardrailsRepository(nil)

	template, err := repo.UpdateConfiguration(client, context.Background(), "test-ns", "my-template", models.GuardrailConfigurationUpsertRequest{
		Description: "Updated description",
		ConfigYAML:  "passthrough: false\n",
	})
	require.NoError(t, err)
	assert.Equal(t, "user", template.Source)
	assert.Equal(t, "Updated description", template.Description)

	// The other ConfigMap keys survive the update.
	updated := client.configMaps[0]
	assert.Equal(t, "passthrough: false\n", updated.Data["config.yaml"])
	assert.Equal(t, "define flow", updated.Data["rails.co"])
}

func TestUpdateConfigurationNotDashboardManaged(t *testing.T) {
	client := &fakeGuardrailsClient{
		configMaps: []corev1.ConfigMap{
			testConfigMap("test-ns", "hand-made", map[string]string{
				"nemo-guardrails-config": "true",
			}, map[string]string{"config.yaml": validConfigYAML}),
		},
	}
	repo := NewGuardrailsRepository(nil)

	_, err := repo.UpdateConfiguration(client, context.Background(), "test-ns", "hand-made", models.GuardrailConfigurationUpsertRequest{
		ConfigYAML: "passthrough: false\n",
	})
	require.Error(t, err)
	var notManaged *NotDashboardManagedError
	require.True(t, errors.As(err, &notManaged))
}

func TestUpdateConfigurationNotFound(t *testing.T) {
	client := &fakeGuardrailsClient{}
	repo := NewGuardrailsRepository(nil)

	_, err := repo.UpdateConfiguration(client, context.Background(), "test-ns", "missing", models.GuardrailConfigurationUpsertRequest{
		ConfigYAML: "passthrough: false\n",
	})
	require.Error(t, err)
	assert.True(t, apierrors.IsNotFound(err))
}

func TestValidateConfigurationRails(t *testing.T) {
	tests := []struct {
		name          string
		configYAML    string
		expectedError string
	}{
		{
			name: "valid flows with parameters pass",
			configYAML: `passthrough: true
rails:
  input:
    flows:
      - hf classifier check input $classifier="prompt-injection"
  output:
    flows:
      - mask sensitive data on output
  config:
    hf_classifier:
      prompt-injection:
        engine: local
`,
		},
		{
			name:       "passthrough-only configs pass",
			configYAML: "passthrough: true\n",
		},
		{
			name: "unknown flow is rejected with the known list",
			configYAML: `rails:
  input:
    flows:
      - hf classifier check windowed input
`,
			expectedError: `unknown input rail flow "hf classifier check windowed input"`,
		},
		{
			name: "unknown output flow is rejected",
			configYAML: `rails:
  output:
    flows:
      - does not exist
`,
			expectedError: `unknown output rail flow "does not exist"`,
		},
		{
			name: "unknown rails.config key is rejected",
			configYAML: `rails:
  config:
    hf_classifiers:
      typo: true
`,
			expectedError: `unknown rails.config key "hf_classifiers"`,
		},
		{
			name: "self check input without a prompt is rejected",
			configYAML: `rails:
  input:
    flows:
      - self check input
`,
			expectedError: `rail flow "self check input" requires a prompts entry with task "self_check_input"`,
		},
		{
			name: "self check input with a prompt passes",
			configYAML: `rails:
  input:
    flows:
      - self check input
prompts:
  - task: self_check_input
    content: "Check {{ user_input }}"
`,
		},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			require.NoError(t, validateTemplateConfigYAML(tt.configYAML))
			err := validateTemplateRails(tt.configYAML)
			if tt.expectedError == "" {
				require.NoError(t, err)
				return
			}
			require.Error(t, err)
			assert.Contains(t, err.Error(), tt.expectedError)
		})
	}
}

func TestDeleteConfiguration(t *testing.T) {
	userTemplate := testConfigMap("test-ns", "my-template",
		map[string]string{"nemo-guardrails-config": "true", "opendatahub.io/dashboard": "true"},
		map[string]string{"config.yaml": validConfigYAML})
	operatorTemplate := testConfigMap("redhat-ods-applications", "operator-template",
		map[string]string{"nemo-guardrails-config": "true", "platform.opendatahub.io/part-of": "trustyai-module-operator"},
		map[string]string{"config.yaml": validConfigYAML})
	handWritten := testConfigMap("test-ns", "hand-written",
		map[string]string{"nemo-guardrails-config": "true"},
		map[string]string{"config.yaml": validConfigYAML})
	deploymentCopy := testConfigMap("test-ns", "guardrail-my-deployment",
		map[string]string{"nemo-guardrails-config": "true", "opendatahub.io/dashboard": "true", "opendatahub.io/deployment-config": "true"},
		map[string]string{"config.yaml": validConfigYAML})
	deploymentCopy.Annotations = map[string]string{
		"opendatahub.io/template-source": "redhat-ods-applications/some-template",
	}

	repo := NewGuardrailsRepository(nil)

	t.Run("deletes a user template", func(t *testing.T) {
		client := &fakeGuardrailsClient{configMaps: []corev1.ConfigMap{userTemplate}}
		require.NoError(t, repo.DeleteConfiguration(client, context.Background(), "test-ns", "my-template"))
		require.Len(t, client.configMaps, 0)
	})

	t.Run("missing template returns not found", func(t *testing.T) {
		client := &fakeGuardrailsClient{}
		err := repo.DeleteConfiguration(client, context.Background(), "test-ns", "missing")
		require.Error(t, err)
		assert.True(t, apierrors.IsNotFound(err))
	})

	t.Run("operator templates are not configurations", func(t *testing.T) {
		// The configurations API operates on the user's namespace; platform
		// templates are managed by the operator and are not deletable here.
		// The handler rejects the platform namespace before reaching the
		// repository, so this test verifies the ConfigMap is not consumed
		// by a same-namespace call.
		client := &fakeGuardrailsClient{configMaps: []corev1.ConfigMap{operatorTemplate}}
		err := repo.DeleteConfiguration(client, context.Background(), "test-ns", "operator-template")
		require.Error(t, err)
		assert.True(t, apierrors.IsNotFound(err))
	})

	t.Run("hand-written config maps are deletable configurations", func(t *testing.T) {
		// In the unified model, any ConfigMap with the guardrails label is
		// a configuration; the SSAR check is the security boundary.
		client := &fakeGuardrailsClient{configMaps: []corev1.ConfigMap{handWritten}}
		err := repo.DeleteConfiguration(client, context.Background(), "test-ns", "hand-written")
		require.NoError(t, err)
		require.Len(t, client.configMaps, 0)
	})

	t.Run("detached deployment copies are deletable configurations", func(t *testing.T) {
		// In the unified model, a deployment copy is just a configuration;
		// once detached from its server it can be deleted.
		client := &fakeGuardrailsClient{configMaps: []corev1.ConfigMap{deploymentCopy}}
		err := repo.DeleteConfiguration(client, context.Background(), "test-ns", "guardrail-my-deployment")
		require.NoError(t, err)
		require.Len(t, client.configMaps, 0)
	})
}
