package api

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"

	"github.com/julienschmidt/httprouter"
	"github.com/opendatahub-io/odh-dashboard/distributions/core-bff/bff/internal/models"
	k8serrors "k8s.io/apimachinery/pkg/api/errors"
	"k8s.io/apimachinery/pkg/api/meta"
	"k8s.io/apimachinery/pkg/types"
)

type clusterSettingsResponse struct {
	*models.ClusterSettings
	// The pointer overrides the embedded bool so JSON can omit an unavailable flag and still encode false.
	UserTrackingEnabled *bool `json:"userTrackingEnabled,omitempty"`
}

// GetClusterSettingsHandler returns cluster settings derived from DashboardConfig and ConfigMaps.
func (app *App) GetClusterSettingsHandler(w http.ResponseWriter, r *http.Request, _ httprouter.Params) {
	ctx := r.Context()

	// On xKS a denied caller read returns 403. A missing instance shows defaults
	// without a second read by the service account.
	dashConfig, err := app.repositories.DashboardConfig.GetAdminDashboardConfig(
		ctx, app.config.Namespace, app.config.DashboardConfigName,
	)
	if k8serrors.IsNotFound(err) || meta.IsNoMatchError(err) {
		dashConfig, err = app.repositories.DashboardConfig.DefaultDashboardConfig()
	}
	if err != nil {
		app.serverErrorResponse(w, r, err)
		return
	}

	settings, err := app.repositories.ClusterSettings.GetClusterSettings(ctx, app.config.Namespace, dashConfig)
	if err != nil {
		app.serverErrorResponse(w, r, err)
		return
	}

	response := clusterSettingsResponse{ClusterSettings: settings}
	if !settings.UserTrackingOmitted {
		response.UserTrackingEnabled = &settings.UserTrackingEnabled
	}
	if err := app.WriteJSON(w, http.StatusOK, response, nil); err != nil {
		app.serverErrorResponse(w, r, err)
	}
}

// UpdateClusterSettingsHandler updates cluster settings.
func (app *App) UpdateClusterSettingsHandler(w http.ResponseWriter, r *http.Request, _ httprouter.Params) {
	ctx := r.Context()

	var body json.RawMessage
	if err := app.ReadJSON(w, r, &body); err != nil {
		app.badRequestResponse(w, r, err)
		return
	}
	if app.config.PlatformType.IsXKS() {
		if enabled := trackingOnlyUpdate(body); enabled != nil {
			if err := app.repositories.ClusterSettings.UpdateUserTracking(ctx, app.config.Namespace, *enabled); err != nil {
				app.clusterSettingsFailure(w, r, "unable to update user tracking", err)
				return
			}
			writeClusterSettingsSuccess(app, w, r)
			return
		}
	}

	var request struct {
		models.ClusterSettings
		UserTrackingEnabled *bool `json:"userTrackingEnabled"`
	}
	if err := decodeJSON(bytes.NewReader(body), &request); err != nil {
		app.badRequestResponse(w, r, err)
		return
	}
	settings := request.ClusterSettings
	settings.UserTrackingOmitted = request.UserTrackingEnabled == nil
	if request.UserTrackingEnabled != nil {
		settings.UserTrackingEnabled = *request.UserTrackingEnabled
	}

	if err := validateClusterSettings(&settings); err != nil {
		app.badRequestResponse(w, r, err)
		return
	}

	// On xKS the write is computed from the caller's own read, so a caller who
	// cannot read the configuration is refused before anything is written.
	currentConfig, err := app.repositories.DashboardConfig.GetAdminDashboardConfig(
		ctx, app.config.Namespace, app.config.DashboardConfigName,
	)
	if err != nil {
		app.serverErrorResponse(w, r, fmt.Errorf("failed to get current config: %w", err))
		return
	}

	patchBytes, err := app.repositories.ClusterSettings.BuildDashboardConfigPatch(&settings, currentConfig)
	if err != nil {
		writeClusterSettingsError(app, w, r, fmt.Sprintf("failed to build config patch: %v", err))
		return
	}

	// The update is several separate writes. Plan them once; on xKS the plan
	// also checks the caller may make all of them before the first one, so a
	// denial cannot leave a partial change. Only the planned writes are executed.
	plan, err := app.repositories.ClusterSettings.PlanUpdate(
		ctx, app.config.Namespace, app.config.DashboardConfigName, &settings, currentConfig,
	)
	if err != nil {
		app.clusterSettingsFailure(w, r, "unable to update cluster settings", err)
		return
	}

	// Report a ConfigMap another save changed since the read before the first
	// write, so the configuration patch is not applied alongside a conflict.
	if err := app.repositories.ClusterSettings.VerifyPlanStillHolds(ctx, app.config.Namespace, plan); err != nil {
		app.clusterSettingsFailure(w, r, "unable to update cluster settings", err)
		return
	}

	if _, err := app.repositories.DashboardConfig.PatchRawDashboardConfig(
		ctx, app.config.Namespace, app.config.DashboardConfigName, patchBytes, types.MergePatchType,
	); err != nil {
		app.clusterSettingsFailure(w, r, "unable to update cluster settings", err)
		return
	}

	if err := app.repositories.ClusterSettings.UpdateConfigMaps(ctx, app.config.Namespace, plan); err != nil {
		app.clusterSettingsFailure(w, r, "unable to update cluster settings", err)
		return
	}

	writeClusterSettingsSuccess(app, w, r)
}

// trackingOnlyUpdate recognizes exactly one field in an already validated JSON value.
func trackingOnlyUpdate(body json.RawMessage) *bool {
	dec := json.NewDecoder(bytes.NewReader(body))
	if token, err := dec.Token(); err != nil || token != json.Delim('{') {
		return nil
	}
	if field, err := dec.Token(); err != nil || field != "userTrackingEnabled" {
		return nil
	}
	var enabled *bool
	if err := dec.Decode(&enabled); err != nil || dec.More() {
		return nil
	}
	return enabled
}

func writeClusterSettingsSuccess(app *App, w http.ResponseWriter, r *http.Request) {
	result := &models.MutationResponse{Success: true}
	if err := app.WriteJSON(w, http.StatusOK, result, nil); err != nil {
		app.serverErrorResponse(w, r, err)
	}
}

// clusterSettingsFailure writes a failed update. Under the caller policy an
// authorization error is surfaced through the error contract (401/403); every
// other failure keeps the legacy 200 response with success=false.
func (app *App) clusterSettingsFailure(w http.ResponseWriter, r *http.Request, msg string, err error) {
	if app.repositories.ClusterSettings.SurfacesAuthFailure(err) {
		app.serverErrorResponse(w, r, err)
		return
	}
	writeClusterSettingsError(app, w, r, fmt.Sprintf("%s: %v", msg, err))
}

func writeClusterSettingsError(app *App, w http.ResponseWriter, r *http.Request, msg string) {
	result := &models.MutationResponse{Success: false, Error: msg}
	if err := app.WriteJSON(w, http.StatusOK, result, nil); err != nil {
		app.serverErrorResponse(w, r, err)
	}
}

const (
	deploymentStrategyRolling  = "rolling"
	deploymentStrategyRecreate = "recreate"
)

var validDeploymentStrategies = map[string]bool{
	"":                         true,
	deploymentStrategyRolling:  true,
	deploymentStrategyRecreate: true,
}

func validateClusterSettings(s *models.ClusterSettings) error {
	if s.PVCSize <= 0 {
		return errors.New("pvcSize must be greater than 0")
	}
	if s.CullerTimeout < 0 {
		return errors.New("cullerTimeout must not be negative")
	}
	if s.CullerTimeout > 0 && s.CullerTimeout%60 != 0 {
		return errors.New("cullerTimeout must be a multiple of 60 seconds")
	}
	if !validDeploymentStrategies[s.DefaultDeploymentStrategy] {
		return fmt.Errorf("invalid defaultDeploymentStrategy: %q", s.DefaultDeploymentStrategy)
	}
	return nil
}
