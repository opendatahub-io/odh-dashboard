import type { K8sResourceCommon, K8sWatchResult } from '@odh-dashboard/k8s-core';
import {
  getK8sResourceURL,
  isK8sStatus,
  K8sStatusError,
  type K8sModelCommon,
  type QueryParams,
} from '@openshift/dynamic-plugin-sdk-utils';

const terminalStatuses = new Set([401, 403, 404, 405]);
const watchTimeoutSeconds = 30;
const requestTimeoutMs = 45_000;
const reconnectDelayMs = 1_000;
const retryDelayMs = 5_000;
const maxRetryDelayMs = 30_000;

type WatchEvent<T> =
  | { type: 'ADDED' | 'MODIFIED' | 'DELETED' | 'BOOKMARK'; object: T }
  | { type: 'ERROR'; object: unknown };

type ListPage<T> = {
  items: T[];
  metadata: { resourceVersion: string; continue?: string };
};

const isWatchEvent = <T extends K8sResourceCommon>(event: unknown): event is WatchEvent<T> => {
  if (typeof event !== 'object' || event === null || !('type' in event) || !('object' in event)) {
    return false;
  }
  if (event.type === 'ERROR') {
    return true;
  }
  if (
    event.type !== 'ADDED' &&
    event.type !== 'MODIFIED' &&
    event.type !== 'DELETED' &&
    event.type !== 'BOOKMARK'
  ) {
    return false;
  }
  const { object } = event;
  return (
    typeof object === 'object' &&
    object !== null &&
    'metadata' in object &&
    typeof object.metadata === 'object' &&
    object.metadata !== null &&
    'resourceVersion' in object.metadata &&
    typeof object.metadata.resourceVersion === 'string' &&
    (event.type === 'BOOKMARK' ||
      ('name' in object.metadata &&
        typeof object.metadata.name === 'string' &&
        !!object.metadata.name))
  );
};

const readEvents = async <T extends K8sResourceCommon>(
  response: Response,
  onEvent: (event: WatchEvent<T>) => void,
  publishBatch: () => void,
): Promise<void> => {
  if (!response.body) {
    throw new Error('Kubernetes returned an empty watch stream.');
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let pending = '';
  const emit = (line: string) => {
    if (line.trim()) {
      // A corrupt event can carry a mutation. Reconnect from the last good version.
      const event: unknown = JSON.parse(line);
      if (!isWatchEvent<T>(event)) {
        throw new Error('Kubernetes returned an invalid watch event.');
      }
      onEvent(event);
    }
  };
  const emitBatch = (lines: string[]) => {
    try {
      lines.forEach(emit);
    } finally {
      publishBatch();
    }
  };
  try {
    // Network chunks may split a line or a UTF-8 character.
    for (;;) {
      // eslint-disable-next-line no-await-in-loop
      const { done, value } = await reader.read();
      if (done) {
        emitBatch([pending + decoder.decode()]);
        return;
      }
      const lines = (pending + decoder.decode(value, { stream: true })).split('\n');
      pending = lines.pop() ?? '';
      emitBatch(lines);
    }
  } finally {
    await reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
};

const wait = (delay: number, signal: AbortSignal): Promise<void> =>
  new Promise((resolve) => {
    const finish = () => {
      clearTimeout(timer);
      signal.removeEventListener('abort', finish);
      resolve();
    };
    const timer = setTimeout(finish, delay);
    signal.addEventListener('abort', finish, { once: true });
    if (signal.aborted) {
      finish();
    }
  });

/** The HTTP stream exposes the result of the watch itself, including in-stream Status errors. */
export const watchK8sResourceList = async <T extends K8sResourceCommon>(
  fetchK8s: (path: string, options: RequestInit) => Promise<Response>,
  model: K8sModelCommon,
  namespace: string,
  labelSelectors: Record<string, string> | undefined,
  signal: AbortSignal,
  onChange: (result: K8sWatchResult<T[]>) => void,
): Promise<void> => {
  const labelSelector = Object.entries(labelSelectors ?? {})
    .map(([key, value]) => `${key}=${value}`)
    .join(',');
  const request = async <R>(
    queryParams: QueryParams,
    read: (response: Response) => Promise<R>,
  ): Promise<R> => {
    const controller = new AbortController();
    const abort = () => controller.abort(signal.reason);
    signal.addEventListener('abort', abort, { once: true });
    const timer = setTimeout(
      () =>
        controller.abort(new DOMException('Kubernetes watch request timed out.', 'TimeoutError')),
      requestTimeoutMs,
    );
    try {
      if (signal.aborted) {
        throw signal.reason;
      }
      const response = await fetchK8s(
        getK8sResourceURL(model, undefined, {
          ns: namespace,
          queryParams: { ...queryParams, ...(labelSelector && { labelSelector }) },
        }),
        { headers: { Accept: 'application/json' }, signal: controller.signal },
      );
      return await read(response);
    } finally {
      clearTimeout(timer);
      signal.removeEventListener('abort', abort);
    }
  };
  let resourceVersion: string | undefined;
  let items: T[] = [];
  let loaded = false;
  const byName = new Map<string, T>();
  let lastPublished: K8sWatchResult<T[]> | undefined;
  const publish = (error?: Error) => {
    const lastError = lastPublished?.[2];
    const sameError =
      lastError?.message === error?.message &&
      lastError?.name === error?.name &&
      (lastError instanceof K8sStatusError ? lastError.status.code : undefined) ===
        (error instanceof K8sStatusError ? error.status.code : undefined);
    if (
      !signal.aborted &&
      (lastPublished?.[0] !== items || lastPublished[1] !== loaded || !sameError)
    ) {
      lastPublished = [items, loaded, error];
      onChange(lastPublished);
    }
  };

  let failureDelay = retryDelayMs;
  while (!signal.aborted) {
    let delay = reconnectDelayMs;
    try {
      if (!resourceVersion) {
        const snapshot = new Map<string, T>();
        let continuation: string | undefined;
        let listVersion: string | undefined;
        do {
          // eslint-disable-next-line no-await-in-loop
          const page = await request<ListPage<T>>(
            { limit: '250', ...(continuation && { continue: continuation }) },
            (response) => response.json(),
          );
          for (const item of page.items) {
            if (item.metadata?.name) {
              snapshot.set(item.metadata.name, item);
            }
          }
          listVersion = page.metadata.resourceVersion;
          continuation = page.metadata.continue;
        } while (continuation);
        if (!listVersion) {
          throw new Error('Kubernetes returned a list without a resource version.');
        }
        resourceVersion = listVersion;
        byName.clear();
        snapshot.forEach((item, name) => byName.set(name, item));
        items = [...byName.values()];
        loaded = true;
        publish();
      }

      let changed = false;
      let receivedEvent = false;
      // eslint-disable-next-line no-await-in-loop
      await request(
        {
          watch: 'true',
          resourceVersion,
          allowWatchBookmarks: 'true',
          timeoutSeconds: String(watchTimeoutSeconds),
        },
        (response) =>
          readEvents<T>(
            response,
            ({ type, object }) => {
              if (type === 'ERROR') {
                throw isK8sStatus(object)
                  ? new K8sStatusError(object)
                  : new Error('Kubernetes returned an invalid watch error.');
              }
              receivedEvent = true;
              const { name, resourceVersion: nextVersion } = object.metadata ?? {};
              resourceVersion = nextVersion || resourceVersion;
              if (name && (type === 'ADDED' || type === 'MODIFIED' || type === 'DELETED')) {
                if (type === 'DELETED') {
                  byName.delete(name);
                } else {
                  byName.set(name, object);
                }
                changed = true;
              }
            },
            () => {
              if (changed) {
                changed = false;
                items = [...byName.values()];
              }
              if (receivedEvent) {
                receivedEvent = false;
                publish();
              }
            },
          ),
      );
      // A quiet watch can close normally without emitting any events.
      publish();
      failureDelay = retryDelayMs;
    } catch (cause) {
      // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- the signal can abort during an await
      if (signal.aborted) {
        return;
      }
      const status = cause instanceof K8sStatusError ? cause.status.code : undefined;
      if (cause instanceof K8sStatusError && terminalStatuses.has(cause.status.code)) {
        items = [];
        loaded = false;
        publish(cause);
        return;
      }
      if (status === 410) {
        resourceVersion = undefined;
      } else {
        publish(cause instanceof Error ? cause : new Error(String(cause)));
        delay = failureDelay;
        failureDelay = Math.min(failureDelay * 2, maxRetryDelayMs);
      }
    }
    // eslint-disable-next-line no-await-in-loop
    await wait(delay * (0.75 + Math.random() / 4), signal);
  }
};
