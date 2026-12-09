import { isEqual } from 'lodash-es';
import { parse, stringify } from 'yaml';
import { z } from 'zod';
import { removeManagedFields } from './removeManagedFields';
import {
  DeploymentAssemblyResources,
  UncheckedAssemblyResources,
} from '../../../../extension-points/deployment-wizard';

export type YamlKindReference = {
  apiVersion: string;
  group: string;
  version: string;
  kind: string;
};

export const getKindReferenceKey = (kindReference: YamlKindReference | null): string | null =>
  kindReference ? `${kindReference.group}::${kindReference.version}::${kindReference.kind}` : null;

// The editor may omit `metadata.namespace` when the wizard already knows the target project.
// `convertYamlToResources` adds the default before a resource leaves this module. A platform's
// `validateResources` checks the rest of the resource, including other metadata (e.g. labels), so
// it can drop what doesn't match instead of the whole resource being refused here.
const kubernetesResourceSchema = z
  .object({
    apiVersion: z.string().min(1),
    kind: z.string().min(1),
    metadata: z
      .object({
        name: z.string().min(1),
        namespace: z.string().min(1).optional(),
      })
      .passthrough(),
    spec: z.record(z.unknown()),
  })
  .passthrough();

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
  /** Only the resource shell is checked: a platform's `validateResources` checks the rest */
  resources: UncheckedAssemblyResources;
  error?: Error;
};

type ConvertYamlToResourcesOptions = {
  defaultNamespace?: string;
};

export const convertYamlToResources = (
  yaml?: string,
  { defaultNamespace }: ConvertYamlToResourcesOptions = {},
): ResourcesParseResult => {
  try {
    if (!yaml?.trim()) {
      throw new Error('YAML cannot be empty');
    }

    const result = kubernetesResourceSchema.safeParse(parse(yaml));
    if (!result.success) {
      const details = result.error.issues
        .map((issue) => `${issue.path.join('.') || 'resource'}: ${issue.message}`)
        .join('; ');
      throw new Error(`Invalid Kubernetes resource YAML: ${details}`);
    }

    const parsed = result.data;
    const namespace = parsed.metadata.namespace ?? defaultNamespace;
    if (!namespace) {
      throw new Error(
        'Invalid Kubernetes resource YAML: metadata.namespace: Required when no project is selected',
      );
    }
    if (
      defaultNamespace &&
      parsed.metadata.namespace !== undefined &&
      parsed.metadata.namespace !== defaultNamespace
    ) {
      throw new Error(`metadata.namespace must be ${defaultNamespace}`);
    }

    return {
      resources: {
        model: {
          ...parsed,
          metadata: {
            ...parsed.metadata,
            namespace,
          },
        },
      },
    };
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
