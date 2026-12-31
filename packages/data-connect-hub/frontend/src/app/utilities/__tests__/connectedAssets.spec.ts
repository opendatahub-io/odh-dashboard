import { getConnectedAssetsErrorMessage } from '~/app/utilities/connectedAssets';

describe('getConnectedAssetsErrorMessage', () => {
  it('should return permission guidance for a forbidden lookup', () => {
    const error = Object.assign(new Error('Access forbidden'), { status: 403 });
    expect(getConnectedAssetsErrorMessage(error)).toBe(
      'You do not have permission to view linked Data Registry assets. Contact your administrator.',
    );
  });

  it('should return the generic warning for other failures', () => {
    expect(getConnectedAssetsErrorMessage(new Error('lookup failed'))).toBe(
      'This connection may still have linked data assets.',
    );
  });
});
