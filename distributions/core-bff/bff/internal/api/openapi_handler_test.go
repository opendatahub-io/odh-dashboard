package api

import (
	"context"
	"io"
	"log/slog"
	"testing"

	"github.com/stretchr/testify/require"
)

// The spec is embedded and parsed at startup, so a malformed edit must fail a
// test rather than a container.
func TestOpenAPISpecLoadsAndValidates(t *testing.T) {
	handler, err := NewOpenAPIHandler(slog.New(slog.NewTextHandler(io.Discard, nil)))
	require.NoError(t, err)
	require.NotNil(t, handler)

	// Loading only parses the document; Validate checks it against the
	// OpenAPI constraints (references, schema shapes, required fields).
	require.NoError(t, handler.spec.Validate(context.Background()))
}

// The Go NIM endpoints were removed (RHAI-140368); their paths and
// endpoint-specific schemas must not reappear in the published contract.
func TestOpenAPISpecOmitsRemovedNIMContract(t *testing.T) {
	handler, err := NewOpenAPIHandler(slog.New(slog.NewTextHandler(io.Discard, nil)))
	require.NoError(t, err)

	for _, path := range []string{
		"/api/integrations/nim",
		"/api/nim-serving/{nimResource}",
	} {
		require.Nil(t, handler.spec.Paths.Value(path), "OpenAPI spec should not document removed path %s", path)
	}

	for _, schema := range []string{
		"NIMIntegrationStatus",
		"NIMServingResourceResponse",
		"NIMDeleteResponse",
	} {
		require.NotContains(t, handler.spec.Components.Schemas, schema,
			"OpenAPI spec should not define removed schema %s", schema)
	}
}
