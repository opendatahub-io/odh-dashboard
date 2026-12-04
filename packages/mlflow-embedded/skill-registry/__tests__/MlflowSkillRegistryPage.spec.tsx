import * as React from 'react';
import { act, fireEvent, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { loadRemote } from '@module-federation/runtime';
import useIsMlflowCRAvailable from '@odh-dashboard/internal/concepts/mlflow/hooks/useIsMlflowCRAvailable';
import { useIsAreaAvailable } from '@odh-dashboard/plugin-core/areas';
import { useWorkingProject } from '@odh-dashboard/ui-core/context/WorkingProjectContext';
import { renderWithTracking as render } from '../../shared/__tests__/TrackingProvider';
import MlflowSkillRegistryPage, {
  MlflowSkillRegistryWrapperProps,
} from '../MlflowSkillRegistryPage';
import MLflowUnavailable from '../../shared/MLflowUnavailable';
import { SKILL_REGISTRY_DESCRIPTION } from '../../shared/const';

let mockWorkspace = 'my-project';
jest.mock('react-router-dom', () => ({
  ...jest.requireActual<typeof import('react-router-dom')>('react-router-dom'),
  useSearchParams: () => [new URLSearchParams({ workspace: mockWorkspace })],
}));

jest.mock('@module-federation/runtime', () => ({ loadRemote: jest.fn() }));

type CapturedLazyProps = {
  component: () => Promise<{ default: React.ComponentType<MlflowSkillRegistryWrapperProps> }>;
  props: MlflowSkillRegistryWrapperProps;
};
let capturedLazyProps: CapturedLazyProps | undefined;
jest.mock('@odh-dashboard/plugin-core', () => ({
  LazyCodeRefComponent: (lazyProps: CapturedLazyProps) => {
    capturedLazyProps = lazyProps;
    return null;
  },
}));

type CapturedPageProps = {
  empty?: boolean;
  emptyStatePage?: React.ReactNode;
  noHeader?: boolean;
  title?: React.ReactNode;
  description?: React.ReactNode;
  breadcrumb?: React.ReactNode;
  headerAction?: React.ReactNode;
  children?: React.ReactNode;
};
let capturedPageProps: CapturedPageProps | undefined;
jest.mock('@odh-dashboard/ui-core', () => ({
  ApplicationsPage: (pageProps: CapturedPageProps) => {
    capturedPageProps = pageProps;
    return (
      <div>
        {pageProps.title}
        {pageProps.description}
        {pageProps.headerAction}
        {pageProps.children}
      </div>
    );
  },
  ProjectObjectType: jest.requireActual<typeof import('@odh-dashboard/ui-core/design')>(
    '@odh-dashboard/ui-core/design',
  ).ProjectObjectType,
}));

jest.mock('@odh-dashboard/ui-core/components/projectSelector/ProjectSelectorNavigator', () => ({
  __esModule: true,
  default: ({ onProjectChange }: { onProjectChange?: (projectName: string) => void }) => (
    <button data-testid="project-selector" onClick={() => onProjectChange?.('other-project')}>
      Switch project
    </button>
  ),
}));

jest.mock('../../shared/MLflowUnavailable', () => ({
  __esModule: true,
  default: () => <div data-testid="mlflow-unavailable" />,
}));

jest.mock('../../shared/MLflowNotConfigured', () => ({
  __esModule: true,
  default: () => <div data-testid="mlflow-not-configured" />,
}));

jest.mock('@odh-dashboard/internal/concepts/mlflow/hooks/useIsMlflowCRAvailable', () => ({
  __esModule: true,
  default: jest.fn(),
}));
jest.mock('@odh-dashboard/plugin-core/areas', () => ({
  SupportedArea: { UNIFIED_PROJECT_SELECTOR: 'unified-project-selector' },
  useIsAreaAvailable: jest.fn(),
}));
jest.mock('@odh-dashboard/ui-core/context/WorkingProjectContext', () => ({
  useWorkingProject: jest.fn(),
}));

const mockUseIsMlflowCRAvailable = jest.mocked(useIsMlflowCRAvailable);
const mockUseIsAreaAvailable = jest.mocked(useIsAreaAvailable);
const mockUseWorkingProject = jest.mocked(useWorkingProject);

const getWrapperProps = (): MlflowSkillRegistryWrapperProps => {
  if (!capturedLazyProps) {
    throw new Error('The MLflow Skill Registry wrapper was not rendered');
  }
  return capturedLazyProps.props;
};

const loadWrapper = () => {
  if (!capturedLazyProps) {
    throw new Error('The MLflow Skill Registry wrapper was not rendered');
  }
  return capturedLazyProps.component();
};

describe('MlflowSkillRegistryPage', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    capturedLazyProps = undefined;
    capturedPageProps = undefined;
    mockWorkspace = 'my-project';
    mockUseIsMlflowCRAvailable.mockReturnValue({ available: true, loaded: true, error: false });
    mockUseIsAreaAvailable.mockReturnValue({ status: false } as ReturnType<
      typeof useIsAreaAvailable
    >);
    mockUseWorkingProject.mockReturnValue({ activeProject: null } as ReturnType<
      typeof useWorkingProject
    >);
  });

  it('should pass the Skills base path to the MLflow wrapper', () => {
    render(<MlflowSkillRegistryPage />);

    expect(getWrapperProps().basename).toBe('/ai-hub/skills');
  });

  it('should load the Skill Registry wrapper from the MLflow remote', async () => {
    const SkillRegistryWrapper: React.FC<MlflowSkillRegistryWrapperProps> = () => null;
    jest.mocked(loadRemote).mockResolvedValue({ default: SkillRegistryWrapper });
    render(<MlflowSkillRegistryPage />);

    await expect(loadWrapper()).resolves.toEqual({ default: SkillRegistryWrapper });
    expect(loadRemote).toHaveBeenCalledWith('mlflowEmbedded/MlflowSkillRegistryWrapper');
  });

  it('should fall back to the unavailable state when the MLflow remote fails to load', async () => {
    jest.mocked(loadRemote).mockRejectedValue(new Error('Module not exposed'));
    render(<MlflowSkillRegistryPage />);

    await expect(loadWrapper()).resolves.toEqual({ default: MLflowUnavailable });
  });

  it('should show the project selector inline with the page title', () => {
    render(<MlflowSkillRegistryPage />);

    expect(screen.getByText('Skills')).toBeInTheDocument();
    expect(screen.getByText('Project')).toBeInTheDocument();
    expect(screen.getByTestId('project-selector')).toBeInTheDocument();
  });

  it('should hide the legacy selector and show the active UPS project', () => {
    mockUseIsAreaAvailable.mockReturnValue({ status: true } as ReturnType<
      typeof useIsAreaAvailable
    >);
    mockUseWorkingProject.mockReturnValue({
      activeProject: { name: 'working-project', displayName: 'Working Project' },
    } as ReturnType<typeof useWorkingProject>);

    render(<MlflowSkillRegistryPage />);

    expect(screen.queryByTestId('project-selector')).not.toBeInTheDocument();
    expect(screen.queryByText('Project')).not.toBeInTheDocument();
    expect(screen.queryByTestId('skill-registry-working-project')).not.toBeInTheDocument();
  });

  it('should show the page description on the catalog and hide it on skill detail', () => {
    render(<MlflowSkillRegistryPage />);
    expect(capturedPageProps?.description).toBe(SKILL_REGISTRY_DESCRIPTION);

    act(() => {
      getWrapperProps().onBreadcrumbChange([
        { label: 'Skills', path: '/' },
        { label: '@acme/code-review', path: '/@acme/code-review' },
      ]);
    });

    expect(capturedPageProps?.description).toBeUndefined();
  });

  it('should hide the page header when the remote reports a skill detail breadcrumb', () => {
    render(<MlflowSkillRegistryPage />);
    expect(capturedPageProps?.noHeader).toBe(false);

    act(() => {
      getWrapperProps().onBreadcrumbChange([
        { label: 'Skills', path: '/' },
        { label: '@acme/code-review', path: '/@acme/code-review' },
      ]);
    });

    expect(capturedPageProps?.noHeader).toBe(true);
  });

  it('should show the page header again when the workspace changes on skill detail', () => {
    const { rerender } = render(<MlflowSkillRegistryPage />);
    act(() => {
      getWrapperProps().onBreadcrumbChange([
        { label: 'Skills', path: '/' },
        { label: '@acme/code-review', path: '/@acme/code-review' },
      ]);
    });
    expect(capturedPageProps?.noHeader).toBe(true);

    mockWorkspace = 'other-project';
    rerender(<MlflowSkillRegistryPage />);

    expect(capturedPageProps?.noHeader).toBe(false);
    expect(screen.getByTestId('project-selector')).toBeInTheDocument();
  });

  it('should link the Skills breadcrumb back to the catalog and hide the header actions on skill detail', () => {
    render(<MlflowSkillRegistryPage />);

    act(() => {
      getWrapperProps().onBreadcrumbChange([
        { label: 'Skills', path: '/' },
        { label: '@acme/code-review', path: '/@acme/code-review' },
      ]);
    });
    render(<MemoryRouter>{capturedPageProps?.breadcrumb}</MemoryRouter>);

    expect(screen.getByRole('link', { name: 'Skills' })).toHaveAttribute(
      'href',
      '/ai-hub/skills/?workspace=my-project',
    );
    expect(screen.getByTestId('mlflow-breadcrumb-active')).toHaveTextContent('@acme/code-review');
    expect(capturedPageProps?.headerAction).toBeUndefined();
  });

  it('should link Launch MLflow to the Skills page in MLflow with the workspace', () => {
    render(<MlflowSkillRegistryPage />);

    expect(screen.getByTestId('mlflow-skills-jump-link')).toHaveAttribute(
      'href',
      '/mlflow/#/skills?workspace=my-project',
    );
  });

  it('should fire a tracking event when the user switches projects', () => {
    const tracking = { trackEvent: jest.fn(), trackPageEvent: jest.fn() };
    render(<MlflowSkillRegistryPage />, tracking);
    expect(tracking.trackEvent).not.toHaveBeenCalled();

    fireEvent.click(screen.getByTestId('project-selector'));

    expect(tracking.trackEvent.mock.calls).toStrictEqual([
      ['MLflow Project Switched', { projectName: 'other-project' }],
    ]);
    expect(tracking.trackPageEvent).not.toHaveBeenCalled();
  });

  it('should fire a tracking event when the UPS active project changes', () => {
    const tracking = { trackEvent: jest.fn(), trackPageEvent: jest.fn() };
    mockUseIsAreaAvailable.mockReturnValue({ status: true } as ReturnType<
      typeof useIsAreaAvailable
    >);
    mockUseWorkingProject.mockReturnValue({ activeProject: { name: 'my-project' } } as ReturnType<
      typeof useWorkingProject
    >);
    expect(tracking.trackEvent).not.toHaveBeenCalled();

    const { rerender } = render(<MlflowSkillRegistryPage />, tracking);
    expect(tracking.trackEvent).not.toHaveBeenCalled();

    rerender(<MlflowSkillRegistryPage />);
    expect(tracking.trackEvent).not.toHaveBeenCalled();

    expect(tracking.trackEvent).not.toHaveBeenCalled();

    mockUseWorkingProject.mockReturnValue({
      activeProject: { name: 'other-project' },
    } as ReturnType<typeof useWorkingProject>);
    rerender(<MlflowSkillRegistryPage />);

    expect(tracking.trackEvent).toHaveBeenCalledTimes(1);
    expect(tracking.trackEvent).toHaveBeenCalledWith('MLflow Project Switched', {
      projectName: 'other-project',
    });
  });

  it('should show the not-configured empty state when MLflow is not set up on the cluster', () => {
    mockUseIsMlflowCRAvailable.mockReturnValue({ available: false, loaded: true, error: false });
    render(<MlflowSkillRegistryPage />);
    expect(capturedPageProps?.empty).toBe(true);
    expect(capturedPageProps?.headerAction).toBeUndefined();

    render(<>{capturedPageProps?.emptyStatePage}</>);

    expect(screen.getByTestId('mlflow-not-configured')).toBeInTheDocument();
    expect(screen.queryByTestId('mlflow-unavailable')).not.toBeInTheDocument();
  });

  it('should show the unavailable empty state when the MLflow status check fails', () => {
    mockUseIsMlflowCRAvailable.mockReturnValue({ available: false, loaded: true, error: true });
    render(<MlflowSkillRegistryPage />);
    expect(capturedPageProps?.empty).toBe(true);

    render(<>{capturedPageProps?.emptyStatePage}</>);

    expect(screen.getByTestId('mlflow-unavailable')).toBeInTheDocument();
    expect(screen.queryByTestId('mlflow-not-configured')).not.toBeInTheDocument();
  });
});
