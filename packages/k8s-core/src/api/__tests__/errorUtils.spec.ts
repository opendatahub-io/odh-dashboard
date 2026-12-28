import { AxiosError, AxiosHeaders } from 'axios';
import { mock403Error, mock404Error } from '../../__mocks__/mockK8sStatus';
import { K8sStatusError } from '../../errorUtils';
import { getGenericErrorCode } from '../errorUtils';

describe('getGenericErrorCode', () => {
  it('should return the status code of a K8sStatusError', () => {
    expect(getGenericErrorCode(new K8sStatusError(mock404Error({})))).toBe(404);
  });

  it('should read statusObject on an Error from another module', () => {
    const error = Object.assign(new Error('Not found'), { statusObject: mock404Error({}) });

    expect(getGenericErrorCode(error)).toBe(404);
  });

  it('should read a Kubernetes Status from the SDK error status property', () => {
    const error = Object.assign(new Error('Forbidden'), { status: mock403Error({}) });

    expect(getGenericErrorCode(error)).toBe(403);
  });

  it('should read the HTTP response status from an Axios error', () => {
    const error = new AxiosError('Bad Gateway', AxiosError.ERR_BAD_RESPONSE, undefined, undefined, {
      status: 502,
      statusText: 'Bad Gateway',
      data: null,
      headers: {},
      config: { headers: new AxiosHeaders() },
    });

    expect(getGenericErrorCode(error)).toBe(502);
  });

  it('should return undefined for an error without a Kubernetes status', () => {
    expect(getGenericErrorCode(new Error('boom'))).toBeUndefined();
    expect(
      getGenericErrorCode(Object.assign(new Error('x'), { statusObject: {} })),
    ).toBeUndefined();
  });

  it('should return undefined for a non-Error with a status payload', () => {
    expect(getGenericErrorCode({ statusObject: mock404Error({}) })).toBeUndefined();
  });
});
