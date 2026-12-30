import React from 'react';
import '@testing-library/jest-dom';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { SupportedArea, useIsAreaAvailable } from '@odh-dashboard/plugin-core/areas';
import type { OdhApplication } from '@odh-dashboard/k8s-core';
import * as uiCoreConst from '@odh-dashboard/ui-core/utilities/const';
import { mockDashboardConfig } from '@odh-dashboard/k8s-core/__mocks__/mockDashboardConfig';
import { mockComponents } from '#~/__mocks__/mockComponents';
import { useAppContext } from '#~/app/AppContext';
import { useUser } from '#~/redux/selectors';
import useIsMlflowCRAvailable from '#~/concepts/mlflow/hooks/useIsMlflowCRAvailable';
import OdhAppCard, { getOpenApplicationUnavailableReason } from '#~/components/OdhAppCard';

jest.mock('@odh-dashboard/plugin-core/areas', () => ({
  ...jest.requireActual('@odh-dashboard/plugin-core/areas'),
  useIsAreaAvailable: jest.fn(),
}));

jest.mock('#~/app/AppContext', () => ({
  __esModule: true,
  useAppContext: jest.fn(),
}));

jest.mock('#~/redux/hooks', () => ({
  useAppDispatch: jest.fn(() => jest.fn()),
}));

jest.mock('#~/redux/selectors', () => ({
  ...jest.requireActual('#~/redux/selectors'),
  useUser: jest.fn(),
}));

jest.mock('#~/concepts/analyticsTracking/segmentIOUtils', () => ({
  fireLinkTrackingEvent: jest.fn(),
}));

jest.mock('#~/concepts/mlflow/hooks/useIsMlflowCRAvailable');

const useIsAreaAvailableMock = jest.mocked(useIsAreaAvailable);
const useAppContextMock = jest.mocked(useAppContext);
const useUserMock = jest.mocked(useUser);
const useIsMlflowCRAvailableMock = jest.mocked(useIsMlflowCRAvailable);

const getApp = (name: string, specOverrides: Partial<OdhApplication['spec']> = {}) => {
  const app = mockComponents().find((component) => component.metadata.name === name);
  if (!app) {
    throw new Error(`Missing mock component ${name}`);
  }
  return { ...app, spec: { ...app.spec, ...specOverrides } };
};

const externalApp = (specOverrides: Partial<OdhApplication['spec']> = {}) =>
  getApp('rhoai', { link: 'https://example.com/app', ...specOverrides });

const setWorkbenchesAvailable = (workbenchesAvailable: boolean) => {
  useIsAreaAvailableMock.mockImplementation((area) => ({
    status: area === SupportedArea.WORKBENCHES ? workbenchesAvailable : true,
    devFlags: {},
    featureFlags: {},
    reliantAreas: {},
    requiredComponents: {},
    requiredCapabilities: {},
    customCondition: () => false,
  }));
};

const renderCard = (odhApp: OdhApplication) =>
  render(
    <MemoryRouter>
      <OdhAppCard odhApp={odhApp} />
    </MemoryRouter>,
  );

describe('getOpenApplicationUnavailableReason', () => {
  it('should return undefined when the app is enabled and workbenches are available', () => {
    expect(getOpenApplicationUnavailableReason(externalApp(), true)).toBeUndefined();
  });

  it('should explain that the app is not enabled', () => {
    expect(getOpenApplicationUnavailableReason(externalApp({ isEnabled: false }), true)).toBe(
      'This application is not enabled, so it cannot be opened.',
    );
  });

  it('should explain that workbenches are not available', () => {
    expect(getOpenApplicationUnavailableReason(externalApp(), false)).toBe(
      'Workbenches are not available, so this application cannot be opened.',
    );
  });
});

describe('OdhAppCard', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    setWorkbenchesAvailable(true);
    useIsMlflowCRAvailableMock.mockReturnValue({ available: true, loaded: true, error: false });
    useAppContextMock.mockReturnValue({
      dashboardConfig: mockDashboardConfig({}),
    } as ReturnType<typeof useAppContext>);
    useUserMock.mockReturnValue({ isAdmin: false } as ReturnType<typeof useUser>);
  });

  it('should not render the card face as disabled', () => {
    setWorkbenchesAvailable(false);
    renderCard(externalApp({ isEnabled: false }));
    expect(screen.getByTestId('card rhoai')).not.toHaveClass('pf-m-disabled');
  });

  it.each([
    { support: 'Build Product', badges: 0 },
    { support: 'Acme AI', badges: 1 },
  ])(
    'should compare the support "$support" with the build\'s name on a branded page',
    ({ support, badges }) => {
      jest.replaceProperty(uiCoreConst, 'ODH_PRODUCT_NAME', 'Acme AI');
      jest.replaceProperty(uiCoreConst, 'PRODUCT_IDENTITY_NAME', 'Build Product');
      renderCard(externalApp({ category: 'Partner managed', support }));
      expect(screen.queryAllByTestId('partner-badge')).toHaveLength(badges);
      jest.restoreAllMocks();
    },
  );

  it('should render an external launch link when the app is available', () => {
    renderCard(externalApp());
    const link = screen.getByTestId('external-app-link');
    expect(link).toHaveAttribute('href', 'https://example.com/app');
    expect(link).toHaveAttribute('target', '_blank');
    expect(screen.queryByTestId('open-application-disabled')).not.toBeInTheDocument();
  });

  it('should render the jupyter route link when the app is available', () => {
    renderCard(getApp('jupyter'));
    expect(screen.getByTestId('jupyter-app-link')).toHaveAttribute('href', '/notebook-controller');
  });

  it('should render the mlflow route link when the app is available', () => {
    renderCard(getApp('mlflow'));
    expect(screen.getByTestId('mlflow-app-link')).toHaveAttribute(
      'href',
      '/develop-train/mlflow/experiments',
    );
  });

  it.each([
    ['loading', { available: false, loaded: false, error: false }],
    ['not configured', { available: false, loaded: true, error: false }],
    ['unreachable', { available: false, loaded: true, error: true }],
  ])('should hide the mlflow card when MLflow is %s', (_state, availability) => {
    useIsMlflowCRAvailableMock.mockReturnValue(availability);
    renderCard(getApp('mlflow'));
    expect(screen.queryByTestId('card mlflow')).not.toBeInTheDocument();
  });

  it('should show the mlflow card once an instance becomes available', () => {
    useIsMlflowCRAvailableMock.mockReturnValue({ available: false, loaded: true, error: false });
    const app = getApp('mlflow');
    const { rerender } = renderCard(app);
    expect(screen.queryByTestId('card mlflow')).not.toBeInTheDocument();

    useIsMlflowCRAvailableMock.mockReturnValue({ available: true, loaded: true, error: false });
    rerender(
      <MemoryRouter>
        <OdhAppCard odhApp={app} />
      </MemoryRouter>,
    );
    expect(screen.getByTestId('card mlflow')).toBeInTheDocument();
    expect(screen.getByTestId('mlflow-app-link')).toHaveAttribute(
      'href',
      '/develop-train/mlflow/experiments',
    );
  });

  it.each([false, true])(
    'should render other applications when MLflow availability is %s',
    (available) => {
      useIsMlflowCRAvailableMock.mockReturnValue({ available, loaded: true, error: false });
      renderCard(getApp('jupyter'));
      expect(screen.getByTestId('card jupyter')).toBeInTheDocument();
      expect(screen.getByTestId('jupyter-app-link')).toHaveAttribute(
        'href',
        '/notebook-controller',
      );
    },
  );

  it.each([
    ['rhoai', externalApp()],
    ['jupyter', getApp('jupyter')],
    ['mlflow', getApp('mlflow')],
  ])(
    'should render a disabled, focusable control without a link for %s when workbenches are unavailable',
    (name, app) => {
      setWorkbenchesAvailable(false);
      renderCard(app);
      const control = screen.getByTestId('open-application-disabled');
      expect(control.tagName).toBe('BUTTON');
      expect(control).toHaveAttribute('aria-disabled', 'true');
      expect(control).not.toHaveAttribute('href');
      expect(control).not.toBeDisabled();
      expect(screen.queryByTestId(`${name}-app-link`)).not.toBeInTheDocument();
      expect(screen.queryByTestId('external-app-link')).not.toBeInTheDocument();
    },
  );

  it('should show the reason in a tooltip on keyboard focus', async () => {
    renderCard(externalApp({ isEnabled: false }));
    const control = screen.getByTestId('open-application-disabled');
    await act(async () => {
      control.focus();
    });
    expect(
      await screen.findByText('This application is not enabled, so it cannot be opened.'),
    ).toBeInTheDocument();
  });

  it('should not open anything when the disabled control is clicked', () => {
    const openSpy = jest.spyOn(window, 'open').mockImplementation(() => null);
    setWorkbenchesAvailable(false);
    renderCard(externalApp());
    fireEvent.click(screen.getByTestId('open-application-disabled'));
    expect(openSpy).not.toHaveBeenCalled();
    openSpy.mockRestore();
  });
});
