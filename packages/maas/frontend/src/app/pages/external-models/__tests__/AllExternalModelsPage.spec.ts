// eslint-disable-next-line no-relative-import-paths/no-relative-import-paths
import { getExternalModelsPageLoaded } from '../utils';

describe('getExternalModelsPageLoaded', () => {
  it('should mark page loaded for a terminal namespace state before namespaces finish loading', () => {
    expect(
      getExternalModelsPageLoaded({
        namespacesLoaded: false,
        hasTerminalNamespaceState: true,
        hasFinishedExternalModelsRequest: false,
      }),
    ).toBe(true);
  });

  it('should wait for both namespace and external model requests in a non-terminal state', () => {
    expect(
      getExternalModelsPageLoaded({
        namespacesLoaded: false,
        hasTerminalNamespaceState: false,
        hasFinishedExternalModelsRequest: true,
      }),
    ).toBe(false);
    expect(
      getExternalModelsPageLoaded({
        namespacesLoaded: true,
        hasTerminalNamespaceState: false,
        hasFinishedExternalModelsRequest: true,
      }),
    ).toBe(true);
  });
});
