package api

import (
	"encoding/json"
	"os"
	"reflect"
	"slices"
	"strings"
	"testing"

	"sigs.k8s.io/yaml"
)

type tenantContractParameter struct {
	Ref  string `json:"$ref"`
	Name string `json:"name"`
	In   string `json:"in"`
}

type tenantContractOperation struct {
	OperationID string                            `json:"operationId"`
	Parameters  []tenantContractParameter         `json:"parameters"`
	Responses   map[string]tenantContractResponse `json:"responses"`
}

type tenantContractResponse struct {
	Ref string `json:"$ref"`
}

type tenantContractSpec struct {
	Paths      map[string]map[string]json.RawMessage `json:"paths"`
	Components struct {
		Responses map[string]any `json:"responses"`
	} `json:"components"`
}

func TestOpenAPITenantHeaderAndErrorContract(t *testing.T) {
	content, err := os.ReadFile("../../openapi.yaml")
	if err != nil {
		t.Fatalf("read openapi.yaml: %v", err)
	}
	var spec tenantContractSpec
	if err := yaml.Unmarshal(content, &spec); err != nil {
		t.Fatalf("unmarshal openapi.yaml: %v", err)
	}

	for _, responseName := range []string{"TenantHeaderInvalid", "TenantNotFoundOrForbidden", "TenantNoRouteHost", "TenantLookupUnavailable", "APIKeyTenantNotFoundOrForbidden"} {
		if _, ok := spec.Components.Responses[responseName]; !ok {
			t.Errorf("components.responses.%s is missing", responseName)
		}
	}

	expectedOperations := map[string]string{
		"getMaaSWhoAmI":          "/api/v1/whoami",
		"getUsageDashboards":     "/api/v1/usage-dashboards",
		"listModels":             "/api/v1/models",
		"getMaaSGatewayURL":      "/api/v1/gateway-url",
		"listSubscriptions":      "/api/v1/subscriptions",
		"getSubscription":        "/api/v1/subscriptions/{id}",
		"createApiKey":           "/api/v1/api-keys",
		"getApiKeyConfig":        "/api/v1/api-keys-config",
		"searchApiKeys":          "/api/v1/api-keys/search",
		"searchTenantApiKeys":    "/api/v1/api-keys/search/tenant",
		"bulkRevokeApiKeys":      "/api/v1/api-keys/bulk-revoke",
		"getApiKey":              "/api/v1/api-keys/{id}",
		"revokeApiKey":           "/api/v1/api-keys/{id}",
		"listAdminSubscriptions": "/api/v1/admin-subscriptions",
	}

	for operationID, path := range expectedOperations {
		operations, ok := spec.Paths[path]
		if !ok {
			t.Errorf("path %s is missing", path)
			continue
		}
		var operation tenantContractOperation
		found := false
		for method, candidate := range operations {
			if method == "parameters" {
				continue
			}
			var candidateOperation tenantContractOperation
			if err := json.Unmarshal(candidate, &candidateOperation); err != nil {
				t.Errorf("decode %s %s operation: %v", method, path, err)
				continue
			}
			if candidateOperation.OperationID == operationID {
				operation = candidateOperation
				found = true
				break
			}
		}
		if !found {
			t.Errorf("operation %s is missing from %s", operationID, path)
			continue
		}
		if !hasTenantHeaderParameter(operation.Parameters) {
			t.Errorf("operation %s does not document the X-MaaS-Tenant header", operationID)
		}
		expectedResponses := map[string]string{
			"400": "#/components/responses/TenantHeaderInvalid",
			"404": "#/components/responses/TenantNotFoundOrForbidden",
			"409": "#/components/responses/TenantNoRouteHost",
			"503": "#/components/responses/TenantLookupUnavailable",
		}
		if operationID == "getApiKey" || operationID == "revokeApiKey" {
			expectedResponses["404"] = "#/components/responses/APIKeyTenantNotFoundOrForbidden"
		}
		for status, expectedRef := range expectedResponses {
			response, ok := operation.Responses[status]
			if !ok {
				t.Errorf("operation %s is missing a %s response", operationID, status)
				continue
			}
			if response.Ref != expectedRef {
				t.Errorf("operation %s %s response ref = %q, want %q", operationID, status, response.Ref, expectedRef)
			}
		}
	}
}

func TestOpenAPIGovernanceTenantContract(t *testing.T) {
	content, err := os.ReadFile("../../openapi.yaml")
	if err != nil {
		t.Fatalf("read openapi.yaml: %v", err)
	}
	var spec tenantContractSpec
	if err := yaml.Unmarshal(content, &spec); err != nil {
		t.Fatalf("unmarshal openapi.yaml: %v", err)
	}

	for _, route := range governanceTestRoutes {
		t.Run(route.method+" "+route.spec, func(t *testing.T) {
			raw, ok := spec.Paths[route.spec][strings.ToLower(route.method)]
			if !ok {
				t.Fatal("operation is missing")
			}
			var operation tenantContractOperation
			if err := json.Unmarshal(raw, &operation); err != nil {
				t.Fatalf("decode operation: %v", err)
			}
			if !slices.ContainsFunc(operation.Parameters, func(parameter tenantContractParameter) bool {
				return parameter.Ref == "#/components/parameters/MaaSGovernanceTenant"
			}) {
				t.Error("operation does not document the X-MaaS-Tenant header")
			}
			for status, responseName := range map[string]string{
				"400": "GovernanceBadRequest",
				"403": "GovernanceForbidden",
				"404": "GovernanceNotFound",
				"503": "GovernanceTenantUnavailable",
			} {
				if _, ok := spec.Components.Responses[responseName]; !ok {
					t.Errorf("components.responses.%s is missing", responseName)
				}
				if got, want := operation.Responses[status].Ref, "#/components/responses/"+responseName; got != want {
					t.Errorf("%s response ref = %q, want %q", status, got, want)
				}
			}
		})
	}
}

// The details routes answer with an empty kind when the caller may not list the models. The requests
// that write a model reference must still name one of the two kinds.
func TestOpenAPIModelReferenceKindContract(t *testing.T) {
	content, err := os.ReadFile("../../openapi.yaml")
	if err != nil {
		t.Fatalf("read openapi.yaml: %v", err)
	}
	var spec map[string]any
	if err := yaml.Unmarshal(content, &spec); err != nil {
		t.Fatalf("unmarshal openapi.yaml: %v", err)
	}

	modelKinds := []any{"LLMInferenceService", "ExternalModel"}
	response := []string{"get", "responses", "200", "content", "application/json", "schema",
		"properties", "modelRefs", "items", "properties", "modelRef", "properties", "kind", "enum"}
	request := []string{"requestBody", "content", "application/json", "schema", "properties", "modelRef", "properties", "kind", "enum"}
	for _, test := range []struct {
		name string
		path []string
		want []any
	}{
		{"subscription details", append([]string{"paths", "/api/v1/subscription-info/{name}"}, response...), append(slices.Clone(modelKinds), "")},
		{"policy details", append([]string{"paths", "/api/v1/view-policy/{name}"}, response...), append(slices.Clone(modelKinds), "")},
		{"create a model", append([]string{"paths", "/api/v1/maasmodel", "post"}, request...), modelKinds},
		{"update a model", append([]string{"paths", "/api/v1/maasmodel/{namespace}/{name}", "put"}, request...), modelKinds},
	} {
		t.Run(test.name, func(t *testing.T) {
			if got := openAPIValue(t, spec, test.path...); !reflect.DeepEqual(got, test.want) {
				t.Errorf("kind enum = %q, want %q", got, test.want)
			}
		})
	}
}

// openAPIValue returns the value at the path and follows each $ref on the way.
func openAPIValue(t *testing.T, spec map[string]any, path ...string) any {
	t.Helper()
	var value any = spec
	for i, key := range path {
		object, ok := value.(map[string]any)
		if !ok {
			t.Fatalf("%s is not an object", strings.Join(path[:i], " > "))
		}
		if value, ok = object[key]; !ok {
			t.Fatalf("%s is missing", strings.Join(path[:i+1], " > "))
		}
		if next, ok := value.(map[string]any); ok {
			if ref, ok := next["$ref"].(string); ok {
				value = openAPIValue(t, spec, strings.Split(strings.TrimPrefix(ref, "#/"), "/")...)
			}
		}
	}
	return value
}

func hasTenantHeaderParameter(parameters []tenantContractParameter) bool {
	for _, parameter := range parameters {
		if parameter.Ref == "#/components/parameters/MaaSTenant" {
			return true
		}
		if strings.EqualFold(parameter.Name, "X-MaaS-Tenant") && strings.EqualFold(parameter.In, "header") {
			return true
		}
	}
	return false
}
