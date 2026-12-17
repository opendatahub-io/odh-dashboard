import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { automlExperimentsPage } from '../experimentsPage';

const mockElement = { should: jest.fn() };
jest.mock('../../appChrome', () => ({
  appChrome: { findNavItem: () => mockElement },
}));

describe('AutoML experiments navigation', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockElement.should.mockReturnValue(mockElement);
  });

  it('should authenticate once and clear overrides before the app loads without reloading', () => {
    sessionStorage.setItem('odh-feature-flags', 'override');
    localStorage.setItem('odh.dashboard.devFlag.banner', 'banner');
    let beforeLoad: ((win: Window) => void) | undefined;
    const commands = {
      on: jest.fn((_event: string, handler: (win: Window) => void) => {
        beforeLoad = handler;
      }),
      off: jest.fn(),
      visitWithLogin: jest.fn(() => {
        beforeLoad?.(window);
        expect(sessionStorage.getItem('odh-feature-flags')).toBeNull();
        expect(localStorage.getItem('odh.dashboard.devFlag.banner')).toBeNull();
      }),
      visit: jest.fn(),
      reload: jest.fn(),
      findByTestId: jest.fn(() => mockElement),
      testA11y: jest.fn(),
      then: jest.fn((callback: () => void) => callback()),
    };
    Object.assign(globalThis, { cy: commands });

    automlExperimentsPage.visit('automl-project');

    expect(commands.visitWithLogin).toHaveBeenCalledTimes(1);
    expect(commands.visitWithLogin).toHaveBeenCalledWith(
      '/develop-train/automl/experiments/automl-project',
    );
    expect(commands.visit).not.toHaveBeenCalled();
    expect(commands.reload).not.toHaveBeenCalled();
    expect(commands.findByTestId).toHaveBeenCalledWith('automl-header-icon-container', {
      timeout: 120000,
    });
    expect(commands.off).toHaveBeenCalledWith('window:before:load', beforeLoad);
    expect(mockElement.should).toHaveBeenCalledWith('be.visible');
  });

  it('should wait for the federated AutoML header with the MF mount timeout by default', () => {
    const commands = {
      findByTestId: jest.fn(() => mockElement),
    };
    Object.assign(globalThis, { cy: commands });

    automlExperimentsPage.findModuleHeaderIconContainer();

    expect(commands.findByTestId).toHaveBeenCalledWith('automl-header-icon-container', {
      timeout: 120000,
    });
  });
});
