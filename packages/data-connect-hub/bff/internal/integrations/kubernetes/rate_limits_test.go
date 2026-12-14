package kubernetes

import (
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
