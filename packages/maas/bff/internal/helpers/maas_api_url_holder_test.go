package helper

import (
	"context"
	"crypto/x509"
	"errors"
	"io"
	"log/slog"
	"sync/atomic"
	"testing"
	"time"

	"github.com/opendatahub-io/maas-library/bff/internal/config"
)

func TestMaasApiURLHolder(t *testing.T) {
	h := NewMaasApiURLHolder("")
	if h.Ready() {
		t.Fatal("expected empty holder not ready")
	}
	if _, ok := h.URL(); ok {
		t.Fatal("expected empty holder URL ok=false")
	}

	h.Set("https://maas.example.com/maas-api")
	if !h.Ready() {
		t.Fatal("expected holder ready after Set")
	}
	got, ok := h.URL()
	if !ok || got != "https://maas.example.com/maas-api" {
		t.Fatalf("URL() = (%q, %v), want ready URL", got, ok)
	}
}

func TestMaasApiDiscoveryLoop_SetsURLOnSuccess(t *testing.T) {
	logger := slog.New(slog.NewTextHandler(io.Discard, nil))
	holder := NewMaasApiURLHolder("")
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()

	var attempts atomic.Int32
	discover := func(context.Context, config.EnvConfig, *slog.Logger, *x509.CertPool) (MaasApiDiscoveryResult, error) {
		if attempts.Add(1) < 2 {
			return MaasApiDiscoveryResult{}, errors.New("not ready yet")
		}
		return MaasApiDiscoveryResult{
			MaasApiURL:         "https://maas.example.com/maas-api",
			TenantDiscoveryURL: "https://maas-api.example.svc.cluster.local:8443",
		}, nil
	}

	wired := make(chan MaasApiDiscoveryResult, 1)
	onReady := func(result MaasApiDiscoveryResult) error {
		holder.Set(result.MaasApiURL) // mirrors App.wireMaasApiURL
		wired <- result
		return nil
	}

	go runMaasApiDiscoveryLoop(
		ctx,
		config.EnvConfig{},
		logger,
		nil,
		holder,
		onReady,
		nil,
		discover,
		10*time.Millisecond,
		50*time.Millisecond,
	)

	select {
	case result := <-wired:
		if result.MaasApiURL != "https://maas.example.com/maas-api" {
			t.Fatalf("onReady URL = %q", result.MaasApiURL)
		}
		if result.TenantDiscoveryURL != "https://maas-api.example.svc.cluster.local:8443" {
			t.Fatalf("onReady tenant discovery URL = %q", result.TenantDiscoveryURL)
		}
	case <-time.After(2 * time.Second):
		t.Fatal("timed out waiting for discovery success")
	}

	deadline := time.Now().Add(time.Second)
	for !holder.Ready() {
		if time.Now().After(deadline) {
			t.Fatal("holder not ready after discovery")
		}
		time.Sleep(10 * time.Millisecond)
	}
}

func TestMaasApiDiscoveryLoop_StopsOnCancel(t *testing.T) {
	logger := slog.New(slog.NewTextHandler(io.Discard, nil))
	holder := NewMaasApiURLHolder("")
	ctx, cancel := context.WithCancel(context.Background())

	var attempts atomic.Int32
	discover := func(context.Context, config.EnvConfig, *slog.Logger, *x509.CertPool) (MaasApiDiscoveryResult, error) {
		attempts.Add(1)
		return MaasApiDiscoveryResult{}, errors.New("always fail")
	}

	done := make(chan struct{})
	go func() {
		runMaasApiDiscoveryLoop(
			ctx,
			config.EnvConfig{},
			logger,
			nil,
			holder,
			nil,
			nil,
			discover,
			10*time.Millisecond,
			20*time.Millisecond,
		)
		close(done)
	}()

	time.Sleep(50 * time.Millisecond)
	cancel()

	select {
	case <-done:
	case <-time.After(time.Second):
		t.Fatal("loop did not stop after cancel")
	}

	if holder.Ready() {
		t.Fatal("holder should remain empty")
	}
	if attempts.Load() == 0 {
		t.Fatal("expected at least one discovery attempt")
	}
}

func TestMaasApiDiscoveryLoop_WiresTenantDiscoveryOnPartialFailure(t *testing.T) {
	logger := slog.New(slog.NewTextHandler(io.Discard, nil))
	holder := NewMaasApiURLHolder("")
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()

	tenantURL := "https://maas-api.example.svc.cluster.local:8443"
	externalURL := "https://maas.example.com/maas-api"
	var attempts atomic.Int32
	discover := func(context.Context, config.EnvConfig, *slog.Logger, *x509.CertPool) (MaasApiDiscoveryResult, error) {
		attempt := attempts.Add(1)
		if attempt == 1 {
			return MaasApiDiscoveryResult{TenantDiscoveryURL: tenantURL}, errors.New("external URL unavailable")
		}
		return MaasApiDiscoveryResult{
			MaasApiURL:         externalURL,
			TenantDiscoveryURL: tenantURL,
		}, nil
	}

	tenantWired := make(chan string, 2)
	externalWired := make(chan struct{}, 1)
	onTenantDiscoveryReady := func(tenantDiscoveryURL string) error {
		tenantWired <- tenantDiscoveryURL
		return nil
	}
	onReady := func(result MaasApiDiscoveryResult) error {
		holder.Set(result.MaasApiURL)
		externalWired <- struct{}{}
		return nil
	}

	go runMaasApiDiscoveryLoop(
		ctx,
		config.EnvConfig{},
		logger,
		nil,
		holder,
		onReady,
		onTenantDiscoveryReady,
		discover,
		10*time.Millisecond,
		50*time.Millisecond,
	)

	select {
	case got := <-tenantWired:
		if got != tenantURL {
			t.Fatalf("tenant discovery URL = %q, want %q", got, tenantURL)
		}
	case <-time.After(2 * time.Second):
		t.Fatal("timed out waiting for partial tenant discovery wiring")
	}

	select {
	case <-externalWired:
	case <-time.After(2 * time.Second):
		t.Fatal("timed out waiting for external MaaS API discovery")
	}
	if attempts.Load() < 2 {
		t.Fatal("expected discovery to retry after partial failure")
	}
}

func TestNextDiscoveryBackoff(t *testing.T) {
	if got := nextDiscoveryBackoff(5*time.Second, maasDiscoveryMaxBackoff); got != 10*time.Second {
		t.Fatalf("got %v, want 10s", got)
	}
	if got := nextDiscoveryBackoff(20*time.Second, maasDiscoveryMaxBackoff); got != maasDiscoveryMaxBackoff {
		t.Fatalf("got %v, want max %v", got, maasDiscoveryMaxBackoff)
	}
}
