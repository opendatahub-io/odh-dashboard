import React from 'react';
import { useWorkingProject } from '@odh-dashboard/ui-core/context/WorkingProjectContext';
import { renderWithTracking } from '../../shared/__tests__/TrackingProvider';
import MlflowPromptManagementPage from '../MlflowPromptManagementPage';

let mockGlobalPromptsEnabled = true;
let mockGlobalNamespace: string | undefined = 'global-prompts';

jest.mock('react-router-dom', () => ({
  ...jest.requireActual<typeof import('react-router-dom')>('react-router-dom'),
  useSearchParams: () => [new URLSearchParams({ workspace: 'my-project' })],
}));

jest.mock('@odh-dashboard/internal/app/AppContext', () => ({
  useAppContext: () => ({
    dashboardConfig: {
      spec: {
        dashboardConfig: { globalProjectPrompts: mockGlobalPromptsEnabled },
        globalMLflowNamespaces: mockGlobalNamespace ? [mockGlobalNamespace] : [],
      },
    },
  }),
}));

jest.mock('@odh-dashboard/internal/redux/selectors/user', () => ({
  useUser: () => ({ isAdmin: false }),
}));

jest.mock('@odh-dashboard/internal/concepts/mlflow/hooks/useIsMlflowCRAvailable', () => ({
  __esModule: true,
  default: () => ({ available: true, loaded: true, error: false }),
}));

jest.mock('@odh-dashboard/plugin-core', () => ({
  ...jest.requireActual<typeof import('@odh-dashboard/plugin-core')>('@odh-dashboard/plugin-core'),
  LazyCodeRefComponent: () => null,
}));

jest.mock('@odh-dashboard/ui-core/context/WorkingProjectContext', () => ({
  useWorkingProject: jest.fn(),
}));

const mockUseWorkingProject = jest.mocked(useWorkingProject);

jest.mock('@odh-dashboard/ui-core', () => ({
  ...jest.requireActual<typeof import('@odh-dashboard/ui-core')>('@odh-dashboard/ui-core'),
  ApplicationsPage: ({ title }: { title: React.ReactNode }) => <>{title}</>,
}));

describe('MlflowPromptManagementPage tracking', () => {
  beforeEach(() => {
    mockGlobalPromptsEnabled = true;
    mockGlobalNamespace = 'global-prompts';
    mockUseWorkingProject.mockReturnValue({ activeProject: null } as ReturnType<
      typeof useWorkingProject
    >);
  });

  it('should track active project changes', () => {
    const tracking = { trackEvent: jest.fn(), trackPageEvent: jest.fn() };
    mockUseWorkingProject.mockReturnValue({ activeProject: { name: 'my-project' } } as ReturnType<
      typeof useWorkingProject
    >);
    expect(tracking.trackEvent).not.toHaveBeenCalled();

    const { rerender } = renderWithTracking(<MlflowPromptManagementPage />, tracking);
    expect(tracking.trackEvent).not.toHaveBeenCalled();

    rerender(<MlflowPromptManagementPage />);
    expect(tracking.trackEvent).not.toHaveBeenCalled();

    expect(tracking.trackEvent).not.toHaveBeenCalled();

    mockUseWorkingProject.mockReturnValue({
      activeProject: { name: 'global-prompts' },
    } as ReturnType<typeof useWorkingProject>);
    rerender(<MlflowPromptManagementPage />);

    expect(tracking.trackEvent).toHaveBeenCalledTimes(1);
    expect(tracking.trackEvent).toHaveBeenCalledWith('Prompts global project changed', {
      isGlobalProject: true,
      selectedProject: 'global-prompts',
    });
  });
});
