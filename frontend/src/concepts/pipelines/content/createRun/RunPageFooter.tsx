import * as React from 'react';
import { Alert, Button, Split, SplitItem, Stack, StackItem } from '@patternfly/react-core';
import { useNavigate } from 'react-router-dom';
import { type FormTrackingEventProperties, TrackingOutcome } from '@odh-dashboard/analytics/types';
import { SupportedArea, useIsAreaAvailable } from '@odh-dashboard/plugin-core/areas';
import { RunFormData, RunTypeOption } from '#~/concepts/pipelines/content/createRun/types';
import { isFilledRunFormData } from '#~/concepts/pipelines/content/createRun/utils';
import { handleSubmit } from '#~/concepts/pipelines/content/createRun/submitUtils';
import { usePipelinesAPI } from '#~/concepts/pipelines/context';
import { isRunSchedule } from '#~/concepts/pipelines/utils';
import { fireFormTrackingEvent } from '#~/concepts/analyticsTracking/segmentIOUtils';
import useIsMlflowPipelinesAvailable from '#~/concepts/mlflow/hooks/useIsMlflowPipelinesAvailable';

type RunPageFooterProps = {
  data: RunFormData;
  contextPath: string;
};

const eventName = 'Pipeline Run Triggered';
const RunPageFooter: React.FC<RunPageFooterProps> = ({ data, contextPath }) => {
  const { api, namespace } = usePipelinesAPI();
  const { available: isMlflowAvailable } = useIsMlflowPipelinesAvailable();
  const runType = data.runType.type;
  const navigate = useNavigate();
  const [isSubmitting, setSubmitting] = React.useState(false);
  const [error, setError] = React.useState<Error | null>(null);
  const unifiedProjectSelectorEnabled = useIsAreaAvailable(
    SupportedArea.UNIFIED_PROJECT_SELECTOR,
  ).status;
  // A project change unmounts the form or moves the route first; a submit that resolves afterwards
  // belongs to the previous project and would navigate with its context path.
  const isMountedRef = React.useRef(true);
  React.useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);
  const activeNamespaceRef = React.useRef(namespace);
  React.useEffect(() => {
    activeNamespaceRef.current = namespace;
  }, [namespace]);
  const submitNamespaceRef = React.useRef(namespace);
  const isStaleResult = () =>
    unifiedProjectSelectorEnabled &&
    (!isMountedRef.current || submitNamespaceRef.current !== activeNamespaceRef.current);

  const canSubmit = isFilledRunFormData(data, isMlflowAvailable);

  return (
    <Stack hasGutter>
      {error && (
        <StackItem>
          <Alert isInline variant="danger" title="Error creating run">
            {error.message}
          </Alert>
        </StackItem>
      )}
      <StackItem>
        <Split hasGutter>
          <SplitItem>
            <Button
              variant="primary"
              data-testid="run-page-submit-button"
              isDisabled={!canSubmit || isSubmitting}
              onClick={() => {
                setSubmitting(true);
                setError(null);
                submitNamespaceRef.current = namespace;
                const properties: FormTrackingEventProperties = {
                  outcome: TrackingOutcome.submit,
                  success: true,
                  type: data.runType.type,
                };

                if (data.runType.type === RunTypeOption.SCHEDULED) {
                  properties.scheduleType = data.runType.data.triggerType;
                }

                handleSubmit(data, api, isMlflowAvailable)
                  .then((resource) => {
                    if (isStaleResult()) {
                      return;
                    }

                    const detailsPath = isRunSchedule(resource)
                      ? resource.recurring_run_id
                      : resource.run_id;

                    if (!detailsPath) {
                      throw new Error('Run was created but no identifier was returned.');
                    }

                    fireFormTrackingEvent(eventName, properties);
                    navigate(`${contextPath}/${detailsPath}`);
                  })
                  .catch((e) => {
                    if (isStaleResult()) {
                      return;
                    }

                    setSubmitting(false);
                    setError(e);
                    properties.success = false;
                    properties.error = e;
                    fireFormTrackingEvent(eventName, properties);
                  });
              }}
            >
              {`Create ${runType === RunTypeOption.SCHEDULED ? 'schedule' : 'run'}`}
            </Button>
          </SplitItem>
          <SplitItem>
            <Button
              variant="secondary"
              onClick={() => {
                fireFormTrackingEvent(eventName, {
                  outcome: TrackingOutcome.cancel,
                });

                history.back();
              }}
            >
              Cancel
            </Button>
          </SplitItem>
        </Split>
      </StackItem>
    </Stack>
  );
};

export default RunPageFooter;
