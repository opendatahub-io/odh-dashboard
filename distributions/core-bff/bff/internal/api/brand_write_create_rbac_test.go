package api

import (
	"context"
	"encoding/json"
	"maps"
	"net/http"
	"slices"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	rbacv1 "k8s.io/api/rbac/v1"
	k8serrors "k8s.io/apimachinery/pkg/api/errors"
	metav1 "k8s.io/apimachinery/pkg/apis/meta/v1"
	"k8s.io/client-go/dynamic"
	"k8s.io/client-go/kubernetes"
	"k8s.io/client-go/rest"

	"github.com/opendatahub-io/odh-dashboard/distributions/core-bff/bff/internal/branding"
	"github.com/opendatahub-io/odh-dashboard/distributions/core-bff/bff/internal/models"
	"github.com/opendatahub-io/odh-dashboard/distributions/core-bff/bff/internal/repositories"
)

// brandEditorUser is the caller of these tests: when allowed, it may update the brand ConfigMap
// only, as the admin groups' rule does (patch and update on that name).
const brandEditorUser = "brand-editor"

// brandWritesOnTheAPIServer is the dashboard's core-bff against the envtest API server, with no
// brand ConfigMap. Its service account gets a narrower Role than the dashboard's
// (manifests/base/sa-rbac/role.yaml grants get, list, create, update, patch and delete on
// ConfigMaps): get on the brand ConfigMap and create, but no update, so any content on the
// ConfigMap was written by the caller. The caller's writes impersonate
// brandEditorUser, who may update the brand ConfigMap when callerMayUpdate.
func brandWritesOnTheAPIServer(t *testing.T, callerMayUpdate bool) (*App, kubernetes.Interface, string) {
	t.Helper()
	ctx := context.Background()
	_, namespace := serviceAccountDynamicClient(t, []rbacv1.PolicyRule{
		{APIGroups: []string{""}, Resources: []string{"configmaps"}, ResourceNames: []string{branding.ConfigMapName}, Verbs: []string{"get"}},
		{APIGroups: []string{""}, Resources: []string{"configmaps"}, Verbs: []string{"create"}},
	})
	admin, err := kubernetes.NewForConfig(testEnvInstance.Config)
	require.NoError(t, err)
	if callerMayUpdate {
		_, err = admin.RbacV1().Roles(namespace).Create(ctx, &rbacv1.Role{
			ObjectMeta: metav1.ObjectMeta{Name: brandEditorUser},
			Rules: []rbacv1.PolicyRule{{
				APIGroups: []string{""}, Resources: []string{"configmaps"},
				ResourceNames: []string{branding.ConfigMapName}, Verbs: []string{"patch", "update"},
			}},
		}, metav1.CreateOptions{})
		require.NoError(t, err)
		_, err = admin.RbacV1().RoleBindings(namespace).Create(ctx, &rbacv1.RoleBinding{
			ObjectMeta: metav1.ObjectMeta{Name: brandEditorUser},
			RoleRef:    rbacv1.RoleRef{APIGroup: rbacv1.GroupName, Kind: "Role", Name: brandEditorUser},
			Subjects:   []rbacv1.Subject{{APIGroup: rbacv1.GroupName, Kind: rbacv1.UserKind, Name: brandEditorUser}},
		}, metav1.CreateOptions{})
		require.NoError(t, err)
	}
	sa, err := kubernetes.NewForConfig(impersonateServiceAccount(namespace, "rhaii-dashboard"))
	require.NoError(t, err)
	callerCfg := rest.CopyConfig(testEnvInstance.Config)
	callerCfg.Impersonate = rest.ImpersonationConfig{UserName: brandEditorUser, Groups: []string{"system:authenticated"}}
	caller, err := kubernetes.NewForConfig(callerCfg)
	require.NoError(t, err)
	repo := repositories.NewBrandRepository(sa, func(context.Context) (kubernetes.Interface, dynamic.Interface, error) {
		return caller, nil, nil
	}, namespace)
	return newBrandApp(t, branding.UIDashboard, repo, nil, onOpenShiftWithTokens), admin, namespace
}

// A save to a missing ConfigMap by a caller the access review allows creates it with the service
// account and writes the brand with the caller's update. Then both preconditions hold: a client that loaded the empty version is
// refused once the ConfigMap exists, and one that loaded a version is refused once it is deleted.
// A reset of the missing ConfigMap creates nothing.
func TestBrandSettingsCreateThenUpdateOnTheAPIServer(t *testing.T) {
	ctx := context.Background()
	app, admin, namespace := brandWritesOnTheAPIServer(t, true)
	cms := admin.CoreV1().ConfigMaps(namespace)

	rr := saveToMissing(t, app, text("productName", "First AI"), file("logoLight", "light.png", testPNG(4)))
	require.Equal(t, http.StatusOK, rr.Code, rr.Body.String())
	var out models.BrandSettings
	require.NoError(t, json.Unmarshal(rr.Body.Bytes(), &out))
	stored, err := cms.Get(ctx, branding.ConfigMapName, metav1.GetOptions{})
	require.NoError(t, err)
	assert.Equal(t, out.ResourceVersion, stored.ResourceVersion)
	assert.Equal(t, map[string]string{branding.KeyProductName: "First AI"}, stored.Data)
	assert.Equal(t, map[string][]byte{"logo-light.png": testPNG(4)}, stored.BinaryData)
	assert.Empty(t, stored.Labels)
	assert.Empty(t, stored.OwnerReferences)
	assert.Equal(t, []string{repositories.BrandChangedAtAnnotation}, slices.Collect(maps.Keys(stored.Annotations)))
	assert.Equal(t, out.ResourceVersion, app.brand.current().version, "this core-bff serves the saved version")

	rr = saveToMissing(t, app, text("productName", "Second"))
	require.Equal(t, http.StatusConflict, rr.Code, rr.Body.String())
	_, message := errorBody(t, rr)
	assert.Equal(t, brandMsgChanged, message, "the ConfigMap exists now")

	require.NoError(t, cms.Delete(ctx, branding.ConfigMapName, metav1.DeleteOptions{}))
	rr = save(t, app, out.ResourceVersion, text("productName", "Third"))
	require.Equal(t, http.StatusConflict, rr.Code, rr.Body.String())
	_, message = errorBody(t, rr)
	assert.Equal(t, brandMsgChanged, message, "deleted since it was loaded")
	_, err = cms.Get(ctx, branding.ConfigMapName, metav1.GetOptions{})
	assert.True(t, k8serrors.IsNotFound(err), "a refused save creates nothing: %v", err)

	rr = serveWrite(app, brandWrite{method: http.MethodDelete, ifNoneMatch: "*"})
	require.Equal(t, http.StatusNoContent, rr.Code, rr.Body.String())
	_, err = cms.Get(ctx, branding.ConfigMapName, metav1.GetOptions{})
	assert.True(t, k8serrors.IsNotFound(err), "a reset creates nothing: %v", err)
}

// A caller who may not update the brand ConfigMap is denied by the access review the API server
// answers: the save is 403, and the service account, which may create ConfigMaps, creates nothing.
func TestBrandSettingsCallerDeniedBeforeTheCreateOnTheAPIServer(t *testing.T) {
	app, admin, namespace := brandWritesOnTheAPIServer(t, false)
	rr := saveToMissing(t, app, text("productName", "First AI"))
	require.Equal(t, http.StatusForbidden, rr.Code, rr.Body.String())
	_, message := errorBody(t, rr)
	assert.Equal(t, brandMsgWriteForbidden, message)

	_, err := admin.CoreV1().ConfigMaps(namespace).Get(context.Background(), branding.ConfigMapName, metav1.GetOptions{})
	assert.True(t, k8serrors.IsNotFound(err), "nothing is created: %v", err)
}
