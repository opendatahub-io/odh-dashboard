package kubernetes

import (
	"github.com/opendatahub-io/data-connect-hub/bff/internal/config"
	"k8s.io/client-go/rest"
)

// normalizedClientRateLimits falls back to the BFF defaults when callers leave the limits unset.
// client-go defaults (5 QPS / 10 burst) are too low for batched authorization reviews.
func normalizedClientRateLimits(qps float32, burst int) (float32, int) {
	if qps <= 0 {
		qps = config.DefaultClientQPS
	}
	if burst <= 0 {
		burst = config.DefaultClientBurst
	}
	return qps, burst
}

func applyClientRateLimits(cfg *rest.Config, qps float32, burst int) {
	cfg.QPS, cfg.Burst = normalizedClientRateLimits(qps, burst)
}
