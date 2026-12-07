/** @jest-environment node */
import React from 'react';
import { renderToString } from 'react-dom/server';
import type { WatchK8sResource } from '@openshift/dynamic-plugin-sdk-utils';
import useK8sWatchResourceList from '../../hooks/useK8sWatchResourceList';
import { RetainedWatchProvider } from '../SharedWatchProvider';

jest.mock('@openshift/dynamic-plugin-sdk-utils', () => ({
  useK8sModel: () => [undefined, false],
  useK8sWatchResource: () => [[], false, undefined],
}));

const resource: WatchK8sResource = { groupVersionKind: { kind: 'Pod', version: 'v1' } };

const WatchConsumer: React.FC = () => {
  const [pods] = useK8sWatchResourceList(resource);
  return <div>Pods: {pods.length}</div>;
};

describe('server-rendered watches', () => {
  it('should render a watch consumer without a provider', () => {
    expect(renderToString(<WatchConsumer />)).toBe('<div>Pods: <!-- -->0</div>');
  });

  it('should render a watch consumer with watch retention enabled', () => {
    expect(
      renderToString(
        <RetainedWatchProvider>
          <WatchConsumer />
        </RetainedWatchProvider>,
      ),
    ).toBe('<div>Pods: <!-- -->0</div>');
  });
});
