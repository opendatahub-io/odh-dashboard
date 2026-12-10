package fake

import (
	"context"

	maas "github.com/opendatahub-io/autorag-library/bff/internal/integrations/maas"
)

// GatewayHostResolver returns a deterministic installation origin for fully mocked
// AutoRAG development flows. It mirrors the production resolver boundary without
// requiring a MaaS BFF or Kubernetes service-discovery endpoint.
type GatewayHostResolver struct {
	Origin maas.MaaSOrigin
}

func (r *GatewayHostResolver) Resolve(context.Context) (maas.MaaSOrigin, error) {
	return r.Origin, nil
}

var _ maas.GatewayHostResolver = (*GatewayHostResolver)(nil)
