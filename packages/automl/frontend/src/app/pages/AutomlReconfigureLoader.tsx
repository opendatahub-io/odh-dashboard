import { Bullseye, Spinner } from '@patternfly/react-core';
import { ApplicationsPage } from 'mod-arch-shared';
import React from 'react';
import { useParams } from 'react-router';
import { useSecretsQuery } from '@odh-dashboard/autox-core/ui/hooks';
import { InvalidPipelineRun } from '@odh-dashboard/autox-core/ui/components/feature';
import { getMissingRequiredKeys, parseErrorStatus } from '@odh-dashboard/autox-core/ui/utils';
import type { SecretSelection } from '@odh-dashboard/autox-core/ui/components/feature';
import AutomlHeader from '~/app/components/common/AutomlHeader/AutomlHeader';
import InvalidProject from '~/app/components/empty-states/InvalidProject';
import { usePipelineRunQuery } from '~/app/hooks/usePipelineRunQuery';
import { useNotification } from '~/app/hooks/useNotification';
import { createConfigureSchema, type ConfigureSchema } from '~/app/schemas/configure.schema';
import { automlExperimentsPathname } from '~/app/utilities/routes';
import {
  REQUIRED_CONNECTION_SECRET_KEYS,
  DEFAULT_EVAL_METRIC_BY_TASK,
  EVAL_METRIC_ALIASES,
} from '~/app/utilities/const';
import { generateReconfigureName, getTaskType } from '~/app/utilities/utils';
import { DATASET_SPLIT_AUTO, DATASET_SPLIT_SEPARATE } from '~/app/utilities/datasetSplit';
import { useNamespaceSelectorWithPersistence } from '~/app/hooks/useNamespaceSelectorWithPersistence';
import AutomlConfigurePage from './AutomlConfigurePage';

const configureBasePartial = createConfigureSchema()
  // eslint-disable-next-line camelcase -- API parameter names
  .base.omit({ test_data_bucket_name: true, test_data_file_key: true })
  .partial();

/**
 * Intermediate loader that fetches the previous pipeline run, resolves connection
 * secrets, and parses runtime parameters before mounting AutomlConfigurePage.
 *
 * This separation ensures the configure form only mounts once all async data has
 * settled, preventing form state from being re-initialized when data arrives after
 * the initial render.
 */
function AutomlReconfigureLoader(): React.JSX.Element {
  const { namespace, runId } = useParams();
  const { namespaces, namespacesLoaded, namespacesLoadError } =
    useNamespaceSelectorWithPersistence();

  const noNamespaces = namespacesLoaded && namespaces.length === 0;
  const invalidNamespace =
    namespacesLoaded && !!namespace && !namespaces.map((ns) => ns.name).includes(namespace);

  const getRedirectPath = (ns: string) => `${automlExperimentsPathname}/${ns}`;

  const {
    data: pipelineRun,
    isPending: pipelineRunPending,
    isError: pipelineRunError,
    error: pipelineRunLoadError,
  } = usePipelineRunQuery(runId, namespace);

  const notification = useNotification();

  const {
    data: secrets,
    isPending: secretsPending,
    isError: secretsError,
  } = useSecretsQuery(namespace, 'storage');

  const params = pipelineRun?.runtime_config?.parameters;

  const parsedParams = React.useMemo(() => {
    if (params == null) {
      return undefined;
    }
    return configureBasePartial.safeParse(params);
  }, [params]);

  const savedTrainingParams = configureBasePartial
    // eslint-disable-next-line camelcase -- API parameter names
    .pick({ train_data_secret_name: true, train_data_bucket_name: true, train_data_file_key: true })
    .safeParse(params ?? {});
  const trainingParams = savedTrainingParams.success ? savedTrainingParams.data : {};
  const savedTestBucket = params?.test_data_bucket_name;
  const savedTestKey = params?.test_data_file_key;
  const hasSavedTestData =
    typeof savedTestBucket === 'string' &&
    Boolean(savedTestBucket.trim()) &&
    savedTestBucket === trainingParams.train_data_bucket_name &&
    Boolean(trainingParams.train_data_file_key?.trim()) &&
    typeof savedTestKey === 'string' &&
    Boolean(savedTestKey.trim()) &&
    savedTestKey !== trainingParams.train_data_file_key;

  const hasUnrestorableTestData =
    !hasSavedTestData &&
    [savedTestBucket, savedTestKey].some((value) => value != null && value !== '');

  const shownWarnings = React.useRef({
    secretsLoadError: false,
    parseError: false,
    secretMissing: false,
    testDataMissing: false,
  });

  React.useEffect(() => {
    if (secretsError && !shownWarnings.current.secretsLoadError) {
      shownWarnings.current.secretsLoadError = true;
      notification.warning(
        'Unable to load connection secrets',
        'The previously used connection secret could not be loaded. You will need to manually select a connection secret.',
      );
    }
    // notify once when the error state is reached
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [secretsError]);

  React.useEffect(() => {
    if (parsedParams && !parsedParams.success && !shownWarnings.current.parseError) {
      shownWarnings.current.parseError = true;
      // eslint-disable-next-line no-console
      console.warn('Failed to parse runtime parameters for reconfiguration:', parsedParams.error);
      notification.warning(
        'Unable to restore all settings',
        'Some parameters from the previous run could not be parsed. Default values will be used instead.',
      );
    }
    // notify once when parsing completes with errors
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [parsedParams]);

  React.useEffect(() => {
    const name = params?.train_data_secret_name;
    if (
      name &&
      typeof name === 'string' &&
      secrets &&
      !secrets.find((s) => s.name === name) &&
      !shownWarnings.current.secretMissing
    ) {
      shownWarnings.current.secretMissing = true;
      notification.warning(
        'Connection secret not found',
        `The previously used connection "${name}" could not be found. Please select a new connection.`,
      );
    }
    // notify once when secrets are loaded
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [params?.train_data_secret_name, secrets]);

  React.useEffect(() => {
    if (hasUnrestorableTestData && !shownWarnings.current.testDataMissing) {
      shownWarnings.current.testDataMissing = true;
      notification.warning(
        'Unable to restore test dataset',
        'The previous test dataset settings are incomplete or incompatible with the training dataset. Automatic splitting is selected. Select separate datasets and choose a test file to restore that setup.',
      );
    }
  }, [hasUnrestorableTestData, notification]);

  const invalidPipelineRunId =
    pipelineRunError &&
    pipelineRunLoadError instanceof Error &&
    parseErrorStatus(pipelineRunLoadError) === 404;

  if (noNamespaces || invalidNamespace || invalidPipelineRunId) {
    return (
      <ApplicationsPage
        title={<AutomlHeader />}
        empty
        emptyStatePage={
          invalidPipelineRunId ? (
            <InvalidPipelineRun productName="AutoML" />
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
        title={<AutomlHeader />}
        empty={false}
        loadError={pipelineRunLoadError}
        loaded={namespacesLoaded}
      />
    );
  }

  if (!namespacesLoaded || pipelineRunPending || secretsPending) {
    return (
      <Bullseye>
        <Spinner />
      </Bullseye>
    );
  }

  const taskType = getTaskType(pipelineRun);
  const secretName = params?.train_data_secret_name;

  // Resolve the matching secret from the fetched list
  let initialInputDataSecret: SecretSelection | undefined;
  if (secretName && typeof secretName === 'string' && secrets) {
    const match = secrets.find((s) => s.name === secretName);
    if (match) {
      const requiredKeys = REQUIRED_CONNECTION_SECRET_KEYS[match.type ?? ''];
      const invalid = requiredKeys
        ? getMissingRequiredKeys(requiredKeys, Object.keys(match.data ?? {})).length > 0
        : true;
      initialInputDataSecret = { ...match, invalid };
    }
  }

  const parsed = parsedParams?.success ? parsedParams.data : {};

  // Prefer the unified key, then legacy timeseries key, then legacy tabular key.
  const targetColumn = parsed.target_column || parsed.target || parsed.label_column || '';

  /* eslint-disable camelcase */
  const resolvedTaskType = taskType ?? parsed.task_type;
  const resolvedEvalMetric = parsed.eval_metric
    ? (EVAL_METRIC_ALIASES[parsed.eval_metric] ?? parsed.eval_metric)
    : DEFAULT_EVAL_METRIC_BY_TASK[resolvedTaskType ?? ''];
  const initialValues: Partial<ConfigureSchema> = {
    ...parsed,
    ...trainingParams,
    ...(hasSavedTestData && {
      test_data_bucket_name: savedTestBucket,
      test_data_file_key: savedTestKey,
    }),
    dataset_split_mode: hasSavedTestData ? DATASET_SPLIT_SEPARATE : DATASET_SPLIT_AUTO,
    display_name: generateReconfigureName(pipelineRun.display_name),
    ...(taskType != null && { task_type: taskType }),
    target_column: targetColumn,
    ...(parsed.preset != null && { preset: parsed.preset }),
    ...(resolvedEvalMetric !== undefined && { eval_metric: resolvedEvalMetric }),
  };
  if (!hasSavedTestData) {
    delete initialValues.test_data_bucket_name;
    delete initialValues.test_data_file_key;
  }
  /* eslint-enable camelcase */

  return (
    <AutomlConfigurePage
      initialValues={initialValues}
      initialInputDataSecret={initialInputDataSecret}
      sourceRunId={runId}
      sourceRunName={pipelineRun.display_name}
    />
  );
}

export default AutomlReconfigureLoader;
