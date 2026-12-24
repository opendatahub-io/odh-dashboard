import * as React from 'react';
import { render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import {
  useWorkingProject,
  WorkingProjectStatusValue,
} from '@odh-dashboard/ui-core/context/WorkingProjectContext';
import ChatbotHeader from '~/app/Chatbot/ChatbotHeader';

jest.mock('@odh-dashboard/ui-core/context/WorkingProjectContext', () => {
  const actual = jest.requireActual<
    typeof import('@odh-dashboard/ui-core/context/WorkingProjectContext')
  >('@odh-dashboard/ui-core/context/WorkingProjectContext');
  return {
    ...actual,
    useWorkingProject: jest.fn(),
  };
});

jest.mock('~/app/GenAiCoreProjectSelector', () => ({
  __esModule: true,
  default: ({
    namespace,
    getRedirectPath,
  }: {
    namespace?: string;
    getRedirectPath: (namespace: string) => string;
  }) => (
    <button type="button" data-testid="project-selector">
      {getRedirectPath(namespace ?? '')}
    </button>
  ),
}));

jest.mock('@odh-dashboard/internal/concepts/projects/ProjectIconWithSize', () => ({
  ProjectIconWithSize: () => <span data-testid="project-icon" />,
}));

jest.mock('~/app/HeaderIcon', () => ({
  __esModule: true,
  default: () => <span data-testid="header-icon" />,
}));

const mockUseWorkingProject = jest.mocked(useWorkingProject);

const setWorkingProjectStatus = (
  status: (typeof WorkingProjectStatusValue)[keyof typeof WorkingProjectStatusValue],
) => {
  mockUseWorkingProject.mockReturnValue({
    status,
    projects: [],
    activeProject: null,
    selectProject: jest.fn(),
    hasProjectChangeHandler: false,
  });
};

const renderHeader = () =>
  render(
    <MemoryRouter initialEntries={['/playground/ns-x']}>
      <Routes>
        <Route path="/playground/:namespace" element={<ChatbotHeader />} />
      </Routes>
    </MemoryRouter>,
  );

describe('ChatbotHeader', () => {
  it('should render the legacy project selector in standalone mode', () => {
    setWorkingProjectStatus(WorkingProjectStatusValue.ProviderAbsent);

    renderHeader();

    expect(screen.getByTestId('header-icon')).toBeInTheDocument();
    expect(screen.getByTestId('project-selector')).toBeInTheDocument();
    expect(screen.getByTestId('project-selector')).toHaveTextContent(
      '/gen-ai-studio/playground/ns-x',
    );
  });

  it('should not render the legacy project selector in hosted mode', () => {
    setWorkingProjectStatus(WorkingProjectStatusValue.Listed);

    renderHeader();

    expect(screen.queryByTestId('project-selector')).not.toBeInTheDocument();
  });
});
