import React from 'react';
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionToggle,
  Alert,
  Content,
  Divider,
  Flex,
  FlexItem,
  Spinner,
  Split,
  SplitItem,
  Stack,
  StackItem,
  Tooltip,
} from '@patternfly/react-core';
import {
  CheckCircleIcon,
  ExclamationCircleIcon,
  ExclamationTriangleIcon,
} from '@patternfly/react-icons';
import { isDatasetSamplingValidationError } from '~/app/utilities/datasetSampling';
import DatasetSamplingError from './DatasetSamplingError';

type DatasetAccordionProps = {
  dataset: 'training' | 'test';
  fileKey: string;
  fileName?: string;
  isExpanded: boolean;
  onToggle: () => void;
  isFetching: boolean;
  isPaused: boolean;
  error?: Error | null;
  hasColumns: boolean;
  isInvalid?: boolean;
  connection: React.ReactNode;
  isConnected: boolean;
  newConnectionNotLoaded: boolean;
  onRetry: () => void;
  children: React.ReactNode;
};

export default function DatasetAccordion({
  dataset,
  fileKey,
  fileName,
  isExpanded,
  onToggle,
  isFetching,
  isPaused,
  error,
  hasColumns,
  isInvalid = false,
  connection,
  isConnected,
  newConnectionNotLoaded,
  onRetry,
  children,
}: DatasetAccordionProps): React.JSX.Element {
  const [isFilenameVisible, setIsFilenameVisible] = React.useState(false);
  const filenameRef = React.useRef<HTMLSpanElement>(null);
  const prefix = `${dataset}-data`;
  const isTraining = dataset === 'training';
  let status = <ExclamationTriangleIcon color="var(--pf-t--global--icon--color--regular)" />;
  if (fileKey && isFetching) {
    status = <Spinner size="sm" aria-label={`Sampling ${dataset} data`} />;
  } else if ((fileKey && error) || isInvalid) {
    status = (
      <ExclamationCircleIcon color="var(--pf-t--global--icon--color--status--danger--default)" />
    );
  } else if (fileKey && hasColumns && !isPaused) {
    status = (
      <CheckCircleIcon
        data-testid={`${prefix}-sampling-success`}
        color="var(--pf-t--global--icon--color--status--success--default)"
      />
    );
  }
  const errorInstruction = isDatasetSamplingValidationError(error)
    ? 'Sampling failed — open section for details'
    : 'Sampling failed — open section to retry';

  return (
    <Accordion
      asDefinitionList={false}
      togglePosition="end"
      className="automl-configure__dataset-accordion"
    >
      <AccordionItem isExpanded={isExpanded}>
        <AccordionToggle
          id={`${prefix}-accordion-toggle`}
          aria-controls={`${prefix}-accordion-content`}
          data-testid={`${prefix}-accordion-toggle`}
          onFocus={() => setIsFilenameVisible(true)}
          onBlur={() => setIsFilenameVisible(false)}
          onClick={onToggle}
        >
          <Split hasGutter>
            <SplitItem className="pf-v6-u-text-nowrap">
              <strong>{isTraining ? '1. Training data' : '2. Test data'}</strong>
            </SplitItem>
            <SplitItem isFilled className="pf-v6-u-min-width pf-v6-u-font-weight-normal">
              <Flex
                flexWrap={{ default: 'nowrap' }}
                spaceItems={{ default: 'spaceItemsSm' }}
                alignItems={{ default: 'alignItemsCenter' }}
                justifyContent={{ default: 'justifyContentFlexEnd' }}
              >
                <FlexItem>{status}</FlexItem>
                <FlexItem
                  id={`${prefix}-filename`}
                  className="pf-v6-u-min-width pf-v6-u-text-truncate"
                  onMouseEnter={() => setIsFilenameVisible(true)}
                  onMouseLeave={() => setIsFilenameVisible(false)}
                >
                  <span ref={filenameRef}>{fileName ?? (fileKey || 'Incomplete')}</span>
                </FlexItem>
                {fileKey && !isFetching && (isPaused || error) && (
                  <FlexItem>
                    <span role="status">
                      {isPaused ? 'Waiting for connection' : errorInstruction}
                    </span>
                  </FlexItem>
                )}
              </Flex>
            </SplitItem>
          </Split>
        </AccordionToggle>
        {fileKey && (
          <Tooltip
            position="top"
            trigger="mouseenter"
            isVisible={isFilenameVisible}
            content={fileName ?? fileKey}
            triggerRef={filenameRef}
          />
        )}
        <AccordionContent id={`${prefix}-accordion-content`}>
          <Stack hasGutter>
            <StackItem>
              <Content component="p">
                Select or upload the CSV file used to {isTraining ? 'train' : 'test'} your model.
                Choose from an existing connection, create a new connection, or upload a file.
              </Content>
            </StackItem>
            {connection}
            {newConnectionNotLoaded && (
              <StackItem>
                <Alert variant="warning" isInline title="Connection added">
                  The connection was created but could not be loaded. Please refresh the page to see
                  it.
                </Alert>
              </StackItem>
            )}
            {isConnected && (
              <>
                <StackItem>
                  <Divider />
                </StackItem>
                <StackItem>
                  <Content component="h4">2. Choose a file</Content>
                </StackItem>
                {children}
                {error && (
                  <StackItem>
                    <DatasetSamplingError onRetry={onRetry} error={error} isRetrying={isFetching} />
                  </StackItem>
                )}
              </>
            )}
          </Stack>
        </AccordionContent>
      </AccordionItem>
    </Accordion>
  );
}
