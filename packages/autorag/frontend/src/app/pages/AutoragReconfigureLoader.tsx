import { Bullseye, Spinner } from '@patternfly/react-core';
import { InvalidPipelineRun } from '@odh-dashboard/autox-core/ui/components/feature';
import { getMissingRequiredKeys, parseErrorStatus } from '@odh-dashboard/autox-core/ui/utils';
import { ApplicationsPage } from 'mod-arch-shared';
import React from 'react';
import { useParams } from 'react-router';
import { useSecretsQuery } from '@odh-dashboard/autox-core/ui/hooks';
import type { SecretSelection } from '@odh-dashboard/autox-core/ui/components/feature';
import AutoragHeader from '~/app/components/common/AutoragHeader/AutoragHeader';
import InvalidProject from '~/app/components/empty-states/InvalidProject';
import { usePipelineRunQuery } from '~/app/hooks/usePipelineRunQuery';
import { useNotification } from '~/app/hooks/useNotification';
import { useNamespaceSelectorWithPersistence } from '~/app/hooks/useNamespaceSelectorWithPersistence';
import { createConfigureSchema, type ConfigureSchema } from '~/app/schemas/configure.schema';
import { autoragExperimentsPathname } from '~/app/utilities/routes';
import {
  DEFAULT_OPTIMIZATION_METRIC,
  PRESET_FASTER,
  REQUIRED_CONNECTION_SECRET_KEYS,
  isRestoredOptimizationMetricSupported,
  normalizeRestoredOptimizationMetric,
} from '~/app/utilities/const';
import { generateReconfigureName } from '~/app/utilities/utils';
import AutoragConfigurePage, { type DeferredSecretReadiness } from './AutoragConfigurePage';

const configureSchema = createConfigureSchema();
const configureBase = configureSchema.base;
const LEGACY_RUNTIME_FIELDS = ['input_data_key', 'ogx_secret_name', 'vector_io_provider_id'];
const LEGACY_WARNING_TITLE = 'Unable to restore all settings';
const LEGACY_WARNING_BODY =
  'Some parameters from the previous run could not be parsed. Default values will be used instead.';

const hasNonEmptyString = (value: unknown): value is string =>
  typeof value === 'string' && value.trim() !== '';

const getDatabaseSecretName = (params?: Record<string, unknown>): string | undefined => {
  if (!params) {
    return undefined;
  }
  if (hasNonEmptyString(params.db_secret_name)) {
    return params.db_secret_name.trim();
  }
  if (hasNonEmptyString(params.vector_db_secret_name)) {
    return params.vector_db_secret_name.trim();
  }
  return undefined;
};

const hasCurrentConnectionParameters = (params: Record<string, unknown>): boolean =>
  hasNonEmptyString(params.maas_secret_name) &&
  (hasNonEmptyString(params.db_secret_name) || hasNonEmptyString(params.vector_db_secret_name));

const hasCurrentRuntimeShape = (params: Record<string, unknown>): boolean =>
  hasCurrentConnectionParameters(params) &&
  (Array.isArray(params.input_data_keys) || hasNonEmptyString(params.input_data_key)) &&
  'generation_models' in params &&
  'embedding_models' in params;

const hasLegacyRuntimeParameters = (params?: Record<string, unknown>): boolean =>
  !!params &&
  !hasCurrentConnectionParameters(params) &&
  LEGACY_RUNTIME_FIELDS.some((field) => field in params);

/* eslint-disable camelcase */
const normalizeRestoredModelOverlap = (data: Record<string, unknown>): Record<string, unknown> => {
  if (!Array.isArray(data.generation_models) || !Array.isArray(data.embedding_models)) {
    return data;
  }

  const generationModelIds = new Set(data.generation_models);
  return {
    ...data,
    embedding_models: data.embedding_models.filter((modelId) => !generationModelIds.has(modelId)),
  };
};
/* eslint-enable camelcase */

const RECONFIGURE_FIELDS = [
  'description',
  'input_data_secret_name',
  'input_data_bucket_name',
  'test_data_secret_name',
  'test_data_bucket_name',
  'test_data_key',
  'maas_subscription',
  'preset',
  'maas_secret_name',
  'db_secret_name',
  'vector_db_secret_name',
  'generation_models',
  'embedding_models',
  'optimization_metric',
  'optimization_max_rag_patterns',
] as const;

type ReconfigureParseResult = {
  data: Partial<ConfigureSchema>;
  hasInvalidFields: boolean;
};

const parseReconfigureParameters = (params: Record<string, unknown>): ReconfigureParseResult => {
  const data: Record<string, unknown> = { ...configureSchema.defaults };
  let hasInvalidFields = !hasLegacyRuntimeParameters(params) && !hasCurrentRuntimeShape(params);
  const restoredPresetResult = configureBase.shape.preset.safeParse(params.preset);
  const restoredPreset = restoredPresetResult.success ? restoredPresetResult.data : PRESET_FASTER;
  if (
    'optimization_metric' in params &&
    !isRestoredOptimizationMetricSupported(params.optimization_metric, restoredPreset)
  ) {
    hasInvalidFields = true;
  }
  const restoredMetric = normalizeRestoredOptimizationMetric(
    params.optimization_metric ?? DEFAULT_OPTIMIZATION_METRIC,
    restoredPreset,
  );

  for (const key of RECONFIGURE_FIELDS) {
    if (key === 'db_secret_name') {
      const databaseSecretName = getDatabaseSecretName(params);
      if (databaseSecretName === undefined) {
        const sourceValue =
          'db_secret_name' in params ? params.db_secret_name : params.vector_db_secret_name;
        if (sourceValue !== undefined) {
          const result = configureBase.shape.db_secret_name.safeParse(sourceValue);
          if (!result.success) {
            hasInvalidFields = true;
          }
        }
      } else {
        // eslint-disable-next-line camelcase
        data.db_secret_name = databaseSecretName;
      }
      continue;
    }
    if (!(key in params) || key === 'vector_db_secret_name') {
      continue;
    }
    const result = configureBase.shape[key].safeParse(
      key === 'optimization_metric' ? restoredMetric : params[key],
    );
    if (result.success) {
      data[key] = result.data;
    } else {
      hasInvalidFields = true;
    }
  }

  /* eslint-disable camelcase */
  const inputDataKeys = Array.isArray(params.input_data_keys)
    ? configureBase.shape.input_data_keys.safeParse(params.input_data_keys)
    : undefined;
  if (inputDataKeys?.success) {
    data.input_data_keys = inputDataKeys.data;
  } else if (hasCurrentConnectionParameters(params) && hasNonEmptyString(params.input_data_key)) {
    data.input_data_keys = [params.input_data_key.trim()];
  } else if ('input_data_keys' in params) {
    data.input_data_keys = [];
    hasInvalidFields = true;
  }

  const normalizedData = normalizeRestoredModelOverlap(data);

  /* eslint-enable camelcase */
  // eslint-disable-next-line @typescript-eslint/consistent-type-assertions
  return { data: normalizedData as Partial<ConfigureSchema>, hasInvalidFields };
};

function AutoragReconfigureLoader(): React.JSX.Element {
  const { namespace, runId } = useParams();
  // The first reconfigure step only edits the run name and description. Defer all connection
  // lookups until the user advances to the configuration step.
  const [shouldLoadSecrets, setShouldLoadSecrets] = React.useState(false);
  const { namespaces, namespacesLoaded, namespacesLoadError } =
    useNamespaceSelectorWithPersistence();
  const noNamespaces = namespacesLoaded && namespaces.length === 0;
  const invalidNamespace =
    namespacesLoaded && !!namespace && !namespaces.map((ns) => ns.name).includes(namespace);
  const getRedirectPath = (ns: string) => `${autoragExperimentsPathname}/${ns}`;
  const {
    data: pipelineRun,
    isPending: pipelineRunPending,
    isError: pipelineRunError,
    error: pipelineRunLoadError,
  } = usePipelineRunQuery(runId, namespace);
  const notification = useNotification();
  const params = pipelineRun?.runtime_config?.parameters;
  const isLegacyRun = hasLegacyRuntimeParameters(params);
  const parsedParams = React.useMemo(
    () => (params == null ? undefined : parseReconfigureParameters(params)),
    [params],
  );
  const hasPersistedSubscription =
    typeof parsedParams?.data.maas_subscription === 'string' &&
    parsedParams.data.maas_subscription.trim() !== '';
  const databaseSecretName = getDatabaseSecretName(params);
  const needsDatabaseLookup = !isLegacyRun || databaseSecretName !== undefined;

  const {
    data: storageSecrets,
    isPending: storageSecretsPending,
    isError: storageSecretsError,
    isFetching: storageSecretsFetching,
  } = useSecretsQuery(shouldLoadSecrets ? namespace : undefined, 'storage');
  const {
    data: maasSecrets,
    isPending: maasSecretsPending,
    isError: maasSecretsError,
    isFetching: maasSecretsFetching,
  } = useSecretsQuery(
    shouldLoadSecrets && !isLegacyRun && !hasPersistedSubscription ? namespace : undefined,
    'maas',
  );
  const {
    data: databaseSecretsQuery,
    isPending: databaseSecretsPending,
    isFetching: databaseSecretsFetching,
    isError: databaseSecretsError,
  } = useSecretsQuery(shouldLoadSecrets && needsDatabaseLookup ? namespace : undefined, 'database');
  const databaseSecrets = React.useMemo(
    () => (databaseSecretsQuery ?? []).filter((secret) => secret.databaseProviders?.length === 1),
    [databaseSecretsQuery],
  );
  const persistedStorageSecretName =
    typeof params?.input_data_secret_name === 'string' ? params.input_data_secret_name.trim() : '';
  const restoredStorageSecretResolved =
    isLegacyRun ||
    !persistedStorageSecretName ||
    Boolean(storageSecrets?.some((secret) => secret.name === persistedStorageSecretName));
  // User decision: connection requests begin only on step 2. Keep reconfigure submission disabled
  // until those deferred lookups have settled successfully so restored names are not treated as
  // verified connection selections while the lists are still loading.
  const deferredSecretsReady =
    shouldLoadSecrets &&
    !storageSecretsPending &&
    !storageSecretsFetching &&
    !storageSecretsError &&
    restoredStorageSecretResolved &&
    (isLegacyRun ||
      hasPersistedSubscription ||
      (!maasSecretsPending && !maasSecretsFetching && !maasSecretsError)) &&
    (!needsDatabaseLookup ||
      (!databaseSecretsPending && !databaseSecretsFetching && !databaseSecretsError));
  const deferredSecretReadiness: DeferredSecretReadiness = {
    storage:
      !shouldLoadSecrets ||
      (!storageSecretsPending &&
        !storageSecretsFetching &&
        !storageSecretsError &&
        restoredStorageSecretResolved),
    maas:
      !shouldLoadSecrets ||
      isLegacyRun ||
      hasPersistedSubscription ||
      (!maasSecretsPending && !maasSecretsFetching && !maasSecretsError),
    database:
      !shouldLoadSecrets ||
      !needsDatabaseLookup ||
      (!databaseSecretsPending && !databaseSecretsFetching && !databaseSecretsError),
  };

  const shownWarnings = React.useRef({
    secretsLoadError: false,
    parseError: false,
    storageMissing: false,
    maasMissing: false,
    databaseMissing: false,
  });

  React.useEffect(() => {
    if (
      !shouldLoadSecrets ||
      storageSecretsPending ||
      storageSecretsFetching ||
      (!isLegacyRun && !hasPersistedSubscription && maasSecretsPending) ||
      (!hasPersistedSubscription && maasSecretsFetching) ||
      (needsDatabaseLookup && (databaseSecretsPending || databaseSecretsFetching))
    ) {
      return;
    }
    if (
      (storageSecretsError ||
        (!isLegacyRun &&
          ((!hasPersistedSubscription && maasSecretsError) || databaseSecretsError)) ||
        (isLegacyRun && needsDatabaseLookup && databaseSecretsError)) &&
      !shownWarnings.current.secretsLoadError
    ) {
      shownWarnings.current.secretsLoadError = true;
      notification.warning(
        'Unable to load connection secrets',
        'The previously used connection secrets could not be loaded. You will need to manually select connection secrets.',
      );
    }
  }, [
    isLegacyRun,
    hasPersistedSubscription,
    maasSecretsPending,
    maasSecretsFetching,
    maasSecretsError,
    notification,
    shouldLoadSecrets,
    storageSecretsPending,
    storageSecretsFetching,
    storageSecretsError,
    databaseSecretsPending,
    databaseSecretsFetching,
    databaseSecretsError,
    needsDatabaseLookup,
  ]);

  React.useEffect(() => {
    if ((isLegacyRun || parsedParams?.hasInvalidFields) && !shownWarnings.current.parseError) {
      shownWarnings.current.parseError = true;
      notification.warning(LEGACY_WARNING_TITLE, LEGACY_WARNING_BODY);
    }
  }, [isLegacyRun, parsedParams, notification]);

  const warnMissingSecret = React.useCallback(
    (
      name: unknown,
      secrets: SecretSelection[] | undefined,
      key: 'storageMissing' | 'maasMissing' | 'databaseMissing',
      label: string,
    ) => {
      if (
        typeof name === 'string' &&
        secrets &&
        !secrets.find((secret) => secret.name === name) &&
        !shownWarnings.current[key]
      ) {
        shownWarnings.current[key] = true;
        notification.warning(
          'Connection secret not found',
          `The previously used ${label} connection "${name}" could not be found. Please select a new connection.`,
        );
      }
    },
    [notification],
  );

  React.useEffect(() => {
    if (
      !shouldLoadSecrets ||
      storageSecretsPending ||
      storageSecretsFetching ||
      (!isLegacyRun && !hasPersistedSubscription && maasSecretsPending) ||
      (!hasPersistedSubscription && maasSecretsFetching) ||
      (needsDatabaseLookup && (databaseSecretsPending || databaseSecretsFetching))
    ) {
      return;
    }
    if (!isLegacyRun) {
      warnMissingSecret(
        params?.input_data_secret_name,
        storageSecrets,
        'storageMissing',
        'storage',
      );
      if (!hasPersistedSubscription) {
        warnMissingSecret(params?.maas_secret_name, maasSecrets, 'maasMissing', 'MaaS');
      }
      warnMissingSecret(
        getDatabaseSecretName(params),
        databaseSecrets,
        'databaseMissing',
        'database',
      );
    }
  }, [
    databaseSecrets,
    isLegacyRun,
    hasPersistedSubscription,
    maasSecretsPending,
    maasSecretsFetching,
    maasSecrets,
    params,
    shouldLoadSecrets,
    storageSecretsPending,
    storageSecretsFetching,
    storageSecrets,
    databaseSecretsPending,
    databaseSecretsFetching,
    needsDatabaseLookup,
    warnMissingSecret,
  ]);

  const invalidPipelineRunId =
    pipelineRunError &&
    pipelineRunLoadError instanceof Error &&
    parseErrorStatus(pipelineRunLoadError) === 404;

  if (noNamespaces || invalidNamespace || invalidPipelineRunId) {
    return (
      <ApplicationsPage
        title={<AutoragHeader />}
        empty
        emptyStatePage={
          invalidPipelineRunId ? (
            <InvalidPipelineRun productName="AutoRAG" />
          ) : (
            <InvalidProject namespace={namespace} getRedirectPath={getRedirectPath} />
          )
        }
        loadError={namespacesLoadError}
        loaded={namespacesLoaded}
      />
    );
  }

  if (pipelineRunError) {
    return (
      <ApplicationsPage
        title={<AutoragHeader />}
        empty={false}
        loadError={pipelineRunLoadError}
        loaded={namespacesLoaded}
      />
    );
  }

  if (!namespacesLoaded || pipelineRunPending) {
    return (
      <Bullseye>
        <Spinner />
      </Bullseye>
    );
  }

  const inputSecretName = params?.input_data_secret_name;
  const initialInputDataSecret =
    typeof inputSecretName === 'string'
      ? storageSecrets?.find((secret) => secret.name === inputSecretName)
      : undefined;
  const initialDatabaseSecret =
    typeof databaseSecretName === 'string'
      ? databaseSecrets.find((secret) => secret.name === databaseSecretName)
      : undefined;
  const preservedDatabaseSecret =
    initialDatabaseSecret ??
    (typeof databaseSecretName === 'string'
      ? {
          uuid: `unavailable-${databaseSecretName}`,
          name: databaseSecretName,
          data: {},
        }
      : undefined);

  const resolvedInputSecret = initialInputDataSecret
    ? {
        ...initialInputDataSecret,
        invalid: (() => {
          const requiredKeys = initialInputDataSecret.type
            ? REQUIRED_CONNECTION_SECRET_KEYS[initialInputDataSecret.type]
            : undefined;
          return requiredKeys
            ? getMissingRequiredKeys(requiredKeys, Object.keys(initialInputDataSecret.data ?? {}))
                .length > 0
            : false;
        })(),
      }
    : undefined;

  /* eslint-disable camelcase */
  const initialValues: Partial<ConfigureSchema> = {
    ...(parsedParams?.data ?? {}),
    input_data_keys: parsedParams?.data.input_data_keys ?? [],
    generation_models: parsedParams?.data.generation_models ?? [],
    embedding_models: parsedParams?.data.embedding_models ?? [],
    maas_secret_name: parsedParams?.data.maas_secret_name ?? '',
    db_secret_name: databaseSecretName ?? '',
    display_name: generateReconfigureName(pipelineRun.display_name),
  };

  if (isLegacyRun) {
    const legacyInputDataKey = params?.input_data_key;
    initialValues.input_data_keys =
      typeof legacyInputDataKey === 'string' && legacyInputDataKey.trim() !== ''
        ? [legacyInputDataKey]
        : [];
    initialValues.generation_models = [];
    initialValues.embedding_models = [];
    initialValues.maas_secret_name = '';
    initialValues.db_secret_name = databaseSecretName ?? '';
  }
  /* eslint-enable camelcase */

  return (
    <AutoragConfigurePage
      initialValues={initialValues}
      initialInputDataSecret={resolvedInputSecret}
      initialDatabaseSecret={
        preservedDatabaseSecret
          ? { ...preservedDatabaseSecret, invalid: initialDatabaseSecret === undefined }
          : undefined
      }
      preserveInitialDatabaseSecret={!!preservedDatabaseSecret}
      deferredSecretsReady={deferredSecretsReady}
      deferredSecretReadiness={deferredSecretReadiness}
      onConfigureStepChange={setShouldLoadSecrets}
      sourceRunId={runId}
      sourceRunName={pipelineRun.display_name}
    />
  );
}

export default AutoragReconfigureLoader;
