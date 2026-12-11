import React from 'react';
import { fireEvent, screen } from '@testing-library/react';
import { useIsAreaAvailable } from '@odh-dashboard/plugin-core/areas';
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

jest.mock('@odh-dashboard/plugin-core/areas', () => ({
  SupportedArea: { UNIFIED_PROJECT_SELECTOR: 'unified-project-selector' },
  useIsAreaAvailable: jest.fn(),
}));

jest.mock('@odh-dashboard/ui-core/context/WorkingProjectContext', () => ({
  useWorkingProject: jest.fn(),
}));

const mockUseIsAreaAvailable = jest.mocked(useIsAreaAvailable);
const mockUseWorkingProject = jest.mocked(useWorkingProject);

jest.mock('@odh-dashboard/ui-core', () => ({
  ...jest.requireActual<typeof import('@odh-dashboard/ui-core')>('@odh-dashboard/ui-core'),
  ApplicationsPage: ({ title }: { title: React.ReactNode }) => <>{title}</>,
}));

jest.mock('@odh-dashboard/ui-core/components/projectSelector/ProjectSelectorNavigator', () => ({
  __esModule: true,
  default: ({ onProjectChange }: { onProjectChange: (projectName: string) => void }) => (
    <>
      <button data-testid="select-global" onClick={() => onProjectChange('global-prompts')}>
        Global project
      </button>
      <button data-testid="select-local" onClick={() => onProjectChange('other-project')}>
        Other project
      </button>
    </>
  ),
}));

describe('MlflowPromptManagementPage tracking', () => {
  beforeEach(() => {
    mockGlobalPromptsEnabled = true;
    mockGlobalNamespace = 'global-prompts';
    mockUseIsAreaAvailable.mockReturnValue({ status: false } as ReturnType<
      typeof useIsAreaAvailable
    >);
    mockUseWorkingProject.mockReturnValue({ activeProject: null } as ReturnType<
      typeof useWorkingProject
    >);
  });

  it.each([
    ['select-global', 'global-prompts', true],
    ['select-local', 'other-project', false],
  ])(
    'should preserve the project selection payload for %s',
    (testId, selectedProject, isGlobalProject) => {
      const tracking = { trackEvent: jest.fn(), trackPageEvent: jest.fn() };
      const { rerender } = renderWithTracking(<MlflowPromptManagementPage />, tracking);
      rerender(<MlflowPromptManagementPage />);
      expect(tracking.trackEvent).not.toHaveBeenCalled();

      fireEvent.click(screen.getByTestId(testId));

      expect(tracking.trackEvent.mock.calls).toStrictEqual([
        ['Prompts global project changed', { isGlobalProject, selectedProject }],
      ]);
      expect(tracking.trackPageEvent).not.toHaveBeenCalled();
    },
  );

  it.each(['disabled', 'unconfigured'])('should preserve non-global selection when %s', (state) => {
    mockGlobalPromptsEnabled = state !== 'disabled';
    mockGlobalNamespace = state === 'unconfigured' ? undefined : 'global-prompts';
    const tracking = { trackEvent: jest.fn(), trackPageEvent: jest.fn() };
    renderWithTracking(<MlflowPromptManagementPage />, tracking);

    fireEvent.click(screen.getByTestId('select-global'));

    expect(tracking.trackEvent.mock.calls).toStrictEqual([
      [
        'Prompts global project changed',
        { isGlobalProject: false, selectedProject: 'global-prompts' },
      ],
    ]);
    expect(tracking.trackPageEvent).not.toHaveBeenCalled();
  });

  it('should track UPS active project changes', () => {
    const tracking = { trackEvent: jest.fn(), trackPageEvent: jest.fn() };
    mockUseIsAreaAvailable.mockReturnValue({ status: true } as ReturnType<
      typeof useIsAreaAvailable
    >);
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
