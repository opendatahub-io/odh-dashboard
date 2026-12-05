package repositories

import (
	"context"
	"log/slog"
	"sync"
	"time"

	maas "github.com/opendatahub-io/autorag-library/bff/internal/integrations/maas"
	"github.com/opendatahub-io/autorag-library/bff/internal/models"
	kubernetes "github.com/opendatahub-io/odh-dashboard/packages/autox-core/services/kubernetes"
	v1 "k8s.io/api/core/v1"
)

// SubscriptionSecretRotation is the request-scoped handoff between
// preparation and pipeline creation. The lifecycle service keeps the Lease
// until finalize or rollback completes.
type SubscriptionSecretRotation struct {
	Namespace           string
	SecretName          string
	SubscriptionName    string
	NewKeyID            string
	PreviousKeyID       string
	PreviousSecret      *v1.Secret
	SnapshotName        string
	CreatedSecret       bool
	lifecycleJournalUID string
	leaseHealthy        func() bool
	leaseHolder         string
	unlock              func()
}

type maasLifecycleRecord struct {
	Namespace        string `json:"namespace"`
	SubscriptionName string `json:"subscription"`
	SecretName       string `json:"secretName"`
	NewKeyID         string `json:"newKeyId"`
	PreviousKeyID    string `json:"previousKeyId,omitempty"`
	SnapshotName     string `json:"snapshotName,omitempty"`
	State            string `json:"state"`
}

type maasLifecycleJournal struct {
	Records []maasLifecycleRecord `json:"records"`
}

const (
	maasLifecycleStatePendingRevocation = "pending-revocation"
	maasLifecycleStateRollback          = "rollback"
	maasLifecycleStateSnapshotCleanup   = "snapshot-cleanup"
	maasLifecycleConfigMapName          = "autorag-maas-lifecycle"
	maasLifecycleConfigMapDataKey       = "journal"
	maxLifecycleJournalBytes            = 900 * 1024
	lifecycleJournalReserveBytes        = 2048
	maasLeaseDuration                   = 2 * time.Minute
)

type MaaSConnectionService interface {
	PrepareSubscriptionSecret(context.Context, string, string) (*SubscriptionSecretRotation, error)
	FinalizeSubscriptionSecret(context.Context, *SubscriptionSecretRotation)
	RollbackSubscriptionSecret(context.Context, *SubscriptionSecretRotation)
}

type rotationLock struct {
	semaphore chan struct{}
	refs      int
}

// SubscriptionMaaSService owns generated-Secret lifecycle orchestration.
// MaaSRepository remains the data-access boundary for model and subscription
// discovery; this service owns rotation, rollback, cleanup, and coordination.
type SubscriptionMaaSService struct {
	maasBFFClient     maas.MaaSBFFClientInterface
	k8sService        kubernetes.Service
	logger            *slog.Logger
	gatewayResolver   maas.GatewayHostResolver
	listSubscriptions func(context.Context, string) ([]models.MaaSSubscription, error)
	rotationMu        sync.Mutex
	rotationLocks     map[string]*rotationLock
	holderIdentity    string
}
