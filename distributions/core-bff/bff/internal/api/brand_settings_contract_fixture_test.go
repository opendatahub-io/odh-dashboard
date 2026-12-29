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
	k8serrors "k8s.io/apimachinery/pkg/api/errors"
	"k8s.io/apimachinery/pkg/runtime/schema"
)

// TestBrandSettingsContractFixtureServer serves the branding settings API with stores the mock
// core-bff of the contract run cannot have, each under its own path prefix: at the root, no brand
// ConfigMap; under /failing, a store whose reads fail; under /xks, the dashboard's brand on xKS; under
// /store, a brand that saves and resets write to; under /store-portal, the portal's core-bff
// reading that same brand; under /missing, no brand ConfigMap until a save
// creates one; under /denied, no brand ConfigMap and a caller whose access review denies update on
// it; under /forbidden, a brand whose updates the API server refuses. Admin checks run against
// envtest, as in the unit tests.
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
	store := storedSource(brandCM("7"))
	mux.Handle("/store/", http.StripPrefix("/store", newSettingsApp(t, store, brandCM("7")).Routes()))
	mux.Handle("/store-portal/", http.StripPrefix("/store-portal",
		newBrandApp(t, branding.UIPortal, store, brandCM("7"), onOpenShiftWithTokens).Routes()))
	mux.Handle("/missing/", http.StripPrefix("/missing", newSettingsApp(t, &memoryBrandSource{}, nil).Routes()))
	denied := &memoryBrandSource{}
	denied.setReview(true, nil)
	mux.Handle("/denied/", http.StripPrefix("/denied", newSettingsApp(t, denied, nil).Routes()))
	forbidden := storedSource(brandCM("7"))
	forbidden.setUpdateErr(k8serrors.NewForbidden(schema.GroupResource{Resource: "configmaps"}, branding.ConfigMapName, errors.New("CANARY")))
	mux.Handle("/forbidden/", http.StripPrefix("/forbidden", newSettingsApp(t, forbidden, brandCM("7")).Routes()))
	server := httptest.NewServer(mux)
	t.Cleanup(server.Close)
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	fmt.Println(server.URL)
	<-ctx.Done()
}
