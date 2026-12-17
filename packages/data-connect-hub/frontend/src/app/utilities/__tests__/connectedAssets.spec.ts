import { getConnectedAssetsErrorMessage } from '~/app/utilities/connectedAssets';

describe('getConnectedAssetsErrorMessage', () => {
  it('returns permission guidance for a forbidden lookup', () => {
    const error = Object.assign(new Error('Access forbidden'), { status: 403 });
    expect(getConnectedAssetsErrorMessage(error)).toBe(
      'This requires the get permission on data registry assets. To request permission, contact your administrator.',
    );
  });

  it('returns the generic warning for other failures', () => {
    expect(getConnectedAssetsErrorMessage(new Error('lookup failed'))).toBe(
      'This connection may still have linked data assets.',
    );
  });
});
