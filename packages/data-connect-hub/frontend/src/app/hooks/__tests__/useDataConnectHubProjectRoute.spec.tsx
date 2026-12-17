import * as React from 'react';
import { render } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { useDataConnectHubProjectRoute } from '~/app/hooks/useDataConnectHubProjectRoute';

const HookHarness: React.FC<{
  activeProjectName?: string;
  onValue: (value: ReturnType<typeof useDataConnectHubProjectRoute>) => void;
}> = ({ activeProjectName, onValue }) => {
  onValue(useDataConnectHubProjectRoute(activeProjectName));
  return null;
};

const renderProjectRoute = (initialEntry: string, route: string, activeProjectName?: string) => {
  let value: ReturnType<typeof useDataConnectHubProjectRoute> | undefined;
  render(
    <MemoryRouter initialEntries={[initialEntry]}>
      <Routes>
        <Route
          path={route}
          element={
            <HookHarness
              activeProjectName={activeProjectName}
              onValue={(nextValue) => {
                value = nextValue;
              }}
            />
          }
        />
      </Routes>
    </MemoryRouter>,
  );
  return {
    get value() {
      return value as ReturnType<typeof useDataConnectHubProjectRoute>;
    },
  };
};

describe('useDataConnectHubProjectRoute', () => {
  it('should return the active project when the query project is missing', () => {
    const { value } = renderProjectRoute(
      '/ai-hub/connections/connections',
      '/ai-hub/connections/connections',
      'project-1',
    );

    expect(value.routeProjectName).toBe('project-1');
  });

  it('should return the query project when it is present', () => {
    const { value } = renderProjectRoute(
      '/ai-hub/connections/connections?project=project-2',
      '/ai-hub/connections/connections',
      'project-1',
    );

    expect(value.routeProjectName).toBe('project-2');
  });

  it.each([
    {
      route: '/ai-hub/connections/connections/:connectionId',
      initialPath: '/ai-hub/connections/connections/connection-1',
      pathname: '/ai-hub/connections/connections',
    },
    {
      route: '/ai-hub/connections/connection-types/:connectionTypeId',
      initialPath: '/ai-hub/connections/connection-types/type-1',
      pathname: '/ai-hub/connections/connection-types',
    },
  ])('should resolve the parent listing for $route', ({ route, initialPath, pathname }) => {
    const { value } = renderProjectRoute(`${initialPath}?project=project-1`, route, 'project-1');

    expect(value.getProjectLocation('project-2')).toEqual({
      pathname,
      search: '?project=project-2',
    });
  });

  it('should preserve listing query state and hash', () => {
    const { value } = renderProjectRoute(
      '/ai-hub/connections/connection-types?project=project-1&filter=s3#types',
      '/ai-hub/connections/connection-types',
      'project-1',
    );

    expect(value.getProjectLocation('project-2')).toEqual({
      pathname: '/ai-hub/connections/connection-types',
      search: '?project=project-2&filter=s3',
      hash: '#types',
    });
  });
});
