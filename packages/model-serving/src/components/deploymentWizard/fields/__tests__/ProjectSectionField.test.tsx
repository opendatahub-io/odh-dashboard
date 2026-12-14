import React from 'react';
import { render, screen, renderHook, fireEvent, act } from '@testing-library/react';
import { ProjectsContext } from '@odh-dashboard/ui-core';
import { mockProjectK8sResource } from '@odh-dashboard/k8s-core/__mocks__/mockProjectK8sResource';
import { useIsAreaAvailable } from '@odh-dashboard/plugin-core/areas';
import ProjectSection, {
  isValidProjectName,
  EXPLICIT_PROJECT_HELPER_TEXT,
  getProjectHelperText,
  PROJECT_HELPER_TEXT,
  useProjectSection,
} from '../ProjectSection';

jest.mock('@odh-dashboard/plugin-core/areas', () => ({
  SupportedArea: { UNIFIED_PROJECT_SELECTOR: 'unified-project-selector' },
  useIsAreaAvailable: jest.fn(),
}));

const mockUseIsAreaAvailable = jest.mocked(useIsAreaAvailable);

const mockProject = mockProjectK8sResource({
  k8sName: 'test-project',
  displayName: 'Test Project',
});
const MockProjectsProvider = ({ children }: { children: React.ReactNode }) => {
  const contextValue = React.useMemo(
    () => ({
      projects: [mockProject],
      loaded: true,
      preferredProject: null,
      modelServingProjects: [],
      nonActiveProjects: [],
      updatePreferredProject: () => {
        // Mock implementation
      },
      waitForProject: () => Promise.resolve(),
      loadError: undefined,
    }),
    [],
  );

  return <ProjectsContext.Provider value={contextValue}>{children}</ProjectsContext.Provider>;
};
describe('ProjectSection', () => {
  const mockSetProject = jest.fn();

  beforeEach(() => {
    jest.clearAllMocks();
    mockUseIsAreaAvailable.mockReturnValue({ status: true } as ReturnType<
      typeof useIsAreaAvailable
    >);
  });

  describe('isValidProject', () => {
    it('should return true for valid project', () => {
      expect(isValidProjectName(mockProject.metadata.name)).toBe(true);
    });

    it('should return false for null project', () => {
      expect(isValidProjectName(undefined)).toBe(false);
    });
  });

  describe('getProjectHelperText', () => {
    it('uses current working project wording when project matches active project', () => {
      expect(getProjectHelperText('test-project', 'test-project')).toBe(PROJECT_HELPER_TEXT);
    });

    it('uses explicit project wording when project differs from active project', () => {
      expect(getProjectHelperText('target-project', 'test-project')).toBe(
        EXPLICIT_PROJECT_HELPER_TEXT,
      );
    });
  });

  describe('useProjectSection hook', () => {
    it('should initialize with undefined by default', () => {
      const { result } = renderHook(() => useProjectSection());
      expect(result.current.projectName).toBeUndefined();
      expect(result.current.initialProjectName).toBeUndefined();
    });

    it('should initialize with provided initial project', () => {
      const { result } = renderHook(() => useProjectSection(mockProject.metadata.name));
      expect(result.current.projectName).toEqual(mockProject.metadata.name);
      expect(result.current.initialProjectName).toEqual(mockProject.metadata.name);
    });

    it('should update when the initial project becomes available after mount', () => {
      const { result, rerender } = renderHook(
        ({ initialProjectName }) => useProjectSection(initialProjectName),
        { initialProps: { initialProjectName: undefined as string | undefined } },
      );

      expect(result.current.projectName).toBeUndefined();

      rerender({ initialProjectName: mockProject.metadata.name });

      expect(result.current.projectName).toBe(mockProject.metadata.name);
    });

    it('should update project state', () => {
      const { result } = renderHook(() => useProjectSection());

      act(() => {
        result.current.setProjectName(mockProject.metadata.name);
      });

      expect(result.current.projectName).toEqual(mockProject.metadata.name);
    });
  });

  describe('Component without initial project', () => {
    it('should render ProjectSelector when no initial project', () => {
      mockUseIsAreaAvailable.mockReturnValue({ status: false } as ReturnType<
        typeof useIsAreaAvailable
      >);

      render(
        <ProjectSection
          initialProjectName={undefined}
          projectName={undefined}
          setProjectName={mockSetProject}
        />,
        {
          wrapper: MockProjectsProvider,
        },
      );
      expect(screen.getByText('Select target project')).toBeInTheDocument();
    });
    it('should call setProject when ProjectSelector calls setSelectedProject', async () => {
      mockUseIsAreaAvailable.mockReturnValue({ status: false } as ReturnType<
        typeof useIsAreaAvailable
      >);

      render(
        <ProjectSection
          initialProjectName={undefined}
          projectName={undefined}
          setProjectName={mockSetProject}
        />,
        {
          wrapper: MockProjectsProvider,
        },
      );
      const projectSelector = screen.getByText('Select target project');
      await act(async () => {
        fireEvent.click(projectSelector);
      });
      const option = screen.getByText('Test Project');
      await act(async () => {
        fireEvent.click(option);
      });
      expect(mockSetProject).toHaveBeenCalledWith(mockProject.metadata.name);
    });

    it('should render the project name as content when unified project selector is enabled', () => {
      render(
        <ProjectSection
          initialProjectName={undefined}
          projectName={mockProject.metadata.name}
          setProjectName={mockSetProject}
        />,
        {
          wrapper: MockProjectsProvider,
        },
      );

      expect(screen.getByTestId('project-name')).toHaveTextContent(mockProject.metadata.name);
    });
  });

  describe('Component with initial project', () => {
    it('should render FormGroup with project name when initial project is provided', () => {
      render(
        <ProjectSection
          initialProjectName={mockProject.metadata.name}
          projectName={mockProject.metadata.name}
          setProjectName={mockSetProject}
        />,
      );
      expect(screen.getByTestId('project-name')).toBeInTheDocument();
      expect(screen.getByTestId('project-name')).toHaveTextContent(mockProject.metadata.name);
      expect(screen.getByText(EXPLICIT_PROJECT_HELPER_TEXT)).toBeInTheDocument();
    });

    it('should not render masthead guidance when unified project selector is disabled', () => {
      mockUseIsAreaAvailable.mockReturnValue({ status: false } as ReturnType<
        typeof useIsAreaAvailable
      >);

      render(
        <ProjectSection
          initialProjectName={mockProject.metadata.name}
          projectName={mockProject.metadata.name}
          setProjectName={mockSetProject}
        />,
      );

      expect(screen.queryByTestId('project-info-icon')).not.toBeInTheDocument();
      expect(screen.queryByText(PROJECT_HELPER_TEXT)).not.toBeInTheDocument();
      expect(screen.queryByText(EXPLICIT_PROJECT_HELPER_TEXT)).not.toBeInTheDocument();
    });
  });
});
