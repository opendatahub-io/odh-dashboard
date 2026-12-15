import * as React from 'react';
import { Alert, Button, Content } from '@patternfly/react-core';
import { Link } from 'react-router-dom';
import { SupportedArea, useIsAreaAvailable } from '@odh-dashboard/plugin-core/areas';
import { ProjectObjectType } from '#~/concepts/design/utils';
import { mlflowExperimentsPath } from '#~/routes/pipelines/mlflow';

type PipelineExperimentDeprecationAlertProps = {
  objectType?: ProjectObjectType;
};

/** Single source for the alert gate, so hosts can decide whether it renders at all. */
export const usePipelineExperimentDeprecationAlert = (objectType?: ProjectObjectType): boolean => {
  const isMLflowEnabled = useIsAreaAvailable(SupportedArea.MLFLOW).status;

  return objectType === ProjectObjectType.pipelineExperiment && isMLflowEnabled;
};

const PipelineExperimentDeprecationAlert: React.FC<PipelineExperimentDeprecationAlertProps> = ({
  objectType,
}) => {
  const showAlert = usePipelineExperimentDeprecationAlert(objectType);

  if (!showAlert) {
    return null;
  }

  return (
    <Alert
      variant="warning"
      isInline
      title="This page is being deprecated"
      data-testid="pipeline-experiment-deprecated-alert"
    >
      <Content component="p" style={{ maxWidth: '620px' }}>
        We&#39;ve updated Experiments with MLflow integration for a better tracking experience. To
        manage your runs, go to the new{' '}
        <Button
          data-testid="embedded-mlflow-experiments-link"
          variant="link"
          isInline
          component={(props: React.ComponentProps<'a'>) => (
            <Link {...props} to={mlflowExperimentsPath} />
          )}
        >
          <strong>Experiments page</strong>
        </Button>
        .
      </Content>
    </Alert>
  );
};

export default PipelineExperimentDeprecationAlert;
