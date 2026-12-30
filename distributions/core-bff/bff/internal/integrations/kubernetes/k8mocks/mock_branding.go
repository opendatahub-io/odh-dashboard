package k8mocks

import (
	"context"
	"encoding/base64"
	"fmt"

	"github.com/opendatahub-io/odh-dashboard/distributions/core-bff/bff/internal/branding"
	corev1 "k8s.io/api/core/v1"
	metav1 "k8s.io/apimachinery/pkg/apis/meta/v1"
	k8sclient "k8s.io/client-go/kubernetes"
)

// mockBrandPNG is a 1x1 PNG image.
const mockBrandPNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII="

// createBrandTestData stores a brand in the dashboard namespace, so a mock core-bff started with
// --branding-ui serves it. It has no product name, which is valid: the portal shows the portal
// name, and the dashboard keeps its own.
func createBrandTestData(ctx context.Context, k8sClient k8sclient.Interface) error {
	png, err := base64.StdEncoding.DecodeString(mockBrandPNG)
	if err != nil {
		return fmt.Errorf("failed to decode the brand test image: %w", err)
	}
	ns := "opendatahub"
	_, err = k8sClient.CoreV1().ConfigMaps(ns).Create(ctx, &corev1.ConfigMap{
		ObjectMeta: metav1.ObjectMeta{Name: branding.ConfigMapName, Namespace: ns},
		Data: map[string]string{
			branding.KeyPortalName: "Acme Model Portal",
			branding.KeyAboutText:  "Acme AI Cloud is the AI platform for Acme.",
		},
		BinaryData: map[string][]byte{"logo-light.png": png, "favicon.png": png},
	}, metav1.CreateOptions{})
	if err != nil {
		return fmt.Errorf("failed to create brand config map: %w", err)
	}
	return nil
}
