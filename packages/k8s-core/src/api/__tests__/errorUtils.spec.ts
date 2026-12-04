import { K8sStatus } from '@openshift/dynamic-plugin-sdk-utils';
import { K8sStatusError } from '../../errorUtils';
import { getGenericErrorCode } from '../errorUtils';

const status = (code: number): K8sStatus => ({
  apiVersion: 'v1',
  kind: 'Status',
  status: 'Failure',
  message: `failed with ${code}`,
  reason: code === 404 ? 'NotFound' : 'Forbidden',
  code,
});

describe('getGenericErrorCode', () => {
  it('should return the status code of a K8sStatusError', () => {
    expect(getGenericErrorCode(new K8sStatusError(status(404)))).toBe(404);
  });

  it('should return the status code of a K8sStatusError built by another copy of the class', () => {
    // A federated host and remote each bundle the class; instanceof fails across the copies.
    class ForeignK8sStatusError extends Error {
      statusObject: K8sStatus;

      constructor(statusObject: K8sStatus) {
        super(statusObject.message);
        this.statusObject = statusObject;
      }
    }
    expect(getGenericErrorCode(new ForeignK8sStatusError(status(403)))).toBe(403);
    expect(getGenericErrorCode(new ForeignK8sStatusError(status(404)))).toBe(404);
  });

  it('should return undefined for an error without a Kubernetes status', () => {
    expect(getGenericErrorCode(new Error('boom'))).toBeUndefined();
    expect(
      getGenericErrorCode(Object.assign(new Error('x'), { statusObject: {} })),
    ).toBeUndefined();
    expect(getGenericErrorCode({ statusObject: status(404) })).toBeUndefined();
  });
});
