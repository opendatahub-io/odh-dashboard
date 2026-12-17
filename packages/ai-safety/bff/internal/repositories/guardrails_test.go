package repositories

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"testing"

	"github.com/opendatahub-io/ai-safety/bff/internal/constants"
	"github.com/opendatahub-io/ai-safety/bff/internal/integrations/kubernetes"
	"github.com/opendatahub-io/ai-safety/bff/internal/models"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	corev1 "k8s.io/api/core/v1"
	apierrors "k8s.io/apimachinery/pkg/api/errors"
	metav1 "k8s.io/apimachinery/pkg/apis/meta/v1"
	"k8s.io/apimachinery/pkg/apis/meta/v1/unstructured"
	"k8s.io/apimachinery/pkg/runtime/schema"
)

// fakeGuardrailsClient is a lightweight KubernetesClientInterface fake backed
// by in-memory ConfigMaps and NemoGuardrails resources.
type fakeGuardrailsClient struct {
	kubernetes.KubernetesClientInterface

	configMaps               []corev1.ConfigMap
	nemoGuardrails           []unstructured.Unstructured
	inferenceServices        []unstructured.Unstructured
	llmInferenceServices     []unstructured.Unstructured
	forbidInferenceList      bool
	forbidLLMInferenceList   bool
	forbidNemoGuardrailsList bool
	// forbidGetConfigMap injects an error for a specific ConfigMap name,
	// simulating a Forbidden or transient lookup failure.
	forbidGetConfigMap map[string]error
	// failGetConfigMapAfterFirst injects an error for a specific ConfigMap
	// name on every lookup after the first — the first succeeds, so a
	// caller's initial existence check passes and a later validation read
	// fails. Sequence-aware tests use this to reach the exact path they
	// assert.
	failGetConfigMapAfterFirst map[string]error
	getConfigMapCalls          map[string]int
	// denyServerListReview makes the list-permission SSAR for
	// NemoGuardrails fail; the zero value allows, so tests that do not
	// care about permissions see the enrichment run.
	denyServerListReview bool
	// denyConfigMapListReview makes the list-permission SSAR for
	// ConfigMaps fail; the zero value allows, matching the enrichment
	// pre-check's default.
	denyConfigMapListReview bool
	// genericReviewAllowed backs the generic SelfSubjectAccessReview
	// used by the standalone access-review endpoint.
	genericReviewAllowed bool
	// routes fixtures OpenShift Route objects for the guardrails test
	// flow's route resolution.
	routes []unstructured.Unstructured
	// denyGetConfigMapReviews makes the name-aware get reviews fail;
	// the zero value allows, so apply/attach tests see their
	// configuration reads pass the new pre-checks. Tests asserting the
	// denial paths set this.
	denyGetConfigMapReviews bool
	allowCreate             bool

	createdConfigMaps          []corev1.ConfigMap
	createdNemoGuardrails      []unstructured.Unstructured
	listNemoGuardrailsCalls    int
	listConfigMapsByLabelCalls int
}

func (f *fakeGuardrailsClient) ListInferenceServices(_ context.Context, namespace string) ([]unstructured.Unstructured, error) {
	if f.forbidInferenceList {
		return nil, apierrors.NewForbidden(schema.GroupResource{Group: "serving.kserve.io", Resource: "inferenceservices"}, namespace, errors.New("forbidden"))
	}
	var result []unstructured.Unstructured
	for _, item := range f.inferenceServices {
		if item.GetNamespace() == namespace {
			result = append(result, item)
		}
	}
	return result, nil
}

func (f *fakeGuardrailsClient) ListLLMInferenceServices(_ context.Context, namespace string) ([]unstructured.Unstructured, error) {
	if f.forbidLLMInferenceList {
		return nil, apierrors.NewForbidden(schema.GroupResource{Group: "serving.kserve.io", Resource: "llminferenceservices"}, namespace, errors.New("forbidden"))
	}
	var result []unstructured.Unstructured
	for _, item := range f.llmInferenceServices {
		if item.GetNamespace() == namespace {
			result = append(result, item)
		}
	}
	return result, nil
}

func (f *fakeGuardrailsClient) BearerToken() (string, error) {
	return "test-token", nil
}

func (f *fakeGuardrailsClient) UpdateConfigMap(_ context.Context, namespace string, configMap *corev1.ConfigMap) (*corev1.ConfigMap, error) {
	for i := range f.configMaps {
		if f.configMaps[i].Namespace == namespace && f.configMaps[i].Name == configMap.Name {
			updated := *configMap
			updated.Namespace = namespace
			updated.ResourceVersion = "2"
			f.configMaps[i] = updated
			return &updated, nil
		}
	}
	return nil, apierrors.NewNotFound(schema.GroupResource{Group: "", Resource: "configmaps"}, configMap.Name)
}

func copyLabels(in map[string]string) map[string]string {
	if in == nil {
		return nil
	}
	out := make(map[string]string, len(in))
	for k, v := range in {
		out[k] = v
	}
	return out
}

func copyData(in map[string]string) map[string]string {
	if in == nil {
		return nil
	}
	out := make(map[string]string, len(in))
	for k, v := range in {
		out[k] = v
	}
	return out
}

func (f *fakeGuardrailsClient) ListConfigMapsByLabel(_ context.Context, namespace string, labelSelector string) ([]corev1.ConfigMap, error) {
	f.listConfigMapsByLabelCalls++
	// Match the real API's label-selector semantics: parse "key=value"
	// and filter the fixture ConfigMaps by it.
	key, value, _ := strings.Cut(labelSelector, "=")
	var result []corev1.ConfigMap
	for i := range f.configMaps {
		if f.configMaps[i].Namespace == namespace && f.configMaps[i].Labels[key] == value {
			result = append(result, f.configMaps[i])
		}
	}
	return result, nil
}

func (f *fakeGuardrailsClient) SelfSubjectAccessReview(_ context.Context, _ *kubernetes.RequestIdentity, _, _, _, _, _ string) (bool, error) {
	return f.genericReviewAllowed, nil
}

func (f *fakeGuardrailsClient) GetRoute(_ context.Context, namespace, name string) (*unstructured.Unstructured, error) {
	for i := range f.routes {
		if f.routes[i].GetNamespace() == namespace && f.routes[i].GetName() == name {
			clone := f.routes[i]
			return &clone, nil
		}
	}
	return nil, apierrors.NewNotFound(schema.GroupResource{Group: "route.openshift.io", Resource: "routes"}, name)
}

func (f *fakeGuardrailsClient) CanListConfigMaps(_ context.Context, _ *kubernetes.RequestIdentity, _ string) (bool, error) {
	return !f.denyConfigMapListReview, nil
}

// serverExistsInFake mirrors the handler's existence read against the
// fake, so tests exercise the authorized-verb path rather than the
// existence-mismatch conflict.
func serverExistsInFake(client *fakeGuardrailsClient, namespace, name string) bool {
	for _, item := range client.nemoGuardrails {
		if item.GetNamespace() == namespace && item.GetName() == name {
			return true
		}
	}
	return false
}

func (f *fakeGuardrailsClient) GetConfigMap(_ context.Context, namespace string, name string) (*corev1.ConfigMap, error) {
	if f.getConfigMapCalls == nil {
		f.getConfigMapCalls = map[string]int{}
	}
	f.getConfigMapCalls[name]++
	if err, ok := f.forbidGetConfigMap[name]; ok {
		return nil, err
	}
	if err, ok := f.failGetConfigMapAfterFirst[name]; ok && f.getConfigMapCalls[name] > 1 {
		return nil, err
	}
	for i := range f.configMaps {
		if f.configMaps[i].Namespace == namespace && f.configMaps[i].Name == name {
			// Return a deep copy: callers may mutate the returned
			// ConfigMap's maps, and the Kubernetes API never reflects
			// that back into the stored object without an explicit
			// update.
			clone := f.configMaps[i]
			clone.Labels = copyLabels(f.configMaps[i].Labels)
			clone.Annotations = copyLabels(f.configMaps[i].Annotations)
			clone.Data = copyData(f.configMaps[i].Data)
			return &clone, nil
		}
	}
	return nil, apierrors.NewNotFound(schema.GroupResource{Group: "", Resource: "configmaps"}, name)
}

func (f *fakeGuardrailsClient) ListNemoGuardrails(_ context.Context, namespace string) ([]unstructured.Unstructured, error) {
	f.listNemoGuardrailsCalls++
	if f.forbidNemoGuardrailsList {
		return nil, apierrors.NewForbidden(schema.GroupResource{Group: "trustyai.opendatahub.io", Resource: "nemoguardrails"}, namespace, errors.New("forbidden"))
	}
	var result []unstructured.Unstructured
	for _, item := range f.nemoGuardrails {
		if item.GetNamespace() == namespace {
			result = append(result, item)
		}
	}
	return result, nil
}

func (f *fakeGuardrailsClient) GetNemoGuardrails(_ context.Context, namespace string, name string) (*unstructured.Unstructured, error) {
	for i := range f.nemoGuardrails {
		if f.nemoGuardrails[i].GetNamespace() == namespace && f.nemoGuardrails[i].GetName() == name {
			// Deep copy: the Kubernetes API returns an independent
			// object, and callers mutate it in place before updating —
			// a shared Object map would let rejected writes reach the
			// stored fixture.
			return f.nemoGuardrails[i].DeepCopy(), nil
		}
	}
	return nil, apierrors.NewNotFound(schema.GroupResource{Group: "trustyai.opendatahub.io", Resource: "nemoguardrails"}, name)
}

func (f *fakeGuardrailsClient) CanListNemoGuardrails(_ context.Context, _ *kubernetes.RequestIdentity, _ string) (bool, error) {
	return !f.denyServerListReview, nil
}

func (f *fakeGuardrailsClient) CanCreateNemoGuardrails(_ context.Context, _ *kubernetes.RequestIdentity, _ string) (bool, error) {
	return f.allowCreate, nil
}

func (f *fakeGuardrailsClient) CreateConfigMap(_ context.Context, namespace string, configMap *corev1.ConfigMap) (*corev1.ConfigMap, error) {
	for i := range f.configMaps {
		if f.configMaps[i].Namespace == namespace && f.configMaps[i].Name == configMap.Name {
			return nil, apierrors.NewAlreadyExists(schema.GroupResource{Group: "", Resource: "configmaps"}, configMap.Name)
		}
	}
	created := *configMap
	created.Namespace = namespace
	f.configMaps = append(f.configMaps, created)
	f.createdConfigMaps = append(f.createdConfigMaps, created)
	return &created, nil
}

func (f *fakeGuardrailsClient) CreateNemoGuardrails(_ context.Context, namespace string, cr *unstructured.Unstructured) (*unstructured.Unstructured, error) {
	for i := range f.nemoGuardrails {
		if f.nemoGuardrails[i].GetNamespace() == namespace && f.nemoGuardrails[i].GetName() == cr.GetName() {
			return nil, apierrors.NewAlreadyExists(schema.GroupResource{Group: "trustyai.opendatahub.io", Resource: "nemoguardrails"}, cr.GetName())
		}
	}
	created := *cr
	created.SetNamespace(namespace)
	f.nemoGuardrails = append(f.nemoGuardrails, created)
	f.createdNemoGuardrails = append(f.createdNemoGuardrails, created)
	return &created, nil
}

func testConfigMap(namespace, name string, labels map[string]string, data map[string]string) corev1.ConfigMap {
	return testConfigMapWithAnnotations(namespace, name, labels, data, nil)
}

func testConfigMapWithAnnotations(
	namespace, name string,
	labels map[string]string,
	data map[string]string,
	annotations map[string]string,
) corev1.ConfigMap {
	return corev1.ConfigMap{
		ObjectMeta: metav1.ObjectMeta{
			Namespace:         namespace,
			Name:              name,
			Labels:            labels,
			Annotations:       annotations,
			CreationTimestamp: metav1.Now(),
		},
		Data: data,
	}
}

func testNemoGuardrails(namespace, name string, spec map[string]interface{}, status map[string]interface{}) unstructured.Unstructured {
	return unstructured.Unstructured{
		Object: map[string]interface{}{
			"apiVersion": "trustyai.opendatahub.io/v1alpha1",
			"kind":       "NemoGuardrails",
			"metadata": map[string]interface{}{
				"namespace":         namespace,
				"name":              name,
				"creationTimestamp": "2026-01-15T10:30:00Z",
			},
			"spec":   spec,
			"status": status,
		},
	}
}

const customConfigYAML = `models:
  - type: main
    engine: openai
    model: placeholder
rails:
  input:
    flows:
      - self check input
  output:
    flows:
      - self check output
      - mask sensitive data
prompts:
  - task: self_check_input
    content: check input
  - task: self_check_output
    content: check output
`

const passthroughConfigYAML = `passthrough: true
rails:
  input:
    flows:
      - injection detection
`

func TestParseConfigSummary(t *testing.T) {
	summary := parseConfigSummary(customConfigYAML)

	assert.Equal(t, 1, summary.ModelCount)
	assert.Equal(t, []string{"openai/placeholder (main)"}, summary.Models)
	assert.Equal(t, 2, summary.PromptCount)
	assert.False(t, summary.Passthrough)
	assert.Len(t, summary.RailFlows, 3)
	assert.Contains(t, summary.RailFlows, models.GuardrailRailFlow{Category: "input", Flow: "self check input"})
	assert.Contains(t, summary.RailFlows, models.GuardrailRailFlow{Category: "output", Flow: "mask sensitive data"})
}

func TestParseConfigSummaryPassthrough(t *testing.T) {
	summary := parseConfigSummary(passthroughConfigYAML)

	assert.True(t, summary.Passthrough)
	assert.Equal(t, 0, summary.ModelCount)
	assert.Empty(t, summary.Models)
	assert.Len(t, summary.RailFlows, 1)
}

func TestParseConfigSummaryInvalidYAML(t *testing.T) {
	summary := parseConfigSummary("\tnot: [valid")

	assert.Equal(t, 0, summary.ModelCount)
	assert.Empty(t, summary.Models)
	assert.Empty(t, summary.RailFlows)
	assert.Equal(t, 0, summary.PromptCount)
}

func TestGetTemplatesEmptyNamespaceRejected(t *testing.T) {
	// An empty template namespace must not reach the label list: with
	// the BFF's credentials that would read labeled configurations from
	// every namespace in the cluster.
	fake := &fakeGuardrailsClient{
		configMaps: []corev1.ConfigMap{
			testConfigMap("other-ns", "leaked-template",
				map[string]string{"nemo-guardrails-config": "true"},
				map[string]string{"config.yaml": passthroughConfigYAML}),
		},
	}
	repo := NewGuardrailsRepository(nil)
	_, err := repo.GetTemplates(fake, context.Background(), "")
	require.Error(t, err)
	assert.Contains(t, err.Error(), "template namespace must not be empty")
}

func TestGetTemplates(t *testing.T) {
	client := &fakeGuardrailsClient{
		configMaps: []corev1.ConfigMap{
			testConfigMapWithAnnotations("redhat-ods-applications", "trustyai-service-operator-nemo-guardrails-default-safety",
				map[string]string{"nemo-guardrails-config": "true"},
				map[string]string{"config.yaml": passthroughConfigYAML, "rails.co": "..."},
				map[string]string{
					"guardrail-description": "A guardrail that checks for violence, profanity, hate, and toxicity.",
					"guardrail-actions":     `["block"]`,
					"guardrail-locations":   `["input", "output"]`,
					"guardrail-tags":        `["content-safety", "toxicity"]`,
				}),
			testConfigMap("redhat-ods-applications", "trustyai-service-operator-nemo-guardrails-default-all",
				map[string]string{"nemo-guardrails-config": "true"},
				map[string]string{"config.yaml": customConfigYAML}),
			testConfigMap("other-namespace", "unrelated",
				map[string]string{"nemo-guardrails-config": "true"},
				map[string]string{"config.yaml": "x: 1"}),
		},
	}

	repo := NewGuardrailsRepository(nil)
	templates, err := repo.GetTemplates(
		client, context.Background(), "redhat-ods-applications")
	require.NoError(t, err)
	require.Len(t, templates, 2)

	// Sorted by name
	assert.Equal(t, "trustyai-service-operator-nemo-guardrails-default-all", templates[0].Name)
	assert.Equal(t, []string{"config.yaml"}, templates[0].Keys)
	assert.Equal(t, 1, templates[0].Summary.ModelCount)
	assert.Empty(t, templates[0].Description)
	// No actions annotation: derived from the config's rail flows (self
	// check flows block, the mask flow masks) on input and output.
	assert.Equal(t, []string{"block", "mask"}, templates[0].Actions)
	assert.Equal(t, []string{"input", "output"}, templates[0].Locations)

	safety := templates[1]
	assert.Equal(t, "trustyai-service-operator-nemo-guardrails-default-safety", safety.Name)
	assert.Equal(t, []string{"config.yaml", "rails.co"}, safety.Keys)
	assert.True(t, safety.Summary.Passthrough)
	assert.Equal(t, "A guardrail that checks for violence, profanity, hate, and toxicity.", safety.Description)
	assert.Equal(t, []string{"block"}, safety.Actions)
	assert.Equal(t, []string{"input", "output"}, safety.Locations)
	assert.Equal(t, []string{"content-safety", "toxicity"}, safety.Tags)
}

func TestParseAnnotationList(t *testing.T) {
	assert.Nil(t, parseAnnotationList(""))
	assert.Nil(t, parseAnnotationList("   "))
	assert.Nil(t, parseAnnotationList("not json"))
	assert.Equal(t, []string{"block", "mask"}, parseAnnotationList(`["block","mask"]`))
	// Non-array JSON values yield nil rather than erroring
	assert.Nil(t, parseAnnotationList(`"block"`))
}

func TestGetTemplateDetail(t *testing.T) {
	client := &fakeGuardrailsClient{
		configMaps: []corev1.ConfigMap{
			testConfigMap("redhat-ods-applications", "my-template",
				map[string]string{"nemo-guardrails-config": "true"},
				map[string]string{"config.yaml": customConfigYAML, "actions.py": "print('hi')"}),
		},
	}

	repo := NewGuardrailsRepository(nil)
	detail, err := repo.GetTemplate(client, context.Background(), "redhat-ods-applications", "redhat-ods-applications", "my-template")
	require.NoError(t, err)
	assert.Equal(t, "my-template", detail.Name)
	require.Len(t, detail.Files, 2)
	// Files are ordered by key (sorted)
	assert.Equal(t, "actions.py", detail.Files[0].Key)
	assert.Equal(t, "print('hi')", detail.Files[0].Content)
	assert.Equal(t, "config.yaml", detail.Files[1].Key)
	assert.Equal(t, customConfigYAML, detail.Files[1].Content)
}

func TestGetConfigurationsServerListForbiddenDegrades(t *testing.T) {
	// A user who can read ConfigMaps but not list NemoGuardrails still
	// gets their configurations; the attachment info is marked
	// unavailable instead of failing the whole response.
	configCM := testConfigMap("test-ns", "my-config",
		map[string]string{"opendatahub.io/guardrails-configuration": "true", "opendatahub.io/dashboard": "true"},
		map[string]string{"config.yaml": passthroughConfigYAML})
	client := &fakeGuardrailsClient{
		configMaps:               []corev1.ConfigMap{configCM},
		forbidNemoGuardrailsList: true,
	}

	repo := NewGuardrailsRepository(nil)
	configs, err := repo.GetConfigurations(client, context.Background(), nil, "test-ns")
	require.NoError(t, err)
	require.Len(t, configs, 1)
	assert.Empty(t, configs[0].AttachedServers)
	assert.True(t, configs[0].AttachmentsUnavailable,
		"empty attachments must be reported as unavailable, not as detached")

	// The delete guard stays fail-closed: deletion is refused when the
	// server list cannot be read — with the specific error type so the
	// handler maps it to 500, not a misleading 404/403.
	err = repo.DeleteConfiguration(client, context.Background(), nil, "test-ns", "my-config")
	require.Error(t, err)
	assert.Contains(t, err.Error(), "error listing guardrails servers",
		"the refusal names the fail-closed lookup, not a missing configuration")
}

func TestGetConfigurationsServerListReviewDeniedSkipsRead(t *testing.T) {
	// When the list-permission review denies access, the attachment
	// enrichment is skipped before any server data is read: the
	// configurations still load with attachments reported unavailable,
	// and the server list is never requested.
	configCM := testConfigMap("test-ns", "my-config",
		map[string]string{"opendatahub.io/guardrails-configuration": "true", "opendatahub.io/dashboard": "true"},
		map[string]string{"config.yaml": passthroughConfigYAML})
	client := &fakeGuardrailsClient{
		configMaps:           []corev1.ConfigMap{configCM},
		denyServerListReview: true,
	}

	repo := NewGuardrailsRepository(nil)
	configs, err := repo.GetConfigurations(client, context.Background(), nil, "test-ns")
	require.NoError(t, err)
	require.Len(t, configs, 1)
	assert.True(t, configs[0].AttachmentsUnavailable)
	assert.Empty(t, configs[0].AttachedServers)
	assert.Zero(t, client.listNemoGuardrailsCalls,
		"a denied review must skip the server list read entirely")
}

func TestDeleteConfigurationServerListReviewDeniedFailsClosed(t *testing.T) {
	// Deletion requires verifiable attachment state: when the requester
	// cannot list servers, the delete is refused with the typed error the
	// handler maps to a permission denial — before any ConfigMap is
	// touched.
	configCM := testConfigMap("test-ns", "my-config",
		map[string]string{"opendatahub.io/guardrails-configuration": "true", "opendatahub.io/dashboard": "true"},
		map[string]string{"config.yaml": passthroughConfigYAML})
	client := &fakeGuardrailsClient{
		configMaps:           []corev1.ConfigMap{configCM},
		denyServerListReview: true,
	}

	repo := NewGuardrailsRepository(nil)
	err := repo.DeleteConfiguration(client, context.Background(), nil, "test-ns", "my-config")
	require.Error(t, err)
	var unavailable *AttachmentsUnavailableError
	require.ErrorAs(t, err, &unavailable,
		"a denied server-list review must fail closed with the typed error")
	assert.Zero(t, client.listNemoGuardrailsCalls)
}

func TestGetTemplateDetailNotFound(t *testing.T) {
	repo := NewGuardrailsRepository(nil)
	_, err := repo.GetTemplate(&fakeGuardrailsClient{}, context.Background(), "redhat-ods-applications", "redhat-ods-applications", "missing")
	assert.True(t, apierrors.IsNotFound(err))
}

func TestGetTemplateDetailUnlabeledRejected(t *testing.T) {
	// A ConfigMap in the template namespace without the guardrails label
	// is not part of the catalog; the detail endpoint must not read it.
	client := &fakeGuardrailsClient{
		configMaps: []corev1.ConfigMap{
			testConfigMap("redhat-ods-applications", "not-a-template",
				map[string]string{"app": "something-else"},
				map[string]string{"config.yaml": "secret: true"}),
		},
	}

	repo := NewGuardrailsRepository(nil)
	_, err := repo.GetTemplate(client, context.Background(), "redhat-ods-applications", "redhat-ods-applications", "not-a-template")
	require.Error(t, err)
	assert.True(t, apierrors.IsNotFound(err), "unlabeled ConfigMap must surface as NotFound, got: %v", err)
}

func TestCreateConfigurationFromTemplateUnlabeledRejected(t *testing.T) {
	// The clone path copies the template ConfigMap's data into the user's
	// namespace; an unlabeled ConfigMap must not be clonable.
	template := testConfigMap("redhat-ods-applications", "not-a-template",
		map[string]string{"app": "something-else"},
		map[string]string{"config.yaml": "secret: true"})

	client := &fakeGuardrailsClient{}
	internalClient := &fakeGuardrailsClient{configMaps: []corev1.ConfigMap{template}}

	repo := NewGuardrailsRepository(nil)
	_, err := repo.CreateConfigurationFromTemplate(
		client, internalClient, context.Background(), "redhat-ods-applications",
		models.GuardrailConfigurationUpsertRequest{
			Name:         "my-config",
			Namespace:    "test-ns",
			TemplateName: "not-a-template",
		})
	require.Error(t, err)
	assert.True(t, apierrors.IsNotFound(err), "unlabeled template must surface as NotFound, got: %v", err)
	assert.Empty(t, client.createdConfigMaps, "nothing is cloned")
}

func deploymentCR() unstructured.Unstructured {
	return testNemoGuardrails("test-ns", "my-guardrails",
		map[string]interface{}{
			"replicas":    int64(1),
			"exposeRoute": true,
			"nemoConfigs": []interface{}{
				map[string]interface{}{
					"name":       "main-config",
					"configMaps": []interface{}{"guardrail-placeholder"},
					"default":    true,
				},
			},
			"env": []interface{}{
				map[string]interface{}{"name": "OPENAI_API_KEY", "value": "super-secret"},
			},
		},
		map[string]interface{}{
			"phase":    "Ready",
			"endpoint": "https://my-guardrails.test-ns.svc.cluster.local",
			"conditions": []interface{}{
				map[string]interface{}{
					"type":               "DeploymentReady",
					"status":             "True",
					"reason":             "DeploymentReady",
					"message":            "Deployment is ready",
					"lastTransitionTime": "2026-01-15T10:31:00Z",
				},
				map[string]interface{}{
					"type":    "RouteReady",
					"status":  "True",
					"reason":  "RouteReady",
					"message": "Route is ready",
				},
			},
		})
}

func TestGetServers(t *testing.T) {
	client := &fakeGuardrailsClient{
		nemoGuardrails: []unstructured.Unstructured{deploymentCR()},
		configMaps: []corev1.ConfigMap{
			testConfigMap("test-ns", "guardrail-placeholder",
				map[string]string{"opendatahub.io/guardrails-configuration": "true", "opendatahub.io/dashboard": "true"},
				map[string]string{"config.yaml": customConfigYAML, "prompts.yml": "..."}),
		},
	}

	repo := NewGuardrailsRepository(nil)
	deployments, err := repo.GetServers(client, context.Background(), nil, "test-ns")
	require.NoError(t, err)
	require.Len(t, deployments, 1)

	server := deployments[0]
	assert.Equal(t, "my-guardrails", server.Name)
	assert.Equal(t, "test-ns", server.Namespace)
	assert.Equal(t, "Ready", server.Phase)
	assert.True(t, server.Ready)
	assert.Equal(t, "https://my-guardrails.test-ns.svc.cluster.local", server.Endpoint)
	require.NotNil(t, server.Replicas)
	assert.Equal(t, int64(1), *server.Replicas)
	require.Len(t, server.Conditions, 2)
	assert.Equal(t, "DeploymentReady", server.Conditions[0].Type)

	require.Len(t, server.Configs, 1)
	config := server.Configs[0]
	assert.Equal(t, "main-config", config.ConfigID)
	assert.Equal(t, []string{"guardrail-placeholder"}, config.ConfigMaps)
	assert.True(t, config.Default)
	assert.True(t, config.Found)
	assert.Equal(t, []string{"config.yaml", "prompts.yml"}, config.Keys)
	assert.True(t, config.ModelWired, "config.yaml main model wires the configuration")
	assert.Equal(t, "placeholder", config.MainModel)
}

func TestGetServersConfigMapListReviewDeniedSkipsRead(t *testing.T) {
	// A user who can list NemoGuardrails but not ConfigMaps still gets
	// their servers: the configuration ids and ConfigMap references come
	// from the CR, the details are reported as unavailable (not missing),
	// and no ConfigMap is read.
	client := &fakeGuardrailsClient{
		nemoGuardrails:          []unstructured.Unstructured{deploymentCR()},
		denyConfigMapListReview: true,
	}

	repo := NewGuardrailsRepository(nil)
	deployments, err := repo.GetServers(client, context.Background(), nil, "test-ns")
	require.NoError(t, err)
	require.Len(t, deployments, 1)

	server := deployments[0]
	assert.True(t, server.ConfigSourcesUnavailable,
		"a denied ConfigMap list review must report the sources as unavailable")
	require.Len(t, server.Configs, 1)
	assert.False(t, server.Configs[0].Found)
	assert.Empty(t, server.Configs[0].Keys)
	assert.Zero(t, client.listConfigMapsByLabelCalls,
		"a denied review must skip the ConfigMap list read entirely")
}

func TestGetServersMissingConfigMap(t *testing.T) {
	client := &fakeGuardrailsClient{
		nemoGuardrails: []unstructured.Unstructured{deploymentCR()},
	}

	repo := NewGuardrailsRepository(nil)
	deployments, err := repo.GetServers(client, context.Background(), nil, "test-ns")
	require.NoError(t, err)
	require.Len(t, deployments, 1)

	require.Len(t, deployments[0].Configs, 1)
	config := deployments[0].Configs[0]
	assert.False(t, config.Found)
	assert.Empty(t, config.Keys)
}

func TestGetServersNotReady(t *testing.T) {
	cr := deploymentCR()
	_ = unstructured.SetNestedSlice(cr.Object, []interface{}{
		map[string]interface{}{
			"type":    "DeploymentReady",
			"status":  "False",
			"reason":  "DeploymentFailed",
			"message": "deployment failed",
		},
	}, "status", "conditions")
	_ = unstructured.SetNestedField(cr.Object, "Failed", "status", "phase")

	client := &fakeGuardrailsClient{nemoGuardrails: []unstructured.Unstructured{cr}}

	repo := NewGuardrailsRepository(nil)
	deployments, err := repo.GetServers(client, context.Background(), nil, "test-ns")
	require.NoError(t, err)
	require.Len(t, deployments, 1)
	assert.False(t, deployments[0].Ready)
	assert.Equal(t, "Failed", deployments[0].Phase)
}

func TestGetServerDetail(t *testing.T) {
	client := &fakeGuardrailsClient{
		nemoGuardrails: []unstructured.Unstructured{deploymentCR()},
		configMaps: []corev1.ConfigMap{
			testConfigMap("test-ns", "guardrail-placeholder",
				map[string]string{
					"nemo-guardrails-config":          "true",
					"platform.opendatahub.io/part-of": "trustyai-module-operator",
				},
				map[string]string{"config.yaml": passthroughConfigYAML}),
		},
	}

	repo := NewGuardrailsRepository(nil)
	detail, err := repo.GetServer(client, context.Background(), nil, "test-ns", "my-guardrails")
	require.NoError(t, err)
	assert.Equal(t, "my-guardrails", detail.Name)
	assert.True(t, detail.ExposeRoute)

	// Only env var names are surfaced, never values.
	assert.Equal(t, []string{"OPENAI_API_KEY"}, detail.EnvVarNames)

	require.Len(t, detail.Configs, 1)
	config := detail.Configs[0]
	assert.Equal(t, "main-config", config.ConfigID)
	assert.True(t, config.Found)
	assert.Empty(t, config.MainModel, "passthrough config has no main model")
	assert.True(t, config.ChecksOnly, "passthrough rails need no model")
}

func TestGetServerDetailNotFound(t *testing.T) {
	repo := NewGuardrailsRepository(nil)
	_, err := repo.GetServer(&fakeGuardrailsClient{}, context.Background(), nil, "test-ns", "missing")
	assert.True(t, apierrors.IsNotFound(err))
}

func TestValidateServerAndConfigNames(t *testing.T) {
	assert.NoError(t, ValidateServerName("my-guardrail"))
	assert.NoError(t, ValidateServerName("a"))
	assert.NoError(t, ValidateServerName("a-b-c-123"))

	assert.Error(t, ValidateServerName(""))
	assert.Error(t, ValidateServerName("My-Guardrail"))
	assert.Error(t, ValidateServerName("-starts-with-hyphen"))
	assert.Error(t, ValidateServerName("ends-with-hyphen-"))
	assert.Error(t, ValidateServerName("has_underscore"))
	assert.Error(t, ValidateServerName("has.dot"))
	assert.Error(t, ValidateServerName("way-too-long-"+strings.Repeat("a", 60)))
}

func TestCreateConfigurationFromTemplate(t *testing.T) {
	template := testConfigMap("redhat-ods-applications", "trustyai-service-operator-nemo-guardrails-default-pii",
		map[string]string{"nemo-guardrails-config": "true"},
		map[string]string{"config.yaml": passthroughConfigYAML, "rails.co": "..."})

	client := &fakeGuardrailsClient{}
	internalClient := &fakeGuardrailsClient{configMaps: []corev1.ConfigMap{template}}

	repo := NewGuardrailsRepository(nil)
	config, err := repo.CreateConfigurationFromTemplate(
		client, internalClient, context.Background(), "redhat-ods-applications",
		models.GuardrailConfigurationUpsertRequest{
			Name:         "my-pii-guardrail",
			Namespace:    "test-ns",
			TemplateName: "trustyai-service-operator-nemo-guardrails-default-pii",
		})
	require.NoError(t, err)
	assert.Equal(t, "my-pii-guardrail", config.Name)
	assert.Equal(t, "test-ns", config.Namespace)

	// The template is cloned into the namespace as a configuration; no
	// server is created or modified.
	require.Len(t, client.createdConfigMaps, 1)
	copyCM := client.createdConfigMaps[0]
	assert.Equal(t, "my-pii-guardrail", copyCM.Name)
	assert.Equal(t, "test-ns", copyCM.Namespace)
	assert.Equal(t, template.Data, copyCM.Data)
	assert.Equal(t, "true", copyCM.Labels["opendatahub.io/guardrails-configuration"])
	assert.Equal(t, "true", copyCM.Labels["opendatahub.io/dashboard"])
	assert.Equal(
		t,
		"redhat-ods-applications/trustyai-service-operator-nemo-guardrails-default-pii",
		copyCM.Annotations["opendatahub.io/template-source"],
	)
	assert.Empty(t, client.createdNemoGuardrails, "no server is created")
	assert.Empty(t, client.nemoGuardrails, "no server is modified")
}

func TestCreateConfigurationFromTemplateInvalidName(t *testing.T) {
	repo := NewGuardrailsRepository(nil)
	_, err := repo.CreateConfigurationFromTemplate(
		&fakeGuardrailsClient{}, &fakeGuardrailsClient{}, context.Background(), "redhat-ods-applications",
		models.GuardrailConfigurationUpsertRequest{
			Name:         "Invalid Name",
			Namespace:    "test-ns",
			TemplateName: "tpl",
		})
	require.Error(t, err)
	assert.Contains(t, err.Error(), "invalid template name")
}

func TestCreateConfigurationFromTemplateMissingTemplate(t *testing.T) {
	repo := NewGuardrailsRepository(nil)
	_, err := repo.CreateConfigurationFromTemplate(
		&fakeGuardrailsClient{}, &fakeGuardrailsClient{}, context.Background(), "redhat-ods-applications",
		models.GuardrailConfigurationUpsertRequest{
			Name:         "my-config",
			Namespace:    "test-ns",
			TemplateName: "missing",
		})
	assert.True(t, apierrors.IsNotFound(err))
}

func TestAttachConfigurationToServer(t *testing.T) {
	// An existing configuration in the namespace.
	configCM := testConfigMap("test-ns", "my-config",
		map[string]string{"opendatahub.io/guardrails-configuration": "true", "opendatahub.io/dashboard": "true"},
		map[string]string{"config.yaml": passthroughConfigYAML})
	existingCR := deploymentCR() // name: my-guardrails in test-ns, entry main-config

	client := &fakeGuardrailsClient{
		configMaps:     []corev1.ConfigMap{configCM},
		nemoGuardrails: []unstructured.Unstructured{existingCR},
	}

	repo := NewGuardrailsRepository(nil)
	server, err := repo.AttachConfigurationToServer(
		client, context.Background(), nil, "test-ns", "my-guardrails",
		models.GuardrailConfigAttachRequest{
			ConfigID:          "my-config",
			ConfigurationName: "my-config",
		}, serverExistsInFake(client, "test-ns", "my-guardrails"))
	require.NoError(t, err)

	// The server gains the configuration; the CR was updated, not recreated.
	require.Len(t, server.Configs, 2)
	assert.Equal(t, "main-config", server.Configs[0].ConfigID)
	assert.Equal(t, "my-config", server.Configs[1].ConfigID)
	assert.Empty(t, client.createdNemoGuardrails)
	require.Len(t, client.nemoGuardrails, 1)
	entries, found, err := unstructured.NestedSlice(client.nemoGuardrails[0].Object, "spec", "nemoConfigs")
	require.NoError(t, err)
	require.True(t, found)
	require.Len(t, entries, 2)

	// A duplicate configuration id is rejected.
	_, err = repo.AttachConfigurationToServer(
		client, context.Background(), nil, "test-ns", "my-guardrails",
		models.GuardrailConfigAttachRequest{
			ConfigID:          "my-config",
			ConfigurationName: "my-config",
		}, serverExistsInFake(client, "test-ns", "my-guardrails"))
	var exists *ConfigIDExistsError
	require.ErrorAs(t, err, &exists)
}

func TestAttachConfigurationToNewServer(t *testing.T) {
	// An existing configuration in the namespace, no server yet.
	configCM := testConfigMap("test-ns", "my-config",
		map[string]string{"opendatahub.io/guardrails-configuration": "true", "opendatahub.io/dashboard": "true"},
		map[string]string{"config.yaml": passthroughConfigYAML})

	client := &fakeGuardrailsClient{
		configMaps: []corev1.ConfigMap{configCM},
	}

	repo := NewGuardrailsRepository(nil)
	server, err := repo.AttachConfigurationToServer(
		client, context.Background(), nil, "test-ns", "my-new-server",
		models.GuardrailConfigAttachRequest{
			ConfigID:          "my-config",
			ConfigurationName: "my-config",
		}, serverExistsInFake(client, "test-ns", "my-new-server"))
	require.NoError(t, err)
	assert.Equal(t, "my-new-server", server.Name)

	// The server was created with this configuration as its first (default).
	require.Len(t, client.createdNemoGuardrails, 1)
	cr := client.createdNemoGuardrails[0]
	assert.Equal(t, "my-new-server", cr.GetName())
	nemoConfigs, found, err := unstructured.NestedSlice(cr.Object, "spec", "nemoConfigs")
	require.NoError(t, err)
	require.True(t, found)
	require.Len(t, nemoConfigs, 1)
	entry := nemoConfigs[0].(map[string]interface{})
	assert.Equal(t, "my-config", entry["name"])
	isDefault, _, _ := unstructured.NestedBool(entry, "default")
	assert.True(t, isDefault)
	assert.True(t, nestedBoolForTest(&cr, "spec", "exposeRoute"))
}

func TestRemoveConfigFromGatewayManagedServer(t *testing.T) {
	cr := deploymentCR()
	require.NoError(t, unstructured.SetNestedField(cr.Object, true, "spec", "aiGatewayMode"))
	client := &fakeGuardrailsClient{nemoGuardrails: []unstructured.Unstructured{cr}}

	repo := NewGuardrailsRepository(nil)
	_, err := repo.RemoveConfigFromServer(client, context.Background(), "test-ns", "my-guardrails", "main-config")
	var gatewayManaged *GatewayManagedError
	require.ErrorAs(t, err, &gatewayManaged)
}

func TestSetDefaultConfigOnGatewayManagedServer(t *testing.T) {
	cr := deploymentCR()
	require.NoError(t, unstructured.SetNestedField(cr.Object, true, "spec", "aiGatewayMode"))
	client := &fakeGuardrailsClient{nemoGuardrails: []unstructured.Unstructured{cr}}

	repo := NewGuardrailsRepository(nil)
	_, err := repo.SetDefaultConfig(client, context.Background(), nil, "test-ns", "my-guardrails", "main-config")
	var gatewayManaged *GatewayManagedError
	require.ErrorAs(t, err, &gatewayManaged)
}

func TestAttachConfigurationToGatewayManagedServer(t *testing.T) {
	// Gateway-managed servers cannot gain configurations, matching
	// ApplyServer, RemoveConfigFromServer, and SetDefaultConfig: the
	// operator manages their configuration copies in the AI Gateway
	// infra namespace. (Creating a gateway server goes through the
	// atomic apply, which carries the complete configuration set.)
	configCM := testConfigMap("test-ns", "my-config",
		map[string]string{"opendatahub.io/guardrails-configuration": "true"},
		map[string]string{"config.yaml": passthroughConfigYAML})
	cr := deploymentCR()
	require.NoError(t, unstructured.SetNestedField(cr.Object, true, "spec", "aiGatewayMode"))
	client := &fakeGuardrailsClient{
		configMaps:     []corev1.ConfigMap{configCM},
		nemoGuardrails: []unstructured.Unstructured{cr},
	}

	repo := NewGuardrailsRepository(nil)
	_, err := repo.AttachConfigurationToServer(
		client, context.Background(), nil, "test-ns", "my-guardrails",
		models.GuardrailConfigAttachRequest{ConfigID: "my-config", ConfigurationName: "my-config"}, serverExistsInFake(client, "test-ns", "my-guardrails"))
	var gatewayManaged *GatewayManagedError
	require.ErrorAs(t, err, &gatewayManaged)

	// The CR was not modified.
	entries, _, _ := unstructured.NestedSlice(client.nemoGuardrails[0].Object, "spec", "nemoConfigs")
	require.Len(t, entries, 1)
}

func TestApplyServerCreate(t *testing.T) {
	configA := testConfigMap("test-ns", "config-a",
		map[string]string{"opendatahub.io/guardrails-configuration": "true"},
		map[string]string{"config.yaml": passthroughConfigYAML})
	configB := testConfigMap("test-ns", "config-b",
		map[string]string{"opendatahub.io/guardrails-configuration": "true"},
		map[string]string{"config.yaml": passthroughConfigYAML})
	client := &fakeGuardrailsClient{configMaps: []corev1.ConfigMap{configA, configB}}

	repo := NewGuardrailsRepository(nil)
	detail, err := repo.ApplyServer(client, context.Background(), nil, "test-ns", "my-server",
		models.GuardrailServerApplyRequest{
			IntegrationMode: constants.IntegrationModeGateway,
			Configurations: []models.GuardrailConfigSpec{
				{ConfigurationName: "config-a", Default: true},
				{ConfigurationName: "config-b"},
			},
		}, serverExistsInFake(client, "test-ns", "my-server"))
	require.NoError(t, err)
	assert.Equal(t, "my-server", detail.Name)

	require.Len(t, client.createdNemoGuardrails, 1)
	cr := client.createdNemoGuardrails[0]

	// aiGatewayMode set for gateway integration.
	isGateway, found, err := unstructured.NestedBool(cr.Object, "spec", "aiGatewayMode")
	require.NoError(t, err)
	require.True(t, found)
	assert.True(t, isGateway)

	// Both configurations hosted, config-a is the default.
	entries, _, err := unstructured.NestedSlice(cr.Object, "spec", "nemoConfigs")
	require.NoError(t, err)
	require.Len(t, entries, 2)
	entryA := entries[0].(map[string]interface{})
	assert.Equal(t, "config-a", entryA["name"])
	isDefault, _, _ := unstructured.NestedBool(entryA, "default")
	assert.True(t, isDefault)
	entryB := entries[1].(map[string]interface{})
	assert.Equal(t, "config-b", entryB["name"])
	isDefaultB, _, _ := unstructured.NestedBool(entryB, "default")
	assert.False(t, isDefaultB)
}

func TestApplyServerUpdate(t *testing.T) {
	configA := testConfigMap("test-ns", "config-a",
		map[string]string{"opendatahub.io/guardrails-configuration": "true"},
		map[string]string{"config.yaml": passthroughConfigYAML})
	configB := testConfigMap("test-ns", "config-b",
		map[string]string{"opendatahub.io/guardrails-configuration": "true"},
		map[string]string{"config.yaml": passthroughConfigYAML})
	cr := deploymentCR()
	client := &fakeGuardrailsClient{
		configMaps:     []corev1.ConfigMap{configA, configB},
		nemoGuardrails: []unstructured.Unstructured{cr},
	}

	repo := NewGuardrailsRepository(nil)
	detail, err := repo.ApplyServer(client, context.Background(), nil, "test-ns", "my-guardrails",
		models.GuardrailServerApplyRequest{
			Configurations: []models.GuardrailConfigSpec{
				{ConfigurationName: "config-a", Default: true},
				{ConfigurationName: "config-b"},
			},
		}, serverExistsInFake(client, "test-ns", "my-guardrails"))
	require.NoError(t, err)
	assert.Equal(t, "my-guardrails", detail.Name)

	// The existing CR was updated, not recreated.
	require.Empty(t, client.createdNemoGuardrails)
	require.Len(t, client.nemoGuardrails, 1)
	entries, _, err := unstructured.NestedSlice(client.nemoGuardrails[0].Object, "spec", "nemoConfigs")
	require.NoError(t, err)
	require.Len(t, entries, 2)
}

func TestApplyServerUpdatePreservesUnknownFields(t *testing.T) {
	// The deployment CR hosts an entry referencing the "main-config"
	// ConfigMap; the apply matches it by that reference and mutates it in
	// place, preserving hand-authored fields.
	cr := deploymentCR()
	entries, _, _ := unstructured.NestedSlice(cr.Object, "spec", "nemoConfigs")
	entry := entries[0].(map[string]interface{})
	entry["configMaps"] = []interface{}{"main-config"}
	entry["customOption"] = "preserve-me"
	require.NoError(t, unstructured.SetNestedSlice(cr.Object, entries, "spec", "nemoConfigs"))

	configCM := testConfigMap("test-ns", "main-config",
		map[string]string{"opendatahub.io/guardrails-configuration": "true"},
		map[string]string{"config.yaml": passthroughConfigYAML})
	client := &fakeGuardrailsClient{
		configMaps:     []corev1.ConfigMap{configCM},
		nemoGuardrails: []unstructured.Unstructured{cr},
	}

	repo := NewGuardrailsRepository(nil)
	// Apply with the existing entry's name — the raw entry is mutated
	// in place, preserving the custom field.
	_, err := repo.ApplyServer(client, context.Background(), nil, "test-ns", "my-guardrails",
		models.GuardrailServerApplyRequest{
			Configurations: []models.GuardrailConfigSpec{
				{ConfigurationName: "main-config", Default: true},
			},
		}, serverExistsInFake(client, "test-ns", "my-guardrails"))
	require.NoError(t, err)

	// The custom field survives the update.
	updatedEntries, _, _ := unstructured.NestedSlice(client.nemoGuardrails[0].Object, "spec", "nemoConfigs")
	require.Len(t, updatedEntries, 1)
	updatedEntry := updatedEntries[0].(map[string]interface{})
	assert.Equal(t, "preserve-me", updatedEntry["customOption"])
}

func TestApplyServerUpdatePreservesEntryIDWhenConfigMapDiffers(t *testing.T) {
	// A legacy entry whose ID differs from its ConfigMap reference:
	// the apply must preserve the entry ID, not replace it with the
	// ConfigMap name.
	// The configuration ConfigMap matches the request's name; the entry's
	// ID differs from both.
	configCM := testConfigMap("test-ns", "main-config",
		map[string]string{"opendatahub.io/guardrails-configuration": "true", "opendatahub.io/dashboard": "true"},
		map[string]string{"config.yaml": passthroughConfigYAML})
	cr := deploymentCR()
	entries, _, _ := unstructured.NestedSlice(cr.Object, "spec", "nemoConfigs")
	entry := entries[0].(map[string]interface{})
	entry["name"] = "legacy-entry-id"
	entry["configMaps"] = []interface{}{"main-config"}
	require.NoError(t, unstructured.SetNestedSlice(cr.Object, entries, "spec", "nemoConfigs"))

	client := &fakeGuardrailsClient{
		configMaps:     []corev1.ConfigMap{configCM},
		nemoGuardrails: []unstructured.Unstructured{cr},
	}

	repo := NewGuardrailsRepository(nil)
	detail, err := repo.ApplyServer(client, context.Background(), nil, "test-ns", "my-guardrails",
		models.GuardrailServerApplyRequest{
			Configurations: []models.GuardrailConfigSpec{
				{ConfigurationName: "main-config", Default: true},
			},
		}, serverExistsInFake(client, "test-ns", "my-guardrails"))
	require.NoError(t, err)
	require.Len(t, detail.Configs, 1)
	// The entry ID is preserved — the request's configuration name
	// (main-config, the ConfigMap) matched the entry by name, and the
	// raw entry's identity survives.
	updatedEntries, _, _ := unstructured.NestedSlice(client.nemoGuardrails[0].Object, "spec", "nemoConfigs")
	require.Len(t, updatedEntries, 1)
	updatedEntry := updatedEntries[0].(map[string]interface{})
	assert.Equal(t, "legacy-entry-id", updatedEntry["name"])
}

// conflictOnceClient simulates a concurrent writer: the first update
// fails with a conflict, and onConflict mutates the stored CR as if
// another writer had changed it between the read and the write.
type conflictOnceClient struct {
	*fakeGuardrailsClient
	onConflict func()
	conflicted bool
}

func (f *conflictOnceClient) UpdateNemoGuardrails(
	ctx context.Context, namespace string, cr *unstructured.Unstructured,
) (*unstructured.Unstructured, error) {
	if !f.conflicted {
		f.conflicted = true
		if f.onConflict != nil {
			f.onConflict()
		}
		return nil, apierrors.NewConflict(
			schema.GroupResource{Group: "trustyai.opendatahub.io", Resource: "nemoguardrails"},
			cr.GetName(), fmt.Errorf("the object has been modified"))
	}
	return f.fakeGuardrailsClient.UpdateNemoGuardrails(ctx, namespace, cr)
}

func TestApplyServerConflictRetryUsesFreshEntries(t *testing.T) {
	// A concurrent writer adds a custom field to a retained entry between
	// the initial read and the update; the retry must rebuild from the
	// fresh CR so the concurrent change survives the apply. The fake's
	// GET returns a deep copy, so the priority field can only reach the
	// final write through a genuine re-fetch.
	configCM := testConfigMap("test-ns", "main-config",
		map[string]string{"opendatahub.io/guardrails-configuration": "true", "opendatahub.io/dashboard": "true"},
		map[string]string{"config.yaml": passthroughConfigYAML})
	cr := deploymentCR()
	fixtureEntries, _, _ := unstructured.NestedSlice(cr.Object, "spec", "nemoConfigs")
	// The entry references the requested configuration's ConfigMap, so
	// the apply retains it. Start without a default so the assertions
	// prove the retry applied the request's — a fixture that already
	// carries it would pass unchanged.
	fixtureEntries[0].(map[string]interface{})["configMaps"] = []interface{}{"main-config"}
	fixtureEntries[0].(map[string]interface{})["default"] = false
	require.NoError(t, unstructured.SetNestedSlice(cr.Object, fixtureEntries, "spec", "nemoConfigs"))
	base := &fakeGuardrailsClient{
		configMaps:     []corev1.ConfigMap{configCM},
		nemoGuardrails: []unstructured.Unstructured{cr},
	}
	client := &conflictOnceClient{fakeGuardrailsClient: base}
	client.onConflict = func() {
		entries, _, _ := unstructured.NestedSlice(base.nemoGuardrails[0].Object, "spec", "nemoConfigs")
		entry := entries[0].(map[string]interface{})
		entry["priority"] = int64(5)
		require.NoError(t, unstructured.SetNestedSlice(base.nemoGuardrails[0].Object, entries, "spec", "nemoConfigs"))
	}

	repo := NewGuardrailsRepository(nil)
	_, err := repo.ApplyServer(client, context.Background(), nil, "test-ns", "my-guardrails",
		models.GuardrailServerApplyRequest{
			Configurations: []models.GuardrailConfigSpec{
				{ConfigurationName: "main-config", Default: true},
			},
		}, serverExistsInFake(client.fakeGuardrailsClient, "test-ns", "my-guardrails"))
	require.NoError(t, err)

	entries, _, _ := unstructured.NestedSlice(base.nemoGuardrails[0].Object, "spec", "nemoConfigs")
	require.Len(t, entries, 1)
	entry := entries[0].(map[string]interface{})
	// Both the requested change and the concurrent writer's change are
	// present: the retry rebuilt from the freshly fetched CR.
	assert.Equal(t, int64(5), entry["priority"],
		"the concurrent writer's change to the retained entry must survive the conflict retry")
	assert.Equal(t, true, entry["default"],
		"the requested default designation must survive the conflict retry")
}

func TestApplyServerConflictRetryRechecksGatewayLock(t *testing.T) {
	// A concurrent writer switches the server to AI Gateway mode between
	// the initial read and the update; the retry must notice and refuse
	// the edit instead of writing the stale-plan configurations.
	configCM := testConfigMap("test-ns", "main-config",
		map[string]string{"opendatahub.io/guardrails-configuration": "true", "opendatahub.io/dashboard": "true"},
		map[string]string{"config.yaml": passthroughConfigYAML})
	base := &fakeGuardrailsClient{
		configMaps:     []corev1.ConfigMap{configCM},
		nemoGuardrails: []unstructured.Unstructured{deploymentCR()},
	}
	client := &conflictOnceClient{fakeGuardrailsClient: base}
	client.onConflict = func() {
		require.NoError(t, unstructured.SetNestedField(base.nemoGuardrails[0].Object, true, "spec", "aiGatewayMode"))
	}

	repo := NewGuardrailsRepository(nil)
	_, err := repo.ApplyServer(client, context.Background(), nil, "test-ns", "my-guardrails",
		models.GuardrailServerApplyRequest{
			Configurations: []models.GuardrailConfigSpec{
				{ConfigurationName: "main-config", Default: true},
			},
		}, serverExistsInFake(client.fakeGuardrailsClient, "test-ns", "my-guardrails"))
	var gatewayManaged *GatewayManagedError
	require.ErrorAs(t, err, &gatewayManaged)
}

func TestApplyServerMultiConfigMapEntryEmittedOnce(t *testing.T) {
	// An entry referencing two labeled ConfigMaps is selected through
	// both (the editor pre-checks every referenced ConfigMap): it must be
	// emitted exactly once, with the requested default.
	cmA := testConfigMap("test-ns", "config-a",
		map[string]string{"opendatahub.io/guardrails-configuration": "true", "opendatahub.io/dashboard": "true"},
		map[string]string{"config.yaml": passthroughConfigYAML})
	cmB := testConfigMap("test-ns", "config-b",
		map[string]string{"opendatahub.io/guardrails-configuration": "true", "opendatahub.io/dashboard": "true"},
		map[string]string{"config.yaml": passthroughConfigYAML})
	cr := deploymentCR()
	entries, _, _ := unstructured.NestedSlice(cr.Object, "spec", "nemoConfigs")
	entry := entries[0].(map[string]interface{})
	entry["name"] = "shared-entry"
	entry["configMaps"] = []interface{}{"config-a", "config-b"}
	require.NoError(t, unstructured.SetNestedSlice(cr.Object, entries, "spec", "nemoConfigs"))

	client := &fakeGuardrailsClient{
		configMaps:     []corev1.ConfigMap{cmA, cmB},
		nemoGuardrails: []unstructured.Unstructured{cr},
	}

	repo := NewGuardrailsRepository(nil)
	_, err := repo.ApplyServer(client, context.Background(), nil, "test-ns", "my-guardrails",
		models.GuardrailServerApplyRequest{
			Configurations: []models.GuardrailConfigSpec{
				{ConfigurationName: "config-a"},
				{ConfigurationName: "config-b", Default: true},
			},
		}, serverExistsInFake(client, "test-ns", "my-guardrails"))
	require.NoError(t, err)

	updatedEntries, _, _ := unstructured.NestedSlice(client.nemoGuardrails[0].Object, "spec", "nemoConfigs")
	require.Len(t, updatedEntries, 1, "an entry selected through several ConfigMaps is emitted once")
	updatedEntry := updatedEntries[0].(map[string]interface{})
	assert.Equal(t, "shared-entry", updatedEntry["name"])
	assert.Equal(t, true, updatedEntry["default"], "the designated default wins")
}

func applyMultiConfigMapServer(t *testing.T, configurations []models.GuardrailConfigSpec) []interface{} {
	t.Helper()
	cmA := testConfigMap("test-ns", "config-a",
		map[string]string{"opendatahub.io/guardrails-configuration": "true", "opendatahub.io/dashboard": "true"},
		map[string]string{"config.yaml": passthroughConfigYAML})
	cmB := testConfigMap("test-ns", "config-b",
		map[string]string{"opendatahub.io/guardrails-configuration": "true", "opendatahub.io/dashboard": "true"},
		map[string]string{"config.yaml": passthroughConfigYAML})
	cr := deploymentCR()
	entries, _, _ := unstructured.NestedSlice(cr.Object, "spec", "nemoConfigs")
	entry := entries[0].(map[string]interface{})
	entry["name"] = "shared-entry"
	entry["configMaps"] = []interface{}{"config-a", "config-b"}
	require.NoError(t, unstructured.SetNestedSlice(cr.Object, entries, "spec", "nemoConfigs"))

	client := &fakeGuardrailsClient{
		configMaps:     []corev1.ConfigMap{cmA, cmB},
		nemoGuardrails: []unstructured.Unstructured{cr},
	}
	repo := NewGuardrailsRepository(nil)
	_, err := repo.ApplyServer(client, context.Background(), nil, "test-ns", "my-guardrails",
		models.GuardrailServerApplyRequest{Configurations: configurations}, serverExistsInFake(client, "test-ns", "my-guardrails"))
	require.NoError(t, err)
	updatedEntries, _, err := unstructured.NestedSlice(client.nemoGuardrails[0].Object, "spec", "nemoConfigs")
	require.NoError(t, err)
	return updatedEntries
}

func TestApplyServerMultiConfigMapDefaultFirstOrdering(t *testing.T) {
	// The default-designated selection comes first: the later selection
	// of the same entry (without the flag) must not clear it.
	entries := applyMultiConfigMapServer(t, []models.GuardrailConfigSpec{
		{ConfigurationName: "config-a", Default: true},
		{ConfigurationName: "config-b"},
	})
	require.Len(t, entries, 1)
	entry := entries[0].(map[string]interface{})
	assert.Equal(t, "shared-entry", entry["name"])
	assert.Equal(t, true, entry["default"])
}

func TestApplyServerMultiConfigMapImplicitDefault(t *testing.T) {
	// No explicit default: the first requested configuration is the
	// default, even when several selections resolve to one entry.
	entries := applyMultiConfigMapServer(t, []models.GuardrailConfigSpec{
		{ConfigurationName: "config-a"},
		{ConfigurationName: "config-b"},
	})
	require.Len(t, entries, 1)
	entry := entries[0].(map[string]interface{})
	assert.Equal(t, true, entry["default"])
}

func TestApplyServerRejectsAmbiguousSharedConfigMap(t *testing.T) {
	// Two entries referencing the same ConfigMap: the request cannot say
	// which entry a selection of that ConfigMap means, so the apply is
	// rejected instead of silently keeping one and dropping the other.
	configCM := testConfigMap("test-ns", "shared-config",
		map[string]string{"opendatahub.io/guardrails-configuration": "true", "opendatahub.io/dashboard": "true"},
		map[string]string{"config.yaml": passthroughConfigYAML})
	cr := deploymentCR()
	require.NoError(t, unstructured.SetNestedSlice(cr.Object, []interface{}{
		map[string]interface{}{
			"name":       "entry-one",
			"configMaps": []interface{}{"shared-config"},
			"default":    true,
		},
		map[string]interface{}{
			"name":       "entry-two",
			"configMaps": []interface{}{"shared-config"},
			"default":    false,
		},
	}, "spec", "nemoConfigs"))

	client := &fakeGuardrailsClient{
		configMaps:     []corev1.ConfigMap{configCM},
		nemoGuardrails: []unstructured.Unstructured{cr},
	}

	repo := NewGuardrailsRepository(nil)
	_, err := repo.ApplyServer(client, context.Background(), nil, "test-ns", "my-guardrails",
		models.GuardrailServerApplyRequest{
			Configurations: []models.GuardrailConfigSpec{
				{ConfigurationName: "shared-config", Default: true},
			},
		}, serverExistsInFake(client, "test-ns", "my-guardrails"))
	require.Error(t, err)
	assert.Contains(t, err.Error(), "entry-one")
	assert.Contains(t, err.Error(), "entry-two")
	assert.Contains(t, err.Error(), "shared-config")

	// The CR was not modified.
	entries, _, _ := unstructured.NestedSlice(client.nemoGuardrails[0].Object, "spec", "nemoConfigs")
	require.Len(t, entries, 2)
}

func TestApplyServerNewEntryIDAvoidsRetainedCollision(t *testing.T) {
	// A retained entry named config-a referencing config-b: selecting
	// both configurations must not produce two entries with the config-a
	// ID — the new entry gets a distinct one.
	cmB := testConfigMap("test-ns", "config-b",
		map[string]string{"opendatahub.io/guardrails-configuration": "true", "opendatahub.io/dashboard": "true"},
		map[string]string{"config.yaml": passthroughConfigYAML})
	cmNew := testConfigMap("test-ns", "config-a",
		map[string]string{"opendatahub.io/guardrails-configuration": "true", "opendatahub.io/dashboard": "true"},
		map[string]string{"config.yaml": passthroughConfigYAML})
	cr := deploymentCR()
	entries, _, _ := unstructured.NestedSlice(cr.Object, "spec", "nemoConfigs")
	entry := entries[0].(map[string]interface{})
	entry["name"] = "config-a"
	entry["configMaps"] = []interface{}{"config-b"}
	require.NoError(t, unstructured.SetNestedSlice(cr.Object, entries, "spec", "nemoConfigs"))

	client := &fakeGuardrailsClient{
		configMaps:     []corev1.ConfigMap{cmB, cmNew},
		nemoGuardrails: []unstructured.Unstructured{cr},
	}
	repo := NewGuardrailsRepository(nil)
	detail, err := repo.ApplyServer(client, context.Background(), nil, "test-ns", "my-guardrails",
		models.GuardrailServerApplyRequest{
			Configurations: []models.GuardrailConfigSpec{
				{ConfigurationName: "config-b"},
				{ConfigurationName: "config-a", Default: true},
			},
		}, serverExistsInFake(client, "test-ns", "my-guardrails"))
	require.NoError(t, err)

	updatedEntries, _, _ := unstructured.NestedSlice(client.nemoGuardrails[0].Object, "spec", "nemoConfigs")
	require.Len(t, updatedEntries, 2)
	ids := map[string]bool{}
	for _, e := range updatedEntries {
		entry := e.(map[string]interface{})
		ids[entry["name"].(string)] = true
	}
	assert.True(t, ids["config-a"], "the retained legacy entry keeps its ID")
	assert.True(t, ids["config-a-2"], "the new entry gets a distinct ID")
	assert.Len(t, ids, 2, "no duplicate config IDs")

	// Both configurations are addressable through distinct config IDs.
	require.Len(t, detail.Configs, 2)
	detailIDs := map[string]bool{}
	for _, c := range detail.Configs {
		detailIDs[c.ConfigID] = true
	}
	assert.True(t, detailIDs["config-a"])
	assert.True(t, detailIDs["config-a-2"])
}

func TestApplyServerEntryNameFallbackDoesNotSubstitute(t *testing.T) {
	// An entry NAMED "config-a" but referencing ConfigMap "config-b":
	// requesting configuration "config-a" must host config-a, not silently
	// preserve the entry that serves config-b.
	cmA := testConfigMap("test-ns", "config-a",
		map[string]string{"opendatahub.io/guardrails-configuration": "true", "opendatahub.io/dashboard": "true"},
		map[string]string{"config.yaml": passthroughConfigYAML})
	cmB := testConfigMap("test-ns", "config-b",
		map[string]string{"opendatahub.io/guardrails-configuration": "true", "opendatahub.io/dashboard": "true"},
		map[string]string{"config.yaml": passthroughConfigYAML})
	cr := deploymentCR()
	entries, _, _ := unstructured.NestedSlice(cr.Object, "spec", "nemoConfigs")
	entry := entries[0].(map[string]interface{})
	entry["name"] = "config-a"
	entry["configMaps"] = []interface{}{"config-b"}
	require.NoError(t, unstructured.SetNestedSlice(cr.Object, entries, "spec", "nemoConfigs"))

	client := &fakeGuardrailsClient{
		configMaps:     []corev1.ConfigMap{cmA, cmB},
		nemoGuardrails: []unstructured.Unstructured{cr},
	}

	repo := NewGuardrailsRepository(nil)
	detail, err := repo.ApplyServer(client, context.Background(), nil, "test-ns", "my-guardrails",
		models.GuardrailServerApplyRequest{
			Configurations: []models.GuardrailConfigSpec{
				{ConfigurationName: "config-a", Default: true},
			},
		}, serverExistsInFake(client, "test-ns", "my-guardrails"))
	require.NoError(t, err)

	updatedEntries, _, _ := unstructured.NestedSlice(client.nemoGuardrails[0].Object, "spec", "nemoConfigs")
	require.Len(t, updatedEntries, 1)
	updatedEntry := updatedEntries[0].(map[string]interface{})
	// The request is authoritative: the configuration named config-a is
	// hosted under an entry referencing config-a. The old entry — named
	// config-a but hosting labeled, deselected config-b — is dropped.
	assert.Equal(t, "config-a", updatedEntry["name"])
	assert.Equal(t, []interface{}{"config-a"}, updatedEntry["configMaps"])
	require.Len(t, detail.Configs, 1)
}

func TestApplyServerPreservedEntryLosesDefault(t *testing.T) {
	// A server whose default references an unlabeled (unmanageable)
	// ConfigMap: preserving that entry must clear its default flag — the
	// request designates the default among its own entries, and the CR
	// must never carry two.
	unlabeled := testConfigMap("test-ns", "legacy-config",
		map[string]string{"app": "something-else"},
		map[string]string{"config.yaml": passthroughConfigYAML})
	labeled := testConfigMap("test-ns", "main-config",
		map[string]string{"opendatahub.io/guardrails-configuration": "true", "opendatahub.io/dashboard": "true"},
		map[string]string{"config.yaml": passthroughConfigYAML})
	cr := deploymentCR()
	require.NoError(t, unstructured.SetNestedSlice(cr.Object, []interface{}{
		map[string]interface{}{
			"name":       "legacy-entry",
			"configMaps": []interface{}{"legacy-config"},
			"default":    true,
		},
	}, "spec", "nemoConfigs"))

	client := &fakeGuardrailsClient{
		configMaps:     []corev1.ConfigMap{unlabeled, labeled},
		nemoGuardrails: []unstructured.Unstructured{cr},
	}

	repo := NewGuardrailsRepository(nil)
	_, err := repo.ApplyServer(client, context.Background(), nil, "test-ns", "my-guardrails",
		models.GuardrailServerApplyRequest{
			Configurations: []models.GuardrailConfigSpec{
				{ConfigurationName: "main-config", Default: true},
			},
		}, serverExistsInFake(client, "test-ns", "my-guardrails"))
	require.NoError(t, err)

	updatedEntries, _, _ := unstructured.NestedSlice(client.nemoGuardrails[0].Object, "spec", "nemoConfigs")
	require.Len(t, updatedEntries, 2)
	defaults := 0
	for _, e := range updatedEntries {
		entry := e.(map[string]interface{})
		if isDefault, ok := entry["default"].(bool); ok && isDefault {
			defaults++
		}
	}
	assert.Equal(t, 1, defaults, "exactly one default survives an apply")
}

func TestApplyServerPreservesMixedReferenceEntries(t *testing.T) {
	// An unmatched entry referencing BOTH a labeled (but deselected) and
	// an unlabeled ConfigMap: the uncatalogued source cannot be dropped,
	// so the whole entry is preserved.
	unlabeled := testConfigMap("test-ns", "legacy-config",
		map[string]string{"app": "something-else"},
		map[string]string{"config.yaml": passthroughConfigYAML})
	deselected := testConfigMap("test-ns", "other-config",
		map[string]string{"opendatahub.io/guardrails-configuration": "true", "opendatahub.io/dashboard": "true"},
		map[string]string{"config.yaml": passthroughConfigYAML})
	requested := testConfigMap("test-ns", "main-config",
		map[string]string{"opendatahub.io/guardrails-configuration": "true", "opendatahub.io/dashboard": "true"},
		map[string]string{"config.yaml": passthroughConfigYAML})
	cr := deploymentCR()
	require.NoError(t, unstructured.SetNestedSlice(cr.Object, []interface{}{
		map[string]interface{}{
			"name":       "mixed-entry",
			"configMaps": []interface{}{"legacy-config", "other-config"},
			"default":    true,
		},
	}, "spec", "nemoConfigs"))

	client := &fakeGuardrailsClient{
		configMaps:     []corev1.ConfigMap{unlabeled, deselected, requested},
		nemoGuardrails: []unstructured.Unstructured{cr},
	}

	repo := NewGuardrailsRepository(nil)
	_, err := repo.ApplyServer(client, context.Background(), nil, "test-ns", "my-guardrails",
		models.GuardrailServerApplyRequest{
			Configurations: []models.GuardrailConfigSpec{
				{ConfigurationName: "main-config", Default: true},
			},
		}, serverExistsInFake(client, "test-ns", "my-guardrails"))
	require.NoError(t, err)

	updatedEntries, _, _ := unstructured.NestedSlice(client.nemoGuardrails[0].Object, "spec", "nemoConfigs")
	require.Len(t, updatedEntries, 2, "the mixed entry is preserved alongside the requested one")
	names := map[string]bool{}
	for _, e := range updatedEntries {
		names[e.(map[string]interface{})["name"].(string)] = true
	}
	assert.True(t, names["mixed-entry"], "mixed labeled/unlabeled entry is preserved")
	assert.True(t, names["main-config"])
}

func TestApplyServerReferenceLookupErrorFailsClosed(t *testing.T) {
	// An unmatched entry whose ConfigMap lookup fails with Forbidden: the
	// apply must fail rather than treat the entry as stale and drop it.
	labeled := testConfigMap("test-ns", "main-config",
		map[string]string{"opendatahub.io/guardrails-configuration": "true", "opendatahub.io/dashboard": "true"},
		map[string]string{"config.yaml": passthroughConfigYAML})
	cr := deploymentCR()
	require.NoError(t, unstructured.SetNestedSlice(cr.Object, []interface{}{
		map[string]interface{}{
			"name":       "unlabeled-entry",
			"configMaps": []interface{}{"unlabeled-config"},
			"default":    false,
		},
	}, "spec", "nemoConfigs"))

	client := &fakeGuardrailsClient{
		configMaps:     []corev1.ConfigMap{labeled},
		nemoGuardrails: []unstructured.Unstructured{cr},
		forbidGetConfigMap: map[string]error{
			"unlabeled-config": apierrors.NewForbidden(
				schema.GroupResource{Group: "", Resource: "configmaps"}, "unlabeled-config", errors.New("forbidden")),
		},
	}

	repo := NewGuardrailsRepository(nil)
	_, err := repo.ApplyServer(client, context.Background(), nil, "test-ns", "my-guardrails",
		models.GuardrailServerApplyRequest{
			Configurations: []models.GuardrailConfigSpec{
				{ConfigurationName: "main-config", Default: true},
			},
		}, serverExistsInFake(client, "test-ns", "my-guardrails"))
	require.Error(t, err, "a Forbidden ConfigMap lookup must fail the apply, not drop the entry")

	// The CR was not modified.
	updatedEntries, _, _ := unstructured.NestedSlice(client.nemoGuardrails[0].Object, "spec", "nemoConfigs")
	require.Len(t, updatedEntries, 1)
	assert.Equal(t, "unlabeled-entry", updatedEntries[0].(map[string]interface{})["name"])
}

func applyAttachOnlyServer(t *testing.T, configurations []models.GuardrailConfigSpec, attachOnly bool) []interface{} {
	t.Helper()
	cmHosted := testConfigMap("test-ns", "hosted-config",
		map[string]string{"opendatahub.io/guardrails-configuration": "true", "opendatahub.io/dashboard": "true"},
		map[string]string{"config.yaml": passthroughConfigYAML})
	cmNew := testConfigMap("test-ns", "new-config",
		map[string]string{"opendatahub.io/guardrails-configuration": "true", "opendatahub.io/dashboard": "true"},
		map[string]string{"config.yaml": passthroughConfigYAML})
	cr := deploymentCR()
	require.NoError(t, unstructured.SetNestedSlice(cr.Object, []interface{}{
		map[string]interface{}{
			"name":       "hosted-entry",
			"configMaps": []interface{}{"hosted-config"},
			"default":    true,
		},
	}, "spec", "nemoConfigs"))
	client := &fakeGuardrailsClient{
		configMaps:     []corev1.ConfigMap{cmHosted, cmNew},
		nemoGuardrails: []unstructured.Unstructured{cr},
	}
	repo := NewGuardrailsRepository(nil)
	_, err := repo.ApplyServer(client, context.Background(), nil, "test-ns", "my-guardrails",
		models.GuardrailServerApplyRequest{AttachOnly: attachOnly, Configurations: configurations}, serverExistsInFake(client, "test-ns", "my-guardrails"))
	require.NoError(t, err)
	entries, _, err := unstructured.NestedSlice(client.nemoGuardrails[0].Object, "spec", "nemoConfigs")
	require.NoError(t, err)
	return entries
}

func TestApplyServerDirectCreateRequiresModelForSelfCheckConfigs(t *testing.T) {
	// A direct server forwards messages to a model: creating one hosting
	// self-check configurations without a server-wide model is refused,
	// naming the configurations — the same guardrail the editor applies.
	selfCheckYAML := "rails:\n  input:\n    flows:\n      - self check input\n"
	selfCheckCM := testConfigMap("test-ns", "self-check-config",
		map[string]string{"opendatahub.io/guardrails-configuration": "true", "opendatahub.io/dashboard": "true"},
		map[string]string{"config.yaml": selfCheckYAML})
	client := &fakeGuardrailsClient{configMaps: []corev1.ConfigMap{selfCheckCM}}

	repo := NewGuardrailsRepository(nil)
	_, err := repo.ApplyServer(client, context.Background(), nil, "test-ns", "my-direct-server",
		models.GuardrailServerApplyRequest{
			IntegrationMode: constants.IntegrationModeDirect,
			Configurations: []models.GuardrailConfigSpec{
				{ConfigurationName: "self-check-config", Default: true},
			},
		}, serverExistsInFake(client, "test-ns", "my-direct-server"))
	require.Error(t, err)
	assert.Contains(t, err.Error(), "self-check-config")
	assert.Contains(t, err.Error(), "requires a model")
	assert.Empty(t, client.createdNemoGuardrails, "no server was created")

	// Gateway servers run checks only: the same configuration is fine.
	_, err = repo.ApplyServer(client, context.Background(), nil, "test-ns", "my-gateway-server",
		models.GuardrailServerApplyRequest{
			IntegrationMode: constants.IntegrationModeGateway,
			Configurations: []models.GuardrailConfigSpec{
				{ConfigurationName: "self-check-config", Default: true},
			},
		}, serverExistsInFake(client, "test-ns", "my-gateway-server"))
	require.NoError(t, err)

	// A server-wide model resolves the requirement.
	_, err = repo.ApplyServer(client, context.Background(), nil, "test-ns", "my-wired-server",
		models.GuardrailServerApplyRequest{
			IntegrationMode: constants.IntegrationModeDirect,
			Configurations: []models.GuardrailConfigSpec{
				{ConfigurationName: "self-check-config", Default: true},
			},
			Model: &models.GuardrailModelWiring{
				Name:     "my-model",
				Endpoint: "https://my-model.my-ns.svc.cluster.local:8000/v1",
			},
		}, serverExistsInFake(client, "test-ns", "my-wired-server"))
	require.NoError(t, err)

	// The created CR retains the selected model's name as an annotation:
	// the test endpoint resolves it without the guardrail service's model
	// discovery, which reports nothing for some wiring configurations.
	var wiredCR *unstructured.Unstructured
	for i := range client.createdNemoGuardrails {
		if client.createdNemoGuardrails[i].GetName() == "my-wired-server" {
			wiredCR = &client.createdNemoGuardrails[i]
		}
	}
	require.NotNil(t, wiredCR, "the wired server was created")
	assert.Equal(t, "my-model",
		wiredCR.GetAnnotations()[constants.MainModelNameAnnotation],
		"the selected model name is retained on the CR")
}

func TestApplyServerDirectCreateOwnModelExempts(t *testing.T) {
	// A self-check configuration carrying its own main model is valid on
	// a direct server with no server-wide model — the rails need a model
	// and the configuration brings one.
	selfCheckYAML := "models:\n  - type: main\n    engine: openai\n    model: my-model\n    parameters:\n      base_url: https://my-model.my-ns.svc.cluster.local:8000/v1\nrails:\n  input:\n    flows:\n      - self check input\n"
	selfCheckCM := testConfigMap("test-ns", "wired-self-check",
		map[string]string{"opendatahub.io/guardrails-configuration": "true", "opendatahub.io/dashboard": "true"},
		map[string]string{"config.yaml": selfCheckYAML})
	client := &fakeGuardrailsClient{configMaps: []corev1.ConfigMap{selfCheckCM}}

	repo := NewGuardrailsRepository(nil)
	_, err := repo.ApplyServer(client, context.Background(), nil, "test-ns", "my-direct-server",
		models.GuardrailServerApplyRequest{
			IntegrationMode: constants.IntegrationModeDirect,
			Configurations: []models.GuardrailConfigSpec{
				{ConfigurationName: "wired-self-check", Default: true},
			},
		}, serverExistsInFake(client, "test-ns", "my-direct-server"))
	require.NoError(t, err, "a configuration-level model satisfies the requirement")
}

func TestApplyServerDirectUpdateRejectsUnwiredSelfCheck(t *testing.T) {
	// A direct server created with checks-only configurations can later
	// receive an unwired self-check configuration through an API update —
	// the update path must refuse it, matching creation.
	checksOnlyYAML := "rails:\n  input:\n    flows:\n      - hf classifier check input\n"
	selfCheckYAML := "rails:\n  input:\n    flows:\n      - self check input\n"
	checksOnlyCM := testConfigMap("test-ns", "checks-only",
		map[string]string{"opendatahub.io/guardrails-configuration": "true", "opendatahub.io/dashboard": "true"},
		map[string]string{"config.yaml": checksOnlyYAML})
	selfCheckCM := testConfigMap("test-ns", "unwired-self-check",
		map[string]string{"opendatahub.io/guardrails-configuration": "true", "opendatahub.io/dashboard": "true"},
		map[string]string{"config.yaml": selfCheckYAML})
	cr := deploymentCR()
	require.NoError(t, unstructured.SetNestedField(cr.Object, constants.IntegrationModeDirect, "metadata", "annotations", constants.IntegrationModeAnnotation))
	require.NoError(t, unstructured.SetNestedSlice(cr.Object, []interface{}{
		map[string]interface{}{
			"name":       "checks-only-entry",
			"configMaps": []interface{}{"checks-only"},
			"default":    true,
		},
	}, "spec", "nemoConfigs"))
	client := &fakeGuardrailsClient{
		configMaps:     []corev1.ConfigMap{checksOnlyCM, selfCheckCM},
		nemoGuardrails: []unstructured.Unstructured{cr},
	}

	repo := NewGuardrailsRepository(nil)
	_, err := repo.ApplyServer(client, context.Background(), nil, "test-ns", "my-guardrails",
		models.GuardrailServerApplyRequest{
			AttachOnly: true,
			Configurations: []models.GuardrailConfigSpec{
				{ConfigurationName: "unwired-self-check"},
			},
		}, serverExistsInFake(client, "test-ns", "my-guardrails"))
	require.Error(t, err)
	assert.Contains(t, err.Error(), "unwired-self-check")
	assert.Contains(t, err.Error(), "requires a model")

	// The already-hosted checks-only configuration is not accused.
	assert.NotContains(t, err.Error(), "checks-only")
}

func TestUpdateConfigurationRemovedInlinePromptRejected(t *testing.T) {
	// An edit that removes the inline prompt while keeping the
	// self-check flow must fail: the OLD config.yaml (about to be
	// replaced) must not satisfy the requirement through the sibling
	// lookup.
	withPrompt := "prompts:\n  - task: self_check_input\n    content: check\nrails:\n  input:\n    flows:\n      - self check input\n"
	withoutPrompt := "rails:\n  input:\n    flows:\n      - self check input\n"
	client := dashboardManagedUserTemplate()
	client.configMaps[0].Data["config.yaml"] = withPrompt

	repo := NewGuardrailsRepository(nil)
	_, err := repo.UpdateConfiguration(client, context.Background(), "test-ns", "my-template",
		models.GuardrailConfigurationUpsertRequest{ConfigYAML: withoutPrompt})
	require.Error(t, err)
	assert.Contains(t, err.Error(), "self_check_input")
}

func TestApplyServerAttachOnlyMergesWithoutReplacing(t *testing.T) {
	// Attach-only adds the requested configuration and leaves the hosted
	// set untouched — the hosted entry keeps its ID, ConfigMaps, and
	// default designation.
	entries := applyAttachOnlyServer(t, []models.GuardrailConfigSpec{
		{ConfigurationName: "new-config"},
	}, true)
	require.Len(t, entries, 2)
	first := entries[0].(map[string]interface{})
	assert.Equal(t, "hosted-entry", first["name"])
	assert.Equal(t, true, first["default"], "the hosted default is unchanged")
	second := entries[1].(map[string]interface{})
	assert.Equal(t, "new-config", second["name"])
	_, hasDefault := second["default"]
	assert.False(t, hasDefault, "attach-only never designates a default")
}

func TestApplyServerAttachOnlyAlreadyHostedIsIdempotent(t *testing.T) {
	// Attaching a configuration the server already hosts changes nothing.
	entries := applyAttachOnlyServer(t, []models.GuardrailConfigSpec{
		{ConfigurationName: "hosted-config"},
	}, true)
	require.Len(t, entries, 1)
	assert.Equal(t, "hosted-entry", entries[0].(map[string]interface{})["name"])
}

func TestApplyServerAttachOnlyConflictPreservesConcurrentAdditions(t *testing.T) {
	// The race the attach-only mode exists for: a concurrent writer adds
	// a configuration between the modal's load and its save. The
	// complete-state apply would drop it as deselected; the attach-only
	// merge, rebuilt from the freshly fetched CR on retry, preserves it.
	cmHosted := testConfigMap("test-ns", "hosted-config",
		map[string]string{"opendatahub.io/guardrails-configuration": "true", "opendatahub.io/dashboard": "true"},
		map[string]string{"config.yaml": passthroughConfigYAML})
	cmConcurrent := testConfigMap("test-ns", "concurrent-config",
		map[string]string{"opendatahub.io/guardrails-configuration": "true", "opendatahub.io/dashboard": "true"},
		map[string]string{"config.yaml": passthroughConfigYAML})
	cmNew := testConfigMap("test-ns", "new-config",
		map[string]string{"opendatahub.io/guardrails-configuration": "true", "opendatahub.io/dashboard": "true"},
		map[string]string{"config.yaml": passthroughConfigYAML})
	cr := deploymentCR()
	require.NoError(t, unstructured.SetNestedSlice(cr.Object, []interface{}{
		map[string]interface{}{
			"name":       "hosted-entry",
			"configMaps": []interface{}{"hosted-config"},
			"default":    true,
		},
	}, "spec", "nemoConfigs"))
	base := &fakeGuardrailsClient{
		configMaps:     []corev1.ConfigMap{cmHosted, cmConcurrent, cmNew},
		nemoGuardrails: []unstructured.Unstructured{cr},
	}
	client := &conflictOnceClient{fakeGuardrailsClient: base}
	client.onConflict = func() {
		// A concurrent writer adds an entry between the modal's snapshot
		// and the save.
		require.NoError(t, unstructured.SetNestedSlice(base.nemoGuardrails[0].Object, []interface{}{
			map[string]interface{}{
				"name":       "hosted-entry",
				"configMaps": []interface{}{"hosted-config"},
				"default":    true,
			},
			map[string]interface{}{
				"name":       "concurrent-entry",
				"configMaps": []interface{}{"concurrent-config"},
			},
		}, "spec", "nemoConfigs"))
	}

	repo := NewGuardrailsRepository(nil)
	_, err := repo.ApplyServer(client, context.Background(), nil, "test-ns", "my-guardrails",
		models.GuardrailServerApplyRequest{
			AttachOnly: true,
			Configurations: []models.GuardrailConfigSpec{
				{ConfigurationName: "new-config"},
			},
		}, serverExistsInFake(client.fakeGuardrailsClient, "test-ns", "my-guardrails"))
	require.NoError(t, err)

	entries, _, err := unstructured.NestedSlice(base.nemoGuardrails[0].Object, "spec", "nemoConfigs")
	require.NoError(t, err)
	names := make([]string, 0, len(entries))
	for _, e := range entries {
		names = append(names, e.(map[string]interface{})["name"].(string))
	}
	assert.Equal(t, []string{"hosted-entry", "concurrent-entry", "new-config"}, names,
		"the concurrent addition survives the attach-only save")
}

func TestApplyServerAttachOnlyCreatesNewServer(t *testing.T) {
	// Attach-only on an absent server creates it hosting the requested
	// configuration — the request list is the complete set.
	cmNew := testConfigMap("test-ns", "new-config",
		map[string]string{"opendatahub.io/guardrails-configuration": "true", "opendatahub.io/dashboard": "true"},
		map[string]string{"config.yaml": passthroughConfigYAML})
	client := &fakeGuardrailsClient{configMaps: []corev1.ConfigMap{cmNew}}
	repo := NewGuardrailsRepository(nil)
	_, err := repo.ApplyServer(client, context.Background(), nil, "test-ns", "my-new-server",
		models.GuardrailServerApplyRequest{
			AttachOnly: true,
			Configurations: []models.GuardrailConfigSpec{
				{ConfigurationName: "new-config"},
			},
		}, serverExistsInFake(client, "test-ns", "my-new-server"))
	require.NoError(t, err)
	require.Len(t, client.createdNemoGuardrails, 1)
	entries, _, err := unstructured.NestedSlice(client.createdNemoGuardrails[0].Object, "spec", "nemoConfigs")
	require.NoError(t, err)
	require.Len(t, entries, 1)
	entry := entries[0].(map[string]interface{})
	assert.Equal(t, "new-config", entry["name"])
	assert.Equal(t, true, entry["default"], "the first configuration on a new server is the default")
}

func TestCreateConfigurationFromTemplatePromptsInSiblingFile(t *testing.T) {
	// A template whose self-check prompts live in prompts.yml (not
	// config.yaml): replacing config.yaml must not fail validation —
	// the retained prompts.yml satisfies the requirement server-side.
	template := testConfigMap("redhat-ods-applications", "self-check-template",
		map[string]string{"nemo-guardrails-config": "true"},
		map[string]string{
			"config.yaml": "rails:\n  input:\n    flows:\n      - self check input\n",
			"prompts.yml": "prompts:\n  - task: self_check_input\n    content: |-\n      Check this.\n",
		})

	client := &fakeGuardrailsClient{}
	internalClient := &fakeGuardrailsClient{configMaps: []corev1.ConfigMap{template}}

	repo := NewGuardrailsRepository(nil)
	config, err := repo.CreateConfigurationFromTemplate(
		client, internalClient, context.Background(), "redhat-ods-applications",
		models.GuardrailConfigurationUpsertRequest{
			Name:         "my-selfcheck-config",
			Namespace:    "test-ns",
			TemplateName: "self-check-template",
			// Replace the config.yaml with one that keeps the same
			// self-check flow but declares no prompts of its own.
			ConfigYAML: "rails:\n  input:\n    flows:\n      - self check input\n",
		})
	require.NoError(t, err, "the retained prompts.yml satisfies the self-check prompt requirement")
	assert.Equal(t, "my-selfcheck-config", config.Name)
	require.Len(t, client.createdConfigMaps, 1)
	created := client.createdConfigMaps[0]
	assert.Equal(t, template.Data["prompts.yml"], created.Data["prompts.yml"],
		"the sibling prompts file rides along unchanged")
}

func TestAttachConfigurationToExistingDirectServerRequiresModel(t *testing.T) {
	// Attaching an unwired self-check configuration to an existing
	// direct server is refused — the same requirement the apply path
	// enforces. A hosted configuration (under any entry ID) is exempt.
	checksOnlyYAML := "rails:\n  input:\n    flows:\n      - hf classifier check input\n"
	selfCheckYAML := "rails:\n  input:\n    flows:\n      - self check input\n"
	checksOnlyCM := testConfigMap("test-ns", "checks-only",
		map[string]string{"opendatahub.io/guardrails-configuration": "true", "opendatahub.io/dashboard": "true"},
		map[string]string{"config.yaml": checksOnlyYAML})
	selfCheckCM := testConfigMap("test-ns", "unwired-self-check",
		map[string]string{"opendatahub.io/guardrails-configuration": "true", "opendatahub.io/dashboard": "true"},
		map[string]string{"config.yaml": selfCheckYAML})
	cr := deploymentCR()
	require.NoError(t, unstructured.SetNestedField(cr.Object, constants.IntegrationModeDirect, "metadata", "annotations", constants.IntegrationModeAnnotation))
	require.NoError(t, unstructured.SetNestedSlice(cr.Object, []interface{}{
		map[string]interface{}{
			"name":       "checks-only-entry",
			"configMaps": []interface{}{"checks-only"},
			"default":    true,
		},
	}, "spec", "nemoConfigs"))
	client := &fakeGuardrailsClient{
		configMaps:     []corev1.ConfigMap{checksOnlyCM, selfCheckCM},
		nemoGuardrails: []unstructured.Unstructured{cr},
	}

	repo := NewGuardrailsRepository(nil)
	_, err := repo.AttachConfigurationToServer(
		client, context.Background(), nil, "test-ns", "my-guardrails",
		models.GuardrailConfigAttachRequest{ConfigID: "unwired-self-check", ConfigurationName: "unwired-self-check"}, serverExistsInFake(client, "test-ns", "my-guardrails"))
	require.Error(t, err)
	assert.Contains(t, err.Error(), "unwired-self-check")
	assert.Contains(t, err.Error(), "requires a model")

	// A hosted configuration cannot be attached under a different entry
	// ID: the atomic editor matches entries by ConfigMap reference and
	// would reject the two references as ambiguous, so the alias would
	// create state the editor cannot save. Detach first.
	_, err = repo.AttachConfigurationToServer(
		client, context.Background(), nil, "test-ns", "my-guardrails",
		models.GuardrailConfigAttachRequest{ConfigID: "checks-only-2", ConfigurationName: "checks-only"}, serverExistsInFake(client, "test-ns", "my-guardrails"))
	var alreadyHosted *ConfigurationAlreadyHostedError
	require.ErrorAs(t, err, &alreadyHosted,
		"attaching a hosted configuration under a different id must be rejected")
	assert.Contains(t, err.Error(), "checks-only-entry",
		"the rejection names the entry the configuration is already hosted as")
}

func TestApplyServerDirectCreateModelCheckFailsClosed(t *testing.T) {
	// An unreadable configuration ConfigMap during the direct-server
	// model validation must fail the request — not be treated as
	// confirmation that no model is needed.
	selfCheckCM := testConfigMap("test-ns", "self-check-config",
		map[string]string{"opendatahub.io/guardrails-configuration": "true", "opendatahub.io/dashboard": "true"},
		map[string]string{"config.yaml": "rails:\n  input:\n    flows:\n      - self check input\n"})
	// The first lookup (the apply's existence validation) succeeds; the
	// model-validation read fails — the exact path under test. Failing
	// from the first lookup would only re-test the existence check.
	client := &fakeGuardrailsClient{configMaps: []corev1.ConfigMap{selfCheckCM}}
	client.failGetConfigMapAfterFirst = map[string]error{
		"self-check-config": apierrors.NewForbidden(
			schema.GroupResource{Group: "", Resource: "configmaps"}, "self-check-config", errors.New("forbidden")),
	}

	repo := NewGuardrailsRepository(nil)
	_, err := repo.ApplyServer(client, context.Background(), nil, "test-ns", "my-direct-server",
		models.GuardrailServerApplyRequest{
			IntegrationMode: constants.IntegrationModeDirect,
			Configurations: []models.GuardrailConfigSpec{
				{ConfigurationName: "self-check-config", Default: true},
			},
		}, serverExistsInFake(client, "test-ns", "my-direct-server"))
	require.Error(t, err, "an unreadable configuration must not pass the model validation")
	assert.Contains(t, err.Error(), "self-check-config")
	assert.Contains(t, err.Error(), "error fetching configuration")
	assert.Empty(t, client.createdNemoGuardrails, "no server was created")
	assert.GreaterOrEqual(t, client.getConfigMapCalls["self-check-config"], 2,
		"the model-validation read must be reached, not just the existence check")
}

func TestApplyServerGatewayManagedRejected(t *testing.T) {
	cr := deploymentCR()
	require.NoError(t, unstructured.SetNestedField(cr.Object, true, "spec", "aiGatewayMode"))
	configCM := testConfigMap("test-ns", "main-config",
		map[string]string{"opendatahub.io/guardrails-configuration": "true"},
		map[string]string{"config.yaml": passthroughConfigYAML})
	client := &fakeGuardrailsClient{
		configMaps:     []corev1.ConfigMap{configCM},
		nemoGuardrails: []unstructured.Unstructured{cr},
	}

	repo := NewGuardrailsRepository(nil)
	_, err := repo.ApplyServer(client, context.Background(), nil, "test-ns", "my-guardrails",
		models.GuardrailServerApplyRequest{
			Configurations: []models.GuardrailConfigSpec{{ConfigurationName: "main-config"}},
		}, serverExistsInFake(client, "test-ns", "my-guardrails"))
	var gatewayManaged *GatewayManagedError
	require.ErrorAs(t, err, &gatewayManaged)
}

func TestApplyServerValidations(t *testing.T) {
	repo := NewGuardrailsRepository(nil)
	client := &fakeGuardrailsClient{}

	// Empty configurations.
	_, err := repo.ApplyServer(client, context.Background(), nil, "test-ns", "my-server",
		models.GuardrailServerApplyRequest{}, serverExistsInFake(client, "test-ns", "my-server"))
	require.ErrorContains(t, err, "at least one configuration")

	// Two defaults.
	_, err = repo.ApplyServer(client, context.Background(), nil, "test-ns", "my-server",
		models.GuardrailServerApplyRequest{
			Configurations: []models.GuardrailConfigSpec{
				{ConfigurationName: "a", Default: true},
				{ConfigurationName: "b", Default: true},
			},
		}, serverExistsInFake(client, "test-ns", "my-server"))
	require.ErrorContains(t, err, "only one configuration may be the default")

	// Duplicate configuration.
	_, err = repo.ApplyServer(client, context.Background(), nil, "test-ns", "my-server",
		models.GuardrailServerApplyRequest{
			Configurations: []models.GuardrailConfigSpec{
				{ConfigurationName: "a"},
				{ConfigurationName: "a"},
			},
		}, serverExistsInFake(client, "test-ns", "my-server"))
	require.ErrorContains(t, err, "listed more than once")

	// Nonexistent configuration.
	_, err = repo.ApplyServer(client, context.Background(), nil, "test-ns", "my-server",
		models.GuardrailServerApplyRequest{
			Configurations: []models.GuardrailConfigSpec{{ConfigurationName: "missing"}},
		}, serverExistsInFake(client, "test-ns", "my-server"))
	require.ErrorContains(t, err, "does not exist")

	// Invalid integration mode.
	configA := testConfigMap("test-ns", "config-a",
		map[string]string{"opendatahub.io/guardrails-configuration": "true"},
		map[string]string{"config.yaml": passthroughConfigYAML})
	client.configMaps = []corev1.ConfigMap{configA}
	_, err = repo.ApplyServer(client, context.Background(), nil, "test-ns", "my-server",
		models.GuardrailServerApplyRequest{
			IntegrationMode: "bogus",
			Configurations:  []models.GuardrailConfigSpec{{ConfigurationName: "config-a"}},
		}, serverExistsInFake(client, "test-ns", "my-server"))
	require.ErrorContains(t, err, "invalid integration mode")
}

func TestSetDefaultConfig(t *testing.T) {
	// A server hosting two configurations; main-config is the default.
	configA := testConfigMap("test-ns", "config-a",
		map[string]string{"opendatahub.io/guardrails-configuration": "true"},
		map[string]string{"config.yaml": passthroughConfigYAML})
	configB := testConfigMap("test-ns", "config-b",
		map[string]string{"opendatahub.io/guardrails-configuration": "true"},
		map[string]string{"config.yaml": passthroughConfigYAML})
	cr := deploymentCR()
	entries, found, err := unstructured.NestedSlice(cr.Object, "spec", "nemoConfigs")
	require.NoError(t, err)
	require.True(t, found)
	entries = append(entries, map[string]interface{}{
		"name":       "config-b",
		"configMaps": []interface{}{"config-b"},
		"default":    false,
	})
	require.NoError(t, unstructured.SetNestedSlice(cr.Object, entries, "spec", "nemoConfigs"))

	client := &fakeGuardrailsClient{
		configMaps:     []corev1.ConfigMap{configA, configB},
		nemoGuardrails: []unstructured.Unstructured{cr},
	}

	repo := NewGuardrailsRepository(nil)
	detail, err := repo.SetDefaultConfig(client, context.Background(), nil, "test-ns", "my-guardrails", "config-b")
	require.NoError(t, err)

	// The response reflects the new default.
	var defaultConfig *models.GuardrailServerConfig
	for i := range detail.Configs {
		if detail.Configs[i].Default {
			defaultConfig = &detail.Configs[i]
			break
		}
	}
	require.NotNil(t, defaultConfig)
	assert.Equal(t, "config-b", defaultConfig.ConfigID)

	// The CR was updated: config-b is the only default.
	updatedEntries, _, err := unstructured.NestedSlice(client.nemoGuardrails[0].Object, "spec", "nemoConfigs")
	require.NoError(t, err)
	defaults := 0
	for _, e := range updatedEntries {
		entry := e.(map[string]interface{})
		if isDefault, _, _ := unstructured.NestedBool(entry, "default"); isDefault {
			defaults++
			assert.Equal(t, "config-b", entry["name"])
		}
	}
	assert.Equal(t, 1, defaults)

	// An unknown configuration id is rejected.
	_, err = repo.SetDefaultConfig(client, context.Background(), nil, "test-ns", "my-guardrails", "missing")
	var notFound *ConfigNotFoundError
	require.ErrorAs(t, err, &notFound)
}

func TestAttachConfigurationToNewServerWithModel(t *testing.T) {
	// An existing model-less configuration in the namespace, no server yet.
	configCM := testConfigMap("test-ns", "my-config",
		map[string]string{"opendatahub.io/guardrails-configuration": "true", "opendatahub.io/dashboard": "true"},
		map[string]string{"config.yaml": passthroughConfigYAML})

	client := &fakeGuardrailsClient{
		configMaps: []corev1.ConfigMap{configCM},
	}

	repo := NewGuardrailsRepository(nil)
	server, err := repo.AttachConfigurationToServer(
		client, context.Background(), nil, "test-ns", "my-direct-server",
		models.GuardrailConfigAttachRequest{
			ConfigID:          "my-config",
			ConfigurationName: "my-config",
			IntegrationMode:   constants.IntegrationModeDirect,
			Model: &models.GuardrailModelWiring{
				Name:     "qwen",
				Endpoint: "https://my-model.test-ns.svc.cluster.local/v1",
			},
		}, serverExistsInFake(client, "test-ns", "my-direct-server"))
	require.NoError(t, err)
	assert.Equal(t, "my-direct-server", server.Name)

	require.Len(t, client.createdNemoGuardrails, 1)
	cr := client.createdNemoGuardrails[0]

	// Direct integration does not enable the AI Gateway field.
	isGatewayMode, found, err := unstructured.NestedBool(cr.Object, "spec", "aiGatewayMode")
	require.NoError(t, err)
	assert.False(t, found && isGatewayMode)

	// The server-wide model is recorded as CR env: model-less
	// configurations resolve through MAIN_MODEL_BASE_URL.
	env, found, err := unstructured.NestedSlice(cr.Object, "spec", "env")
	require.NoError(t, err)
	require.True(t, found)
	require.Len(t, env, 2)
	envEntry := env[0].(map[string]interface{})
	assert.Equal(t, constants.MainModelBaseURLEnv, envEntry["name"])
	assert.Equal(t, "https://my-model.test-ns.svc.cluster.local/v1", envEntry["value"])
	engineEntry := env[1].(map[string]interface{})
	assert.Equal(t, constants.MainModelEngineEnv, engineEntry["name"])
	assert.Equal(t, constants.MainModelEngineDefault, engineEntry["value"])

	// The integration mode is recorded on the created CR.
	assert.Equal(
		t,
		constants.IntegrationModeDirect,
		cr.GetAnnotations()[constants.IntegrationModeAnnotation],
	)
}

func TestCreateConfigurationFromTemplateWithConfigOverride(t *testing.T) {
	// A template carrying a full file set.
	template := testConfigMap("redhat-ods-applications", "tpl",
		map[string]string{"nemo-guardrails-config": "true"},
		map[string]string{"config.yaml": passthroughConfigYAML, "rails.co": "define flow custom check"})

	client := &fakeGuardrailsClient{}
	internalClient := &fakeGuardrailsClient{configMaps: []corev1.ConfigMap{template}}

	repo := NewGuardrailsRepository(nil)
	config, err := repo.CreateConfigurationFromTemplate(
		client, internalClient, context.Background(), "redhat-ods-applications",
		models.GuardrailConfigurationUpsertRequest{
			Name:         "my-config",
			Namespace:    "test-ns",
			TemplateName: "tpl",
			ConfigYAML:   "passthrough: false\n",
			Description:  " edited description ",
		})
	require.NoError(t, err)
	assert.Equal(t, "my-config", config.Name)

	// The whole file set is cloned: the edited config.yaml replaces the
	// template's and rails.co rides along unedited.
	require.Len(t, client.createdConfigMaps, 1)
	created := client.createdConfigMaps[0]
	assert.Equal(t, "passthrough: false\n", created.Data["config.yaml"])
	assert.Equal(t, "define flow custom check", created.Data["rails.co"])
	// The description is recorded and the template origin preserved.
	assert.Equal(t, "edited description", created.Annotations["guardrail-description"])
	assert.Equal(
		t,
		"redhat-ods-applications/tpl",
		created.Annotations["opendatahub.io/template-source"],
	)
}

func TestAttachConfigurationToNewGatewayServer(t *testing.T) {
	// A configuration in the namespace, no server yet.
	configCM := testConfigMap("test-ns", "my-config",
		map[string]string{"opendatahub.io/guardrails-configuration": "true", "opendatahub.io/dashboard": "true"},
		map[string]string{"config.yaml": passthroughConfigYAML})

	client := &fakeGuardrailsClient{configMaps: []corev1.ConfigMap{configCM}}

	repo := NewGuardrailsRepository(nil)
	server, err := repo.AttachConfigurationToServer(
		client, context.Background(), nil, "test-ns", "my-gateway-server",
		models.GuardrailConfigAttachRequest{
			ConfigID:          "my-config",
			ConfigurationName: "my-config",
			IntegrationMode:   constants.IntegrationModeGateway,
		}, serverExistsInFake(client, "test-ns", "my-gateway-server"))
	require.NoError(t, err)
	assert.Equal(t, "my-gateway-server", server.Name)

	require.Len(t, client.createdNemoGuardrails, 1)
	cr := client.createdNemoGuardrails[0]

	// Gateway integration sets the official spec.aiGatewayMode field: the
	// operator runs the workloads in the AI Gateway infra namespace and
	// manages copies of the referenced ConfigMaps there.
	isGatewayMode, found, err := unstructured.NestedBool(cr.Object, "spec", "aiGatewayMode")
	require.NoError(t, err)
	require.True(t, found)
	assert.True(t, isGatewayMode)
	assert.Equal(
		t,
		constants.IntegrationModeGateway,
		cr.GetAnnotations()[constants.IntegrationModeAnnotation],
	)
}

func TestCreateConfigurationFromTemplateConfigMapConflict(t *testing.T) {
	template := testConfigMap("redhat-ods-applications", "tpl",
		map[string]string{"nemo-guardrails-config": "true"},
		map[string]string{"config.yaml": passthroughConfigYAML})
	existingCopy := testConfigMap("test-ns", "my-config",
		map[string]string{"opendatahub.io/guardrails-configuration": "true"},
		map[string]string{"config.yaml": "old"})

	client := &fakeGuardrailsClient{configMaps: []corev1.ConfigMap{existingCopy}}
	internalClient := &fakeGuardrailsClient{configMaps: []corev1.ConfigMap{template}}

	repo := NewGuardrailsRepository(nil)
	_, err := repo.CreateConfigurationFromTemplate(
		client, internalClient, context.Background(), "redhat-ods-applications",
		models.GuardrailConfigurationUpsertRequest{
			Name:         "my-config",
			Namespace:    "test-ns",
			TemplateName: "tpl",
		})
	assert.True(t, apierrors.IsAlreadyExists(err))
}

// nestedBoolForTest is a small test helper for unstructured bool access.
// nestedBoolForTest is a small test helper for unstructured bool access.
func nestedBoolForTest(item *unstructured.Unstructured, fields ...string) bool {
	value, found, err := unstructured.NestedBool(item.Object, fields...)
	return found && err == nil && value
}

func TestCreateConfigurationFromUserTemplate(t *testing.T) {
	// A user-namespace template: read through the template path, so it
	// carries the operator's template label.
	userTemplate := testConfigMap("test-ns", "my-custom-guardrail",
		map[string]string{"nemo-guardrails-config": "true"},
		map[string]string{"config.yaml": customConfigYAML})

	client := &fakeGuardrailsClient{configMaps: []corev1.ConfigMap{userTemplate}}
	internalClient := &fakeGuardrailsClient{}

	repo := NewGuardrailsRepository(nil)
	config, err := repo.CreateConfigurationFromTemplate(
		client, internalClient, context.Background(), "redhat-ods-applications",
		models.GuardrailConfigurationUpsertRequest{
			Name:              "from-user-template",
			Namespace:         "test-ns",
			TemplateName:      "my-custom-guardrail",
			TemplateNamespace: "test-ns",
		})
	require.NoError(t, err)
	assert.Equal(t, "from-user-template", config.Name)

	// The clone lands in the target namespace with the user template's data.
	require.Len(t, client.createdConfigMaps, 1)
	assert.Equal(t, "from-user-template", client.createdConfigMaps[0].Name)
	assert.Equal(t, customConfigYAML, client.createdConfigMaps[0].Data["config.yaml"])
}

func (f *fakeGuardrailsClient) UpdateNemoGuardrails(_ context.Context, namespace string, cr *unstructured.Unstructured) (*unstructured.Unstructured, error) {
	for i, item := range f.nemoGuardrails {
		if item.GetNamespace() == namespace && item.GetName() == cr.GetName() {
			f.nemoGuardrails[i] = *cr
			return cr, nil
		}
	}
	return nil, apierrors.NewNotFound(schema.GroupResource{Group: "trustyai.opendatahub.io", Resource: "nemoguardrails"}, cr.GetName())
}

func (f *fakeGuardrailsClient) DeleteNemoGuardrails(_ context.Context, namespace string, name, uid, resourceVersion string) error {
	for i, item := range f.nemoGuardrails {
		if item.GetNamespace() == namespace && item.GetName() == name {
			// Model the apiserver's precondition semantics: a delete
			// carrying a UID or resource version fails with a conflict
			// when the stored resource changed in between.
			if uid != "" && string(item.GetUID()) != uid {
				return apierrors.NewConflict(schema.GroupResource{Group: "trustyai.opendatahub.io", Resource: "nemoguardrails"}, name, errors.New("uid precondition mismatch"))
			}
			if resourceVersion != "" && item.GetResourceVersion() != resourceVersion {
				return apierrors.NewConflict(schema.GroupResource{Group: "trustyai.opendatahub.io", Resource: "nemoguardrails"}, name, errors.New("resource version precondition mismatch"))
			}
			f.nemoGuardrails = append(f.nemoGuardrails[:i], f.nemoGuardrails[i+1:]...)
			return nil
		}
	}
	return apierrors.NewNotFound(schema.GroupResource{Group: "trustyai.opendatahub.io", Resource: "nemoguardrails"}, name)
}

func (f *fakeGuardrailsClient) DeleteConfigMap(_ context.Context, namespace string, name string) error {
	for i, cm := range f.configMaps {
		if cm.Namespace == namespace && cm.Name == name {
			f.configMaps = append(f.configMaps[:i], f.configMaps[i+1:]...)
			return nil
		}
	}
	return apierrors.NewNotFound(schema.GroupResource{Group: "", Resource: "configmaps"}, name)
}

func (f *fakeGuardrailsClient) ValidateRequesterToken(_ context.Context, _ *kubernetes.RequestIdentity) error {
	return nil
}

func (f *fakeGuardrailsClient) CanGetConfigMap(_ context.Context, _ *kubernetes.RequestIdentity, _, _ string) (bool, error) {
	return !f.denyGetConfigMapReviews, nil
}

func (f *fakeGuardrailsClient) CanGetNemoGuardrails(_ context.Context, _ *kubernetes.RequestIdentity, _, _ string) (bool, error) {
	return !f.denyGetConfigMapReviews, nil
}

func (f *fakeGuardrailsClient) CanDeleteNemoGuardrails(_ context.Context, _ *kubernetes.RequestIdentity, _, _ string) (bool, error) {
	return true, nil
}

func TestDeleteServer(t *testing.T) {
	cr := deploymentCR() // references guardrail-placeholder in test-ns
	dashboardCopy := testConfigMap("test-ns", "guardrail-placeholder",
		map[string]string{"opendatahub.io/guardrails-configuration": "true", "opendatahub.io/dashboard": "true"},
		map[string]string{"config.yaml": customConfigYAML})

	client := &fakeGuardrailsClient{
		nemoGuardrails: []unstructured.Unstructured{cr},
		configMaps:     []corev1.ConfigMap{dashboardCopy},
	}

	repo := NewGuardrailsRepository(nil)
	err := repo.DeleteServer(client, context.Background(), "test-ns", "my-guardrails")
	require.NoError(t, err)

	// The server CR is deleted; the configuration ConfigMap remains as a
	// detached configuration the user manages from the configurations tab.
	assert.Empty(t, client.nemoGuardrails)
	require.Len(t, client.configMaps, 1)
}

func TestDeleteServerKeepsUserManagedConfigMaps(t *testing.T) {
	cr := deploymentCR() // references guardrail-placeholder
	// A user-managed ConfigMap with the same reference: no dashboard label.
	userConfigMap := testConfigMap("test-ns", "guardrail-placeholder",
		map[string]string{"opendatahub.io/guardrails-configuration": "true"},
		map[string]string{"config.yaml": customConfigYAML})

	client := &fakeGuardrailsClient{
		nemoGuardrails: []unstructured.Unstructured{cr},
		configMaps:     []corev1.ConfigMap{userConfigMap},
	}

	repo := NewGuardrailsRepository(nil)
	err := repo.DeleteServer(client, context.Background(), "test-ns", "my-guardrails")
	require.NoError(t, err)

	// The CR is gone; the user-managed ConfigMap remains.
	assert.Empty(t, client.nemoGuardrails)
	require.Len(t, client.configMaps, 1)
	assert.Equal(t, "guardrail-placeholder", client.configMaps[0].Name)
}

func TestDeleteServerNotFound(t *testing.T) {
	repo := NewGuardrailsRepository(nil)
	err := repo.DeleteServer(&fakeGuardrailsClient{}, context.Background(), "test-ns", "missing")
	assert.True(t, apierrors.IsNotFound(err))
}

func TestDeriveGuardrailActionsAndLocations(t *testing.T) {
	tests := []struct {
		name              string
		summary           models.GuardrailConfigSummary
		expectedActions   []string
		expectedLocations []string
	}{
		{
			name: "input checks block on input",
			summary: models.GuardrailConfigSummary{RailFlows: []models.GuardrailRailFlow{
				{Category: "input", Flow: "injection detection"},
				{Category: "input", Flow: "hf classifier check windowed input $classifier=\"prompt-injection\""},
			}},
			expectedActions:   []string{"block"},
			expectedLocations: []string{"input"},
		},
		{
			name: "masking flows mask, other flows block",
			summary: models.GuardrailConfigSummary{RailFlows: []models.GuardrailRailFlow{
				{Category: "input", Flow: "mask sensitive data on input"},
				{Category: "output", Flow: "self check output"},
			}},
			expectedActions:   []string{"block", "mask"},
			expectedLocations: []string{"input", "output"},
		},
		{
			name: "redaction flows mask",
			summary: models.GuardrailConfigSummary{RailFlows: []models.GuardrailRailFlow{
				{Category: "output", Flow: "redact sensitive data on output"},
			}},
			expectedActions:   []string{"mask"},
			expectedLocations: []string{"output"},
		},
		{
			name:              "passthrough configs yield neither",
			summary:           models.GuardrailConfigSummary{Passthrough: true},
			expectedActions:   nil,
			expectedLocations: nil,
		},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			actions, locations := deriveGuardrailActionsAndLocations(tt.summary)
			assert.Equal(t, tt.expectedActions, actions)
			assert.Equal(t, tt.expectedLocations, locations)
		})
	}
}

func TestNewTemplateModelDerivesActionsAndLocationsWithoutAnnotations(t *testing.T) {
	// A user-created template carries only the description annotation; the
	// guard actions and locations come from its config.yaml.
	configMap := testConfigMap("test-ns", "my-guardrail",
		map[string]string{"opendatahub.io/guardrails-configuration": "true"},
		map[string]string{"config.yaml": "passthrough: true\nrails:\n  input:\n    flows:\n      - injection detection\n"})
	configMap.Annotations = map[string]string{"guardrail-description": "My guardrail"}

	template := newTemplateModel(&configMap)
	assert.Equal(t, "My guardrail", template.Description)
	assert.Equal(t, []string{"block"}, template.Actions)
	assert.Equal(t, []string{"input"}, template.Locations)

	// Annotations, when present, win over the derived values.
	annotated := testConfigMapWithAnnotations("test-ns", "annotated-guardrail",
		map[string]string{"nemo-guardrails-config": "true"},
		map[string]string{"config.yaml": "passthrough: true\nrails:\n  input:\n    flows:\n      - injection detection\n"},
		map[string]string{
			"guardrail-actions":   `["mask"]`,
			"guardrail-locations": `["input", "output"]`,
		})
	derived := newTemplateModel(&annotated)
	assert.Equal(t, []string{"mask"}, derived.Actions)
	assert.Equal(t, []string{"input", "output"}, derived.Locations)
}

func TestRemoveConfigFromServer(t *testing.T) {
	cr := deploymentCR() // my-guardrails in test-ns, entry main-config -> guardrail-placeholder
	// Add a second entry so removal leaves the server standing.
	entries, _, _ := unstructured.NestedSlice(cr.Object, "spec", "nemoConfigs")
	entries = append(entries, map[string]interface{}{
		"name":       "second-config",
		"configMaps": []interface{}{"guardrail-second-config"},
	})
	require.NoError(t, unstructured.SetNestedSlice(cr.Object, entries, "spec", "nemoConfigs"))

	secondCM := testConfigMap("test-ns", "guardrail-second-config",
		map[string]string{"opendatahub.io/guardrails-configuration": "true", "opendatahub.io/dashboard": "true"},
		map[string]string{"config.yaml": passthroughConfigYAML})
	dashboardCopy := testConfigMap("test-ns", "guardrail-placeholder",
		map[string]string{"opendatahub.io/guardrails-configuration": "true", "opendatahub.io/dashboard": "true"},
		map[string]string{"config.yaml": customConfigYAML})

	t.Run("removes a configuration and its ConfigMap", func(t *testing.T) {
		client := &fakeGuardrailsClient{
			nemoGuardrails: []unstructured.Unstructured{cr},
			configMaps:     []corev1.ConfigMap{dashboardCopy, secondCM},
		}
		repo := NewGuardrailsRepository(nil)
		serverDeleted, err := repo.RemoveConfigFromServer(client, context.Background(), "test-ns", "my-guardrails", "second-config")
		require.NoError(t, err)
		assert.False(t, serverDeleted, "the server still hosts main-config")

		// The entry is gone from the CR; the ConfigMap remains as a
		// detached configuration.
		remaining, _, _ := unstructured.NestedSlice(client.nemoGuardrails[0].Object, "spec", "nemoConfigs")
		require.Len(t, remaining, 1)
		assert.Equal(t, "main-config", remaining[0].(map[string]interface{})["name"])
		require.Len(t, client.configMaps, 2, "both ConfigMaps remain after detach")
	})

	t.Run("removing the last configuration deletes the server, not the configs", func(t *testing.T) {
		client := &fakeGuardrailsClient{
			nemoGuardrails: []unstructured.Unstructured{deploymentCR()},
			configMaps:     []corev1.ConfigMap{dashboardCopy},
		}
		repo := NewGuardrailsRepository(nil)
		serverDeleted, err := repo.RemoveConfigFromServer(client, context.Background(), "test-ns", "my-guardrails", "main-config")
		require.NoError(t, err)
		assert.True(t, serverDeleted)
		assert.Empty(t, client.nemoGuardrails)
		// The configuration ConfigMap remains as a detached configuration.
		require.Len(t, client.configMaps, 1)
	})

	t.Run("unknown configuration id is rejected", func(t *testing.T) {
		client := &fakeGuardrailsClient{nemoGuardrails: []unstructured.Unstructured{deploymentCR()}}
		repo := NewGuardrailsRepository(nil)
		_, err := repo.RemoveConfigFromServer(client, context.Background(), "test-ns", "my-guardrails", "missing")
		var notFound *ConfigNotFoundError
		require.ErrorAs(t, err, &notFound)
	})

	t.Run("user-managed ConfigMaps are preserved", func(t *testing.T) {
		handWritten := testConfigMap("test-ns", "guardrail-placeholder",
			map[string]string{"opendatahub.io/guardrails-configuration": "true"},
			map[string]string{"config.yaml": customConfigYAML})
		client := &fakeGuardrailsClient{
			nemoGuardrails: []unstructured.Unstructured{deploymentCR()},
			configMaps:     []corev1.ConfigMap{handWritten},
		}
		repo := NewGuardrailsRepository(nil)
		serverDeleted, err := repo.RemoveConfigFromServer(client, context.Background(), "test-ns", "my-guardrails", "main-config")
		require.NoError(t, err)
		assert.True(t, serverDeleted, "last config removed the server")
		require.Len(t, client.configMaps, 1, "the hand-written ConfigMap remains")
	})
}

// staleReadClient simulates a concurrent writer between a caller's read
// and its delete: reads return a stale resource version while the stored
// resource carries a newer one, so a preconditioned delete fails.
type staleReadClient struct {
	*fakeGuardrailsClient
}

func (f *staleReadClient) GetNemoGuardrails(ctx context.Context, namespace, name string) (*unstructured.Unstructured, error) {
	item, err := f.fakeGuardrailsClient.GetNemoGuardrails(ctx, namespace, name)
	if err != nil {
		return item, err
	}
	stale := item.DeepCopy()
	stale.SetResourceVersion("stale-rv")
	return stale, nil
}

func TestRemoveConfigLastEntryConcurrentAttachFailsClosed(t *testing.T) {
	// Removing the last configuration deletes the server — but only if
	// the inspected snapshot is still current. A concurrent attach in
	// between changes the resource version, so the preconditioned delete
	// fails with a conflict instead of removing a server that now hosts
	// more than the detached configuration.
	cr := deploymentCR()
	cr.SetResourceVersion("current-rv")
	base := &fakeGuardrailsClient{
		nemoGuardrails: []unstructured.Unstructured{cr},
	}
	client := &staleReadClient{fakeGuardrailsClient: base}

	repo := NewGuardrailsRepository(nil)
	_, err := repo.RemoveConfigFromServer(client, context.Background(), "test-ns", "my-guardrails", "main-config")
	var conflict *ServerConflictError
	require.ErrorAs(t, err, &conflict,
		"a changed resource version must fail the last-entry delete closed")
	require.Len(t, base.nemoGuardrails, 1, "the server must not be deleted")
}

func TestApplyServerExistenceMismatchFailsClosed(t *testing.T) {
	// The handler authorized create (the server was absent at its read);
	// the repository's read observes it existing. The write must fail
	// with a conflict rather than perform an update the create-only
	// authorization does not cover.
	configCM := testConfigMap("test-ns", "main-config",
		map[string]string{"opendatahub.io/guardrails-configuration": "true"},
		map[string]string{"config.yaml": passthroughConfigYAML})
	client := &fakeGuardrailsClient{
		configMaps:     []corev1.ConfigMap{configCM},
		nemoGuardrails: []unstructured.Unstructured{deploymentCR()},
	}

	repo := NewGuardrailsRepository(nil)
	_, err := repo.ApplyServer(client, context.Background(), nil, "test-ns", "my-guardrails",
		models.GuardrailServerApplyRequest{
			Configurations: []models.GuardrailConfigSpec{{ConfigurationName: "main-config"}},
		}, false)
	var conflict *ServerConflictError
	require.ErrorAs(t, err, &conflict,
		"an existence mismatch between authorization and write must fail closed")
}

func TestAttachConfigurationGetReviewDeniedFailsClosed(t *testing.T) {
	// The name-aware get review for the requested configuration denies:
	// the read must not run under the BFF credential (internal mode) or
	// proceed at all.
	configCM := testConfigMap("test-ns", "my-config",
		map[string]string{"opendatahub.io/guardrails-configuration": "true", "opendatahub.io/dashboard": "true"},
		map[string]string{"config.yaml": passthroughConfigYAML})
	client := &fakeGuardrailsClient{
		configMaps:              []corev1.ConfigMap{configCM},
		denyGetConfigMapReviews: true,
	}

	repo := NewGuardrailsRepository(nil)
	_, err := repo.AttachConfigurationToServer(
		client, context.Background(), nil, "test-ns", "my-guardrails",
		models.GuardrailConfigAttachRequest{ConfigID: "my-config", ConfigurationName: "my-config"},
		serverExistsInFake(client, "test-ns", "my-guardrails"))
	require.Error(t, err)
	assert.True(t, apierrors.IsForbidden(err),
		"a denied configuration get review must surface as forbidden, got: %v", err)
}
