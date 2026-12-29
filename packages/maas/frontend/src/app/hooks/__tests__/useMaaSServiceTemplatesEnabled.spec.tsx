import { renderHook } from '@testing-library/react';
import { useFeatureFlag } from '@openshift/dynamic-plugin-sdk';
import useMaaSServiceTemplatesEnabled from '~/app/hooks/useMaaSServiceTemplatesEnabled';
import { MAAS_SERVICE_TEMPLATES } from '~/odh/odhExtensions/odhExtensions';

jest.mock('@openshift/dynamic-plugin-sdk', () => ({
  useFeatureFlag: jest.fn(),
}));

const mockUseFeatureFlag = jest.mocked(useFeatureFlag);

describe('useMaaSServiceTemplatesEnabled', () => {
  it.each([
    [true, true],
    [false, false],
  ])('should return the service templates flag value', (flagValue, expected) => {
    mockUseFeatureFlag.mockReturnValue([flagValue, () => undefined]);

    const { result } = renderHook(() => useMaaSServiceTemplatesEnabled());

    expect(mockUseFeatureFlag).toHaveBeenCalledWith(MAAS_SERVICE_TEMPLATES);
    expect(result.current).toBe(expected);
  });
});
