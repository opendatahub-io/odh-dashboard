package handlers

import (
	"context"
	"fmt"
	"net/http"
	"regexp"
	"strings"

	"github.com/julienschmidt/httprouter"

	"github.com/kubeflow/hub/ui/bff/internal/api"
	"github.com/kubeflow/hub/ui/bff/internal/models"
	redhatrepos "github.com/kubeflow/hub/ui/bff/internal/redhat/repositories"
)

type McpServerDeployReadinessEnvelope api.Envelope[models.McpServerDeployReadiness, api.None]

// Keep this ID in sync with the route key in internal/api/app.go.
const mcpDeployReadinessGetHandlerID = api.HandlerID("mcpDeployment:readiness:get")

// openShiftMcpServerImageRepository matches the last path segment of the MCP server for
// Red Hat OpenShift image repository (for example openshift-mcp-server-rhel9), on any
// registry or organization, so mirrored images match too.
var openShiftMcpServerImageRepository = regexp.MustCompile(`^openshift-mcp-server(-rhel[0-9]+)?$`)

var newMcpLifecycleOperatorReader = func(app *api.App) redhatrepos.MCPLifecycleOperatorReader {
	if app != nil && app.Config().MockK8Client {
		return redhatrepos.StaticMCPLifecycleOperatorReader{Object: redhatrepos.NewMockMCPLifecycleOperator()}
	}
	return redhatrepos.NewServiceAccountMCPLifecycleOperatorReader()
}

func init() {
	api.RegisterHandlerOverride(mcpDeployReadinessGetHandlerID, overrideMcpDeployReadiness)
}

// mcpImageRequiresGateway reports whether deploying the given image requires an MCP
// gateway. Only the image decides: it is what gets deployed, while catalog and MCP registry
// names can be reused for other images or changed for this one.
//
// Deprecated: RHOAI 3.6 stopgap for RHAISTRAT-2790 that hardcodes the MCP server for Red
// Hat OpenShift. Replace with catalog metadata that declares the prerequisite (RHAI-23039);
// do not add more images here.
func mcpImageRequiresGateway(image string) bool {
	return isOpenShiftMcpServerImage(image)
}

// isOpenShiftMcpServerImage reports whether an image reference points to the MCP server
// for Red Hat OpenShift, ignoring the registry, organization, tag, and digest.
func isOpenShiftMcpServerImage(ref string) bool {
	ref = strings.ToLower(strings.TrimSpace(ref))
	for _, scheme := range []string{"oci://", "docker://"} {
		ref = strings.TrimPrefix(ref, scheme)
	}
	if i := strings.Index(ref, "@"); i >= 0 {
		ref = ref[:i]
	}
	if i := strings.LastIndex(ref, "/"); i >= 0 {
		ref = ref[i+1:]
	}
	if i := strings.Index(ref, ":"); i >= 0 {
		ref = ref[:i]
	}
	return openShiftMcpServerImageRepository.MatchString(ref)
}

// evaluateMcpGatewayReadiness reads the MCPLifecycleOperator CR with the BFF service
// account and decides whether a server that requires an MCP gateway can be deployed.
func evaluateMcpGatewayReadiness(ctx context.Context, app *api.App, reader redhatrepos.MCPLifecycleOperatorReader, logArgs ...any) models.McpServerDeployReadiness {
	obj, getErr := reader.Get(ctx)
	readiness, evalErr := redhatrepos.EvaluateMcpGatewayReadiness(obj, getErr)
	if evalErr != nil {
		app.Logger().Error("MCP gateway readiness check failed; blocking deploy", append(logArgs, "error", evalErr)...)
	}
	return readiness
}

// overrideMcpDeployReadiness reports whether an MCP server image can be deployed to a
// namespace and, when it needs an MCP gateway, which gateways are available.
func overrideMcpDeployReadiness(app *api.App, _ func() httprouter.Handle) httprouter.Handle {
	reader := newMcpLifecycleOperatorReader(app)
	configMapsChecker := newConfigMapsAccessChecker(app)

	return app.AttachNamespace(func(w http.ResponseWriter, r *http.Request, _ httprouter.Params) {
		namespace, ok := namespaceFromContext(app, w, r)
		if !ok {
			return
		}

		image := strings.TrimSpace(r.URL.Query().Get("image"))
		if image == "" {
			app.BadRequest(w, r, fmt.Errorf("image is required"))
			return
		}

		// Other images need nothing, and saying so reveals nothing, so only the gated image
		// needs the access check (as on create). Otherwise a caller without create access
		// would see a failed check for every server.
		readiness := models.McpServerDeployReadiness{Deployable: true}
		if mcpImageRequiresGateway(image) { //nolint:staticcheck // Deprecated helper is used until catalog metadata exists.
			// The gateway status is read with the BFF service account, so check the caller's
			// own permission to deploy here for every auth method. Deploying with a gateway
			// also creates a ConfigMap, and an answer of "deployable" has to cover that too.
			if !requireMcpServersAccess(app, w, r, namespace, "create") {
				return
			}
			if !requireConfigMapsCreateAccess(app, w, r, configMapsChecker, namespace) {
				return
			}
			readiness = evaluateMcpGatewayReadiness(r.Context(), app, reader, "namespace", namespace, "image", image)
		}

		if err := app.WriteJSON(w, http.StatusOK, McpServerDeployReadinessEnvelope{Data: readiness}, nil); err != nil {
			app.ServerError(w, r, err)
		}
	})
}
