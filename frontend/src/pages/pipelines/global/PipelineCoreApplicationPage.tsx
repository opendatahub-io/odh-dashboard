import * as React from 'react';
import { ButtonVariant, Stack, StackItem } from '@patternfly/react-core';
import { ApplicationsPage } from '@odh-dashboard/ui-core';
import UnauthorizedError from '@odh-dashboard/ui-core/components/UnauthorizedError';
import { SupportedArea, useIsAreaAvailable } from '@odh-dashboard/plugin-core/areas';
import { getGenericErrorCode } from '@odh-dashboard/k8s-core/api/errorUtils';
import NoPipelineServer from '#~/concepts/pipelines/NoPipelineServer';
import PipelineCoreProjectSelector from '#~/pages/pipelines/global/PipelineCoreProjectSelector';
import PipelineExperimentDeprecationAlert, {
  usePipelineExperimentDeprecationAlert,
} from '#~/pages/pipelines/global/PipelineExperimentDeprecationAlert';
import { PipelineServerTimedOut, usePipelinesAPI } from '#~/concepts/pipelines/context';
import { ProjectObjectType } from '#~/concepts/design/utils';

export type PipelineCoreApplicationPageProps = {
  children: React.ReactNode;
  getRedirectPath: (namespace: string) => string;
  overrideChildPadding?: boolean;
  overrideTimeout?: boolean;
  /** Custom domain name for 403 error messages (e.g., "pipeline runs", "artifacts") */
  accessDomain?: string;
  objectType?: ProjectObjectType;
  headerNotice?: React.ReactNode;
} & Omit<
  React.ComponentProps<typeof ApplicationsPage>,
  'loaded' | 'empty' | 'emptyStatePage' | 'headerContent' | 'provideChildrenPadding'
>;

const PipelineCoreApplicationPage: React.FC<PipelineCoreApplicationPageProps> = ({
  children,
  getRedirectPath,
  overrideChildPadding,
  overrideTimeout = false,
  accessDomain = 'pipelines',
  objectType,
  headerNotice,
  ...pageProps
}) => {
  const { pipelinesServer, pipelineLoadError } = usePipelinesAPI();
  const isUnifiedProjectSelectorEnabled = useIsAreaAvailable(
    SupportedArea.UNIFIED_PROJECT_SELECTOR,
  ).status;
  // No element and no header slot when the alert does not apply: an empty slot adds a gutter.
  const deprecationAlert = usePipelineExperimentDeprecationAlert(objectType) ? (
    <PipelineExperimentDeprecationAlert objectType={objectType} />
  ) : undefined;
  const projectHeaderContent = isUnifiedProjectSelectorEnabled ? (
    deprecationAlert
  ) : (
    <PipelineCoreProjectSelector getRedirectPath={getRedirectPath} objectType={objectType} />
  );

  // Handle 403 errors with a specific message
  const loadErrorPage =
    pipelineLoadError && getGenericErrorCode(pipelineLoadError) === 403 ? (
      <UnauthorizedError accessDomain={accessDomain} />
    ) : undefined;

  return (
    <ApplicationsPage
      {...pageProps}
      loaded={!pipelinesServer.initializing}
      loadError={pipelineLoadError}
      loadErrorPage={loadErrorPage}
      empty={!pipelinesServer.installed}
      emptyStatePage={<NoPipelineServer variant={ButtonVariant.primary} />}
      headerContent={
        headerNotice ? (
          <Stack hasGutter>
            {projectHeaderContent && <StackItem>{projectHeaderContent}</StackItem>}
            <StackItem>{headerNotice}</StackItem>
          </Stack>
        ) : (
          projectHeaderContent
        )
      }
      provideChildrenPadding={!overrideChildPadding}
    >
      {!overrideTimeout && pipelinesServer.timedOut && pipelinesServer.compatible ? (
        <PipelineServerTimedOut />
      ) : (
        children
      )}
    </ApplicationsPage>
  );
};

export default PipelineCoreApplicationPage;
