import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { SupportedArea, type SupportedAreasState } from '@odh-dashboard/plugin-core/areas';
import { SupportedAreasStateMap } from '@odh-dashboard/internal/concepts/areas/const';
import { isUnifiedProjectSelectorShipped, legacyDescribe, legacyIt } from '../skipUtils';

const AREA = SupportedArea.UNIFIED_PROJECT_SELECTOR;
const CONST_SPECIFIER = '@odh-dashboard/internal/concepts/areas/const';

const mapWithFlag: SupportedAreasState = { [AREA]: { devFlags: ['unifiedProjectSelector'] } };
const mapWithOtherFlag: SupportedAreasState = { [AREA]: { devFlags: ['someOtherDevFlag'] } };
const mapWithoutEntry: SupportedAreasState = {};
// `unifiedProjectSelector` is not a DashboardCommonConfig key yet, so the entry cannot be a
// legal SupportedComponentFlagValue today; the cast simulates the likely removal path.
const mapWithFeatureFlagInstead = {
  [AREA]: { featureFlags: ['unifiedProjectSelector'] },
} as unknown as SupportedAreasState;

/** Loads skipUtils against an injected areas state map. Must run inside jest.isolateModules. */
const loadIsolated = (map: SupportedAreasState) => {
  jest.doMock(CONST_SPECIFIER, () => ({ SupportedAreasStateMap: map }));
  return require('../skipUtils') as {
    legacyIt: unknown;
    legacyDescribe: unknown;
    visitWithUnifiedProjectSelector: (path: string) => void;
  };
};

afterEach(() => {
  jest.resetModules();
  jest.dontMock(CONST_SPECIFIER);
});

describe('isUnifiedProjectSelectorShipped', () => {
  it('returns true when the dev flag is declared', () => {
    expect(isUnifiedProjectSelectorShipped(mapWithFlag)).toBe(true);
  });

  it('returns false when the area declares a different dev flag', () => {
    expect(isUnifiedProjectSelectorShipped(mapWithOtherFlag)).toBe(false);
  });

  it('returns false when the area entry has been removed from the state map', () => {
    expect(isUnifiedProjectSelectorShipped(mapWithoutEntry)).toBe(false);
  });

  it('returns false when the entry declares featureFlags instead of devFlags', () => {
    expect(isUnifiedProjectSelectorShipped(mapWithFeatureFlagInstead)).toBe(false);
  });

  it('defaults to the real areas state map', () => {
    // Does not assert the current value on purpose: this must stay green whether or not
    // the flag is still declared, so the removal does not break the suite.
    expect(isUnifiedProjectSelectorShipped()).toBe(
      isUnifiedProjectSelectorShipped(SupportedAreasStateMap),
    );
  });
});

describe('legacyIt and legacyDescribe', () => {
  it('resolve to the normal runners while the dev flag ships', () => {
    jest.isolateModules(() => {
      const isolated = loadIsolated(mapWithFlag);
      expect(isolated.legacyIt).toBe(it);
      expect(isolated.legacyDescribe).toBe(describe);
    });
  });

  it('resolve to the skipping runners once the dev flag is gone', () => {
    jest.isolateModules(() => {
      const isolated = loadIsolated(mapWithoutEntry);
      expect(isolated.legacyIt).toBe(it.skip);
      expect(isolated.legacyDescribe).toBe(describe.skip);
    });
  });

  it('resolve the real exports against the current build', () => {
    // Mirrors the predicate so the real module evaluation is observed without pinning today's value.
    expect(legacyIt).toBe(isUnifiedProjectSelectorShipped() ? it : it.skip);
    expect(legacyDescribe).toBe(isUnifiedProjectSelectorShipped() ? describe : describe.skip);
  });
});

describe('visitWithUnifiedProjectSelector', () => {
  let visitWithLogin: ReturnType<typeof jest.fn>;

  beforeEach(() => {
    visitWithLogin = jest.fn();
    Object.assign(globalThis, { cy: { visitWithLogin } });
  });

  afterEach(() => {
    jest.clearAllMocks();
    Reflect.deleteProperty(globalThis, 'cy');
  });

  it('appends the flag with a question mark when the path has no query string', () => {
    jest.isolateModules(() => {
      loadIsolated(mapWithFlag).visitWithUnifiedProjectSelector('/projects');
    });

    expect(visitWithLogin).toHaveBeenCalledWith(
      '/projects?devFeatureFlags=unifiedProjectSelector=true',
    );
    expect(visitWithLogin).toHaveBeenCalledTimes(1);
  });

  it('appends the flag with an ampersand when the path already has a query string', () => {
    jest.isolateModules(() => {
      loadIsolated(mapWithFlag).visitWithUnifiedProjectSelector('/pipelines?tab=runs');
    });

    expect(visitWithLogin).toHaveBeenCalledWith(
      '/pipelines?tab=runs&devFeatureFlags=unifiedProjectSelector=true',
    );
    expect(visitWithLogin).toHaveBeenCalledTimes(1);
  });

  it('visits the bare path once the dev flag is gone', () => {
    jest.isolateModules(() => {
      loadIsolated(mapWithoutEntry).visitWithUnifiedProjectSelector('/projects');
    });

    expect(visitWithLogin).toHaveBeenCalledWith('/projects');
    expect(visitWithLogin).toHaveBeenCalledTimes(1);
  });

  it('leaves a path with a query string untouched once the dev flag is gone', () => {
    jest.isolateModules(() => {
      loadIsolated(mapWithoutEntry).visitWithUnifiedProjectSelector('/pipelines?tab=runs');
    });

    expect(visitWithLogin).toHaveBeenCalledWith('/pipelines?tab=runs');
    expect(visitWithLogin).toHaveBeenCalledTimes(1);
  });

  it('keeps the fragment at the end when the path has no query string', () => {
    jest.isolateModules(() => {
      loadIsolated(mapWithFlag).visitWithUnifiedProjectSelector('/projects#details');
    });

    expect(visitWithLogin).toHaveBeenCalledWith(
      '/projects?devFeatureFlags=unifiedProjectSelector=true#details',
    );
    expect(visitWithLogin).toHaveBeenCalledTimes(1);
  });

  it('keeps the fragment at the end when the path already has a query string', () => {
    jest.isolateModules(() => {
      loadIsolated(mapWithFlag).visitWithUnifiedProjectSelector('/pipelines?tab=runs#details');
    });

    expect(visitWithLogin).toHaveBeenCalledWith(
      '/pipelines?tab=runs&devFeatureFlags=unifiedProjectSelector=true#details',
    );
    expect(visitWithLogin).toHaveBeenCalledTimes(1);
  });

  it('merges an existing devFeatureFlags parameter into a single one', () => {
    jest.isolateModules(() => {
      loadIsolated(mapWithFlag).visitWithUnifiedProjectSelector(
        '/projects?devFeatureFlags=trainingJobs=true',
      );
    });

    expect(visitWithLogin).toHaveBeenCalledWith(
      '/projects?devFeatureFlags=trainingJobs=true,unifiedProjectSelector=true',
    );
    expect(visitWithLogin).toHaveBeenCalledTimes(1);
  });

  it('overrides an existing unifiedProjectSelector=false entry', () => {
    jest.isolateModules(() => {
      loadIsolated(mapWithFlag).visitWithUnifiedProjectSelector(
        '/projects?devFeatureFlags=unifiedProjectSelector=false',
      );
    });

    expect(visitWithLogin).toHaveBeenCalledWith(
      '/projects?devFeatureFlags=unifiedProjectSelector=true',
    );
    expect(visitWithLogin).toHaveBeenCalledTimes(1);
  });

  it('leaves a path with a query string and a fragment untouched once the dev flag is gone', () => {
    jest.isolateModules(() => {
      loadIsolated(mapWithoutEntry).visitWithUnifiedProjectSelector('/projects?tab=runs#details');
    });

    expect(visitWithLogin).toHaveBeenCalledWith('/projects?tab=runs#details');
    expect(visitWithLogin).toHaveBeenCalledTimes(1);
  });

  it('leaves devFeatureFlags=true alone because it already enables every flag', () => {
    jest.isolateModules(() => {
      loadIsolated(mapWithFlag).visitWithUnifiedProjectSelector('/projects?devFeatureFlags=true');
    });

    expect(visitWithLogin).toHaveBeenCalledWith('/projects?devFeatureFlags=true');
    expect(visitWithLogin).toHaveBeenCalledTimes(1);
  });

  it('throws on devFeatureFlags=false because it cannot keep every flag off', () => {
    expect(() => {
      jest.isolateModules(() => {
        loadIsolated(mapWithFlag).visitWithUnifiedProjectSelector(
          '/projects?devFeatureFlags=false',
        );
      });
    }).toThrow(/devFeatureFlags=false/);
  });
});
