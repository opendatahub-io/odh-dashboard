package helper

import (
	"fmt"
	"slices"
	"strconv"
	"strings"

	"github.com/kubeflow/hub/ui/bff/internal/models"
	corev1 "k8s.io/api/core/v1"
)

// ConversionOptions holds options for the conversion
type ConversionOptions struct {
	Name            string
	ContainerImage  string
	IncludeComments bool
	// EnvDefaults gives a variable's default when the runtime metadata has none for it.
	EnvDefaults map[string]string
}

// ServerJSONEnvDefaults returns the default of each environment variable in the server.json
// packages. Catalog entries spell the field `default`, which the catalog service keeps there
// and drops from the runtime metadata.
func ServerJSONEnvDefaults(serverJSON map[string]interface{}) map[string]string {
	defaults := map[string]string{}
	packages, _ := serverJSON["packages"].([]interface{})
	for _, pkg := range packages {
		pkgMap, _ := pkg.(map[string]interface{})
		envVars, _ := pkgMap["environmentVariables"].([]interface{})
		for _, envVar := range envVars {
			envVarMap, _ := envVar.(map[string]interface{})
			name, _ := envVarMap["name"].(string)
			value, hasDefault := envVarMap["default"]
			if name == "" || !hasDefault || value == nil {
				continue
			}
			text := fmt.Sprint(value)
			// JSON numbers decode to float64, which Sprint writes as 1e+06 from a million up.
			if number, ok := value.(float64); ok {
				text = strconv.FormatFloat(number, 'f', -1, 64)
			}
			if _, seen := defaults[name]; !seen && text != "" {
				defaults[name] = text
			}
		}
	}
	return defaults
}

// ConvertToMCPServer converts runtime metadata to an MCPServer CR
func ConvertToMCPServer(metadata *models.McpRuntimeMetadata, opts ConversionOptions) *models.MCPServerConversionResult {
	port := int32(0)
	if metadata != nil && metadata.DefaultPort != nil {
		port = *metadata.DefaultPort
	}

	cr := &models.MCPServer{
		APIVersion: "mcp.x-k8s.io/v1alpha1",
		Kind:       "MCPServer",
		Metadata: models.MCPMetadata{
			Name: opts.Name,
		},
		Spec: models.MCPServerSpec{
			Source: models.MCPSourceSpec{
				Type: "ContainerImage",
				ContainerImage: &models.MCPContainerImage{
					Ref: opts.ContainerImage,
				},
			},
			Config: models.MCPConfigSpec{
				Port: port,
			},
		},
	}

	// Set default port if not specified
	if cr.Spec.Config.Port == 0 {
		cr.Spec.Config.Port = 8080
	}

	// Set MCP path: prefer mcpPath, then default "/mcp"
	mcpPath := ""
	if metadata != nil && metadata.McpPath != nil {
		mcpPath = *metadata.McpPath
	}
	switch {
	case mcpPath != "":
		cr.Spec.Config.Path = mcpPath
	default:
		cr.Spec.Config.Path = "/mcp"
	}

	// Add default arguments
	if metadata != nil && len(metadata.DefaultArgs) > 0 {
		cr.Spec.Config.Arguments = metadata.DefaultArgs
	}

	// Build environment variable documentation comments
	var envComments []string

	if metadata != nil && len(metadata.RequiredEnvironmentVariables) > 0 {
		envComments = append(envComments, "Required environment variables:")
		for _, envVar := range metadata.RequiredEnvironmentVariables {
			envComments = append(envComments, fmt.Sprintf("  - %s: %s", envVar.Name, envVar.Description))
			if envVar.Example != nil && *envVar.Example != "" {
				envComments = append(envComments, fmt.Sprintf("    Example: %s", *envVar.Example))
			}
		}
	}

	if metadata != nil && len(metadata.OptionalEnvironmentVariables) > 0 {
		if len(envComments) > 0 {
			envComments = append(envComments, "")
		}
		envComments = append(envComments, "Optional environment variables:")
		for _, envVar := range metadata.OptionalEnvironmentVariables {
			envComments = append(envComments, fmt.Sprintf("  - %s: %s", envVar.Name, envVar.Description))
			if envVar.DefaultValue != nil {
				envComments = append(envComments, fmt.Sprintf("    Default: %v", *envVar.DefaultValue))
			}
		}
	}

	// Write the variables the catalog describes. Its three lists are merged first, so the
	// result agrees with the prerequisites shown to the user whichever list a variable is in.
	var optionalEnvVars []models.MCPEnvVar
	envVars := mergeEnvVars(metadata, opts.EnvDefaults)
	for _, envVar := range envVars {
		switch {
		case envVar.supplied:
			// processPrerequisites adds it as a reference; here too would put it in the CR twice.
		case envVar.defaultValue != nil:
			cr.Spec.Config.Env = append(cr.Spec.Config.Env, models.MCPEnvVar{Name: envVar.name, Value: *envVar.defaultValue})
		case envVar.required:
			cr.Spec.Config.Env = append(cr.Spec.Config.Env, models.MCPEnvVar{Name: envVar.name, Value: fmt.Sprintf("<%s>", envVar.name)})
		default:
			// Optional and without a default: left for the user to add.
			optionalEnvVars = append(optionalEnvVars, models.MCPEnvVar{Name: envVar.name, Value: fmt.Sprintf("<%s>", envVar.name)})
		}
	}

	// Process prerequisites
	var prereqComments []string
	if metadata != nil && metadata.Prerequisites != nil {
		prereqComments = processPrerequisites(cr, metadata.Prerequisites)
	}

	// Explicit storage overrides prerequisite mounts at the same path.
	if metadata != nil {
		for _, m := range metadata.Storage {
			mount := models.MCPStorageMount{
				Path: m.Path,
				Source: models.MCPStorageSource{
					Type:      string(m.Source.Type),
					EmptyDir:  m.Source.EmptyDir,
					ConfigMap: m.Source.ConfigMap,
					Secret:    m.Source.Secret,
				},
			}
			if m.Permissions != nil {
				mount.Permissions = string(*m.Permissions)
			}
			if i := slices.IndexFunc(cr.Spec.Config.Storage, func(existing models.MCPStorageMount) bool {
				return existing.Path == mount.Path
			}); i >= 0 {
				cr.Spec.Config.Storage[i] = mount
			} else {
				cr.Spec.Config.Storage = append(cr.Spec.Config.Storage, mount)
			}
		}
	}

	// Default to writable /tmp unless a mount is already configured there.
	// Other writable paths must be declared in runtimeMetadata.storage.
	if metadata != nil && metadata.Capabilities != nil &&
		metadata.Capabilities.RequiresFileSystem != nil && *metadata.Capabilities.RequiresFileSystem &&
		!hasStorageMountAtPath(cr.Spec.Config.Storage, "/tmp") {
		cr.Spec.Config.Storage = append(cr.Spec.Config.Storage, models.MCPStorageMount{
			Path:        "/tmp",
			Permissions: "ReadWrite",
			Source: models.MCPStorageSource{
				Type:     "EmptyDir",
				EmptyDir: &map[string]interface{}{},
			},
		})
	}

	return &models.MCPServerConversionResult{
		MCPServer:            cr,
		EnvComments:          envComments,
		OptionalEnvVars:      optionalEnvVars,
		PrereqComments:       prereqComments,
		EnvironmentVariables: listedEnvVars(envVars),
	}
}

// listedEnvVars is the merged variables the user sets in the YAML, as the deploy modal lists
// them: the ones the prerequisites list names first, in its order, then the rest in the order
// they were merged. A variable that a Secret or ConfigMap key supplies is left out. The CR
// references that key, so the Secret or ConfigMap is what the user has to provide.
func listedEnvVars(envVars []mergedEnvVar) []models.McpEnvVarMetadata {
	ordered := slices.DeleteFunc(slices.Clone(envVars), func(envVar mergedEnvVar) bool {
		return envVar.supplied
	})
	slices.SortStableFunc(ordered, func(a, b mergedEnvVar) int {
		switch {
		case a.prerequisiteIndex >= 0 && b.prerequisiteIndex >= 0:
			return a.prerequisiteIndex - b.prerequisiteIndex
		case a.prerequisiteIndex >= 0:
			return -1
		case b.prerequisiteIndex >= 0:
			return 1
		default:
			return 0
		}
	})
	listed := make([]models.McpEnvVarMetadata, 0, len(ordered))
	for _, envVar := range ordered {
		required := envVar.required
		listed = append(listed, models.McpEnvVarMetadata{
			Name:        envVar.name,
			Description: envVar.description,
			Required:    &required,
		})
	}
	return listed
}

// mergedEnvVar is one environment variable as the catalog's lists describe it together.
type mergedEnvVar struct {
	name         string
	description  string
	required     bool
	defaultValue *string
	// A Secret or ConfigMap key supplies it, so the CR sets it with a reference to that key.
	supplied bool
	// Position in the prerequisites list, or -1 when only the other two lists have it.
	prerequisiteIndex int
}

// mergeEnvVars combines requiredEnvironmentVariables, optionalEnvironmentVariables and
// prerequisites.environmentVariables into one entry per variable, in the order they first
// appear. The schema defines the prerequisites list as the other two combined, but catalog
// entries write the three by hand and they can disagree, so:
//
//   - whether a variable is required comes from the prerequisites list when it says so,
//     because that is what the user is shown; otherwise from the entry's own flag, and
//     failing that from the list it is in;
//   - the description is the prerequisites list's when it has one, for the same reason;
//   - the default is the first one any list gives, and failing that the one in defaults.
func mergeEnvVars(metadata *models.McpRuntimeMetadata, defaults map[string]string) []mergedEnvVar {
	if metadata == nil {
		return nil
	}
	type entry struct {
		inRequiredList    bool
		ownFlag           *bool
		prerequisiteIndex int
		prerequisite      *bool
		description       string
		defaultValue      *string
	}
	entries := map[string]*entry{}
	var order []string
	get := func(envVar models.McpEnvVarMetadata) *entry {
		e, ok := entries[envVar.Name]
		if !ok {
			e = &entry{prerequisiteIndex: -1, description: envVar.Description}
			entries[envVar.Name] = e
			order = append(order, envVar.Name)
		}
		// An empty default says nothing, so it must not stand in for a value the user owes.
		if e.defaultValue == nil && envVar.DefaultValue != nil && *envVar.DefaultValue != "" {
			e.defaultValue = envVar.DefaultValue
		}
		return e
	}
	fromList := func(envVars []models.McpEnvVarMetadata, requiredList bool) {
		for _, envVar := range envVars {
			e := get(envVar)
			e.inRequiredList = e.inRequiredList || requiredList
			if e.ownFlag == nil {
				e.ownFlag = envVar.Required
			}
		}
	}
	fromList(metadata.RequiredEnvironmentVariables, true)
	fromList(metadata.OptionalEnvironmentVariables, false)

	supplied := map[string]bool{}
	if prereqs := metadata.Prerequisites; prereqs != nil {
		for i, envVar := range prereqs.EnvironmentVariables {
			e := get(envVar)
			if e.prerequisiteIndex < 0 {
				e.prerequisiteIndex = i
			}
			if envVar.Required != nil {
				e.prerequisite = envVar.Required
			}
			if envVar.Description != "" {
				e.description = envVar.Description
			}
		}
		for _, secret := range prereqs.Secrets {
			if secret.MountAsFile != nil && *secret.MountAsFile {
				continue
			}
			for _, key := range secret.Keys {
				supplied[keyEnvVarName(key.EnvVarName, key.Key)] = true
			}
		}
		for _, cm := range prereqs.ConfigMaps {
			if cm.MountAsFile != nil && *cm.MountAsFile {
				continue
			}
			for _, key := range cm.Keys {
				supplied[keyEnvVarName(key.EnvVarName, key.Key)] = true
			}
		}
	}

	merged := make([]mergedEnvVar, 0, len(order))
	for _, name := range order {
		e := entries[name]
		required := e.inRequiredList
		switch {
		case e.prerequisite != nil:
			required = *e.prerequisite
		case e.ownFlag != nil:
			required = *e.ownFlag
		}
		defaultValue := e.defaultValue
		if fallback, ok := defaults[name]; ok && fallback != "" && defaultValue == nil {
			defaultValue = &fallback
		}
		merged = append(merged, mergedEnvVar{
			name:              name,
			description:       e.description,
			required:          required,
			defaultValue:      defaultValue,
			supplied:          supplied[name],
			prerequisiteIndex: e.prerequisiteIndex,
		})
	}
	return merged
}

// keyEnvVarName is the environment variable a Secret or ConfigMap key is exposed as.
func keyEnvVarName(envVarName *string, key string) string {
	if envVarName != nil && *envVarName != "" {
		return *envVarName
	}
	return key
}

func hasStorageMountAtPath(mounts []models.MCPStorageMount, path string) bool {
	for _, m := range mounts {
		if m.Path == path {
			return true
		}
	}
	return false
}

// ExtractContainerImage finds the first OCI artifact URI and strips the oci:// prefix.
// Falls back to the first artifact's URI if no OCI artifact is found.
func ExtractContainerImage(artifacts []models.McpArtifact) string {
	for _, a := range artifacts {
		if strings.HasPrefix(a.URI, "oci://") {
			return strings.TrimPrefix(a.URI, "oci://")
		}
	}
	if len(artifacts) > 0 {
		return artifacts[0].URI
	}
	return ""
}

// processPrerequisites maps prerequisite metadata into the MCPServer CR and returns
// YAML comments describing the resources the user must create before applying the CR.
func processPrerequisites(cr *models.MCPServer, prereqs *models.McpPrerequisites) []string {
	var comments []string
	comments = append(comments, "Prerequisites - create these resources before applying this CR:")
	comments = append(comments, "")

	// --- ServiceAccount ---
	if prereqs.ServiceAccount != nil && prereqs.ServiceAccount.Required != nil && *prereqs.ServiceAccount.Required {
		sa := prereqs.ServiceAccount
		saName := ""
		if sa.SuggestedName != nil {
			saName = *sa.SuggestedName
		}
		if saName == "" {
			saName = cr.Metadata.Name + "-sa"
		}

		// Set on the CR
		if cr.Spec.Runtime == nil {
			cr.Spec.Runtime = &models.MCPRuntimeSpec{}
		}
		if cr.Spec.Runtime.Security == nil {
			cr.Spec.Runtime.Security = &models.MCPSecuritySpec{}
		}
		cr.Spec.Runtime.Security.ServiceAccountName = saName

		comments = append(comments, "ServiceAccount:")
		comments = append(comments, fmt.Sprintf("  kubectl create serviceaccount %s -n %s", saName, cr.Metadata.Namespace))
		if sa.Hint != nil && *sa.Hint != "" {
			comments = append(comments, fmt.Sprintf("  RBAC hint: %s", *sa.Hint))
		}
		comments = append(comments, "")
	}

	// --- Secrets ---
	for _, secret := range prereqs.Secrets {
		comments = append(comments, fmt.Sprintf("Secret '%s':", secret.Name))
		if secret.Description != "" {
			comments = append(comments, fmt.Sprintf("  %s", secret.Description))
		}
		if len(secret.Keys) > 0 {
			comments = append(comments, "  Keys:")
			for _, key := range secret.Keys {
				reqLabel := ""
				if key.Required != nil && *key.Required {
					reqLabel = " (required)"
				}
				comments = append(comments, fmt.Sprintf("    - %s: %s%s", key.Key, key.Description, reqLabel))
			}
		}
		comments = append(comments, "")

		if secret.MountAsFile != nil && *secret.MountAsFile {
			// Mount the secret as a file volume
			mountPath := ""
			if secret.MountPath != nil {
				mountPath = *secret.MountPath
			}
			mount := models.MCPStorageMount{
				Path: mountPath,
				Source: models.MCPStorageSource{
					Type:   "Secret",
					Secret: &map[string]interface{}{"secretName": secret.Name},
				},
			}
			cr.Spec.Config.Storage = append(cr.Spec.Config.Storage, mount)
		} else {
			// Map secret keys to environment variables via secretKeyRef
			for _, key := range secret.Keys {
				envName := ""
				if key.EnvVarName != nil {
					envName = *key.EnvVarName
				}
				if envName == "" {
					envName = key.Key
				}
				ref := &corev1.SecretKeySelector{
					LocalObjectReference: corev1.LocalObjectReference{
						Name: secret.Name,
					},
					Key: key.Key,
				}
				// Without this the operator rejects the server while an optional key is missing.
				if key.Required == nil || !*key.Required {
					optional := true
					ref.Optional = &optional
				}
				env := models.MCPEnvVar{
					Name:      envName,
					ValueFrom: &corev1.EnvVarSource{SecretKeyRef: ref},
				}
				cr.Spec.Config.Env = append(cr.Spec.Config.Env, env)
			}
		}
	}

	// --- ConfigMaps ---
	for _, cm := range prereqs.ConfigMaps {
		comments = append(comments, fmt.Sprintf("ConfigMap '%s':", cm.Name))
		if cm.Description != "" {
			comments = append(comments, fmt.Sprintf("  %s", cm.Description))
		}
		if len(cm.Keys) > 0 {
			comments = append(comments, "  Keys:")
			for _, key := range cm.Keys {
				reqLabel := ""
				if key.Required != nil && *key.Required {
					reqLabel = " (required)"
				}
				comments = append(comments, fmt.Sprintf("    - %s: %s%s", key.Key, key.Description, reqLabel))
				if key.DefaultContent != nil && *key.DefaultContent != "" {
					comments = append(comments, "      Default content available in catalog metadata")
				}
			}
		}
		comments = append(comments, "")

		if cm.MountAsFile != nil && *cm.MountAsFile {
			// Mount the ConfigMap as a file volume
			mountPath := ""
			if cm.MountPath != nil {
				mountPath = *cm.MountPath
			}
			mount := models.MCPStorageMount{
				Path: mountPath,
				Source: models.MCPStorageSource{
					Type:      "ConfigMap",
					ConfigMap: &map[string]interface{}{"name": cm.Name},
				},
			}
			cr.Spec.Config.Storage = append(cr.Spec.Config.Storage, mount)
		} else {
			// Map ConfigMap keys to environment variables via configMapKeyRef
			for _, key := range cm.Keys {
				envName := ""
				if key.EnvVarName != nil {
					envName = *key.EnvVarName
				}
				if envName == "" {
					envName = key.Key
				}
				ref := &corev1.ConfigMapKeySelector{
					LocalObjectReference: corev1.LocalObjectReference{
						Name: cm.Name,
					},
					Key: key.Key,
				}
				// As for a Secret key: the operator rejects the server while an optional key is missing.
				if key.Required == nil || !*key.Required {
					optional := true
					ref.Optional = &optional
				}
				env := models.MCPEnvVar{
					Name:      envName,
					ValueFrom: &corev1.EnvVarSource{ConfigMapKeyRef: ref},
				}
				cr.Spec.Config.Env = append(cr.Spec.Config.Env, env)
			}
		}
	}

	// --- Custom Resources ---
	if len(prereqs.CustomResources) > 0 {
		comments = append(comments, "Additional resources:")
		for _, res := range prereqs.CustomResources {
			comments = append(comments, fmt.Sprintf("  - %s", res))
		}
		comments = append(comments, "")
	}

	return comments
}
