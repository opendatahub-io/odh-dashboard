package kubernetes

import (
	"math"
	"testing"

	"github.com/opendatahub-io/data-connect-hub/bff/internal/config"
	"k8s.io/client-go/rest"
)

func TestApplyClientRateLimitsUsesBFFDefaultsWhenUnset(t *testing.T) {
	cfg := &rest.Config{}
	applyClientRateLimits(cfg, 0, 0)
	if cfg.QPS != config.DefaultClientQPS || cfg.Burst != config.DefaultClientBurst {
		t.Fatalf("expected defaults %v/%d, got %v/%d", config.DefaultClientQPS, config.DefaultClientBurst, cfg.QPS, cfg.Burst)
	}
}

func TestApplyClientRateLimitsUsesProvidedLimits(t *testing.T) {
	cfg := &rest.Config{}
	applyClientRateLimits(cfg, 12, 34)
	if cfg.QPS != 12 || cfg.Burst != 34 {
		t.Fatalf("expected 12/34, got %v/%d", cfg.QPS, cfg.Burst)
	}
}

func TestApplyClientRateLimitsFallsBackForNonfiniteQPS(t *testing.T) {
	cases := map[string]float32{
		"NaN":               float32(math.NaN()),
		"positive infinity": float32(math.Inf(1)),
		"negative infinity": float32(math.Inf(-1)),
	}
	for name, qps := range cases {
		t.Run(name, func(t *testing.T) {
			cfg := &rest.Config{}
			applyClientRateLimits(cfg, qps, 7)
			if cfg.QPS != config.DefaultClientQPS {
				t.Fatalf("expected default QPS %v, got %v", config.DefaultClientQPS, cfg.QPS)
			}
			if cfg.Burst != 7 {
				t.Fatalf("expected the provided burst to be preserved, got %d", cfg.Burst)
			}
		})
	}
}
