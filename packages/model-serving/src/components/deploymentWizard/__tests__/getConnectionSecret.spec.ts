import { mockK8sNameDescriptionFieldData } from '@odh-dashboard/k8s-core/__mocks__/mockK8sNameDescriptionFieldData';
import { ModelLocationType } from '../../../shared/types/form-data';
import type { WizardFormState } from '../useDeploymentWizardReducer';
import { getConnectionSecret } from '../utils';

const wizardState = (
  modelLocationData: WizardFormState['modelLocationData']['data'],
  saveConnection: boolean,
): WizardFormState =>
  ({
    modelLocationData: { data: modelLocationData },
    createConnectionData: {
      data: {
        saveConnection,
        nameDesc: mockK8sNameDescriptionFieldData({
          name: 'typed-connection',
          k8sName: { value: 'typed-connection' },
        }),
      },
    },
  } as unknown as WizardFormState);

describe('getConnectionSecret', () => {
  it('should return the selected existing connection', () => {
    expect(
      getConnectionSecret(
        wizardState(
          {
            type: ModelLocationType.EXISTING,
            connection: 'existing-connection',
            fieldValues: {},
            additionalFields: {},
          },
          false,
        ),
      ),
    ).toBe('existing-connection');
  });

  it('should return the typed name for a saved new connection', () => {
    expect(
      getConnectionSecret(
        wizardState(
          {
            type: ModelLocationType.NEW,
            connection: 'typed-connection',
            fieldValues: {},
            additionalFields: {},
          },
          true,
        ),
      ),
    ).toBe('typed-connection');
  });

  it('should fall back to the connection form name when the location has no connection', () => {
    expect(
      getConnectionSecret(
        wizardState(
          {
            type: ModelLocationType.NEW,
            fieldValues: {},
            additionalFields: {},
          },
          true,
        ),
      ),
    ).toBe('typed-connection');
  });

  it('should not leak a typed name for an unsaved generated connection', () => {
    expect(
      getConnectionSecret(
        wizardState(
          {
            type: ModelLocationType.NEW,
            connection: 'typed-connection',
            fieldValues: {},
            additionalFields: {},
          },
          false,
        ),
      ),
    ).toBeUndefined();
  });
});
