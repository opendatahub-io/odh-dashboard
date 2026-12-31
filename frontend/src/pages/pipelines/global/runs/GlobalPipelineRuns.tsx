import * as React from 'react';
import TitleWithIcon from '@odh-dashboard/ui-core/design/TitleWithIcon';
import { usePipelinesAPI } from '#~/concepts/pipelines/context';
import PipelineServerActions from '#~/concepts/pipelines/content/PipelineServerActions';
import PipelineCoreApplicationPage from '#~/pages/pipelines/global/PipelineCoreApplicationPage';
import EnsureAPIAvailability from '#~/concepts/pipelines/EnsureAPIAvailability';
import EnsureCompatiblePipelineServer from '#~/concepts/pipelines/EnsureCompatiblePipelineServer';
import { pipelineRunsBaseRoute } from '#~/routes/pipelines/runs';
import { ProjectObjectType } from '#~/concepts/design/utils';
import {
  runGroupRunsPageDescription,
  pipelineRunsPageTitle,
} from '#~/pages/pipelines/global/runs/const';
import GlobalPipelineRunsTabs from '#~/pages/pipelines/global/runs/GlobalPipelineRunsTabs';
import { PipelineRunType } from '#~/pages/pipelines/global/runs/types';
import PipelineRunVersionsContextProvider from '#~/pages/pipelines/global/runs/PipelineRunVersionsContext';
import PipelineRunExperimentsContextProvider from '#~/pages/pipelines/global/runs/PipelineRunExperimentsContext';
import ExecutionRedirectNotice, {
  useHasExecutionRedirectNotice,
} from '#~/pages/pipelines/global/runs/ExecutionRedirectNotice';

type GlobalPipelineRunsProps = {
  tab: PipelineRunType;
};

const GlobalPipelineRuns: React.FC<GlobalPipelineRunsProps> = ({ tab }) => {
  const pipelinesAPI = usePipelinesAPI();
  const { namespace } = pipelinesAPI;
  const showExecutionRedirect = useHasExecutionRedirectNotice();

  return (
    <PipelineCoreApplicationPage
      title={
        <TitleWithIcon title={pipelineRunsPageTitle} objectType={ProjectObjectType.pipelineRun} />
      }
      description={runGroupRunsPageDescription}
      headerAction={<PipelineServerActions isDisabled={!pipelinesAPI.pipelinesServer.installed} />}
      getRedirectPath={pipelineRunsBaseRoute}
      overrideTimeout
      accessDomain="pipeline runs"
      headerNotice={showExecutionRedirect ? <ExecutionRedirectNotice /> : undefined}
    >
      <EnsureAPIAvailability>
        <EnsureCompatiblePipelineServer>
          <PipelineRunExperimentsContextProvider>
            <PipelineRunVersionsContextProvider>
              <GlobalPipelineRunsTabs basePath={pipelineRunsBaseRoute(namespace)} tab={tab} />
            </PipelineRunVersionsContextProvider>
          </PipelineRunExperimentsContextProvider>
        </EnsureCompatiblePipelineServer>
      </EnsureAPIAvailability>
    </PipelineCoreApplicationPage>
  );
};

export default GlobalPipelineRuns;
