import { isEqual } from 'lodash-es';
import { parse, stringify } from 'yaml';
import { z } from 'zod';
import { removeManagedFields } from './removeManagedFields';
import { DeploymentAssemblyResources } from '../../../../extension-points/deployment-wizard';

export type YamlKindReference = {
  apiVersion: string;
  group: string;
  version: string;
  kind: string;
};

export const getKindReferenceKey = (kindReference: YamlKindReference | null): string | null =>
  kindReference ? `${kindReference.group}::${kindReference.version}::${kindReference.kind}` : null;

// Validate the location fields the wizard reads before handing YAML to the deployment extension.
const llmInferenceServiceLocationSchema = z.object({
  model: z.object({ uri: z.string(), name: z.string().optional() }).optional(),
  baseRefs: z.array(z.object({ name: z.string().optional() })).optional(),
});

// The wizard requires named, namespaced resources.
const kubernetesResourceSchema = z
  .object({
    apiVersion: z.string().min(1),
    kind: z.string().min(1),
    metadata: z
      .object({
        name: z.string().min(1),
        namespace: z.string().min(1),
        annotations: z.record(z.string()).optional(),
        labels: z.record(z.string()).optional(),
      })
      .passthrough(),
    spec: z.record(z.any()),
  })
  .passthrough();

const deploymentResourceSchema = kubernetesResourceSchema.superRefine(({ kind, spec }, context) => {
  if (kind === 'LLMInferenceService') {
    const result = llmInferenceServiceLocationSchema.safeParse(spec);
    if (!result.success) {
      result.error.issues.forEach((issue) => {
        context.addIssue({ ...issue, path: ['spec', ...issue.path] });
      });
    }
  }
});

export type YamlParseResult = {
  yaml: string;
  error?: Error;
};

export const convertResourcesToYaml = (
  resources?: DeploymentAssemblyResources,
): YamlParseResult => {
  try {
    if (!resources?.model) {
      return {
        yaml: '',
      };
    }

    return { yaml: stringify(removeManagedFields(resources.model)) };
  } catch (error) {
    const message = 'Failed to generate YAML from deployment resources';

    return {
      yaml: '',
      error: new Error(error instanceof Error ? `${message}: ${error.message}` : message),
    };
  }
};

export type ResourcesParseResult = {
  resources: DeploymentAssemblyResources;
  error?: Error;
};

export const convertYamlToResources = (yaml?: string): ResourcesParseResult => {
  try {
    if (!yaml?.trim()) {
      throw new Error('YAML cannot be empty');
    }
    const model: unknown = parse(yaml);
    const result = deploymentResourceSchema.safeParse(model);
    if (!result.success) {
      const details = result.error.issues
        .map((issue) => `${issue.path.join('.') || 'resource'}: ${issue.message}`)
        .join('; ');
      throw new Error(`Invalid Kubernetes resource YAML: ${details}`);
    }
    return { resources: { model: result.data } };
  } catch (error) {
    return {
      resources: { model: undefined },
      error: error instanceof Error ? error : new Error('Failed to parse YAML'),
    };
  }
};

/**
 * Whether the editor YAML differs in content from the YAML generated when the user entered the
 * editor. Comment and formatting changes are not dirty. Without a snapshot (the editor was seeded
 * from an existing deployment, not the form) or with unparseable YAML, it is dirty.
 */
export const isYamlDirty = (editorYaml: string, yamlAtEntry?: string): boolean => {
  if (yamlAtEntry === undefined) {
    return true;
  }
  try {
    return !isEqual(parse(editorYaml), parse(yamlAtEntry));
  } catch {
    return true;
  }
};

export const getKindReferenceFromYaml = (yaml?: string): YamlKindReference | null => {
  try {
    if (!yaml?.trim()) {
      return null;
    }

    const parsed = parse(yaml);
    const result = kubernetesResourceSchema
      .pick({ apiVersion: true, kind: true })
      .safeParse(parsed);

    if (!result.success) {
      return null;
    }

    const { apiVersion, kind } = result.data;
    const [group, version] = apiVersion.includes('/') ? apiVersion.split('/', 2) : ['', apiVersion];

    if (!version) {
      return null;
    }

    return {
      apiVersion,
      group,
      version,
      kind,
    };
  } catch {
    return null;
  }
};
