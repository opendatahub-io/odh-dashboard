package api

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"strconv"
	"testing"

	"github.com/opendatahub-io/odh-dashboard/distributions/core-bff/bff/internal/config"
	k8s "github.com/opendatahub-io/odh-dashboard/distributions/core-bff/bff/internal/integrations/kubernetes"
	"github.com/opendatahub-io/odh-dashboard/distributions/core-bff/bff/internal/models"
	"github.com/opendatahub-io/odh-dashboard/distributions/core-bff/bff/internal/repositories"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	appsv1 "k8s.io/api/apps/v1"
	authv1 "k8s.io/api/authorization/v1"
	corev1 "k8s.io/api/core/v1"
	k8serrors "k8s.io/apimachinery/pkg/api/errors"
	metav1 "k8s.io/apimachinery/pkg/apis/meta/v1"
	"k8s.io/apimachinery/pkg/apis/meta/v1/unstructured"
	"k8s.io/apimachinery/pkg/runtime"
	"k8s.io/apimachinery/pkg/types"
	"k8s.io/client-go/dynamic"
	dynamicfake "k8s.io/client-go/dynamic/fake"
	"k8s.io/client-go/kubernetes"
	"k8s.io/client-go/kubernetes/fake"
	k8stesting "k8s.io/client-go/testing"
)

// Review (RHOAIENG-101218): on xKS, PUT /api/cluster-settings surfaces an
// authorization denial as 403 through the error contract, and a caller denied
// any planned write is refused before the first one.

type callerSettingsFixture struct {
	app     *App
	typed   *fake.Clientset
	saTyped *fake.Clientset
	dyn     *dynamicfake.FakeDynamicClient
	saDyn   *dynamicfake.FakeDynamicClient
	denyCM  bool
}

func newCallerSettingsFixture(t *testing.T) *callerSettingsFixture {
	t.Helper()
	notebookController := &appsv1.Deployment{ObjectMeta: metav1.ObjectMeta{Name: "notebook-controller-deployment", Namespace: "dash-ns"}}
	f := &callerSettingsFixture{typed: fake.NewSimpleClientset(notebookController), saTyped: fake.NewSimpleClientset(), dyn: newFakeDynWithDashboardCR(), saDyn: newFakeDynWithDashboardCR()}
	f.typed.PrependReactor("create", "selfsubjectaccessreviews", func(a k8stesting.Action) (bool, runtime.Object, error) {
		review := a.(k8stesting.CreateAction).GetObject().(*authv1.SelfSubjectAccessReview)
		review.Status.Allowed = !f.denyCM || review.Spec.ResourceAttributes.Resource != "configmaps"
		return true, review, nil
	})
	f.app = newTestApp(func(a *App) {
		a.config.Namespace = "dash-ns"
		a.config.DashboardConfigName = "odh-dashboard-config"
		a.config.PlatformType = config.PlatformXKS
		a.repositories = repositories.NewRepositories(repositories.RepositoriesConfig{
			Platform:          config.PlatformXKS,
			PlatformConfirmed: true,
			SADynClient:       f.saDyn,
			SAClientset:       f.saTyped,
			CallerClients: func(context.Context) (kubernetes.Interface, dynamic.Interface, error) {
				return f.typed, f.dyn, nil
			},
		})
	})
	return f
}

func (f *callerSettingsFixture) put(t *testing.T) *httptest.ResponseRecorder {
	t.Helper()
	body, err := json.Marshal(models.ClusterSettings{PVCSize: 20, CullerTimeout: 3600})
	require.NoError(t, err)
	req := httptest.NewRequest(http.MethodPut, "/api/cluster-settings", bytes.NewReader(body))
	req.Header.Set("Content-Type", "application/json")
	req = reqWithIdentity(req, &k8s.RequestIdentity{UserID: "caller", Token: k8s.NewBearerToken("caller-token")})
	rr := httptest.NewRecorder()
	f.app.UpdateClusterSettingsHandler(rr, req, nil)
	return rr
}

func (f *callerSettingsFixture) dashboardConfigPatched() bool {
	for _, a := range f.dyn.Actions() {
		if a.GetVerb() == "patch" {
			return true
		}
	}
	return false
}

func TestUpdateClusterSettings_XKSOptionalTrackingValue(t *testing.T) {
	const configMapName = "odh-segment-key-config"
	for _, tc := range []struct {
		name, body         string
		readsTracking      bool
		denyTrackingReadAt int
		success            bool
		storedFlag         string
	}{
		{"omitted", `{"pvcSize":20,"cullerTimeout":3600}`, false, 0, true, "true"},
		{"matches stored flag", `{"pvcSize":20,"cullerTimeout":3600,"userTrackingEnabled":true}`, true, 0, true, "true"},
		{"changes stored flag", `{"pvcSize":20,"cullerTimeout":3600,"userTrackingEnabled":false}`, true, 0, true, "false"},
		{"flag unreadable", `{"pvcSize":20,"cullerTimeout":3600,"userTrackingEnabled":false}`, true, 1, false, "true"},
		{"flag unreadable on recheck", `{"pvcSize":20,"cullerTimeout":3600,"userTrackingEnabled":true}`, true, 2, false, "true"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			f := newCallerSettingsFixture(t)
			f.typed.PrependReactor("get", "configmaps", denyTrackingConfigMap)
			configMaps := f.saTyped.CoreV1().ConfigMaps("dash-ns")
			cm, err := configMaps.Create(context.Background(), &corev1.ConfigMap{
				ObjectMeta: metav1.ObjectMeta{Name: configMapName},
				Data:       map[string]string{"segmentKeyEnabled": "true"},
			}, metav1.CreateOptions{})
			require.NoError(t, err)
			require.NoError(t, f.typed.Tracker().Add(cm.DeepCopy()))
			if tc.denyTrackingReadAt > 0 {
				reads := 0
				f.saTyped.PrependReactor("get", "configmaps", func(action k8stesting.Action) (bool, runtime.Object, error) {
					reads++
					if reads == tc.denyTrackingReadAt {
						return denyTrackingConfigMap(action)
					}
					return false, nil, nil
				})
			}

			req := httptest.NewRequest(http.MethodPut, ClusterSettingsPath, bytes.NewBufferString(tc.body))
			req.Header.Set("Content-Type", "application/json")
			req = reqWithIdentity(req, &k8s.RequestIdentity{UserID: "caller", Token: k8s.NewBearerToken("caller-token")})
			rr := httptest.NewRecorder()
			f.app.UpdateClusterSettingsHandler(rr, req, nil)

			require.Equal(t, http.StatusOK, rr.Code, rr.Body.String())
			var result models.MutationResponse
			require.NoError(t, json.Unmarshal(rr.Body.Bytes(), &result))
			assert.Equal(t, tc.success, result.Success, result.Error)
			if tc.denyTrackingReadAt > 0 {
				assert.Contains(t, result.Error, "unable to verify the xKS tracking flag")
				assert.Contains(t, result.Error, "Omit userTrackingEnabled")
			}
			assert.Equal(t, tc.success, f.dashboardConfigPatched())
			readTracking := false
			for _, action := range f.saTyped.Actions() {
				readTracking = readTracking || action.Matches("get", "configmaps")
				assert.False(t, action.Matches("update", "configmaps"), "the caller must write the tracking ConfigMap")
			}
			assert.Equal(t, tc.readsTracking, readTracking, "service-account access to the tracking ConfigMap")
			obj, err := f.typed.Tracker().Get(corev1.SchemeGroupVersion.WithResource("configmaps"), "dash-ns", configMapName)
			require.NoError(t, err)
			assert.Equal(t, tc.storedFlag, obj.(*corev1.ConfigMap).Data["segmentKeyEnabled"])
		})
	}
}

func TestUpdateClusterSettings_XKSTrackingOnlyWithoutDashboardConfig(t *testing.T) {
	const name = "odh-segment-key-config"
	for _, tc := range []struct {
		name   string
		body   string
		deny   bool
		status int
		stored string
	}{
		{"opt out", `{"userTrackingEnabled":false}`, false, http.StatusOK, "false"},
		{"denied", `{"userTrackingEnabled":false}`, true, http.StatusForbidden, "true"},
		{"other settings require full body", `{"userTrackingEnabled":false,"cullerTimeout":0}`, false, http.StatusBadRequest, "true"},
		{"null PVC size", `{"userTrackingEnabled":false,"pvcSize":null}`, false, http.StatusBadRequest, "true"},
		{"null culler timeout", `{"userTrackingEnabled":false,"cullerTimeout":null}`, false, http.StatusBadRequest, "true"},
		{"duplicate tracking field", `{"userTrackingEnabled":true,"userTrackingEnabled":false}`, false, http.StatusBadRequest, "true"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			f := newCallerSettingsFixture(t)
			require.NoError(t, f.dyn.Resource(models.DashboardConfigGVR).Namespace("dash-ns").Delete(context.Background(), "odh-dashboard-config", metav1.DeleteOptions{}))
			f.dyn.ClearActions()
			f.denyCM = tc.deny
			cm := &corev1.ConfigMap{
				ObjectMeta: metav1.ObjectMeta{Name: name, Namespace: "dash-ns"},
				Data:       map[string]string{"segmentKeyEnabled": "true", "clusterID": "cluster-id"},
			}
			require.NoError(t, f.saTyped.Tracker().Add(cm.DeepCopy()))
			require.NoError(t, f.typed.Tracker().Add(cm.DeepCopy()))

			req := httptest.NewRequest(http.MethodPut, ClusterSettingsPath, bytes.NewBufferString(tc.body))
			req = reqWithIdentity(req, &k8s.RequestIdentity{UserID: "caller", Token: k8s.NewBearerToken("caller-token")})
			rr := httptest.NewRecorder()
			f.app.UpdateClusterSettingsHandler(rr, req, nil)

			require.Equal(t, tc.status, rr.Code, rr.Body.String())
			if tc.status == http.StatusOK {
				assert.JSONEq(t, `{"success":true,"error":""}`, rr.Body.String())
			}
			assert.Empty(t, f.dyn.Actions())
			assert.Empty(t, f.saDyn.Actions())
			for _, action := range f.typed.Actions() {
				if action.Matches("create", "selfsubjectaccessreviews") {
					review := action.(k8stesting.CreateAction).GetObject().(*authv1.SelfSubjectAccessReview)
					assert.Equal(t, &authv1.ResourceAttributes{Namespace: "dash-ns", Resource: "configmaps", Verb: "update", Name: name}, review.Spec.ResourceAttributes)
				} else {
					require.True(t, action.Matches("update", "configmaps"), "unexpected caller action: %v", action)
					assert.Equal(t, name, action.(k8stesting.UpdateAction).GetObject().(*corev1.ConfigMap).Name)
				}
			}
			obj, err := f.typed.Tracker().Get(corev1.SchemeGroupVersion.WithResource("configmaps"), "dash-ns", name)
			require.NoError(t, err)
			assert.Equal(t, map[string]string{"segmentKeyEnabled": tc.stored, "clusterID": "cluster-id"}, obj.(*corev1.ConfigMap).Data)
		})
	}
}

func TestUpdateClusterSettings_CallerDeniedLaterWrite_403BeforeAnyWrite(t *testing.T) {
	f := newCallerSettingsFixture(t)
	f.denyCM = true

	rr := f.put(t)
	assert.Equal(t, http.StatusForbidden, rr.Code, rr.Body.String())
	assert.False(t, f.dashboardConfigPatched(), "the OdhDashboardConfig patch must not run when a later write is denied")
}

func TestUpdateClusterSettings_APIServerDenial_Is403(t *testing.T) {
	f := newCallerSettingsFixture(t)
	f.dyn.PrependReactor("patch", "odhdashboardconfigs", func(k8stesting.Action) (bool, runtime.Object, error) {
		return true, nil, k8serrors.NewForbidden(models.DashboardConfigGVR.GroupResource(), "odh-dashboard-config", errors.New("denied"))
	})

	rr := f.put(t)
	assert.Equal(t, http.StatusForbidden, rr.Code, "a denial from the write itself is not folded into 200 success=false")
}

func TestUpdateClusterSettings_CallerNonAuthFailure_KeepsLegacyShape(t *testing.T) {
	f := newCallerSettingsFixture(t)
	f.dyn.PrependReactor("patch", "odhdashboardconfigs", func(k8stesting.Action) (bool, runtime.Object, error) {
		return true, nil, k8serrors.NewConflict(models.DashboardConfigGVR.GroupResource(), "odh-dashboard-config", errors.New("conflict"))
	})

	rr := f.put(t)
	require.Equal(t, http.StatusOK, rr.Code)
	var result models.MutationResponse
	require.NoError(t, json.Unmarshal(rr.Body.Bytes(), &result))
	assert.False(t, result.Success)
}

func TestUpdateClusterSettings_CallerAllowed_Succeeds(t *testing.T) {
	f := newCallerSettingsFixture(t)
	rr := f.put(t)
	require.Equal(t, http.StatusOK, rr.Code, rr.Body.String())
	var result models.MutationResponse
	require.NoError(t, json.Unmarshal(rr.Body.Bytes(), &result))
	assert.True(t, result.Success, result.Error)
	assert.True(t, f.dashboardConfigPatched())
}

// Review (RHOAIENG-96081): a caller allowed to create the culler ConfigMap but
// not to update it is checked for create. If the ConfigMap appears after the
// preflight, the handler must not switch to an unchecked update: the planned
// create fails (a conflict, not a 403) and no ConfigMap update is attempted.
func TestUpdateClusterSettings_CullerAppearsAfterPreflight_NoUncheckedUpdate(t *testing.T) {
	f := newCallerSettingsFixture(t)
	f.typed.PrependReactor("create", "selfsubjectaccessreviews", func(a k8stesting.Action) (bool, runtime.Object, error) {
		review := a.(k8stesting.CreateAction).GetObject().(*authv1.SelfSubjectAccessReview)
		attrs := review.Spec.ResourceAttributes
		review.Status.Allowed = attrs.Resource != "configmaps" || attrs.Verb != "update"
		return true, review, nil
	})
	// The culler ConfigMap is created by someone else once the preflight passed.
	f.dyn.PrependReactor("patch", "odhdashboardconfigs", func(k8stesting.Action) (bool, runtime.Object, error) {
		cm := &corev1.ConfigMap{ObjectMeta: metav1.ObjectMeta{Name: "notebook-controller-culler-config", Namespace: "dash-ns"}}
		require.NoError(t, f.typed.Tracker().Add(cm))
		return false, nil, nil
	})

	rr := f.put(t)
	require.Equal(t, http.StatusOK, rr.Code, rr.Body.String())
	var result models.MutationResponse
	require.NoError(t, json.Unmarshal(rr.Body.Bytes(), &result))
	assert.False(t, result.Success)
	assert.Contains(t, result.Error, "already exists")
	for _, a := range f.typed.Actions() {
		if a.GetResource().Resource == "configmaps" {
			assert.NotEqual(t, "update", a.GetVerb(), "the update the preflight did not check must not run")
		}
	}
}

func forbidden(resource string) k8stesting.ReactionFunc {
	return func(k8stesting.Action) (bool, runtime.Object, error) {
		return true, nil, k8serrors.NewForbidden(models.DashboardConfigGVR.GroupResource(), resource, errors.New("denied"))
	}
}

// The write is computed from the caller's own read of the configuration, so
// reduced service-account RBAC (which makes the bootstrap read fall back to
// defaults) does not change what the caller writes.
func TestUpdateClusterSettings_CallerReadsConfig_NotServiceAccount(t *testing.T) {
	f := newCallerSettingsFixture(t)
	f.saDyn.PrependReactor("get", "odhdashboardconfigs", forbidden("odh-dashboard-config"))

	rr := f.put(t)
	require.Equal(t, http.StatusOK, rr.Code, rr.Body.String())
	var result models.MutationResponse
	require.NoError(t, json.Unmarshal(rr.Body.Bytes(), &result))
	assert.True(t, result.Success, result.Error)
	callerRead := false
	for _, a := range f.dyn.Actions() {
		callerRead = callerRead || (a.GetVerb() == "get" && a.GetResource().Resource == "odhdashboardconfigs")
	}
	assert.True(t, callerRead, "the current configuration must be read with the caller's credentials")
}

func TestUpdateClusterSettings_CallerCannotReadConfig_403BeforeAnyWrite(t *testing.T) {
	f := newCallerSettingsFixture(t)
	f.dyn.PrependReactor("get", "odhdashboardconfigs", forbidden("odh-dashboard-config"))

	rr := f.put(t)
	assert.Equal(t, http.StatusForbidden, rr.Code, rr.Body.String())
	assert.False(t, f.dashboardConfigPatched(), "no write may be computed from defaults the caller could not read")
}

func denyTrackingConfigMap(a k8stesting.Action) (bool, runtime.Object, error) {
	if a.(k8stesting.GetAction).GetName() != "odh-segment-key-config" {
		return false, nil, nil
	}
	return true, nil, k8serrors.NewForbidden(corev1.Resource("configmaps"), "odh-segment-key-config", errors.New("denied"))
}

func TestGetClusterSettings_CallerDeniedSegmentKey_Is200(t *testing.T) {
	for _, tc := range []struct {
		name    string
		allowed bool
		enabled bool
	}{
		{"installer flag enabled", true, true},
		{"installer flag disabled", true, false},
		{"installer flag unreadable", false, true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			f := newCallerSettingsFixture(t)
			f.typed.PrependReactor("get", "configmaps", denyTrackingConfigMap)
			if !tc.allowed {
				f.saTyped.PrependReactor("get", "configmaps", denyTrackingConfigMap)
			}
			_, err := f.dyn.Resource(models.DashboardConfigGVR).Namespace("dash-ns").Patch(context.Background(),
				"odh-dashboard-config", types.MergePatchType, []byte(`{"spec":{"dashboardConfig":{"disableTracking":true}}}`), metav1.PatchOptions{})
			require.NoError(t, err)
			_, err = f.saTyped.CoreV1().ConfigMaps("dash-ns").Create(context.Background(), &corev1.ConfigMap{
				ObjectMeta: metav1.ObjectMeta{Name: "odh-segment-key-config"},
				Data:       map[string]string{"segmentKeyEnabled": strconv.FormatBool(tc.enabled)},
			}, metav1.CreateOptions{})
			require.NoError(t, err)
			_, err = f.typed.CoreV1().ConfigMaps("dash-ns").Create(context.Background(), &corev1.ConfigMap{
				ObjectMeta: metav1.ObjectMeta{Name: "notebook-controller-culler-config"},
				Data:       map[string]string{"ENABLE_CULLING": "true", "CULL_IDLE_TIME": "60"},
			}, metav1.CreateOptions{})
			require.NoError(t, err)

			req := httptest.NewRequest(http.MethodGet, ClusterSettingsPath, nil)
			req = reqWithIdentity(req, &k8s.RequestIdentity{UserID: "caller", Token: k8s.NewBearerToken("caller-token")})
			rr := httptest.NewRecorder()
			f.app.GetClusterSettingsHandler(rr, req, nil)
			require.Equal(t, http.StatusOK, rr.Code, rr.Body.String())
			var settings map[string]any
			require.NoError(t, json.Unmarshal(rr.Body.Bytes(), &settings))
			assert.EqualValues(t, 3600, settings["cullerTimeout"])
			if tc.allowed {
				assert.Equal(t, tc.enabled, settings["userTrackingEnabled"])
				return
			}
			assert.NotContains(t, settings, "userTrackingEnabled")

			settings["cullerTimeout"] = 7200
			body, err := json.Marshal(settings)
			require.NoError(t, err)
			put := httptest.NewRequest(http.MethodPut, ClusterSettingsPath, bytes.NewReader(body))
			put.Header.Set("Content-Type", "application/json")
			put = put.WithContext(req.Context())
			rr = httptest.NewRecorder()
			f.app.UpdateClusterSettingsHandler(rr, put, nil)
			require.Equal(t, http.StatusOK, rr.Code, rr.Body.String())
			var result models.MutationResponse
			require.NoError(t, json.Unmarshal(rr.Body.Bytes(), &result))
			require.True(t, result.Success, result.Error)
			culler, err := f.typed.CoreV1().ConfigMaps("dash-ns").Get(context.Background(), "notebook-controller-culler-config", metav1.GetOptions{})
			require.NoError(t, err)
			assert.Equal(t, "120", culler.Data["CULL_IDLE_TIME"])
		})
	}
}

// On xKS the PATCH response is built from the object the caller's patch
// returned. Re-reading through the service-account bootstrap path could fall
// back to defaults and hide the change.
func TestPatchConfig_Caller_ResponseReflectsPatch(t *testing.T) {
	f := newCallerSettingsFixture(t)
	f.saDyn.PrependReactor("get", "odhdashboardconfigs", forbidden("odh-dashboard-config"))

	req := httptest.NewRequest(http.MethodPatch, ConfigPath,
		bytes.NewReader([]byte(`{"spec":{"dashboardConfig":{"disableKServe":true}}}`)))
	req.Header.Set("Content-Type", "application/json")
	req = reqWithIdentity(req, &k8s.RequestIdentity{UserID: "caller", Token: k8s.NewBearerToken("caller-token")})
	rr := httptest.NewRecorder()
	f.app.PatchConfigHandler(rr, req, nil)

	require.Equal(t, http.StatusOK, rr.Code, rr.Body.String())
	var body map[string]any
	require.NoError(t, json.Unmarshal(rr.Body.Bytes(), &body))
	dc := body["spec"].(map[string]any)["dashboardConfig"].(map[string]any)
	assert.Equal(t, true, dc["disableKServe"])
}

// Review (RHOAIENG-96081): GET uses the same caller-scoped read as PUT, so the
// form shows the stored settings even when the service account cannot read
// them, and saving it does not write the defaults back.
func TestGetClusterSettings_CallerReadsConfig_NotServiceAccountDefaults(t *testing.T) {
	f := newCallerSettingsFixture(t)
	f.saDyn.PrependReactor("get", "odhdashboardconfigs", forbidden("odh-dashboard-config"))
	_, err := f.dyn.Resource(models.DashboardConfigGVR).Namespace("dash-ns").Patch(context.Background(),
		"odh-dashboard-config", types.MergePatchType, []byte(`{"spec":{"notebookController":{"enabled":true,"pvcSize":"75Gi"}}}`), metav1.PatchOptions{})
	require.NoError(t, err)

	req := httptest.NewRequest(http.MethodGet, "/api/cluster-settings", nil)
	req = reqWithIdentity(req, &k8s.RequestIdentity{UserID: "caller", Token: k8s.NewBearerToken("caller-token")})
	rr := httptest.NewRecorder()
	f.app.GetClusterSettingsHandler(rr, req, nil)
	require.Equal(t, http.StatusOK, rr.Code, rr.Body.String())
	var settings models.ClusterSettings
	require.NoError(t, json.Unmarshal(rr.Body.Bytes(), &settings))
	assert.Equal(t, 75, settings.PVCSize, "the stored value, not the 20Gi default")
}

func TestGetClusterSettings_CallerCannotReadConfig_Is403(t *testing.T) {
	f := newCallerSettingsFixture(t)
	f.dyn.PrependReactor("get", "odhdashboardconfigs", forbidden("odh-dashboard-config"))

	req := httptest.NewRequest(http.MethodGet, "/api/cluster-settings", nil)
	req = reqWithIdentity(req, &k8s.RequestIdentity{UserID: "caller", Token: k8s.NewBearerToken("caller-token")})
	rr := httptest.NewRecorder()
	f.app.GetClusterSettingsHandler(rr, req, nil)
	assert.Equal(t, http.StatusForbidden, rr.Code, "no defaults are shown to a caller who cannot read the settings")
}

func TestGetClusterSettings_CallerNoInstance_ShowsDefaults(t *testing.T) {
	f := newCallerSettingsFixture(t)
	require.NoError(t, f.dyn.Resource(models.DashboardConfigGVR).Namespace("dash-ns").Delete(context.Background(), "odh-dashboard-config", metav1.DeleteOptions{}))

	req := httptest.NewRequest(http.MethodGet, "/api/cluster-settings", nil)
	req = reqWithIdentity(req, &k8s.RequestIdentity{UserID: "caller", Token: k8s.NewBearerToken("caller-token")})
	rr := httptest.NewRecorder()
	f.app.GetClusterSettingsHandler(rr, req, nil)
	require.Equal(t, http.StatusOK, rr.Code, rr.Body.String())
	var settings models.ClusterSettings
	require.NoError(t, json.Unmarshal(rr.Body.Bytes(), &settings))
	assert.Equal(t, 20, settings.PVCSize)
}

// Review 6037661521 item 4: once the caller's read found no instance, the
// defaults are built directly; the service account is not asked again, so its
// failure cannot turn the defaults into an error.
func TestGetClusterSettings_CallerNoInstance_NoServiceAccountRead(t *testing.T) {
	f := newCallerSettingsFixture(t)
	require.NoError(t, f.dyn.Resource(models.DashboardConfigGVR).Namespace("dash-ns").Delete(context.Background(), "odh-dashboard-config", metav1.DeleteOptions{}))
	f.saDyn.PrependReactor("*", "*", func(k8stesting.Action) (bool, runtime.Object, error) {
		return true, nil, k8serrors.NewServiceUnavailable("service account read")
	})
	f.saDyn.ClearActions()

	req := httptest.NewRequest(http.MethodGet, "/api/cluster-settings", nil)
	req = reqWithIdentity(req, &k8s.RequestIdentity{UserID: "caller", Token: k8s.NewBearerToken("caller-token")})
	rr := httptest.NewRecorder()
	f.app.GetClusterSettingsHandler(rr, req, nil)
	require.Equal(t, http.StatusOK, rr.Code, rr.Body.String())
	assert.Empty(t, f.saDyn.Actions(), "no service-account read")
}

// putSettings sends PUT /api/cluster-settings as the caller.
func (f *callerSettingsFixture) putSettings(t *testing.T, s models.ClusterSettings) *httptest.ResponseRecorder {
	t.Helper()
	body, err := json.Marshal(s)
	require.NoError(t, err)
	req := httptest.NewRequest(http.MethodPut, "/api/cluster-settings", bytes.NewReader(body))
	req.Header.Set("Content-Type", "application/json")
	req = reqWithIdentity(req, &k8s.RequestIdentity{UserID: "caller", Token: k8s.NewBearerToken("caller-token")})
	rr := httptest.NewRecorder()
	f.app.UpdateClusterSettingsHandler(rr, req, nil)
	return rr
}

func (f *callerSettingsFixture) storedConfig(t *testing.T) map[string]any {
	t.Helper()
	obj, err := f.dyn.Resource(models.DashboardConfigGVR).Namespace("dash-ns").Get(context.Background(), "odh-dashboard-config", metav1.GetOptions{})
	require.NoError(t, err)
	return obj.Object
}

// enforcePatchResourceVersion makes the fake API server reject a merge patch
// whose metadata.resourceVersion is not the stored one, as a real one does.
func (f *callerSettingsFixture) enforcePatchResourceVersion() {
	f.dyn.PrependReactor("patch", "odhdashboardconfigs", func(a k8stesting.Action) (bool, runtime.Object, error) {
		var patch struct {
			Metadata struct {
				ResourceVersion string `json:"resourceVersion"`
			} `json:"metadata"`
		}
		_ = json.Unmarshal(a.(k8stesting.PatchAction).GetPatch(), &patch)
		obj, err := f.dyn.Tracker().Get(models.DashboardConfigGVR, "dash-ns", "odh-dashboard-config")
		if err != nil {
			return false, nil, nil
		}
		stored, _ := obj.(interface{ GetResourceVersion() string })
		if patch.Metadata.ResourceVersion != "" && stored != nil && stored.GetResourceVersion() != patch.Metadata.ResourceVersion {
			return true, nil, k8serrors.NewConflict(models.DashboardConfigGVR.GroupResource(), "odh-dashboard-config", errors.New("the object has been modified"))
		}
		return false, nil, nil
	})
}

// Review 6041827828 item 1: a save computed from an older OdhDashboardConfig
// must not undo another admin's change made while it was planning.
func TestUpdateClusterSettings_ConcurrentConfigChange_Conflict(t *testing.T) {
	f := newCallerSettingsFixture(t)
	cr, err := f.dyn.Resource(models.DashboardConfigGVR).Namespace("dash-ns").Get(context.Background(), "odh-dashboard-config", metav1.GetOptions{})
	require.NoError(t, err)
	cr.SetResourceVersion("1")
	require.NoError(t, f.dyn.Tracker().Update(models.DashboardConfigGVR, cr, "dash-ns"))
	f.enforcePatchResourceVersion()

	// While this save checks the ConfigMaps, a second admin disables KServe.
	once := false
	f.typed.PrependReactor("get", "configmaps", func(k8stesting.Action) (bool, runtime.Object, error) {
		if !once {
			once = true
			other := cr.DeepCopy()
			require.NoError(t, unstructured.SetNestedField(other.Object, true, "spec", "dashboardConfig", "disableKServe"))
			other.SetResourceVersion("2")
			require.NoError(t, f.dyn.Tracker().Update(models.DashboardConfigGVR, other, "dash-ns"))
		}
		return false, nil, nil
	})

	s := models.ClusterSettings{PVCSize: 20, CullerTimeout: 3600}
	s.ModelServingPlatformEnabled.KServe = true
	rr := f.putSettings(t, s)
	require.Equal(t, http.StatusOK, rr.Code, rr.Body.String())
	var result models.MutationResponse
	require.NoError(t, json.Unmarshal(rr.Body.Bytes(), &result))
	assert.False(t, result.Success, "a stale save is a conflict, not success")
	spec := f.storedConfig(t)["spec"].(map[string]any)["dashboardConfig"].(map[string]any)
	assert.Equal(t, true, spec["disableKServe"], "the other admin's change is kept")
}

// Adversarial review: with no OdhDashboardConfig instance, GET shows the
// defaults but PUT refuses with 404 (documented in the OpenAPI spec) and
// writes nothing.
func TestUpdateClusterSettings_CallerNoInstance_404NothingWritten(t *testing.T) {
	f := newCallerSettingsFixture(t)
	require.NoError(t, f.dyn.Resource(models.DashboardConfigGVR).Namespace("dash-ns").Delete(context.Background(), "odh-dashboard-config", metav1.DeleteOptions{}))
	f.typed.ClearActions()

	rr := f.put(t)
	assert.Equal(t, http.StatusNotFound, rr.Code, rr.Body.String())
	assert.False(t, f.dashboardConfigPatched())
	for _, a := range f.typed.Actions() {
		assert.NotContains(t, []string{"create", "update", "patch", "delete"}, a.GetVerb(), "nothing is written")
	}
}

// Review pass 4: a culler ConfigMap another save created after the read is reported
// before the OdhDashboardConfig patch, so the patch is not applied alongside
// the conflict.
func TestUpdateClusterSettings_ConfigMapChangedAfterRead_NoConfigPatch(t *testing.T) {
	f := newCallerSettingsFixture(t)
	added := false
	f.typed.PrependReactor("create", "selfsubjectaccessreviews", func(k8stesting.Action) (bool, runtime.Object, error) {
		if !added {
			added = true
			require.NoError(t, f.typed.Tracker().Add(&corev1.ConfigMap{ObjectMeta: metav1.ObjectMeta{
				Name: "notebook-controller-culler-config", Namespace: "dash-ns", ResourceVersion: "1",
			}}))
		}
		return false, nil, nil
	})

	rr := f.put(t)
	require.Equal(t, http.StatusOK, rr.Code, rr.Body.String())
	var result models.MutationResponse
	require.NoError(t, json.Unmarshal(rr.Body.Bytes(), &result))
	assert.False(t, result.Success)
	assert.False(t, f.dashboardConfigPatched(), "nothing is written when the plan no longer holds")
	for _, a := range f.typed.Actions() {
		assert.NotContains(t, []string{"create configmaps", "patch deployments"}, a.GetVerb()+" "+a.GetResource().Resource)
	}
}
