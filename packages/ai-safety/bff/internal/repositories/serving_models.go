package repositories

import (
	"context"
	"fmt"
	"net/url"
	"sort"
	"strings"

	"github.com/opendatahub-io/ai-safety/bff/internal/constants"
	k8s "github.com/opendatahub-io/ai-safety/bff/internal/integrations/kubernetes"
	"github.com/opendatahub-io/ai-safety/bff/internal/models"

	apierrors "k8s.io/apimachinery/pkg/api/errors"
	"k8s.io/apimachinery/pkg/apis/meta/v1/unstructured"
)

// GetServingModels lists the models served in the namespace by KServe
// InferenceServices and LLMInferenceServices, with the in-cluster
// OpenAI-compatible endpoint each one can be reached at. Each resource type
// is listed only when the requesting user passed the corresponding
// permission check: in internal authentication mode both lists run with the
// BFF's credentials, so Kubernetes cannot filter the unauthorized type
// itself. A missing CRD (NotFound) contributes no models.
func (r *GuardrailsRepository) GetServingModels(
	client k8s.KubernetesClientInterface,
	ctx context.Context,
	namespace string,
	canListInferenceServices bool,
	canListLLMInferenceServices bool,
) ([]models.ServingModel, error) {
	result := make([]models.ServingModel, 0)

	var inferenceServices []unstructured.Unstructured
	if canListInferenceServices {
		var err error
		inferenceServices, err = client.ListInferenceServices(ctx, namespace)
		if err != nil {
			if !apierrors.IsNotFound(err) {
				return nil, fmt.Errorf("error fetching InferenceServices: %w", err)
			}
			inferenceServices = nil
		}
	}
	for i := range inferenceServices {
		if model, ok := newServingModelFromInferenceService(&inferenceServices[i]); ok {
			result = append(result, model)
		}
	}

	var llmInferenceServices []unstructured.Unstructured
	if canListLLMInferenceServices {
		var err error
		llmInferenceServices, err = client.ListLLMInferenceServices(ctx, namespace)
		if err != nil {
			if !apierrors.IsNotFound(err) {
				return nil, fmt.Errorf("error fetching LLMInferenceServices: %w", err)
			}
			llmInferenceServices = nil
		}
	}
	for i := range llmInferenceServices {
		if model, ok := newServingModelFromLLMInferenceService(&llmInferenceServices[i]); ok {
			result = append(result, model)
		}
	}

	sort.Slice(result, func(i, j int) bool {
		return result[i].Name < result[j].Name
	})
	return result, nil
}

// newServingModelFromInferenceService builds a ServingModel from a KServe
// InferenceService. The served model name is the resource name.
func newServingModelFromInferenceService(item *unstructured.Unstructured) (models.ServingModel, bool) {
	model := models.ServingModel{
		Name:         item.GetName(),
		ResourceName: item.GetName(),
		Kind:         "InferenceService",
		Namespace:    item.GetNamespace(),
		Ready:        hasReadyCondition(item),
	}
	endpoint, ok := servingEndpoint(item)
	model.Endpoint = endpoint
	// A model without a resolvable in-cluster endpoint cannot be wired.
	return model, ok
}

// newServingModelFromLLMInferenceService builds a ServingModel from a KServe
// LLMInferenceService. The served model name is spec.model.name when set,
// matching the name the model server accepts in requests.
func newServingModelFromLLMInferenceService(item *unstructured.Unstructured) (models.ServingModel, bool) {
	modelName, _, _ := unstructured.NestedString(item.Object, "spec", "model", "name")
	modelName = strings.TrimSpace(modelName)
	if modelName == "" {
		modelName = item.GetName()
	}
	model := models.ServingModel{
		Name:         modelName,
		ResourceName: item.GetName(),
		Kind:         "LLMInferenceService",
		Namespace:    item.GetNamespace(),
		Ready:        hasReadyCondition(item),
	}
	endpoint, ok := servingEndpoint(item)
	model.Endpoint = endpoint
	return model, ok
}

// servingEndpoint derives the in-cluster OpenAI-compatible base URL for a
// serving resource:
//   - the internal address (status.address.url), never the external route URL,
//   - https only when the resource terminates TLS itself (the enable-auth
//     annotation), http otherwise,
//   - a /v1 suffix, which OpenAI-compatible servers serve chat completions under.
//
// Note: unlike the model-serving stack's fuller derivation, headless
// predictor services are not special-cased here. A portless address keeps
// its scheme default: 443 for https (usable — an authenticated predictor
// serves TLS there), 80 for http (unusable — plain-http predictors serve on
// 8080/8000, and the headless-service address cannot say which). Portless
// http addresses fall back to manual entry.
func servingEndpoint(item *unstructured.Unstructured) (string, bool) {
	address, found, _ := unstructured.NestedString(item.Object, "status", "address", "url")
	if !found || strings.TrimSpace(address) == "" {
		// Some LLMInferenceServices publish their internal endpoint only
		// through status.addresses — consult it as a fallback and use an
		// in-cluster service URL, never an external route (matching the
		// gen-ai BFF's lookup).
		address = internalAddressFromList(item)
		if address == "" {
			return "", false
		}
	}

	parsed, err := url.Parse(address)
	if err != nil || parsed.Host == "" {
		return "", false
	}
	if item.GetAnnotations()[constants.EnableAuthAnnotation] != "true" {
		// The predictor does not terminate TLS; force plain http.
		parsed.Scheme = "http"
	}
	if parsed.Port() == "" {
		// A portless URL uses the scheme's default port. For https that
		// is 443 — the TLS port an authenticated predictor serves — so
		// the endpoint is usable. For http it is 80, which plain-http
		// predictors (serving on 8080/8000) do not: those are the
		// headless-service addresses, unusable without resolving the
		// serving port — fall back to manual entry.
		if parsed.Scheme != "https" {
			return "", false
		}
	}

	return ensureV1Suffix(parsed.String()), true
}

// internalAddressFromList returns the first in-cluster service URL from
// status.addresses, or an empty string when none is present.
func internalAddressFromList(item *unstructured.Unstructured) string {
	addresses, found, _ := unstructured.NestedSlice(item.Object, "status", "addresses")
	if !found {
		return ""
	}
	for _, raw := range addresses {
		entry, ok := raw.(map[string]interface{})
		if !ok {
			continue
		}
		addressURL, _ := entry["url"].(string)
		// Match the parsed hostname suffix, not a substring anywhere in
		// the URL (a path or query could otherwise match).
		parsed, err := url.Parse(addressURL)
		if err != nil {
			continue
		}
		hostname := parsed.Hostname()
		if !strings.HasSuffix(hostname, ".svc") && !strings.HasSuffix(hostname, ".svc.cluster.local") {
			continue
		}
		// Check eligibility before returning: an unusable portless
		// plain-HTTP address must not prevent selecting a later usable
		// candidate (for example one carrying an explicit port).
		if parsed.Port() == "" && parsed.Scheme != "https" {
			continue
		}
		return addressURL
	}
	return ""
}

// ensureV1Suffix returns the URL with a /v1 path suffix, stripping trailing
// slashes first to avoid double slashes. The suffix goes on the path —
// appending to the serialized string would land after a query or fragment.
func ensureV1Suffix(endpoint string) string {
	parsed, err := url.Parse(endpoint)
	if err != nil || parsed.Host == "" {
		// Not parseable as a URL; fall back to plain string handling.
		endpoint = strings.TrimRight(endpoint, "/")
		if strings.HasSuffix(endpoint, "/v1") {
			return endpoint
		}
		return endpoint + "/v1"
	}
	parsed.Path = strings.TrimRight(parsed.Path, "/")
	if !strings.HasSuffix(parsed.Path, "/v1") {
		parsed.Path += "/v1"
	}
	return parsed.String()
}

// hasReadyCondition reports whether the resource reports a Ready condition
// with status True.
func hasReadyCondition(item *unstructured.Unstructured) bool {
	conditions, found, err := unstructured.NestedSlice(item.Object, "status", "conditions")
	if !found || err != nil {
		return false
	}
	for _, raw := range conditions {
		condition, ok := raw.(map[string]interface{})
		if !ok {
			continue
		}
		if stringValue(condition["type"]) == "Ready" && stringValue(condition["status"]) == "True" {
			return true
		}
	}
	return false
}
