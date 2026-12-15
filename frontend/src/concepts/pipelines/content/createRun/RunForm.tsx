import * as React from 'react';
import { Form, FormGroup, FormSection } from '@patternfly/react-core';
import { getDisplayNameFromK8sResource } from '@odh-dashboard/k8s-core';
import type { ValueOf } from '@odh-dashboard/foundation';
import DashboardHelpTooltip from '@odh-dashboard/ui-core/components/DashboardHelpTooltip';
import NameDescriptionField from '#~/concepts/k8s/NameDescriptionField';
import {
  MlflowFormData,
  PipelineVersionToUse,
  RunFormData,
  RunTypeOption,
} from '#~/concepts/pipelines/content/createRun/types';
import { ParamsSection } from '#~/concepts/pipelines/content/createRun/contentSections/ParamsSection/ParamsSection';
import RunTypeSectionScheduled from '#~/concepts/pipelines/content/createRun/contentSections/RunTypeSectionScheduled';
import {
  PipelineRecurringRunKF,
  PipelineRunKF,
  PipelineVersionKF,
  RuntimeConfigParameters,
} from '#~/concepts/pipelines/kfTypes';
import ProjectSection from '#~/concepts/pipelines/content/createRun/contentSections/ProjectSection';
import { ActiveExperimentSelector } from '#~/concepts/pipelines/content/experiment/ExperimentSelector';
import { useLatestPipelineVersion } from '#~/concepts/pipelines/apiHooks/useLatestPipelineVersion';
import { getNameEqualsFilter } from '#~/concepts/pipelines/utils';
import { DuplicateNameHelperText } from '#~/concepts/pipelines/content/DuplicateNameHelperText';
import { usePipelinesAPI } from '#~/concepts/pipelines/context';
import useDebounceCallback from '#~/utilities/useDebounceCallback';
import { isArgoWorkflow } from '#~/concepts/pipelines/content/tables/utils';
import {
  NAME_CHARACTER_LIMIT,
  DESCRIPTION_CHARACTER_LIMIT,
} from '#~/concepts/pipelines/content/const';
import { runGroupCreateModalPopoverText } from '#~/pages/pipelines/global/runs/const';
import useIsMlflowPipelinesAvailable from '#~/concepts/mlflow/hooks/useIsMlflowPipelinesAvailable';
import MlflowIntegrationSection from './contentSections/MlflowIntegrationSection';
import PipelineSection from './contentSections/PipelineSection';
import { RunTypeSection } from './contentSections/RunTypeSection';
import { CreateRunPageSections, runPageSectionTitles } from './const';
import { getInputDefinitionParams } from './utils';

type RunFormProps = {
  data: RunFormData;
  onValueChange: (key: keyof RunFormData, value: ValueOf<RunFormData>) => void;
  /** Same as onValueChange, for the values the form fills in by itself. */
  onAutoValueChange: (key: keyof RunFormData, value: ValueOf<RunFormData>) => void;
  isDuplicated: boolean;
  hasUserEdited: boolean;
};

const RunForm: React.FC<RunFormProps> = ({
  data,
  onValueChange,
  onAutoValueChange,
  isDuplicated,
  hasUserEdited,
}) => {
  const { api, namespace } = usePipelinesAPI();
  const { available: isMlflowAvailable } = useIsMlflowPipelinesAvailable();
  const [latestVersion, latestVersionLoaded] = useLatestPipelineVersion(data.pipeline?.pipeline_id);
  // Use this state to avoid the pipeline version being set as the latest version at the initial load
  const [initialLoadedState, setInitialLoadedState] = React.useState(true);
  const selectedVersion = React.useMemo(() => {
    const version = data.version || latestVersion;
    return isArgoWorkflow(version?.pipeline_spec) ? null : version;
  }, [data.version, latestVersion]);

  // An Argo workflow has no pipeline version to select. Keep it empty without making the form dirty.
  React.useEffect(() => {
    if (isArgoWorkflow((data.version || latestVersion)?.pipeline_spec)) {
      onAutoValueChange('version', null);
    }
  }, [data.version, latestVersion, onAutoValueChange]);

  const paramsRef = React.useRef(data.params);
  const isSchedule = data.runType.type === RunTypeOption.SCHEDULED;
  const { name } = data.nameDesc;
  const [hasDuplicateName, setHasDuplicateName] = React.useState(false);

  const checkForDuplicateName = useDebounceCallback(
    React.useCallback(
      async (value: string) => {
        if (value) {
          let duplicateRuns: PipelineRunKF[] | PipelineRecurringRunKF[] | undefined = [];

          if (isSchedule) {
            const { recurringRuns } = await api.listPipelineRecurringRuns(
              {},
              getNameEqualsFilter(value),
            );
            duplicateRuns = recurringRuns;
          } else {
            const { runs } = await api.listPipelineActiveRuns({}, getNameEqualsFilter(value));
            duplicateRuns = runs;
          }

          if (duplicateRuns?.length) {
            setHasDuplicateName(true);
          }
        }
      },
      [api, isSchedule],
    ),
    500,
  );

  const updateInputParams = React.useCallback(
    (
      version: PipelineVersionKF | undefined,
      setValue: (key: keyof RunFormData, value: ValueOf<RunFormData>) => void,
    ) =>
      setValue(
        'params',
        Object.entries(getInputDefinitionParams(version) || {}).reduce(
          (acc: RuntimeConfigParameters, [paramKey, paramValue]) => {
            acc[paramKey] = paramsRef.current?.[paramKey] ?? paramValue.defaultValue;
            return acc;
          },
          {},
        ),
      ),
    [],
  );

  React.useEffect(() => {
    if (!initialLoadedState && latestVersion) {
      onAutoValueChange('version', latestVersion);
      onAutoValueChange('versionToUse', PipelineVersionToUse.LATEST);
      updateInputParams(latestVersion, onAutoValueChange);
    }
  }, [initialLoadedState, latestVersion, onAutoValueChange, updateInputParams]);

  return (
    <Form onSubmit={(e) => e.preventDefault()} maxWidth="500px">
      <RunTypeSection data={data} isDuplicated={isDuplicated} hasUserEdited={hasUserEdited} />

      <ProjectSection projectName={getDisplayNameFromK8sResource(data.project)} />

      <FormSection
        id={isSchedule ? CreateRunPageSections.SCHEDULE_DETAILS : CreateRunPageSections.RUN_DETAILS}
        title={
          runPageSectionTitles[
            isSchedule ? CreateRunPageSections.SCHEDULE_DETAILS : CreateRunPageSections.RUN_DETAILS
          ]
        }
      >
        <NameDescriptionField
          nameFieldId="run-name"
          descriptionFieldId="run-description"
          data={data.nameDesc}
          setData={(nameDesc) => onValueChange('nameDesc', nameDesc)}
          maxLengthName={NAME_CHARACTER_LIMIT}
          maxLengthDesc={DESCRIPTION_CHARACTER_LIMIT}
          onNameChange={(value) => {
            setHasDuplicateName(false);
            checkForDuplicateName(value);
          }}
          nameHelperText={hasDuplicateName ? <DuplicateNameHelperText name={name} /> : undefined}
        />

        <FormGroup
          label="Run group"
          fieldId="run-group-selector"
          isRequired
          labelHelp={<DashboardHelpTooltip content={runGroupCreateModalPopoverText} />}
        >
          <ActiveExperimentSelector
            dataTestId="run-group-selector"
            selection={data.experiment?.display_name}
            onSelect={(runGroup) => onValueChange('experiment', runGroup)}
            appendTo={() => document.body}
          />
        </FormGroup>

        {isSchedule && data.runType.type === RunTypeOption.SCHEDULED && (
          <RunTypeSectionScheduled
            data={data.runType.data}
            onChange={(scheduleData) =>
              onValueChange('runType', { type: RunTypeOption.SCHEDULED, data: scheduleData })
            }
          />
        )}
      </FormSection>

      <PipelineSection
        pipeline={data.pipeline}
        selectedVersion={selectedVersion}
        latestVersion={latestVersion}
        latestVersionLoaded={latestVersionLoaded}
        versionToUse={data.versionToUse}
        onValueChange={onValueChange}
        updateInputParams={updateInputParams}
        setInitialLoadedState={setInitialLoadedState}
        isSchedule={isSchedule}
      />

      {isMlflowAvailable && (
        <MlflowIntegrationSection
          data={data.mlflow}
          onChange={(mlflow: MlflowFormData) => onValueChange('mlflow', mlflow)}
          workspace={namespace}
        />
      )}

      <ParamsSection
        runParams={data.params}
        version={selectedVersion}
        onChange={(p) => onValueChange('params', p)}
      />
    </Form>
  );
};

export default RunForm;
