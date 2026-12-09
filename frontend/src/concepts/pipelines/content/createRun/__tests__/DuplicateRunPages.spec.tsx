/* eslint-disable camelcase */
import React from 'react';
import { render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import usePipelineRunById from '#~/concepts/pipelines/apiHooks/usePipelineRunById';
import usePipelineRecurringRunById from '#~/concepts/pipelines/apiHooks/usePipelineRecurringRunById';
import DuplicateRunPage from '#~/concepts/pipelines/content/createRun/DuplicateRunPage';
import DuplicateRecurringRunPage from '#~/concepts/pipelines/content/createRun/DuplicateRecurringRunPage';
import { buildMockRecurringRunKF, buildMockRunKF } from '#~/__mocks__';

jest.mock('#~/concepts/pipelines/apiHooks/usePipelineRunById');
jest.mock('#~/concepts/pipelines/apiHooks/usePipelineRecurringRunById');
jest.mock('#~/concepts/pipelines/content/PipelineContextBreadcrumb', () => ({
  __esModule: true,
  default: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));
jest.mock('#~/concepts/pipelines/content/createRun/RunPage', () => ({
  __esModule: true,
  default: ({ duplicateRun }: { duplicateRun?: { display_name: string } | null }) => (
    <div data-testid="run-form">{duplicateRun?.display_name}</div>
  ),
}));

const mockUsePipelineRunById = jest.mocked(usePipelineRunById);
const mockUsePipelineRecurringRunById = jest.mocked(usePipelineRecurringRunById);

describe('duplicate run pages', () => {
  it('should mount the duplicate run form only after the source run loads', () => {
    mockUsePipelineRunById.mockReturnValue([null, false, undefined, jest.fn()]);
    const renderPage = () => (
      <MemoryRouter initialEntries={['/runs/source-run/duplicate']}>
        <Routes>
          <Route
            path="/runs/:runId/duplicate"
            element={
              <DuplicateRunPage
                breadcrumbPath={[]}
                contextPath="/runs"
                detailsRedirect={(runId) => `/runs/${runId}`}
              />
            }
          />
        </Routes>
      </MemoryRouter>
    );
    const { rerender } = render(renderPage());

    expect(screen.queryByTestId('run-form')).not.toBeInTheDocument();

    const run = buildMockRunKF({ display_name: 'Source run' });
    mockUsePipelineRunById.mockReturnValue([run, true, undefined, jest.fn()]);
    rerender(renderPage());

    expect(screen.getByTestId('run-form')).toHaveTextContent('Source run');
  });

  it('should mount the duplicate schedule form only after the source schedule loads', () => {
    mockUsePipelineRecurringRunById.mockReturnValue([null, false, undefined, jest.fn()]);
    const renderPage = () => (
      <MemoryRouter initialEntries={['/schedules/source-schedule/duplicate']}>
        <Routes>
          <Route
            path="/schedules/:recurringRunId/duplicate"
            element={
              <DuplicateRecurringRunPage
                breadcrumbPath={[]}
                contextPath="/schedules"
                detailsRedirect={(recurringRunId) => `/schedules/${recurringRunId}`}
              />
            }
          />
        </Routes>
      </MemoryRouter>
    );
    const { rerender } = render(renderPage());

    expect(screen.queryByTestId('run-form')).not.toBeInTheDocument();

    const recurringRun = buildMockRecurringRunKF({ display_name: 'Source schedule' });
    mockUsePipelineRecurringRunById.mockReturnValue([recurringRun, true, undefined, jest.fn()]);
    rerender(renderPage());

    expect(screen.getByTestId('run-form')).toHaveTextContent('Source schedule');
  });
});
