import * as React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import ExecutionRedirectNotice from '#~/pages/pipelines/global/runs/ExecutionRedirectNotice';

const LocationProbe: React.FC = () => {
  const { search } = useLocation();
  return <div data-testid="search">{search}</div>;
};

const renderNotice = (search = '') =>
  render(
    <MemoryRouter initialEntries={[`/develop-train/pipelines/runs/test-project${search}`]}>
      <ExecutionRedirectNotice />
      <LocationProbe />
    </MemoryRouter>,
  );

describe('ExecutionRedirectNotice', () => {
  it('should show list guidance after a redirected reload', () => {
    renderNotice('?executionRedirect=list');
    const notice = screen.getByTestId('execution-redirect-notice');
    expect(notice).toHaveTextContent('Execution pages have moved to Runs and task details.');
    expect(notice).toHaveTextContent(
      'Open a run and select a task to view its inputs, outputs, status, and logs.',
    );
    expect(screen.queryByText(/legacy execution link/)).not.toBeInTheDocument();
  });

  it('should explain that a legacy execution link cannot select a task', () => {
    renderNotice('?executionRedirect=detail');
    expect(screen.getByTestId('execution-redirect-notice')).toHaveTextContent(
      'This legacy execution link cannot select the corresponding task automatically.',
    );
  });

  it('should dismiss only the redirect marker and preserve other Runs parameters', () => {
    renderNotice('?filter=active&executionRedirect=detail&page=2');
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss execution notice' }));
    expect(screen.queryByTestId('execution-redirect-notice')).not.toBeInTheDocument();
    expect(screen.getByTestId('search')).toHaveTextContent('?filter=active&page=2');
  });

  it('should not show a notice during ordinary Runs navigation', () => {
    renderNotice('?filter=active');
    expect(screen.queryByTestId('execution-redirect-notice')).not.toBeInTheDocument();
  });
});
