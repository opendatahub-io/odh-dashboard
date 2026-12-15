import React, { act } from 'react';
import { render, waitFor } from '@testing-library/react';
import {
  type FinalNotificationWatcherResponse,
  NotificationResponseStatus,
  NotificationWatcherContext,
  type NotificationWatcherResponse,
  NotificationWatcherContextProvider,
} from '../NotificationWatcherContext';
import { NotificationContext, type NotificationAPI } from '../NotificationContext';

const createMockNotificationAPI = (): NotificationAPI => ({
  success: jest.fn(),
  error: jest.fn(),
  info: jest.fn(),
  warning: jest.fn(),
});

const createCallbackMock = ({
  finalResponse,
  repollCount = 0,
}: {
  finalResponse: FinalNotificationWatcherResponse;
  repollCount?: number;
}) => {
  const callbackMock = jest.fn();
  Array.from({ length: repollCount }).forEach(() =>
    callbackMock.mockResolvedValueOnce({ status: NotificationResponseStatus.REPOLL }),
  );
  callbackMock.mockResolvedValueOnce(finalResponse);
  return callbackMock;
};

const renderTestComponent = (
  callbackMocks: jest.Mock[],
  notificationAPI: NotificationAPI,
  callbackDelay = 0,
  pollInterval?: number,
) => {
  const TestComponent = () => {
    const { registerNotification } = React.useContext(NotificationWatcherContext);

    React.useEffect(() => {
      act(() => {
        callbackMocks.forEach((callbackMock) =>
          registerNotification({ callback: callbackMock, callbackDelay }),
        );
      });
    }, [registerNotification]);

    return null;
  };

  render(
    <NotificationContext.Provider value={notificationAPI}>
      <NotificationWatcherContextProvider pollInterval={pollInterval}>
        <TestComponent />
      </NotificationWatcherContextProvider>
    </NotificationContext.Provider>,
  );
};

describe('NotificationWatcherContextProvider', () => {
  afterEach(() => {
    jest.clearAllMocks();
    jest.useRealTimers();
  });

  it("should trigger 'success' notification", async () => {
    const notificationAPI = createMockNotificationAPI();
    const finalResponse: FinalNotificationWatcherResponse = {
      status: NotificationResponseStatus.SUCCESS,
      title: 'Success Title',
      message: 'Success Message',
    };

    const callbackMock = createCallbackMock({ finalResponse });

    renderTestComponent([callbackMock], notificationAPI);

    await waitFor(() => {
      expect(callbackMock).toHaveBeenCalledTimes(1);
      expect(notificationAPI.success).toHaveBeenCalledWith(
        finalResponse.title,
        finalResponse.message,
        finalResponse.actions,
      );
    });
  });

  it("should trigger 'error' notification", async () => {
    const notificationAPI = createMockNotificationAPI();
    const finalResponse: NotificationWatcherResponse = {
      status: NotificationResponseStatus.ERROR,
      title: 'Error Title',
      message: 'Error Message',
      actions: [{ title: 'Action', onClick: jest.fn() }],
    };

    const callbackMock = createCallbackMock({ finalResponse });

    renderTestComponent([callbackMock], notificationAPI);

    await waitFor(() => {
      expect(callbackMock).toHaveBeenCalledTimes(1);
      expect(notificationAPI.error).toHaveBeenCalledWith(
        finalResponse.title,
        finalResponse.message,
        finalResponse.actions,
      );
    });
  });

  it("should use the repoll response's callbackDelay when provided", async () => {
    jest.useFakeTimers();

    const notificationAPI = createMockNotificationAPI();
    const callbackDelay = 1000;

    const finalResponse: NotificationWatcherResponse = {
      status: NotificationResponseStatus.SUCCESS,
      title: 'Repoll Override Success Title',
      message: 'Repoll Override Success Message',
    };

    const callbackMock = jest.fn();
    callbackMock.mockResolvedValueOnce({
      status: NotificationResponseStatus.REPOLL,
      callbackDelay: 5000,
    });
    callbackMock.mockResolvedValueOnce(finalResponse);

    renderTestComponent([callbackMock], notificationAPI, callbackDelay);

    expect(callbackMock).toHaveBeenCalledTimes(1);

    // Flush the microtask that schedules the repoll timer.
    await act(async () => {
      await Promise.resolve();
    });

    act(() => {
      jest.advanceTimersByTime(callbackDelay);
    });
    expect(callbackMock).toHaveBeenCalledTimes(1);

    act(() => {
      jest.advanceTimersByTime(5000 - callbackDelay);
    });
    expect(callbackMock).toHaveBeenCalledTimes(2);

    await act(async () => {
      await Promise.resolve();
    });

    expect(notificationAPI.success).toHaveBeenCalledWith(
      finalResponse.title,
      finalResponse.message,
      finalResponse.actions,
    );
  });

  it.each([0, Number.NaN, 2_147_483_648])(
    "should fall back to the item's callbackDelay for a repoll override of %p",
    async (override) => {
      jest.useFakeTimers();

      const notificationAPI = createMockNotificationAPI();
      const callbackDelay = 1000;

      const callbackMock = jest.fn();
      callbackMock.mockResolvedValueOnce({
        status: NotificationResponseStatus.REPOLL,
        callbackDelay: override,
      });
      callbackMock.mockResolvedValueOnce({
        status: NotificationResponseStatus.SUCCESS,
        title: 'Invalid Override Success Title',
      });

      renderTestComponent([callbackMock], notificationAPI, callbackDelay);

      expect(callbackMock).toHaveBeenCalledTimes(1);

      await act(async () => {
        await Promise.resolve();
      });

      act(() => {
        jest.advanceTimersByTime(500);
      });
      expect(callbackMock).toHaveBeenCalledTimes(1);

      act(() => {
        jest.advanceTimersByTime(500);
      });
      expect(callbackMock).toHaveBeenCalledTimes(2);

      await act(async () => {
        await Promise.resolve();
      });

      expect(notificationAPI.success).toHaveBeenCalledWith(
        'Invalid Override Success Title',
        undefined,
        undefined,
      );
    },
  );

  it.each([
    { pollInterval: 1000, expectedDelay: 1000 },
    { pollInterval: 2_147_483_648, expectedDelay: 30000 },
  ])(
    'should wait $expectedDelay ms when the registration delay overflows and the provider interval is $pollInterval',
    async ({ pollInterval, expectedDelay }) => {
      jest.useFakeTimers();
      const callbackMock = createCallbackMock({
        finalResponse: { status: NotificationResponseStatus.STOP },
        repollCount: 1,
      });

      renderTestComponent([callbackMock], createMockNotificationAPI(), 2_147_483_648, pollInterval);

      await act(async () => {
        await jest.advanceTimersByTimeAsync(expectedDelay - 1);
      });
      expect(callbackMock).toHaveBeenCalledTimes(1);

      await act(async () => {
        await jest.advanceTimersByTimeAsync(1);
      });
      expect(callbackMock).toHaveBeenCalledTimes(2);
    },
  );

  it("should not do anything if the reported status is 'stop'", async () => {
    const notificationAPI = createMockNotificationAPI();
    const callbackMock = createCallbackMock({
      finalResponse: { status: NotificationResponseStatus.STOP },
    });

    renderTestComponent([callbackMock], notificationAPI);

    await waitFor(() => {
      expect(callbackMock).toHaveBeenCalledTimes(1);
      Object.values(notificationAPI).forEach((fn) => {
        expect(fn).not.toHaveBeenCalled();
      });
    });
  });

  it("should retry when response is 'repoll' with delay", async () => {
    jest.useFakeTimers();

    const notificationAPI = createMockNotificationAPI();
    const repollCount = 3;
    const callbackDelay = 1000;

    const finalResponse: NotificationWatcherResponse = {
      status: NotificationResponseStatus.SUCCESS,
      title: 'Repoll with delay Success Title',
      message: 'Repoll with delay Success Message',
      actions: [{ title: 'Action', onClick: jest.fn() }],
    };

    const callbackMock = createCallbackMock({ finalResponse, repollCount });

    renderTestComponent([callbackMock], notificationAPI, callbackDelay);

    expect(callbackMock).toHaveBeenCalledTimes(1);

    act(() => {
      jest.advanceTimersByTime(repollCount * callbackDelay);
    });

    await waitFor(
      () => {
        expect(callbackMock).toHaveBeenCalledTimes(repollCount + 1);
        expect(notificationAPI.success).toHaveBeenCalledWith(
          finalResponse.title,
          finalResponse.message,
          finalResponse.actions,
        );
      },
      { timeout: (repollCount + 1) * callbackDelay },
    );
  });

  it("should retry when response is 'repoll' (single callback)", async () => {
    const notificationAPI = createMockNotificationAPI();
    const finalResponse: NotificationWatcherResponse = {
      status: NotificationResponseStatus.SUCCESS,
      title: 'Repoll Success Title',
      message: 'Repoll Success Message',
      actions: [{ title: 'Action', onClick: jest.fn() }],
    };

    const callbackMock = createCallbackMock({ finalResponse, repollCount: 3 });

    renderTestComponent([callbackMock], notificationAPI);

    await waitFor(() => {
      expect(callbackMock).toHaveBeenCalledTimes(4);
      expect(notificationAPI.success).toHaveBeenCalledWith(
        finalResponse.title,
        finalResponse.message,
        finalResponse.actions,
      );
    });
  });

  it("should retry when response is 'repoll' (multiple callbacks)", async () => {
    const notificationAPI = createMockNotificationAPI();
    const repollCounts = [1, 3, 5];

    const callbackMocks = repollCounts.map((repollCount) =>
      createCallbackMock({
        finalResponse: {
          status: NotificationResponseStatus.SUCCESS,
          title: `${repollCount}x Repoll Success Title`,
          message: `${repollCount}x Repoll Success Message`,
        },
        repollCount,
      }),
    );

    renderTestComponent(callbackMocks, notificationAPI);

    await waitFor(() => {
      repollCounts.forEach((repollCount, index) => {
        expect(callbackMocks[index]).toHaveBeenCalledTimes(repollCount + 1);
        expect(notificationAPI.success).toHaveBeenCalledTimes(3);
      });
    });
  });

  it('should not propagate errors up to the consumer', async () => {
    const notificationAPI = createMockNotificationAPI();
    const error = new Error('Test error');
    const callbackMock = jest.fn().mockRejectedValueOnce(error);
    const errorTracker = jest.fn();
    const consoleErrorSpy = jest.spyOn(console, 'error').mockImplementation();

    const TestComponent = () => {
      const { registerNotification } = React.useContext(NotificationWatcherContext);

      React.useEffect(() => {
        act(() => {
          try {
            registerNotification({ callback: callbackMock, callbackDelay: 0 });
          } catch (err) {
            errorTracker(err);
          }
        });
      }, [registerNotification]);

      return null;
    };

    render(
      <NotificationContext.Provider value={notificationAPI}>
        <NotificationWatcherContextProvider>
          <TestComponent />
        </NotificationWatcherContextProvider>
      </NotificationContext.Provider>,
    );

    await waitFor(() => {
      expect(callbackMock).toHaveBeenCalledTimes(1);
    });
    expect(consoleErrorSpy).toHaveBeenCalledWith(expect.anything(), error);
    expect(errorTracker).not.toHaveBeenCalled();
    consoleErrorSpy.mockRestore();
  });

  it('should catch errors thrown by callbackMock when handled properly', async () => {
    const notificationAPI = createMockNotificationAPI();
    const error = new Error('Test error');
    const callbackMock = jest.fn().mockRejectedValueOnce(error);
    const errorTracker = jest.fn();
    const consoleErrorSpy = jest.spyOn(console, 'error').mockImplementation();

    const TestComponent = () => {
      const { registerNotification } = React.useContext(NotificationWatcherContext);

      React.useEffect(() => {
        act(() => {
          registerNotification({
            callback: async () => {
              try {
                await callbackMock();
                return { status: NotificationResponseStatus.REPOLL };
              } catch (err) {
                errorTracker(err);
                return { status: NotificationResponseStatus.STOP };
              }
            },
            callbackDelay: 0,
          });
        });
      }, [registerNotification]);

      return null;
    };

    render(
      <NotificationContext.Provider value={notificationAPI}>
        <NotificationWatcherContextProvider>
          <TestComponent />
        </NotificationWatcherContextProvider>
      </NotificationContext.Provider>,
    );

    await waitFor(() => {
      expect(callbackMock).toHaveBeenCalledTimes(1);
    });
    expect(consoleErrorSpy).not.toHaveBeenCalled();
    expect(errorTracker).toHaveBeenCalledWith(error);
    consoleErrorSpy.mockRestore();
  });
});
