package controller

import (
	"context"
	"errors"
	"testing"

	routev1 "github.com/openshift/api/route/v1"
	"github.com/stretchr/testify/assert"
	"k8s.io/apimachinery/pkg/runtime"
	"sigs.k8s.io/controller-runtime/pkg/client"
	"sigs.k8s.io/controller-runtime/pkg/client/fake"

	"github.com/opendatahub-io/odh-platform-utilities/api/common"
	"github.com/opendatahub-io/odh-platform-utilities/pkg/cluster"
	"github.com/opendatahub-io/odh-platform-utilities/pkg/controller/conditions"

	v1alpha1 "github.com/opendatahub-io/odh-dashboard/dashboard-operator/api/v1alpha1"
)

const urlTestNamespace = "url-test"

func TestReconcileURLPreservesLastKnownGoodURL(t *testing.T) {
	tests := []struct {
		name   string
		reader client.Reader
		reason string
	}{
		{
			name:   "legacy Route is not admitted",
			reader: urlTestClient(t),
			reason: "RouteNotReady",
		},
		{
			name:   "legacy Route read fails",
			reader: routeListFailingReader{Reader: urlTestClient(t), err: errors.New("API unavailable")},
			reason: "Error",
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			dashboard := &v1alpha1.Dashboard{Status: v1alpha1.DashboardStatus{URL: "https://last-known-good.example.com/"}}
			cm := conditions.NewManager(dashboard, string(common.ConditionTypeReady), string(common.ConditionTypeDegraded))
			reconciler := &DashboardReconciler{
				APIReader:             tt.reader,
				ApplicationsNamespace: urlTestNamespace,
				Platform:              cluster.OpenDataHub,
			}

			url := reconciler.reconcileURL(context.Background(), dashboard, cm)

			assert.Equal(t, "https://last-known-good.example.com/", url)
			assert.Equal(t, "https://last-known-good.example.com/", dashboard.Status.URL)
			assert.Equal(t, tt.reason, cm.GetCondition(string(common.ConditionTypeDegraded)).Reason)
		})
	}
}

func TestReconcileURLReplacesLastKnownGoodURL(t *testing.T) {
	dashboard := &v1alpha1.Dashboard{
		Spec:   v1alpha1.DashboardSpec{Gateway: &v1alpha1.GatewaySpec{Domain: "current.example.com"}},
		Status: v1alpha1.DashboardStatus{URL: "https://last-known-good.example.com/"},
	}
	cm := conditions.NewManager(dashboard, string(common.ConditionTypeReady), string(common.ConditionTypeDegraded))
	reconciler := &DashboardReconciler{Platform: cluster.OpenDataHub}

	url := reconciler.reconcileURL(context.Background(), dashboard, cm)

	assert.Equal(t, "https://current.example.com/", url)
	assert.Equal(t, "https://current.example.com/", dashboard.Status.URL)
	assert.Equal(t, "NoDegradation", cm.GetCondition(string(common.ConditionTypeDegraded)).Reason)
}

type routeListFailingReader struct {
	client.Reader
	err error
}

func (r routeListFailingReader) List(ctx context.Context, list client.ObjectList, options ...client.ListOption) error {
	if _, isRouteList := list.(*routev1.RouteList); isRouteList {
		return r.err
	}
	return r.Reader.List(ctx, list, options...)
}

func urlTestClient(t *testing.T) client.Client {
	t.Helper()
	scheme := runtime.NewScheme()
	assert.NoError(t, routev1.AddToScheme(scheme))
	return fake.NewClientBuilder().WithScheme(scheme).Build()
}
