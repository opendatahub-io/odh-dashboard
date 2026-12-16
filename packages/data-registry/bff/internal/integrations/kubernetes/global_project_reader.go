package kubernetes

import (
	"context"
	"fmt"
	"log/slog"
	"time"

	helper "github.com/opendatahub-io/data-registry/bff/internal/helpers"
	corev1 "k8s.io/api/core/v1"
	metav1 "k8s.io/apimachinery/pkg/apis/meta/v1"
	"k8s.io/client-go/kubernetes"
	"k8s.io/client-go/rest"
)

const (
	GlobalProjectSelectionConfigMapName = "data-registry-global-project-selection"
	GlobalProjectSelectionDataKey       = "selection.json"
)

// GlobalProjectSelectionReader exposes the saved global-project setting to authenticated
// consumers that do not have direct access to the admin-only ConfigMap.
type GlobalProjectSelectionReader interface {
	GetSelectionConfigMap(ctx context.Context, namespace string) (*corev1.ConfigMap, error)
}

// GlobalProjectSelectionReaderClient uses the module service account only to read the selection
// ConfigMap. Settings reads and writes from the admin UI use the caller's token.
type GlobalProjectSelectionReaderClient struct {
	client kubernetes.Interface
}

func NewGlobalProjectSelectionReader(devMode bool, logger *slog.Logger) (*GlobalProjectSelectionReaderClient, error) {
	cfg, err := rest.InClusterConfig()
	if err != nil {
		if !devMode {
			return nil, fmt.Errorf("in-cluster credentials are unavailable: %w", err)
		}
		// Local Dashboard development has no module service account. Use the configured kubeconfig
		// only in dev mode; deployed requests use the mounted service-account token.
		cfg, err = helper.GetKubeconfig()
		if err != nil {
			return nil, fmt.Errorf("failed to load local Kubernetes credentials: %w", err)
		}
	}
	client, err := kubernetes.NewForConfig(cfg)
	if err != nil {
		return nil, fmt.Errorf("failed to create global-project selection reader: %w", err)
	}
	if logger != nil {
		logger.Debug("Initialized global-project selection reader")
	}
	return &GlobalProjectSelectionReaderClient{client: client}, nil
}

func NewGlobalProjectSelectionReaderWithClient(client kubernetes.Interface) *GlobalProjectSelectionReaderClient {
	return &GlobalProjectSelectionReaderClient{client: client}
}

func (c *GlobalProjectSelectionReaderClient) GetSelectionConfigMap(ctx context.Context, namespace string) (*corev1.ConfigMap, error) {
	if c == nil || c.client == nil {
		return nil, fmt.Errorf("global-project selection reader is unavailable")
	}
	ctx, cancel := context.WithTimeout(ctx, 10*time.Second)
	defer cancel()
	return c.client.CoreV1().ConfigMaps(namespace).Get(ctx, GlobalProjectSelectionConfigMapName, metav1.GetOptions{})
}
