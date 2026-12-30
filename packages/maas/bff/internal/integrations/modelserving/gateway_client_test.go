package modelserving

import (
	"bytes"
	"context"
	"encoding/json"
	"io"
	"net/http"
	"strings"
	"testing"

	"github.com/opendatahub-io/maas-library/bff/internal/models"
)

type roundTripperFunc func(*http.Request) (*http.Response, error)

func (f roundTripperFunc) RoundTrip(request *http.Request) (*http.Response, error) {
	return f(request)
}

func newTestGatewayClient(roundTripper roundTripperFunc) *HTTPGatewayClient {
	return &HTTPGatewayClient{
		baseURL: "https://model-serving-api.example.test",
		client:  &http.Client{Transport: roundTripper},
	}
}

func TestNewHTTPGatewayClientValidatesURLAndDisablesRedirects(t *testing.T) {
	for _, baseURL := range []string{"http://model-serving-api.example.test", "ftp://model-serving-api.example.test"} {
		if _, err := NewHTTPGatewayClient(baseURL, nil, false, false); err == nil {
			t.Errorf("NewHTTPGatewayClient(%q) succeeded, want URL validation error", baseURL)
		}
	}
	if _, err := NewHTTPGatewayClient("http://127.0.0.1:8443", nil, true, false); err != nil {
		t.Fatalf("loopback HTTP URL rejected: %v", err)
	}
	if _, err := NewHTTPGatewayClient("http://127.0.0.1:8443", nil, false, false); err == nil {
		t.Fatal("production HTTP URL accepted, want validation error")
	}
	client, err := NewHTTPGatewayClient("https://model-serving-api.example.test", nil, false, false)
	if err != nil {
		t.Fatalf("valid HTTPS URL rejected: %v", err)
	}
	if client.client.CheckRedirect == nil {
		t.Fatal("expected redirects to be disabled")
	}
}

func TestHTTPGatewayClientListGatewaysForwardsIdentityAndNamespace(t *testing.T) {
	client := newTestGatewayClient(func(r *http.Request) (*http.Response, error) {
		if r.URL.Path != "/api/v1/gateways" || r.URL.Query().Get("namespace") != "project" {
			t.Errorf("request target = %s, want gateway path with project namespace", r.URL.String())
		}
		if got := r.Header.Get("Authorization"); got != "Bearer caller-token" {
			t.Errorf("authorization = %q", got)
		}
		if got := r.Header.Get("kubeflow-userid"); got != "user@example.com" {
			t.Errorf("user id = %q", got)
		}
		if got := r.Header.Get("kubeflow-groups"); got != "group-a,group-b" {
			t.Errorf("groups = %q", got)
		}
		if got := r.Header.Get("X-Untrusted-Header"); got != "" {
			t.Errorf("untrusted header was forwarded: %q", got)
		}
		body, _ := json.Marshal(models.GatewaysResponse{Gateways: []models.GatewayRef{{
			Name: "gateway", Namespace: "project", Listener: "https", Status: "Ready",
		}}})
		return &http.Response{
			StatusCode:    http.StatusOK,
			Body:          io.NopCloser(bytes.NewReader(body)),
			Header:        http.Header{"Content-Type": {"application/json"}},
			ContentLength: int64(len(body)),
		}, nil
	})

	headers := make(http.Header)
	headers.Set("Authorization", "Bearer caller-token")
	headers.Set("kubeflow-userid", "user@example.com")
	headers.Set("kubeflow-groups", "group-a,group-b")
	headers.Set("X-Untrusted-Header", "must-not-forward")
	gateways, err := client.ListGateways(context.Background(), "project", headers)
	if err != nil {
		t.Fatalf("list gateways: %v", err)
	}
	if len(gateways) != 1 || gateways[0].Name != "gateway" {
		t.Fatalf("gateways = %#v", gateways)
	}
}

func TestHTTPGatewayClientReturnsUpstreamError(t *testing.T) {
	client := newTestGatewayClient(func(*http.Request) (*http.Response, error) {
		return &http.Response{StatusCode: http.StatusForbidden, Body: http.NoBody}, nil
	})
	_, err := client.ListGateways(context.Background(), "project", nil)
	if err == nil {
		t.Fatal("expected upstream error")
	}
	upstreamErr, ok := err.(*UpstreamError)
	if !ok || upstreamErr.StatusCode != http.StatusForbidden {
		t.Fatalf("error = %T %#v, want UpstreamError(403)", err, err)
	}
}

func TestHTTPGatewayClientRejectsMalformedResponse(t *testing.T) {
	client := newTestGatewayClient(func(*http.Request) (*http.Response, error) {
		return &http.Response{
			StatusCode: http.StatusOK,
			Body:       io.NopCloser(strings.NewReader(`{"gateways":`)),
		}, nil
	})
	_, err := client.ListGateways(context.Background(), "project", nil)
	if err == nil {
		t.Fatal("expected malformed response error")
	}
	if got := err.Error(); got != "decode gateway discovery response: unexpected end of JSON input" {
		t.Fatalf("error = %q", got)
	}
}

func TestHTTPGatewayClientValidatesGatewayResponse(t *testing.T) {
	tests := []struct {
		name string
		body string
	}{
		{name: "missing gateways", body: `{}`},
		{name: "null gateways", body: `{"gateways":null}`},
		{name: "missing gateway fields", body: `{"gateways":[{"name":"gateway"}]}`},
		{name: "invalid gateway status", body: `{"gateways":[{"name":"gateway","namespace":"project","listener":"https","status":"Invalid"}]}`},
	}

	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			client := newTestGatewayClient(func(*http.Request) (*http.Response, error) {
				return &http.Response{StatusCode: http.StatusOK, Body: io.NopCloser(strings.NewReader(test.body))}, nil
			})
			_, err := client.ListGateways(context.Background(), "project", nil)
			if err == nil {
				t.Fatal("expected invalid gateway response error")
			}
		})
	}
}

func TestHTTPGatewayClientAcceptsEmptyGatewayList(t *testing.T) {
	client := newTestGatewayClient(func(*http.Request) (*http.Response, error) {
		return &http.Response{
			StatusCode: http.StatusOK,
			Body:       io.NopCloser(strings.NewReader(`{"gateways":[]}`)),
		}, nil
	})

	gateways, err := client.ListGateways(context.Background(), "project", nil)
	if err != nil {
		t.Fatalf("empty gateway list failed: %v", err)
	}
	if gateways == nil || len(gateways) != 0 {
		t.Fatalf("gateways = %#v, want an empty non-nil list", gateways)
	}
}
