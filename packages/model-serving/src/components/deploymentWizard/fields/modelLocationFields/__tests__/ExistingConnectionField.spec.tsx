import * as React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import type { Connection, ConnectionTypeConfigMapObj } from '@odh-dashboard/k8s-core';
import { ExistingConnectionField } from '../ExistingConnectionField';
import { ModelLocationType } from '../../../../../shared/types/form-data';

jest.mock('@odh-dashboard/ui-core/components/TypeaheadSelect', () => ({
  __esModule: true,
  default: ({
    selectOptions,
    onSelect,
  }: {
    selectOptions: { value: string }[];
    onSelect: (_e: unknown, value: string) => void;
  }) => (
    <button data-testid="typeahead-select" onClick={() => onSelect(null, selectOptions[1].value)}>
      select
    </button>
  ),
}));

const uriConnectionType = {
  apiVersion: 'v1',
  kind: 'ConfigMap',
  metadata: {
    name: 'uri-type',
    namespace: 'opendatahub',
    labels: { 'opendatahub.io/connection-type': 'true' },
  },
  data: {},
} as unknown as ConnectionTypeConfigMapObj;

const makeConnection = (name: string, uri: string): Connection =>
  ({
    kind: 'Secret',
    apiVersion: 'v1',
    metadata: {
      name,
      namespace: 'test-project',
      labels: { 'opendatahub.io/dashboard': 'true' },
      annotations: { 'opendatahub.io/connection-type-ref': 'uri-type' },
    },
    data: { URI: btoa(uri) },
  } as unknown as Connection);

const connectionA = makeConnection('connection-a', 'hf://old-model');
const connectionB = makeConnection('connection-b', 'hf://new-model');

describe('ExistingConnectionField', () => {
  it('re-derives the location form from the newly selected connection', () => {
    const onSelect = jest.fn();
    const setModelLocationData = jest.fn();
    const resetModelLocationData = jest.fn();

    render(
      <ExistingConnectionField
        connectionTypes={[uriConnectionType]}
        projectConnections={[connectionA, connectionB]}
        selectedConnection={connectionA}
        selectedConnectionType={uriConnectionType}
        onSelect={onSelect}
        setModelLocationData={setModelLocationData}
        resetModelLocationData={resetModelLocationData}
        modelLocationData={{
          type: ModelLocationType.EXISTING,
          connectionTypeObject: uriConnectionType,
          connection: 'connection-a',
          fieldValues: { URI: 'hf://old-model' },
          additionalFields: { modelUri: 'hf://old-model' },
        }}
      />,
    );

    fireEvent.click(screen.getByTestId('typeahead-select'));

    expect(resetModelLocationData).toHaveBeenCalledTimes(1);
    expect(onSelect).toHaveBeenCalledWith(connectionB);
    expect(setModelLocationData).toHaveBeenCalledWith({
      type: ModelLocationType.EXISTING,
      connectionTypeObject: uriConnectionType,
      connection: 'connection-b',
      fieldValues: { URI: 'hf://new-model' },
      additionalFields: {},
    });
  });

  it('ignores a re-selection of the current connection', () => {
    const onSelect = jest.fn();
    const setModelLocationData = jest.fn();

    // The mock always selects the second option (connection-b).
    render(
      <ExistingConnectionField
        connectionTypes={[uriConnectionType]}
        projectConnections={[connectionA, connectionB]}
        selectedConnection={connectionB}
        selectedConnectionType={uriConnectionType}
        onSelect={onSelect}
        setModelLocationData={setModelLocationData}
        modelLocationData={{
          type: ModelLocationType.EXISTING,
          connectionTypeObject: uriConnectionType,
          connection: 'connection-b',
          fieldValues: {},
          additionalFields: {},
        }}
      />,
    );

    fireEvent.click(screen.getByTestId('typeahead-select'));
    expect(onSelect).not.toHaveBeenCalled();
    expect(setModelLocationData).not.toHaveBeenCalled();
  });
});
