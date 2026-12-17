package kubernetes

import (
	"math"

	"github.com/opendatahub-io/data-connect-hub/bff/internal/config"
	"k8s.io/client-go/rest"
)

// normalizedClientRateLimits falls back to the BFF defaults when callers leave the limits unset,
// and rejects nonfinite QPS values that would otherwise silently disable client-go throttling.
// client-go defaults (5 QPS / 10 burst) are too low for batched authorization reviews.
func normalizedClientRateLimits(qps float32, burst int) (float32, int) {
	// NaN compares false against every bound, and infinity passes a simple `<= 0` check, so treat
	// both as unset. client-go only builds a rate limiter when QPS > 0, so a nonfinite value would
	// leave throttling disabled instead of falling back to the default.
	if limit := float64(qps); math.IsNaN(limit) || math.IsInf(limit, 0) || limit <= 0 {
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
