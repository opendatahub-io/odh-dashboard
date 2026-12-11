package helper

import (
	"cmp"
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"slices"
	"strconv"
	"strings"

	"github.com/kubeflow/hub/ui/bff/internal/models"
	corev1 "k8s.io/api/core/v1"
	"k8s.io/apimachinery/pkg/api/resource"
)

// ConversionOptions holds options for the conversion
type ConversionOptions struct {
	Name            string
	ContainerImage  string
	IncludeComments bool
	// EnvDefaults gives a variable's default when the runtime metadata has none for it.
	EnvDefaults map[string]string
}

type serverJSONEnvVars struct {
	Packages []struct {
		EnvironmentVariables []struct {
			Name string `json:"name"`
			// A string, a number or a boolean.
			Default any `json:"default"`
		} `json:"environmentVariables"`
	} `json:"packages"`
}

// ServerJSONEnvDefaults reads env defaults that catalog entries spell `default`, which the runtime metadata drops.
// Stopgap: remove once the catalog gives them as `defaultValue` (RHAI-135195).
func ServerJSONEnvDefaults(serverJSON map[string]interface{}) map[string]string {
	defaults := map[string]string{}
	raw, err := json.Marshal(serverJSON)
	if err != nil {
		return defaults
	}
	var parsed serverJSONEnvVars
	// A part of another shape is left empty and the rest is still read.
	var wrongShape *json.UnmarshalTypeError
	if err := json.Unmarshal(raw, &parsed); err != nil && !errors.As(err, &wrongShape) {
		return defaults
	}
	for _, pkg := range parsed.Packages {
		for _, envVar := range pkg.EnvironmentVariables {
			if envVar.Name == "" || envVar.Default == nil {
				continue
			}
			text := fmt.Sprint(envVar.Default)
			// JSON numbers decode to float64, which Sprint writes as 1e+06 from a million up.
			if number, ok := envVar.Default.(float64); ok {
				text = strconv.FormatFloat(number, 'f', -1, 64)
			}
			if _, seen := defaults[envVar.Name]; !seen && text != "" {
				defaults[envVar.Name] = text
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
		APIVersion: "mcp.x-k8s.io/v1",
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

	envVars := mergeEnvVars(metadata, opts.EnvDefaults)
	for _, envVar := range envVars {
		switch {
		case envVar.suppliedByKey:
			// processPrerequisites adds it as a reference; here too would put it in the CR twice.
		case envVar.defaultValue != nil:
			cr.Spec.Config.Env = append(cr.Spec.Config.Env, models.MCPEnvVar{Name: envVar.name, Value: *envVar.defaultValue})
		case envVar.required:
			cr.Spec.Config.Env = append(cr.Spec.Config.Env, models.MCPEnvVar{Name: envVar.name, Value: fmt.Sprintf("<%s>", envVar.name)})
		}
	}

	// Create optional environment variables separately
	var optionalEnvVars []models.MCPEnvVar
	if metadata != nil && len(metadata.OptionalEnvironmentVariables) > 0 {
		optionalEnvVars = make([]models.MCPEnvVar, 0, len(metadata.OptionalEnvironmentVariables))
		for _, envVar := range metadata.OptionalEnvironmentVariables {
			env := models.MCPEnvVar{
				Name: envVar.Name,
			}

			// Use default value if available, otherwise create a placeholder
			if envVar.DefaultValue != nil {
				env.Value = fmt.Sprintf("%v", *envVar.DefaultValue)
			} else {
				env.Value = fmt.Sprintf("<%s>", envVar.Name)
			}

			optionalEnvVars = append(optionalEnvVars, env)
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

	if sizes := recommendedSizes(metadata); len(sizes) > 0 {
		if cr.Spec.Runtime == nil {
			cr.Spec.Runtime = &models.MCPRuntimeSpec{}
		}
		// Limits equal requests until the catalog gives limits.
		cr.Spec.Runtime.Resources = &corev1.ResourceRequirements{Requests: sizes, Limits: sizes.DeepCopy()}
	}

	return &models.MCPServerConversionResult{
		MCPServer:            cr,
		EnvComments:          envComments,
		OptionalEnvVars:      optionalEnvVars,
		PrereqComments:       prereqComments,
		EnvironmentVariables: listedEnvVars(envVars),
	}
}

// listedEnvVars leaves out key-supplied variables: the user provides the Secret or ConfigMap instead.
func listedEnvVars(envVars []mergedEnvVar) []models.McpEnvVarMetadata {
	ordered := slices.DeleteFunc(slices.Clone(envVars), func(envVar mergedEnvVar) bool {
		return envVar.suppliedByKey
	})
	rank := func(envVar mergedEnvVar) int {
		if envVar.prerequisiteIndex < 0 {
			return math.MaxInt
		}
		return envVar.prerequisiteIndex
	}
	slices.SortStableFunc(ordered, func(a, b mergedEnvVar) int {
		return cmp.Compare(rank(a), rank(b))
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

type mergedEnvVar struct {
	name          string
	description   string
	required      bool
	defaultValue  *string
	suppliedByKey bool
	// -1 when the prerequisites list does not have it.
	prerequisiteIndex int
}

// mergeEnvVars merges the three env var lists into one entry per variable, in first-seen order.
// Catalog entries write the lists by hand and they can disagree; envVarMentions decides which wins.
func mergeEnvVars(metadata *models.McpRuntimeMetadata, defaults map[string]string) []mergedEnvVar {
	if metadata == nil {
		return nil
	}
	collected := envVarCollector{byName: map[string]*envVarMentions{}}
	collected.addRequiredList(metadata.RequiredEnvironmentVariables)
	collected.addOptionalList(metadata.OptionalEnvironmentVariables)
	if metadata.Prerequisites != nil {
		collected.addPrerequisitesList(metadata.Prerequisites.EnvironmentVariables)
	}
	supplied := envVarsSuppliedByKeys(metadata.Prerequisites)

	merged := make([]mergedEnvVar, 0, len(collected.inOrder))
	for _, mentions := range collected.inOrder {
		merged = append(merged, mergedEnvVar{
			name:              mentions.name,
			description:       mentions.description(),
			required:          mentions.isRequired(),
			defaultValue:      mentions.defaultOr(defaults),
			suppliedByKey:     supplied[mentions.name],
			prerequisiteIndex: mentions.prerequisiteIndex,
		})
	}
	return merged
}

type envVarMentions struct {
	name           string
	inRequiredList bool
	// The first flag its own entries set.
	requiredByOwnFlag *bool
	// The last flag the prerequisites list sets.
	requiredByPrerequisites *bool
	// -1 when the prerequisites list does not have it.
	prerequisiteIndex int
	// Of its first entry in any list, empty or not.
	firstDescription string
	// The last one the prerequisites list gives.
	prerequisitesDescription string
	// The first one any list gives.
	defaultValue *string
}

// isRequired prefers the prerequisites list (what the user is shown), then the variable's own flag, then its list.
func (m *envVarMentions) isRequired() bool {
	switch {
	case m.requiredByPrerequisites != nil:
		return *m.requiredByPrerequisites
	case m.requiredByOwnFlag != nil:
		return *m.requiredByOwnFlag
	default:
		return m.inRequiredList
	}
}

// description is the prerequisites list's when it has one, because that is what the user is shown.
func (m *envVarMentions) description() string {
	if m.prerequisitesDescription != "" {
		return m.prerequisitesDescription
	}
	return m.firstDescription
}

func (m *envVarMentions) defaultOr(fallbacks map[string]string) *string {
	if m.defaultValue != nil {
		return m.defaultValue
	}
	if fallback := fallbacks[m.name]; fallback != "" {
		return &fallback
	}
	return nil
}

type envVarCollector struct {
	byName  map[string]*envVarMentions
	inOrder []*envVarMentions
}

func (c *envVarCollector) mention(envVar models.McpEnvVarMetadata) *envVarMentions {
	mentions, ok := c.byName[envVar.Name]
	if !ok {
		mentions = &envVarMentions{name: envVar.Name, prerequisiteIndex: -1, firstDescription: envVar.Description}
		c.byName[envVar.Name] = mentions
		c.inOrder = append(c.inOrder, mentions)
	}
	// An empty default says nothing, so it must not stand in for a value the user owes.
	if mentions.defaultValue == nil && envVar.DefaultValue != nil && *envVar.DefaultValue != "" {
		mentions.defaultValue = envVar.DefaultValue
	}
	return mentions
}

func (c *envVarCollector) addRequiredList(envVars []models.McpEnvVarMetadata) {
	for _, envVar := range envVars {
		mentions := c.mention(envVar)
		mentions.inRequiredList = true
		if mentions.requiredByOwnFlag == nil {
			mentions.requiredByOwnFlag = envVar.Required
		}
	}
}

func (c *envVarCollector) addOptionalList(envVars []models.McpEnvVarMetadata) {
	for _, envVar := range envVars {
		mentions := c.mention(envVar)
		if mentions.requiredByOwnFlag == nil {
			mentions.requiredByOwnFlag = envVar.Required
		}
	}
}

func (c *envVarCollector) addPrerequisitesList(envVars []models.McpEnvVarMetadata) {
	for i, envVar := range envVars {
		mentions := c.mention(envVar)
		if mentions.prerequisiteIndex < 0 {
			mentions.prerequisiteIndex = i
		}
		if envVar.Required != nil {
			mentions.requiredByPrerequisites = envVar.Required
		}
		if envVar.Description != "" {
			mentions.prerequisitesDescription = envVar.Description
		}
	}
}

// envVarsSuppliedByKeys names variables set from Secret or ConfigMap keys; a mounted one sets none.
func envVarsSuppliedByKeys(prereqs *models.McpPrerequisites) map[string]bool {
	supplied := map[string]bool{}
	if prereqs == nil {
		return supplied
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
	return supplied
}

func keyEnvVarName(envVarName *string, key string) string {
	if envVarName != nil && *envVarName != "" {
		return *envVarName
	}
	return key
}

// noKeyRequired: a mount may be absent when the catalog lists its keys and requires none.
func noKeyRequired[K any](keys []K, required func(K) *bool) bool {
	return len(keys) > 0 && !slices.ContainsFunc(keys, func(key K) bool {
		flag := required(key)
		return flag != nil && *flag
	})
}

func recommendedSizes(metadata *models.McpRuntimeMetadata) corev1.ResourceList {
	if metadata == nil || metadata.RecommendedResources == nil || metadata.RecommendedResources.Recommended == nil {
		return nil
	}
	tier := metadata.RecommendedResources.Recommended
	sizes := corev1.ResourceList{}
	for name, value := range map[corev1.ResourceName]*string{
		corev1.ResourceCPU:    tier.CPU,
		corev1.ResourceMemory: tier.Memory,
	} {
		if value == nil {
			continue
		}
		if quantity, err := resource.ParseQuantity(strings.TrimSpace(*value)); err == nil && quantity.Sign() >= 0 {
			sizes[name] = quantity
		}
	}
	return sizes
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
			source := map[string]interface{}{"secretName": secret.Name}
			if noKeyRequired(secret.Keys, func(key models.McpSecretKey) *bool { return key.Required }) {
				source["optional"] = true
			}
			mount := models.MCPStorageMount{
				Path: mountPath,
				Source: models.MCPStorageSource{
					Type:   "Secret",
					Secret: &source,
				},
			}
			cr.Spec.Config.Storage = append(cr.Spec.Config.Storage, mount)
		} else {
			// Map secret keys to environment variables via secretKeyRef
			for _, key := range secret.Keys {
				envName := keyEnvVarName(key.EnvVarName, key.Key)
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
			source := map[string]interface{}{"name": cm.Name}
			if noKeyRequired(cm.Keys, func(key models.McpConfigMapKey) *bool { return key.Required }) {
				source["optional"] = true
			}
			mount := models.MCPStorageMount{
				Path: mountPath,
				Source: models.MCPStorageSource{
					Type:      "ConfigMap",
					ConfigMap: &source,
				},
			}
			cr.Spec.Config.Storage = append(cr.Spec.Config.Storage, mount)
		} else {
			// Map ConfigMap keys to environment variables via configMapKeyRef
			for _, key := range cm.Keys {
				envName := keyEnvVarName(key.EnvVarName, key.Key)
				ref := &corev1.ConfigMapKeySelector{
					LocalObjectReference: corev1.LocalObjectReference{
						Name: cm.Name,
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
