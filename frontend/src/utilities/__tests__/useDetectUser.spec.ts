import { act } from 'react';
import { waitFor, renderHook } from '@testing-library/react';
import { testHook } from '@odh-dashboard/jest-config/hooks';
import axios from '@odh-dashboard/ui-core/utilities/axios';
import { StatusResponse } from '#~/redux/types';
import { useAppDispatch } from '#~/redux/hooks';
import useDetectUser from '#~/utilities/useDetectUser';
import { getUserFulfilled, getUserPending, getUserRejected } from '#~/redux/actions/actions';

// Mock Axios
jest.mock('@odh-dashboard/ui-core/utilities/axios');

// Mock the useDispatch hook
jest.mock('#~/redux/hooks', () => ({
  useAppDispatch: jest.fn(),
}));

const useAppDispatchMock = jest.mocked(useAppDispatch);
const dispatchMock = jest.fn();

describe('useDetectUser', () => {
  it('should dispatch getUserPending and getUserFulfilled on successful API call', async () => {
    const statusResponseMock: StatusResponse = {
      kube: {
        currentContext: 'myContext',
        currentUser: {
          name: 'john_doe',
          token: 'myAuthToken',
        },
        namespace: 'myNamespace',
        userName: 'John Doe',
        userID: '1234',
        clusterID: 'myClusterID',
        clusterBranding: 'My Cluster',
        isAdmin: true,
        isAllowed: true,
        serverURL: 'https://api.example.com',
        isImpersonating: false,
      },
    };

    // Mock axios.get to return a resolved promise with the statusResponseMock
    jest.mocked(axios.get).mockResolvedValueOnce({ data: statusResponseMock });
    useAppDispatchMock.mockReturnValueOnce(dispatchMock);

    // Render the component with the hook
    testHook(useDetectUser)();

    // Wait for the asynchronous operations to complete
    await waitFor(() => {
      expect(dispatchMock).toHaveBeenCalledWith(getUserPending());
      expect(dispatchMock).toHaveBeenCalledWith(getUserFulfilled(statusResponseMock));
    });
  });

  it('should dispatch getUserPending and getUserRejected on failed API call', async () => {
    const testError = new Error('Test error');
    // Mock axios.get to return a rejected promise with the errorResponseMock
    jest.mocked(axios.get).mockRejectedValueOnce({
      response: { data: testError },
    });
    useAppDispatchMock.mockReturnValueOnce(dispatchMock);

    // Render the component with the hook
    testHook(useDetectUser)();

    // Wait for the asynchronous operations to complete
    await waitFor(() => {
      expect(dispatchMock).toHaveBeenCalledWith(getUserPending());
      expect(dispatchMock).toHaveBeenCalledWith(getUserRejected(testError));
    });
  });
  it.each([
    ['a network error without a response', new Error('Network Error')],
    ['a response without error data', Object.assign(new Error('Request failed'), { response: {} })],
    [
      'a response with null error data',
      Object.assign(new Error('Request failed'), { response: { data: null } }),
    ],
  ])('should dispatch the original error for %s', async (_scenario, error) => {
    jest.mocked(axios.get).mockRejectedValueOnce(error);
    useAppDispatchMock.mockReturnValueOnce(dispatchMock);

    testHook(useDetectUser)();

    await waitFor(() => {
      expect(dispatchMock).toHaveBeenCalledWith(getUserRejected(error));
    });
    expect(axios.get).toHaveBeenCalledWith('/api/status');
    expect(dispatchMock).toHaveBeenCalledTimes(2);
  });

  it('should ignore a network error after unmount', async () => {
    jest.mocked(axios.get).mockRejectedValueOnce(new Error('Network Error'));
    useAppDispatchMock.mockReturnValueOnce(dispatchMock);

    const { unmount } = renderHook(() => useDetectUser());
    await act(async () => {
      unmount();
    });

    expect(dispatchMock).toHaveBeenCalledTimes(1);
    expect(dispatchMock).toHaveBeenCalledWith(getUserPending());
  });

  it('should cancel the API call when cancelled is true', async () => {
    jest.mocked(axios.get).mockResolvedValueOnce({ data: {} });
    useAppDispatchMock.mockReturnValueOnce(dispatchMock);

    // Act
    const { unmount } = renderHook(() => useDetectUser());
    act(() => unmount());

    // Wait for the asynchronous operations to complete
    await waitFor(() => {
      // Assert that dispatchMock is called with getUserPending
      expect(dispatchMock).toHaveBeenCalledWith(getUserPending());
      // Assert that dispatchMock is not called with getUserFulfilled
      expect(dispatchMock).not.toHaveBeenCalledWith(getUserRejected(expect.anything()));
    });
  });
});
