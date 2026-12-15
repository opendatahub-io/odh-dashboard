import * as React from 'react';
import { type NotificationAction, useNotification } from './NotificationContext';

const DEFAULT_POLL_INTERVAL = 30000;
// Delays above the signed 32-bit limit can overflow browser timers.
const MAX_TIMER_DELAY_MS = 2 ** 31 - 1;

export type NotificationWatcherContextType = {
  registerNotification: (item: NotificationWatcherItem) => void;
  unregisterNotification: (id: symbol) => void;
};

type NotificationWatcherContextProviderProps = {
  children: React.ReactNode;
  pollInterval?: number;
};

export enum NotificationResponseStatus {
  SUCCESS = 'success',
  ERROR = 'error',
  STOP = 'stop',
  REPOLL = 'repoll',
}

export type FinalNotificationWatcherResponse =
  | ({
      status: NotificationResponseStatus.SUCCESS | NotificationResponseStatus.ERROR;
    } & {
      title: string;
      message?: React.ReactNode;
      actions?: NotificationAction[];
    })
  | { status: NotificationResponseStatus.STOP };

export type RepollNotificationWatcherResponse = {
  status: NotificationResponseStatus.REPOLL;
  /**
   * Positive delay in milliseconds. Invalid or missing delays fall back through the registration
   * delay, provider interval, and built-in default.
   */
  callbackDelay?: number;
};

export type NotificationWatcherResponse =
  | FinalNotificationWatcherResponse
  | RepollNotificationWatcherResponse;

export type NotificationWatcherCallback = (
  signal: AbortSignal,
) => Promise<NotificationWatcherResponse>;

export type NotificationWatcherItem = {
  callbackDelay?: number;
  callback: NotificationWatcherCallback;
  /**
   * Optionally provided to unregister the notification listener async
   */
  id?: symbol;
};

export const NotificationWatcherContext = React.createContext<NotificationWatcherContextType>({
  registerNotification: () => undefined,
  unregisterNotification: () => undefined,
});

const toTimerDelay = (delay: number | undefined): number | undefined =>
  delay !== undefined && Number.isFinite(delay) && delay >= 0 && delay <= MAX_TIMER_DELAY_MS
    ? delay
    : undefined;

export const NotificationWatcherContextProvider: React.FC<
  NotificationWatcherContextProviderProps
> = ({ children, pollInterval = DEFAULT_POLL_INTERVAL }) => {
  const notification = useNotification();
  const abortControllersMapRef = React.useRef(new Map<NotificationWatcherItem, AbortController>());
  const timeoutIdsMapRef = React.useRef(
    new Map<NotificationWatcherItem, ReturnType<typeof setTimeout>>(),
  );

  const invoke = React.useCallback(
    (itemToInvoke: NotificationWatcherItem, signal: AbortSignal) => {
      const callbackDelay =
        toTimerDelay(itemToInvoke.callbackDelay) ??
        toTimerDelay(pollInterval) ??
        DEFAULT_POLL_INTERVAL;

      itemToInvoke
        .callback(signal)
        .then((response) => {
          if (response.status !== NotificationResponseStatus.REPOLL) {
            abortControllersMapRef.current.delete(itemToInvoke);
          }

          if (signal.aborted) {
            return;
          }

          const { status } = response;
          switch (status) {
            case NotificationResponseStatus.SUCCESS:
              notification.success(response.title, response.message, response.actions);
              break;
            case NotificationResponseStatus.ERROR:
              notification.error(response.title, response.message, response.actions);
              break;
            case NotificationResponseStatus.REPOLL: {
              const delay = toTimerDelay(response.callbackDelay) || callbackDelay;
              const timeoutId = setTimeout(() => {
                timeoutIdsMapRef.current.delete(itemToInvoke);
                invoke(itemToInvoke, signal);
              }, delay);
              timeoutIdsMapRef.current.set(itemToInvoke, timeoutId);
              break;
            }
            case NotificationResponseStatus.STOP:
              // Do nothing more
              break;
            default: {
              // If you see a compilation error here, it means that you have added a new status to the
              // NotificationWatcherResponse type but forgot to handle it in the switch statement above.
              const value: never = status;
              // eslint-disable-next-line no-console
              console.error('Unreachable code', value);
            }
          }
        })
        .catch((error) => {
          // eslint-disable-next-line no-console
          console.error('Uncaught error:', error);
        });
    },
    [notification, pollInterval],
  );

  React.useEffect(
    () => () => {
      timeoutIdsMapRef.current.forEach(clearTimeout);
      timeoutIdsMapRef.current.clear();

      abortControllersMapRef.current.forEach((abortController) => abortController.abort());
      abortControllersMapRef.current.clear();
    },
    [],
  );

  const registerNotification = React.useCallback(
    (item: NotificationWatcherItem): void => {
      const abortController = new AbortController();
      abortControllersMapRef.current.set(item, abortController);
      invoke(item, abortController.signal);
    },
    [invoke],
  );

  const unregisterNotification = React.useCallback((id: symbol) => {
    timeoutIdsMapRef.current.forEach((value, key) => {
      if (key.id === id) {
        clearTimeout(value);
      }
    });
    abortControllersMapRef.current.forEach((value, key) => {
      if (key.id === id) {
        value.abort();
      }
    });
  }, []);

  const contextValue = React.useMemo(
    () => ({ registerNotification, unregisterNotification }),
    [registerNotification, unregisterNotification],
  );

  return (
    <NotificationWatcherContext.Provider value={contextValue}>
      {children}
    </NotificationWatcherContext.Provider>
  );
};
