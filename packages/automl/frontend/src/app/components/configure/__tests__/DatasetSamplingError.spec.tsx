import React from 'react';
import '@testing-library/jest-dom';
import { render, screen } from '@testing-library/react';
import DatasetSamplingError from '~/app/components/configure/DatasetSamplingError';

describe('DatasetSamplingError', () => {
  it('should use a validation code regardless of the server message', () => {
    render(
      <DatasetSamplingError
        error={Object.assign(new Error('Changed server wording'), { code: 'CSV_VALIDATION' })}
        onRetry={jest.fn()}
      />,
    );
    expect(screen.getByTestId('dataset-sampling-error')).toHaveTextContent(
      'Remove the file, correct the document, and select it again',
    );
    expect(screen.queryByTestId('dataset-sampling-retry')).not.toBeInTheDocument();
  });

  it('should offer generic retry guidance for an unrecognized error code', () => {
    render(
      <DatasetSamplingError
        error={Object.assign(new Error('CSV validation error: unknown server failure'), {
          code: 'UNKNOWN',
        })}
        onRetry={jest.fn()}
      />,
    );
    expect(screen.getByTestId('dataset-sampling-retry')).toBeEnabled();
  });
  it('should explain the bounded sample limit without suggesting more rows', () => {
    render(
      <DatasetSamplingError
        onRetry={jest.fn()}
        error={Object.assign(new Error('Sampling limit exceeded'), { code: 'CSV_SAMPLE_LIMIT' })}
      />,
    );
    expect(screen.getByTestId('dataset-sampling-error')).toHaveTextContent(
      'The header and all rows through the 100th valid data row, including skipped rows, must fit within the 1 MiB sampling limit.',
    );
    expect(screen.queryByText(/at least 100 data rows/)).not.toBeInTheDocument();
    expect(screen.queryByTestId('dataset-sampling-retry')).not.toBeInTheDocument();
  });

  it('should announce retry progress accessibly', () => {
    render(
      <DatasetSamplingError
        error={new Error('temporary sampling failure')}
        onRetry={jest.fn()}
        isRetrying
      />,
    );

    expect(screen.getByRole('status').closest('[aria-busy="true"]')).toBeNull();
    expect(screen.getByRole('status')).toHaveTextContent('Retrying sample');
    expect(screen.getByTestId('dataset-sampling-retry')).toBeDisabled();
  });
});
