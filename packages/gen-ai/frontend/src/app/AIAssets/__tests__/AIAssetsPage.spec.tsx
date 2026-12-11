import * as React from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import * as PluginCore from '@odh-dashboard/plugin-core';
import {
  useWorkingProject,
  WorkingProjectStatusValue,
} from '@odh-dashboard/ui-core/context/WorkingProjectContext';
import { createTrackingWrapper } from '~/__tests__/unit/testUtils/TrackingProvider';
import { isAIAssetsTabExtension } from '~/odh/extension-points';
import { AIAssetsPage } from '~/app/AIAssets/AIAssetsPage';

const trackEvent = jest.fn();

// Mock the plugin core hooks
jest.mock('@odh-dashboard/plugin-core', () => ({
  useExtensions: jest.fn(),
  LazyCodeRefComponent: ({ component, ...props }: { component: unknown }) => (
    <div data-testid="lazy-component" data-component={String(component)} {...props} />
  ),
}));

// Mock the legacy project selector and header icon so the real GenAiCoreHeader can be rendered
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

jest.mock('@odh-dashboard/ui-core/context/WorkingProjectContext', () => {
  const actual = jest.requireActual<
    typeof import('@odh-dashboard/ui-core/context/WorkingProjectContext')
  >('@odh-dashboard/ui-core/context/WorkingProjectContext');
  return {
    ...actual,
    useWorkingProject: jest.fn(),
  };
});

// Mock ApplicationsPage
jest.mock('mod-arch-shared', () => ({
  ApplicationsPage: ({
    title,
    description,
    children,
  }: {
    title: React.ReactNode;
    description: string;
    children: React.ReactNode;
  }) => (
    <div data-testid="applications-page">
      {title}
      <div data-testid="description">{description}</div>
      {children}
    </div>
  ),
}));

const mockUseExtensions = jest.mocked(PluginCore.useExtensions);
const mockUseWorkingProject = jest.mocked(useWorkingProject);
const mockTrackEvent = jest.mocked(trackEvent);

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

describe('AIAssetsPage', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    setWorkingProjectStatus(WorkingProjectStatusValue.Listed);
  });

  it('should render the legacy project selector in standalone mode', () => {
    setWorkingProjectStatus(WorkingProjectStatusValue.ProviderAbsent);
    mockUseExtensions.mockReturnValue([]);

    render(
      <MemoryRouter initialEntries={['/assets/ns-x']}>
        <Routes>
          <Route path="/assets/:namespace" element={<AIAssetsPage />} />
        </Routes>
      </MemoryRouter>,
      { wrapper: createTrackingWrapper(trackEvent) },
    );

    expect(screen.getByTestId('project-selector')).toBeInTheDocument();
    expect(screen.getByTestId('project-selector')).toHaveTextContent('/gen-ai-studio/assets/ns-x');
  });

  it('should not render the legacy project selector in hosted mode', () => {
    mockUseExtensions.mockReturnValue([]);

    render(
      <MemoryRouter initialEntries={['/assets/my-project']}>
        <Routes>
          <Route path="/assets/:namespace" element={<AIAssetsPage />} />
        </Routes>
      </MemoryRouter>,
      { wrapper: createTrackingWrapper(trackEvent) },
    );

    expect(screen.queryByTestId('project-selector')).not.toBeInTheDocument();
  });

  it('should render without tabs when no extensions are available', () => {
    mockUseExtensions.mockReturnValue([]);

    render(
      <MemoryRouter initialEntries={['/assets/my-project']}>
        <Routes>
          <Route path="/assets/:namespace" element={<AIAssetsPage />} />
        </Routes>
      </MemoryRouter>,
      { wrapper: createTrackingWrapper(trackEvent) },
    );

    expect(screen.getByTestId('applications-page')).toBeInTheDocument();
    expect(screen.getByTestId('description')).toHaveTextContent(
      'Browse endpoints for models and MCP servers that are available as AI assets.',
    );
  });

  it('should render tabs for all available extensions', () => {
    const mockExtensions = [
      {
        type: 'gen-ai.ai-assets/tab',
        properties: {
          id: 'models',
          title: 'Models',
          component: () => Promise.resolve({ default: () => <div>Models Tab</div> }),
        },
        uid: 'models-uid',
        pluginName: 'gen-ai',
        flags: {},
      },
      {
        type: 'gen-ai.ai-assets/tab',
        properties: {
          id: 'mcpservers',
          title: 'MCP servers',
          component: () => Promise.resolve({ default: () => <div>MCP Tab</div> }),
        },
        uid: 'mcp-uid',
        pluginName: 'gen-ai',
        flags: {},
      },
    ];

    mockUseExtensions.mockReturnValue(mockExtensions);

    render(
      <MemoryRouter initialEntries={['/assets/my-project']}>
        <Routes>
          <Route path="/assets/:namespace" element={<AIAssetsPage />} />
        </Routes>
      </MemoryRouter>,
      { wrapper: createTrackingWrapper(trackEvent) },
    );

    expect(screen.getByText('Models')).toBeInTheDocument();
    expect(screen.getByText('MCP servers')).toBeInTheDocument();
  });

  it('should show only the Models tab when no project is selected', () => {
    mockUseExtensions.mockReturnValue([
      {
        type: 'gen-ai.ai-assets/tab',
        properties: {
          id: 'models',
          title: 'Models',
          component: () => Promise.resolve({ default: () => <div>Models Tab</div> }),
        },
        uid: 'models-uid',
        pluginName: 'gen-ai',
        flags: {},
      },
      {
        type: 'gen-ai.ai-assets/tab',
        properties: {
          id: 'mcpservers',
          title: 'MCP servers',
          component: () => Promise.resolve({ default: () => <div>MCP Tab</div> }),
        },
        uid: 'mcp-uid',
        pluginName: 'gen-ai',
        flags: {},
      },
    ]);

    render(
      <MemoryRouter>
        <AIAssetsPage />
      </MemoryRouter>,
      { wrapper: createTrackingWrapper(trackEvent) },
    );

    expect(screen.getByText('Models')).toBeInTheDocument();
    expect(screen.queryByText('MCP servers')).not.toBeInTheDocument();
  });

  it('should select the rendered Models tab when no project is selected', () => {
    mockUseExtensions.mockReturnValue([
      {
        type: 'gen-ai.ai-assets/tab',
        properties: {
          id: 'mcpservers',
          title: 'MCP servers',
          component: () => Promise.resolve({ default: () => <div>MCP Tab</div> }),
        },
        uid: 'mcp-uid',
        pluginName: 'gen-ai',
        flags: {},
      },
      {
        type: 'gen-ai.ai-assets/tab',
        properties: {
          id: 'models',
          title: 'Models',
          component: () => Promise.resolve({ default: () => <div>Models Tab</div> }),
        },
        uid: 'models-uid',
        pluginName: 'gen-ai',
        flags: {},
      },
    ]);

    render(
      <MemoryRouter>
        <AIAssetsPage />
      </MemoryRouter>,
      { wrapper: createTrackingWrapper(trackEvent) },
    );

    expect(screen.getByTestId('ai-assets-tab-models')).toHaveAttribute('aria-selected', 'true');
  });

  it('should render tab with label when provided', () => {
    const mockExtensions = [
      {
        type: 'gen-ai.ai-assets/tab',
        properties: {
          id: 'models',
          title: 'Test Tab',
          component: () => Promise.resolve({ default: () => <div>Test Tab Content</div> }),
          label: 'Tech Preview',
        },
        uid: 'test-uid',
        pluginName: 'gen-ai',
        flags: {},
      },
    ];

    mockUseExtensions.mockReturnValue(mockExtensions);

    render(
      <MemoryRouter>
        <AIAssetsPage />
      </MemoryRouter>,
      { wrapper: createTrackingWrapper(trackEvent) },
    );

    expect(screen.getByText('Test Tab')).toBeInTheDocument();
    expect(screen.getByText('Tech Preview')).toBeInTheDocument();
  });

  it('should use correct extension type guard', () => {
    mockUseExtensions.mockReturnValue([]);

    render(
      <MemoryRouter>
        <AIAssetsPage />
      </MemoryRouter>,
      { wrapper: createTrackingWrapper(trackEvent) },
    );

    expect(mockUseExtensions).toHaveBeenCalledWith(isAIAssetsTabExtension);
  });

  it('should activate the tab matching a valid :tab path param', () => {
    const mockExtensions = [
      {
        type: 'gen-ai.ai-assets/tab',
        properties: {
          id: 'models',
          title: 'Models',
          component: () => Promise.resolve({ default: () => <div>Models Tab</div> }),
        },
        uid: 'models-uid',
        pluginName: 'gen-ai',
        flags: {},
      },
      {
        type: 'gen-ai.ai-assets/tab',
        properties: {
          id: 'vectorstores',
          title: 'Vector stores',
          component: () => Promise.resolve({ default: () => <div>Vector Stores Tab</div> }),
        },
        uid: 'vectorstores-uid',
        pluginName: 'gen-ai',
        flags: {},
      },
    ];

    mockUseExtensions.mockReturnValue(mockExtensions);

    render(
      <MemoryRouter initialEntries={['/assets/my-project/vectorstores']}>
        <Routes>
          <Route path="/assets/:namespace" element={<AIAssetsPage />} />
          <Route path="/assets/:namespace/:tab" element={<AIAssetsPage />} />
        </Routes>
      </MemoryRouter>,
      { wrapper: createTrackingWrapper(trackEvent) },
    );

    expect(screen.getByTestId('ai-assets-tab-vectorstores')).toHaveAttribute(
      'aria-selected',
      'true',
    );
    expect(screen.getByTestId('ai-assets-tab-models')).toHaveAttribute('aria-selected', 'false');
  });

  it('should fall back to the first tab when :tab path param is invalid', () => {
    const mockExtensions = [
      {
        type: 'gen-ai.ai-assets/tab',
        properties: {
          id: 'models',
          title: 'Models',
          component: () => Promise.resolve({ default: () => <div>Models Tab</div> }),
        },
        uid: 'models-uid',
        pluginName: 'gen-ai',
        flags: {},
      },
      {
        type: 'gen-ai.ai-assets/tab',
        properties: {
          id: 'vectorstores',
          title: 'Vector stores',
          component: () => Promise.resolve({ default: () => <div>Vector Stores Tab</div> }),
        },
        uid: 'vectorstores-uid',
        pluginName: 'gen-ai',
        flags: {},
      },
    ];

    mockUseExtensions.mockReturnValue(mockExtensions);

    render(
      <MemoryRouter initialEntries={['/assets/my-project/not-a-real-tab']}>
        <Routes>
          <Route path="/assets/:namespace" element={<AIAssetsPage />} />
          <Route path="/assets/:namespace/:tab" element={<AIAssetsPage />} />
        </Routes>
      </MemoryRouter>,
      { wrapper: createTrackingWrapper(trackEvent) },
    );

    expect(screen.getByTestId('ai-assets-tab-models')).toHaveAttribute('aria-selected', 'true');
  });

  it('should set first tab as active by default', () => {
    const mockExtensions = [
      {
        type: 'gen-ai.ai-assets/tab',
        properties: {
          id: 'models',
          title: 'Models',
          component: () => Promise.resolve({ default: () => <div>Models Tab</div> }),
        },
        uid: 'models-uid',
        pluginName: 'gen-ai',
        flags: {},
      },
      {
        type: 'gen-ai.ai-assets/tab',
        properties: {
          id: 'mcpservers',
          title: 'MCP servers',
          component: () => Promise.resolve({ default: () => <div>MCP Tab</div> }),
        },
        uid: 'mcp-uid',
        pluginName: 'gen-ai',
        flags: {},
      },
    ];

    mockUseExtensions.mockReturnValue(mockExtensions);

    const { container } = render(
      <MemoryRouter>
        <AIAssetsPage />
      </MemoryRouter>,
      { wrapper: createTrackingWrapper(trackEvent) },
    );

    // Check that tab content for the first tab is rendered
    const tabContent = container.querySelector('[id="models-tab-content"]');
    expect(tabContent).toBeInTheDocument();
  });

  describe('Available Endpoints Tab Switched tracking', () => {
    it('fires tracking event when a tab is clicked', () => {
      const mockExtensions = [
        {
          type: 'gen-ai.ai-assets/tab',
          properties: {
            id: 'models',
            title: 'Models',
            component: () => Promise.resolve({ default: () => <div>Models Tab</div> }),
          },
          uid: 'models-uid',
          pluginName: 'gen-ai',
          flags: {},
        },
        {
          type: 'gen-ai.ai-assets/tab',
          properties: {
            id: 'vectorstores',
            title: 'Vector stores',
            component: () => Promise.resolve({ default: () => <div>Vector Stores Tab</div> }),
          },
          uid: 'vectorstores-uid',
          pluginName: 'gen-ai',
          flags: {},
        },
      ];

      mockUseExtensions.mockReturnValue(mockExtensions);

      render(
        <MemoryRouter initialEntries={['/assets/my-project']}>
          <Routes>
            <Route path="/assets/:namespace" element={<AIAssetsPage />} />
          </Routes>
        </MemoryRouter>,
        { wrapper: createTrackingWrapper(trackEvent) },
      );

      fireEvent.click(screen.getByTestId('ai-assets-tab-vectorstores'));

      expect(mockTrackEvent).toHaveBeenCalledWith('Available Endpoints Tab Switched', {
        source: 'vectorstores',
      });
    });

    it('fires tracking event with the correct tab id', () => {
      const mockExtensions = [
        {
          type: 'gen-ai.ai-assets/tab',
          properties: {
            id: 'mcpservers',
            title: 'MCP servers',
            component: () => Promise.resolve({ default: () => <div>MCP Tab</div> }),
          },
          uid: 'mcp-uid',
          pluginName: 'gen-ai',
          flags: {},
        },
        {
          type: 'gen-ai.ai-assets/tab',
          properties: {
            id: 'models',
            title: 'Models',
            component: () => Promise.resolve({ default: () => <div>Models Tab</div> }),
          },
          uid: 'models-uid',
          pluginName: 'gen-ai',
          flags: {},
        },
      ];

      mockUseExtensions.mockReturnValue(mockExtensions);

      render(
        <MemoryRouter initialEntries={['/assets/my-project']}>
          <Routes>
            <Route path="/assets/:namespace" element={<AIAssetsPage />} />
          </Routes>
        </MemoryRouter>,
        { wrapper: createTrackingWrapper(trackEvent) },
      );

      fireEvent.click(screen.getByTestId('ai-assets-tab-models'));

      expect(mockTrackEvent).toHaveBeenCalledWith('Available Endpoints Tab Switched', {
        source: 'models',
      });
    });
  });
});
