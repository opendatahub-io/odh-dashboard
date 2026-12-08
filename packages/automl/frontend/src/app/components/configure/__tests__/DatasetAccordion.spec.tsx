import React from 'react';
import '@testing-library/jest-dom';
import { fireEvent, render, screen } from '@testing-library/react';
import DatasetAccordion from '~/app/components/configure/DatasetAccordion';

describe.each(['training', 'test'] as const)('DatasetAccordion for %s data', (dataset) => {
  const props = () => ({
    dataset,
    fileKey: 'data.csv',
    isExpanded: true,
    onToggle: jest.fn(),
    isFetching: false,
    isPaused: false,
    hasColumns: true,
    connection: <span>Connection</span>,
    isConnected: true,
    newConnectionNotLoaded: false,
    onRetry: jest.fn(),
    children: <span>File picker</span>,
  });

  it('should withhold success while a cached sample is paused and restore it after completion', () => {
    const input = props();
    const { rerender } = render(<DatasetAccordion {...input} isPaused />);
    expect(screen.getByRole('status')).toHaveTextContent('Waiting for connection');
    expect(screen.queryByTestId(`${dataset}-data-sampling-success`)).not.toBeInTheDocument();
    rerender(<DatasetAccordion {...input} />);
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
    expect(screen.getByTestId(`${dataset}-data-sampling-success`)).toBeInTheDocument();
  });

  it.each(['CSV_VALIDATION', 'CSV_SAMPLE_LIMIT', 'UNKNOWN'])(
    'should advertise the available recovery action for %s',
    (code) => {
      const input = props();
      render(
        <DatasetAccordion
          {...input}
          error={Object.assign(new Error('Changed server wording'), { code })}
        />,
      );
      const status = screen.getByRole('status');
      expect(screen.queryByTestId(`${dataset}-data-sampling-success`)).not.toBeInTheDocument();
      if (code === 'UNKNOWN') {
        expect(status).toHaveTextContent('open section to retry');
        fireEvent.click(screen.getByTestId('dataset-sampling-retry'));
        expect(input.onRetry).toHaveBeenCalledTimes(1);
      } else {
        expect(status).toHaveTextContent('open section for details');
        expect(screen.queryByTestId('dataset-sampling-retry')).not.toBeInTheDocument();
      }
    },
  );
});
