import React from 'react';
import { useLocation } from 'react-router-dom';
import { PageSection } from '@patternfly/react-core';
import { asEnumMember } from '@odh-dashboard/foundation';
import type { ValueOf } from '@odh-dashboard/foundation';
import { SupportedArea, useIsAreaAvailable } from '@odh-dashboard/plugin-core/areas';
import { ApplicationsPage } from '@odh-dashboard/ui-core';
import type { ApplicationsPageProps } from '@odh-dashboard/ui-core';
import ProjectChangeGuard from '#~/components/ProjectChangeGuard';
import { useBrowserUnloadBlocker } from '#~/utilities/useBrowserUnloadBlocker';
import useIsMlflowPipelinesAvailable from '#~/concepts/mlflow/hooks/useIsMlflowPipelinesAvailable';
import { ExperimentKF, PipelineRecurringRunKF, PipelineRunKF } from '#~/concepts/pipelines/kfTypes';
import GenericSidebar from '#~/components/GenericSidebar';
import {
  CreateRunPageSections,
  DEFAULT_PERIODIC_DATA,
  runPageSectionTitles,
} from '#~/concepts/pipelines/content/createRun/const';
import RunForm from '#~/concepts/pipelines/content/createRun/RunForm';
import useRunFormData from '#~/concepts/pipelines/content/createRun/useRunFormData';
import RunPageFooter from '#~/concepts/pipelines/content/createRun/RunPageFooter';
import { usePipelinesAPI } from '#~/concepts/pipelines/context';
import {
  PipelineVersionToUse,
  RunFormData,
  RunType,
  RunTypeOption,
  ScheduledType,
} from '#~/concepts/pipelines/content/createRun/types';
import { useGetSearchParamValues } from '#~/utilities/useGetSearchParamValues';
import { PipelineRunSearchParam } from '#~/concepts/pipelines/content/types';
import useDefaultExperiment from '#~/pages/pipelines/global/experiments/useDefaultExperiment';

type RunPageProps = {
  pageProps: Omit<
    ApplicationsPageProps,
    'children' | 'footer' | 'scrollableContentId' | 'scrollableContentAriaLabel'
  >;
  duplicateRun?: PipelineRunKF | PipelineRecurringRunKF | null;
  contextPath: string;
  testId?: string;
  runType: RunTypeOption;
  contextExperiment?: ExperimentKF | null;
};

const RunPage: React.FC<RunPageProps> = ({
  pageProps,
  duplicateRun,
  contextPath,
  testId,
  runType,
  contextExperiment,
}) => {
  const location = useLocation();
  const { namespace } = usePipelinesAPI();
  const unifiedProjectSelectorEnabled = useIsAreaAvailable(
    SupportedArea.UNIFIED_PROJECT_SELECTOR,
  ).status;
  // the data passed in when creating a run from a pipeline version
  const { pipeline: contextPipeline, version: contextPipelineVersion } =
    location.state?.contextData || {};
  // the data passed in when switching between runs and schedules
  const storedLocationData: Partial<RunFormData> | undefined = location.state?.locationData;
  // Data captured in another project is stale after a project change, so it is dropped entirely.
  const locationData =
    storedLocationData?.project && storedLocationData.project.metadata.name !== namespace
      ? undefined
      : storedLocationData;
  const {
    nameDesc: locationNameDesc,
    pipeline: locationPipeline,
    version: locationVersion,
    experiment: locationRunGroup,
    mlflow: locationMlflow,
  } = locationData || {};
  const { triggerType: triggerTypeString } = useGetSearchParamValues([
    PipelineRunSearchParam.TriggerType,
  ]);
  const triggerType = asEnumMember(triggerTypeString, ScheduledType);
  const isSchedule = runType === RunTypeOption.SCHEDULED;
  const [defaultExperiment] = useDefaultExperiment();
  const { available: isMlflowAvailable } = useIsMlflowPipelinesAvailable();
  const jumpToSections = Object.values(CreateRunPageSections).filter(
    (section) =>
      !(
        (section === CreateRunPageSections.SCHEDULE_DETAILS && !isSchedule) ||
        (section === CreateRunPageSections.RUN_DETAILS && isSchedule) ||
        (section === CreateRunPageSections.MLFLOW_INTEGRATION && !isMlflowAvailable)
      ),
  );

  const runTypeData: RunType = React.useMemo(
    () =>
      isSchedule
        ? {
            type: RunTypeOption.SCHEDULED,
            data: {
              ...DEFAULT_PERIODIC_DATA,
              triggerType: triggerType || ScheduledType.PERIODIC,
            },
          }
        : { type: RunTypeOption.ONE_TRIGGER },
    [isSchedule, triggerType],
  );

  const versionToUseData = React.useMemo<PipelineVersionToUse>(
    () =>
      locationVersion || contextPipelineVersion
        ? PipelineVersionToUse.PROVIDED
        : PipelineVersionToUse.LATEST,
    [locationVersion, contextPipelineVersion],
  );

  const [formData, setFormDataValue] = useRunFormData(duplicateRun, {
    nameDesc: duplicateRun
      ? {
          name: `Duplicate of ${duplicateRun.display_name}`,
          description: duplicateRun.description ?? '',
        }
      : locationNameDesc || { name: '', description: '' },
    runType: runTypeData,
    pipeline: locationPipeline || contextPipeline,
    version: locationVersion || contextPipelineVersion,
    versionToUse: versionToUseData,
    experiment: locationRunGroup || contextExperiment || defaultExperiment,
    ...(locationMlflow ? { mlflow: locationMlflow } : {}),
  });

  // The run/schedule toggle carries the user's edits over, so only a page that was really edited
  // reopens the guard; a clean form stays clean after the toggle.
  const [hasUserEdited, setHasUserEdited] = React.useState<boolean>(
    () => !!locationData && location.state?.hasUserEdited === true,
  );

  useBrowserUnloadBlocker(unifiedProjectSelectorEnabled && hasUserEdited);

  const onValueChange = React.useCallback(
    (key: keyof RunFormData, value: ValueOf<RunFormData>) => {
      setHasUserEdited(true);
      setFormDataValue(key, value);
    },
    [setFormDataValue],
  );

  return (
    <ApplicationsPage
      {...pageProps}
      scrollableContentId="pipeline-run-form-content"
      scrollableContentAriaLabel="Run configuration"
      footer={<RunPageFooter data={formData} contextPath={contextPath} />}
    >
      {unifiedProjectSelectorEnabled && hasUserEdited && (
        <ProjectChangeGuard description="Your unsaved changes to this run will be discarded." />
      )}
      <PageSection hasBodyWrapper={false} isFilled data-testid={testId}>
        <GenericSidebar
          sections={jumpToSections}
          titles={runPageSectionTitles}
          maxWidth={175}
          scrollableSelector="#pipeline-run-form-content"
        >
          <RunForm
            isDuplicated={!!duplicateRun}
            hasUserEdited={hasUserEdited}
            data={formData}
            onValueChange={onValueChange}
            onAutoValueChange={setFormDataValue}
          />
        </GenericSidebar>
      </PageSection>
    </ApplicationsPage>
  );
};

export default RunPage;
