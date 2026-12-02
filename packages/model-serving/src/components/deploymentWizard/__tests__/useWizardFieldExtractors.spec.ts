import { useResolvedExtensions } from '@odh-dashboard/plugin-core';
import { testHook } from '@odh-dashboard/jest-config/hooks';
import { useWizardFieldExtractors } from '../useWizardFieldExtractors';
import type { Deployment } from '../../../../extension-points';

jest.mock('@odh-dashboard/plugin-core');

const deployment: Deployment = {
  modelServingPlatformId: 'llmd-serving',
  model: {
    kind: 'LLMInferenceService',
    apiVersion: 'serving.kserve.io/v1alpha1',
    metadata: { name: 'test-model', namespace: 'test-project' },
  },
};

const extractorExtension = (fieldId: string, extract: (d: Deployment) => unknown) => ({
  pluginName: 'test',
  uid: fieldId,
  type: 'model-serving.deployment/wizard-field-extractor',
  properties: { fieldId, platform: 'llmd-serving', extract },
});

describe('useWizardFieldExtractors', () => {
  beforeEach(() => jest.clearAllMocks());

  it('should report a throwing extractor as a field error and still extract the other fields', () => {
    jest.mocked(useResolvedExtensions).mockReturnValue([
      [
        extractorExtension('broken/field', () => {
          // e.g. an extractor reading a field the platform's YAML schema doesn't model
          throw new TypeError("Cannot read properties of null (reading 'name')");
        }),
        extractorExtension('working/field', () => 'value'),
      ],
      true,
      [],
    ]);

    const renderResult = testHook(useWizardFieldExtractors)(deployment);

    expect(renderResult).hookToStrictEqual({
      extractedFieldData: { 'working/field': 'value' },
      fieldExtractionErrors: [
        'Could not read the "broken/field" field from this deployment configuration',
      ],
      extractorsLoaded: true,
      extractorErrors: [],
    });
    expect(renderResult).hookToHaveUpdateCount(1);
  });

  it('should keep a field the deployment does not have as undefined, so re-seeding clears it', () => {
    jest
      .mocked(useResolvedExtensions)
      .mockReturnValue([[extractorExtension('maas/field', () => undefined)], true, []]);

    const renderResult = testHook(useWizardFieldExtractors)(deployment);

    expect(renderResult.result.current.extractedFieldData).toStrictEqual({
      'maas/field': undefined,
    });
  });

  it('should not let an undefined value overwrite another extractor for the same field', () => {
    jest
      .mocked(useResolvedExtensions)
      .mockReturnValue([
        [
          extractorExtension('shared/field', () => 'value'),
          extractorExtension('shared/field', () => undefined),
        ],
        true,
        [],
      ]);

    const renderResult = testHook(useWizardFieldExtractors)(deployment);

    expect(renderResult.result.current.extractedFieldData).toStrictEqual({
      'shared/field': 'value',
    });
  });
});
