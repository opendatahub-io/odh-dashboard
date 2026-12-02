import * as React from 'react';
import { Stack, StackItem } from '@patternfly/react-core';
import ProjectSelectorNavigator from '#~/concepts/projects/ProjectSelectorNavigator';
import { ProjectObjectType } from '#~/concepts/design/utils';
import PipelineExperimentDeprecationAlert, {
  usePipelineExperimentDeprecationAlert,
} from './PipelineExperimentDeprecationAlert';

type PipelineCoreProjectSelectorProps = {
  getRedirectPath: (namespace: string) => string;
  queryParamNamespace?: string;
  objectType?: ProjectObjectType;
  onProjectChange?: (projectName: string) => void;
};

const PipelineCoreProjectSelector: React.FC<PipelineCoreProjectSelectorProps> = ({
  getRedirectPath,
  queryParamNamespace,
  objectType,
  onProjectChange,
}) => {
  const hasDeprecationAlert = usePipelineExperimentDeprecationAlert(objectType);

  return (
    <Stack hasGutter>
      {hasDeprecationAlert && (
        <StackItem>
          <PipelineExperimentDeprecationAlert objectType={objectType} />
        </StackItem>
      )}
      <StackItem>
        <ProjectSelectorNavigator
          getRedirectPath={getRedirectPath}
          queryParamNamespace={queryParamNamespace}
          onProjectChange={onProjectChange}
          showTitle
        />
      </StackItem>
    </Stack>
  );
};

export default PipelineCoreProjectSelector;
