import { mockK8sNameDescriptionFieldData } from '@odh-dashboard/k8s-core/__mocks__/mockK8sNameDescriptionFieldData';
import { isGeneratedSecretName } from '@odh-dashboard/k8s-core';
import { ModelLocationType } from '../../../shared/types/form-data';
import type { WizardFormState } from '../useDeploymentWizardReducer';
import { getConnectionSecret } from '../utils';

const wizardState = (
  modelLocationData: WizardFormState['modelLocationData']['data'],
  saveConnection: boolean,
  generatedConnectionName?: string,
): WizardFormState =>
  ({
    modelLocationData: { data: modelLocationData },
    createConnectionData: {
      data: {
        saveConnection,
        ...(generatedConnectionName ? { generatedConnectionName } : {}),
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

  it('should return the wizard-reserved generated name for an unsaved connection', () => {
    const generatedConnectionName = 'secret-abc123';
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
          generatedConnectionName,
        ),
      ),
    ).toBe(generatedConnectionName);
  });

  it('should prefer an existing generated connection name on edit', () => {
    const result = getConnectionSecret(
      wizardState(
        {
          type: ModelLocationType.NEW,
          connection: 'secret-abc123',
          fieldValues: {},
          additionalFields: {},
        },
        false,
        'secret-def456',
      ),
    );

    expect(result).toBe('secret-abc123');
    expect(isGeneratedSecretName(result ?? '')).toBe(true);
  });

  it('should return undefined when no name was reserved for an unsaved connection', () => {
    expect(
      getConnectionSecret(
        wizardState(
          {
            type: ModelLocationType.NEW,
            fieldValues: {},
            additionalFields: {},
          },
          false,
        ),
      ),
    ).toBeUndefined();
  });
});
