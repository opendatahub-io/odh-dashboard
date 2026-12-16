package controller

import (
	"context"
	"errors"
	"path/filepath"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	corev1 "k8s.io/api/core/v1"
	k8serrors "k8s.io/apimachinery/pkg/api/errors"
	metav1 "k8s.io/apimachinery/pkg/apis/meta/v1"
	"k8s.io/apimachinery/pkg/apis/meta/v1/unstructured"
	"k8s.io/apimachinery/pkg/runtime/schema"
	"k8s.io/apimachinery/pkg/types"
	"sigs.k8s.io/controller-runtime/pkg/client"
	"sigs.k8s.io/controller-runtime/pkg/client/fake"
	"sigs.k8s.io/controller-runtime/pkg/client/interceptor"
	"sigs.k8s.io/controller-runtime/pkg/event"
	"sigs.k8s.io/controller-runtime/pkg/reconcile"

	"github.com/opendatahub-io/odh-platform-utilities/pkg/cluster"
	"github.com/opendatahub-io/odh-platform-utilities/pkg/render/kustomize"

	v1alpha1 "github.com/opendatahub-io/odh-dashboard/dashboard-operator/api/v1alpha1"
)

const brandTestNamespace = "brand-test"

var brandTestKey = types.NamespacedName{Name: brandConfigMapName, Namespace: brandTestNamespace}

func newBrandTestReconciler(t *testing.T, objects ...client.Object) (*DashboardReconciler, client.WithWatch) {
	t.Helper()
	s := maasPortalScheme(t)
	cli := fake.NewClientBuilder().WithScheme(s).WithObjects(objects...).Build()
	return &DashboardReconciler{Client: cli, APIReader: cli, Scheme: s, ApplicationsNamespace: brandTestNamespace, Platform: cluster.OpenDataHub}, cli
}

func storedBrand() *corev1.ConfigMap {
	return &corev1.ConfigMap{
		ObjectMeta: metav1.ObjectMeta{
			Name:        brandConfigMapName,
			Namespace:   brandTestNamespace,
			Labels:      map[string]string{"example.com/team": "branding"},
			Annotations: map[string]string{"dashboard.opendatahub.io/branding-changed-at": "2026-12-01T00:00:00Z"},
		},
		Data:       map[string]string{"productName": "Example AI"},
		BinaryData: map[string][]byte{"logo-light.png": {0x89, 'P', 'N', 'G'}},
	}
}

func TestEnsureBrandConfigMap_CreatesEmptyWhenMissing(t *testing.T) {
	r, cli := newBrandTestReconciler(t)

	require.NoError(t, r.ensureBrandConfigMap(context.Background()))

	created := &corev1.ConfigMap{}
	require.NoError(t, cli.Get(context.Background(), brandTestKey, created))
	assert.Empty(t, created.Data)
	assert.Empty(t, created.BinaryData)
	assert.Empty(t, created.Labels, "no part-of label: core teardown and portal cleanup select by label")
	assert.Empty(t, created.Annotations)
	assert.Empty(t, created.OwnerReferences, "no owner reference: deleting the Dashboard must not garbage-collect the brand")
	assert.Empty(t, created.Finalizers)
}

func TestEnsureBrandConfigMap_NeverChangesAnExistingBrand(t *testing.T) {
	_, cli := newBrandTestReconciler(t, storedBrand())
	before := &corev1.ConfigMap{}
	require.NoError(t, cli.Get(context.Background(), brandTestKey, before))

	// Every iteration stands in for a restart or upgrade: a fresh reconciler that
	// remembers nothing from prior cycles, still reconciling the unchanged brand CM.
	for range 3 {
		r := &DashboardReconciler{Client: cli, APIReader: cli, ApplicationsNamespace: brandTestNamespace}
		require.NoError(t, r.ensureBrandConfigMap(context.Background()))
	}

	after := &corev1.ConfigMap{}
	require.NoError(t, cli.Get(context.Background(), brandTestKey, after))
	assert.Equal(t, before, after, "data, labels, annotations and resourceVersion must be unchanged")
}

func TestEnsureBrandConfigMap_ReadsThroughTheAPIReader(t *testing.T) {
	r, _ := newBrandTestReconciler(t)
	reader := fake.NewClientBuilder().WithScheme(r.Scheme).WithObjects(storedBrand()).Build()
	r.APIReader = reader
	// ConfigMaps are not on the manager client's informer; using it for Get—or
	// creating after a cache miss—would indicate incorrect behavior.
	r.Client = interceptor.NewClient(r.Client.(client.WithWatch), interceptor.Funcs{
		Get: func(context.Context, client.WithWatch, client.ObjectKey, client.Object, ...client.GetOption) error {
			return errors.New("unexpected cached read")
		},
		Create: func(context.Context, client.WithWatch, client.Object, ...client.CreateOption) error {
			return errors.New("unexpected create")
		},
	})

	require.NoError(t, r.ensureBrandConfigMap(context.Background()))
}

func TestEnsureBrandConfigMap_AlreadyExistsCountsAsSuccess(t *testing.T) {
	// APIReader reported absence; meanwhile another actor (human admin or peer
	// replica) created the brand ConfigMap ahead of our create attempt.
	r, cli := newBrandTestReconciler(t, storedBrand())
	r.APIReader = fake.NewClientBuilder().WithScheme(r.Scheme).Build()

	require.NoError(t, r.ensureBrandConfigMap(context.Background()))

	stored := &corev1.ConfigMap{}
	require.NoError(t, cli.Get(context.Background(), brandTestKey, stored))
	assert.Equal(t, storedBrand().Data, stored.Data)
}

func TestEnsureBrandConfigMap_ReturnsTheWrappedError(t *testing.T) {
	forbidden := k8serrors.NewForbidden(schema.GroupResource{Resource: "configmaps"}, brandConfigMapName, errors.New("denied"))
	for _, tt := range []struct {
		name  string
		want  string
		funcs interceptor.Funcs
	}{
		{name: "read fails", want: "getting brand ConfigMap brand-test/dashboard-brand-default: ", funcs: interceptor.Funcs{
			Get: func(context.Context, client.WithWatch, client.ObjectKey, client.Object, ...client.GetOption) error {
				return forbidden
			},
		}},
		{name: "create fails", want: "creating brand ConfigMap brand-test/dashboard-brand-default: ", funcs: interceptor.Funcs{
			Create: func(context.Context, client.WithWatch, client.Object, ...client.CreateOption) error {
				return forbidden
			},
		}},
	} {
		t.Run(tt.name, func(t *testing.T) {
			r, cli := newBrandTestReconciler(t)
			failing := interceptor.NewClient(cli, tt.funcs)
			r.Client, r.APIReader = failing, failing

			err := r.ensureBrandConfigMap(context.Background())
			require.ErrorIs(t, err, forbidden)
			assert.Equal(t, tt.want+forbidden.Error(), err.Error())
		})
	}
}

func TestBrandConfigMapDeletedPredicate(t *testing.T) {
	p := brandConfigMapDeletedPredicate()
	cm := storedBrandMetadata()
	assert.False(t, p.Create(event.TypedCreateEvent[*metav1.PartialObjectMetadata]{Object: cm}))
	assert.False(t, p.Update(event.TypedUpdateEvent[*metav1.PartialObjectMetadata]{ObjectOld: cm, ObjectNew: cm}))
	assert.False(t, p.Generic(event.TypedGenericEvent[*metav1.PartialObjectMetadata]{Object: cm}))
	assert.True(t, p.Delete(event.TypedDeleteEvent[*metav1.PartialObjectMetadata]{Object: cm}))
}

// storedBrandMetadata is the stored brand as the metadata-only watch sees it.
func storedBrandMetadata() *metav1.PartialObjectMetadata {
	brand := newConfigMapMetadata()
	brand.ObjectMeta = storedBrand().ObjectMeta
	return brand
}

func TestMapBrandConfigMapToDashboard(t *testing.T) {
	r := &DashboardReconciler{ApplicationsNamespace: brandTestNamespace}
	brand := storedBrandMetadata()
	assert.Equal(t, []reconcile.Request{{NamespacedName: types.NamespacedName{Name: v1alpha1.DashboardInstanceName}}}, r.mapBrandConfigMapToDashboard(brand))

	otherName := brand.DeepCopy()
	otherName.Name = "other"
	assert.Empty(t, r.mapBrandConfigMapToDashboard(otherName))
	otherNamespace := brand.DeepCopy()
	otherNamespace.Namespace = "other"
	assert.Empty(t, r.mapBrandConfigMapToDashboard(otherNamespace))
	assert.Empty(t, r.mapBrandConfigMapToDashboard(nil))
}

// TestBrandConfigMapIsNotInAppliedManifests verifies the brand never ships in
// any SSA bundle, preventing reconcile from overwriting administrator branding.
func TestBrandConfigMapIsNotInAppliedManifests(t *testing.T) {
	manifests := filepath.Join("..", "..", "..", "manifests")
	paths := []string{"odh", "rhoai", "observability/odh", "observability/rhoai", "distributions/maas-portal", "distributions/rhaii"}
	for _, module := range moduleRegistry {
		paths = append(paths, filepath.Join("modules", module.ManifestSlug))
	}
	for _, path := range paths {
		t.Run(path, func(t *testing.T) {
			rendered, err := kustomize.NewEngine().Render(filepath.Join(manifests, path), kustomize.WithNamespace("dashboard-test"))
			require.NoError(t, err)
			for i := range rendered {
				resource := &rendered[i]
				assert.False(t, resource.GetKind() == "ConfigMap" && resource.GetName() == brandConfigMapName,
					"%s renders the brand ConfigMap", path)
			}
		})
	}
}

// TestMaaSPortalConfigMapAccessIsTheBrandGetOnly asserts portal RBAC exposes
// exactly one ConfigMap rule: named get access to the brand resource alone.
func TestMaaSPortalConfigMapAccessIsTheBrandGetOnly(t *testing.T) {
	source := filepath.Join("..", "..", "..", "manifests", "distributions", maasPortalName)
	rendered, err := kustomize.NewEngine().Render(source, kustomize.WithNamespace("portal-test"))
	require.NoError(t, err)

	var configMapRules []map[string]interface{}
	for i := range rendered {
		resource := &rendered[i]
		if resource.GetKind() != "Role" && resource.GetKind() != "ClusterRole" {
			continue
		}
		rules, _, err := unstructured.NestedSlice(resource.Object, "rules")
		require.NoError(t, err)
		for _, raw := range rules {
			rule := raw.(map[string]interface{})
			apiGroups, _, err := unstructured.NestedStringSlice(rule, "apiGroups")
			require.NoError(t, err)
			resources, _, err := unstructured.NestedStringSlice(rule, "resources")
			require.NoError(t, err)
			if containsOrWildcard(apiGroups, "") && containsOrWildcard(resources, "configmaps") {
				assert.Equal(t, "Role/"+maasPortalBrandRBACName, resource.GetKind()+"/"+resource.GetName())
				configMapRules = append(configMapRules, rule)
			}
		}
	}
	assert.Equal(t, []map[string]interface{}{{
		"apiGroups":     []interface{}{""},
		"resources":     []interface{}{"configmaps"},
		"resourceNames": []interface{}{brandConfigMapName},
		"verbs":         []interface{}{"get"},
	}}, configMapRules)
}
