//go:build contract

package api

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"os/signal"
	"syscall"
	"testing"

	"github.com/opendatahub-io/odh-dashboard/distributions/core-bff/bff/internal/branding"
	"github.com/opendatahub-io/odh-dashboard/distributions/core-bff/bff/internal/config"
)

// TestBrandSettingsContractFixtureServer serves the branding settings API with stores the mock
// core-bff of the contract run cannot have, each under its own path prefix: at the root, no brand
// ConfigMap; under /failing, a store whose reads fail; under /xks, the dashboard's brand on xKS. Admin
// checks run against envtest, as in the unit tests.
func TestBrandSettingsContractFixtureServer(t *testing.T) {
	if os.Getenv("CONTRACT_FIXTURE_SERVER") != "true" {
		t.Skip("managed by the central contract runner")
	}
	failing := &memoryBrandSource{}
	failing.setErr(errors.New("CANARY"))
	onXKS := func(a *App) { a.config.PlatformType = config.PlatformXKS }

	mux := http.NewServeMux()
	mux.Handle("/", newSettingsApp(t, &memoryBrandSource{}, nil).Routes())
	mux.Handle("/failing/", http.StripPrefix("/failing", newSettingsApp(t, failing, nil).Routes()))
	mux.Handle("/xks/", http.StripPrefix("/xks",
		newBrandApp(t, branding.UIDashboard, &memoryBrandSource{}, nil, onOpenShiftWithTokens, onXKS).Routes()))
	server := httptest.NewServer(mux)
	t.Cleanup(server.Close)
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	fmt.Println(server.URL)
	<-ctx.Done()
}
