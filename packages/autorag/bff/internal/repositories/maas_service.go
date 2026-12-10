package repositories

import (
	"context"
	"log/slog"
	"sync"
	"time"

	maas "github.com/opendatahub-io/autorag-library/bff/internal/integrations/maas"
	"github.com/opendatahub-io/autorag-library/bff/internal/models"
	kubernetes "github.com/opendatahub-io/odh-dashboard/packages/autox-core/services/kubernetes"
)

// SubscriptionSecretRotation describes the generated Secret selected for a
// subscription-backed pipeline run. Credentials are scoped to the authenticated
// principal, namespace, and subscription and are retained until expiry rather
// than revoked during normal pipeline cleanup.
type SubscriptionSecretRotation struct {
	Namespace        string
	SecretName       string
	SubscriptionName string
	Principal        string
	KeyID            string
	Reused           bool
}

type MaaSConnectionService interface {
	PrepareSubscriptionSecret(context.Context, string, string) (*SubscriptionSecretRotation, error)
	PrepareSecretForRetry(context.Context, string, string) error
	ValidateManualSecret(context.Context, string, string) error
}

type rotationLock struct {
	semaphore chan struct{}
	refs      int
}

// SubscriptionMaaSService owns generated Secret preparation. Normal cleanup
// deliberately does not revoke keys before their natural expiration; this
// avoids invalidating credentials still used by overlapping pipeline runs.
type SubscriptionMaaSService struct {
	maasBFFClient     maas.MaaSBFFClientInterface
	k8sService        kubernetes.Service
	logger            *slog.Logger
	gatewayResolver   maas.GatewayHostResolver
	listSubscriptions func(context.Context, string) ([]models.MaaSSubscription, error)
	rotationMu        sync.Mutex
	rotationLocks     map[string]*rotationLock
	keySearchSlots    chan struct{}
}

const (
	// Key metadata reconciliation is intentionally bounded: the user-requested
	// hardening prevents a malformed or unexpectedly large MaaS catalog from
	// turning one run preparation into unbounded upstream work.
	maasKeyExpiration        = "24h"
	maasKeyRunway            = 12 * time.Hour
	maasKeySearchPageSize    = 100
	maxMaaSKeySearchPages    = 10 // 1,000 records maximum per reconciliation.
	maasKeySearchTimeout     = 15 * time.Second
	maxConcurrentKeySearches = 4
	maasPrincipalAnnotation  = "autorag.opendatahub.io/maas-principal"
	maasExpiresAtAnnotation  = "autorag.opendatahub.io/maas-expires-at"
)
