import { ReadableStream } from 'node:stream/web';
import { TextDecoder, TextEncoder } from 'node:util';
import { K8sStatusError } from '@openshift/dynamic-plugin-sdk-utils';
import { mock403Error } from '@odh-dashboard/k8s-core/__mocks__/mockK8sStatus';
import { LLMInferenceServiceModel } from '@odh-dashboard/llmd-serving/types';
import { watchK8sResourceList } from '../watchK8sResourceList';

const model = (name: string, resourceVersion: string) => ({
  metadata: { name, resourceVersion },
});
const list = (items: ReturnType<typeof model>[], resourceVersion: string, continuation?: string) =>
  ({
    json: async () => ({ items, metadata: { resourceVersion, continue: continuation } }),
  } as Response);
const stream = (...chunks: string[]) =>
  ({
    body: new ReadableStream({
      start(controller) {
        const encoder = new TextEncoder();
        for (const chunk of chunks) {
          controller.enqueue(encoder.encode(chunk));
        }
        controller.close();
      },
    }),
  } as unknown as Response);

describe('watchK8sResourceList', () => {
  const originalTextDecoder = globalThis.TextDecoder;
  let controller: AbortController;

  beforeEach(() => {
    jest.useFakeTimers();
    Object.defineProperty(globalThis, 'TextDecoder', { configurable: true, value: TextDecoder });
    controller = new AbortController();
  });

  afterEach(() => {
    controller.abort();
    jest.useRealTimers();
    jest.restoreAllMocks();
    Object.defineProperty(globalThis, 'TextDecoder', {
      configurable: true,
      value: originalTextDecoder,
    });
  });

  it('should stop when the HTTP watch is forbidden after a successful list', async () => {
    const item = model('model', '10');
    const denied = new K8sStatusError(mock403Error({}));
    const fetchK8s = jest
      .fn()
      .mockResolvedValueOnce(list([item], '10'))
      .mockRejectedValueOnce(denied);
    const onChange = jest.fn();

    await watchK8sResourceList(
      fetchK8s,
      LLMInferenceServiceModel,
      'project',
      { 'app.kubernetes.io/name': 'model' },
      controller.signal,
      onChange,
    );
    await jest.advanceTimersByTimeAsync(20_000);

    const listPath = '/apis/serving.kserve.io/v1alpha2/namespaces/project/llminferenceservices';
    expect(fetchK8s).toHaveBeenCalledTimes(2);
    expect(fetchK8s).toHaveBeenLastCalledWith(
      `${listPath}?watch=true&resourceVersion=10&allowWatchBookmarks=true&timeoutSeconds=30&labelSelector=app.kubernetes.io%2Fname%3Dmodel`,
      expect.objectContaining({ headers: { Accept: 'application/json' } }),
    );
    expect(onChange).toHaveBeenNthCalledWith(1, [[item], true, undefined]);
    expect(onChange).toHaveBeenLastCalledWith([[], false, denied]);
  });

  it('should report a transient failure, resume from the resource version, and stop on an error event', async () => {
    const old = model('model', '10');
    const updated = model('model', '11');
    const transient = new Error('Connection failed.');
    const denied = mock403Error({});
    const update = JSON.stringify({ type: 'MODIFIED', object: updated });
    const fetchK8s = jest
      .fn()
      .mockResolvedValueOnce(list([old], '10'))
      .mockRejectedValueOnce(transient)
      .mockResolvedValueOnce(
        stream(
          update.slice(0, 15),
          `${update.slice(15)}\n${JSON.stringify({ type: 'ERROR', object: denied })}\n`,
        ),
      );
    const onChange = jest.fn();
    const finished = watchK8sResourceList(
      fetchK8s,
      LLMInferenceServiceModel,
      'project',
      undefined,
      controller.signal,
      onChange,
    );

    await jest.advanceTimersByTimeAsync(5_000);
    await finished;

    expect(fetchK8s).toHaveBeenCalledTimes(3);
    expect(fetchK8s.mock.calls[2][0]).toBe(fetchK8s.mock.calls[1][0]);
    expect(onChange).toHaveBeenCalledWith([[old], true, transient]);
    expect(onChange).toHaveBeenCalledWith([[updated], true, undefined]);
    expect(onChange).toHaveBeenLastCalledWith([
      [],
      false,
      expect.objectContaining({ status: denied }),
    ]);
  });

  it('should publish one snapshot for all mutations in a chunk and resume after a bookmark', async () => {
    const existing = model('existing', '10');
    const added = model('added', '11');
    const denied = new K8sStatusError(mock403Error({}));
    const fetchK8s = jest
      .fn()
      .mockResolvedValueOnce(list([existing], '10'))
      .mockResolvedValueOnce(
        stream(
          [
            { type: 'ADDED', object: added },
            { type: 'DELETED', object: model('existing', '12') },
            { type: 'BOOKMARK', object: { metadata: { resourceVersion: '13' } } },
          ]
            .map((event) => `${JSON.stringify(event)}\n`)
            .join(''),
        ),
      )
      .mockRejectedValueOnce(denied);
    const onChange = jest.fn();
    const finished = watchK8sResourceList(
      fetchK8s,
      LLMInferenceServiceModel,
      'project',
      undefined,
      controller.signal,
      onChange,
    );

    await jest.advanceTimersByTimeAsync(1_000);
    await finished;

    expect(fetchK8s).toHaveBeenCalledTimes(3);
    expect(fetchK8s).toHaveBeenLastCalledWith(
      expect.stringContaining('?watch=true&resourceVersion=13&'),
      expect.anything(),
    );
    expect(onChange.mock.calls.map(([result]) => result)).toEqual([
      [[existing], true, undefined],
      [[added], true, undefined],
      [[], false, denied],
    ]);
  });

  it('should back off on invalid successful responses and clear the error after a quiet watch', async () => {
    jest.spyOn(Math, 'random').mockReturnValue(1);
    const item = model('model', '10');
    const invalidEvent = JSON.stringify({ kind: 'Status', code: 200 });
    const fetchK8s = jest
      .fn()
      .mockResolvedValueOnce(list([item], '10'))
      .mockResolvedValueOnce(stream(invalidEvent))
      .mockResolvedValueOnce(stream(invalidEvent))
      .mockResolvedValueOnce(stream())
      .mockResolvedValueOnce(stream(invalidEvent))
      .mockRejectedValueOnce(new K8sStatusError(mock403Error({})));
    const onChange = jest.fn();
    const finished = watchK8sResourceList(
      fetchK8s,
      LLMInferenceServiceModel,
      'project',
      undefined,
      controller.signal,
      onChange,
    );

    await jest.advanceTimersByTimeAsync(5_000);
    expect(fetchK8s).toHaveBeenCalledTimes(3);
    expect(onChange).toHaveBeenCalledTimes(2);
    expect(onChange).toHaveBeenLastCalledWith([
      [item],
      true,
      new Error('Kubernetes returned an invalid watch event.'),
    ]);

    await jest.advanceTimersByTimeAsync(9_999);
    expect(fetchK8s).toHaveBeenCalledTimes(3);
    await jest.advanceTimersByTimeAsync(1);
    expect(fetchK8s).toHaveBeenCalledTimes(4);
    expect(onChange).toHaveBeenLastCalledWith([[item], true, undefined]);

    await jest.advanceTimersByTimeAsync(6_000);
    await finished;
    expect(fetchK8s).toHaveBeenCalledTimes(6);
    expect(fetchK8s.mock.calls.slice(1).map(([path]) => path)).toEqual(
      Array(5).fill(fetchK8s.mock.calls[1][0]),
    );
  });

  it('should time out a stalled response body after receiving watch headers', async () => {
    const fetchK8s = jest
      .fn()
      .mockResolvedValueOnce(list([], '10'))
      .mockImplementationOnce((_path: string, { signal }: RequestInit) =>
        Promise.resolve({
          body: new ReadableStream({
            start(body) {
              signal?.addEventListener('abort', () => body.error(signal.reason), { once: true });
            },
          }),
        }),
      );
    const onChange = jest.fn();
    const finished = watchK8sResourceList(
      fetchK8s,
      LLMInferenceServiceModel,
      'project',
      undefined,
      controller.signal,
      onChange,
    );

    await jest.advanceTimersByTimeAsync(44_999);
    expect(onChange).toHaveBeenCalledTimes(1);
    await jest.advanceTimersByTimeAsync(1);
    expect(fetchK8s.mock.calls[1][1].signal.reason).toMatchObject({ name: 'TimeoutError' });
    expect(onChange).toHaveBeenLastCalledWith([[], true, expect.any(Error)]);
    controller.abort();
    await finished;
  });

  it('should resume from the last complete event when the stream ends with truncated JSON', async () => {
    const item = model('model', '10');
    const updated = model('model', '11');
    const denied = new K8sStatusError(mock403Error({}));
    const fetchK8s = jest
      .fn()
      .mockResolvedValueOnce(list([item], '10'))
      .mockResolvedValueOnce(
        stream(`${JSON.stringify({ type: 'MODIFIED', object: updated })}\n{"type":"DELETED"`),
      )
      .mockRejectedValueOnce(denied);
    const onChange = jest.fn();
    const finished = watchK8sResourceList(
      fetchK8s,
      LLMInferenceServiceModel,
      'project',
      undefined,
      controller.signal,
      onChange,
    );

    await jest.advanceTimersByTimeAsync(5_000);
    await finished;

    expect(fetchK8s).toHaveBeenLastCalledWith(
      expect.stringContaining('?watch=true&resourceVersion=11&'),
      expect.anything(),
    );
    expect(onChange).toHaveBeenCalledWith([[updated], true, expect.any(SyntaxError)]);
    expect(onChange).toHaveBeenLastCalledWith([[], false, denied]);
  });

  it('should read all list pages and relist when the watch resource version expires', async () => {
    const expired = new K8sStatusError({ ...mock403Error({}), code: 410 });
    const first = model('first', '9');
    const second = model('second', '10');
    const fetchK8s = jest
      .fn()
      .mockResolvedValueOnce(list([first], '10', 'page-2'))
      .mockResolvedValueOnce(list([second], '10'))
      .mockRejectedValueOnce(expired)
      .mockResolvedValueOnce(list([], '15'))
      .mockImplementationOnce(() => {
        controller.abort();
        return Promise.reject(new Error('Watch cancelled.'));
      });
    const onChange = jest.fn();
    const finished = watchK8sResourceList(
      fetchK8s,
      LLMInferenceServiceModel,
      'project',
      undefined,
      controller.signal,
      onChange,
    );

    await jest.advanceTimersByTimeAsync(1_000);
    await finished;

    expect(fetchK8s.mock.calls.map(([url]) => url.split('?')[1])).toEqual([
      'limit=250',
      'limit=250&continue=page-2',
      'watch=true&resourceVersion=10&allowWatchBookmarks=true&timeoutSeconds=30',
      'limit=250',
      'watch=true&resourceVersion=15&allowWatchBookmarks=true&timeoutSeconds=30',
    ]);
    expect(onChange.mock.calls).toEqual([
      [[[first, second], true, undefined]],
      [[[], true, undefined]],
    ]);
  });
});
