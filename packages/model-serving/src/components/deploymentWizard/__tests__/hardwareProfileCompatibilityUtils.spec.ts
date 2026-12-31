import { IdentifierResourceType, type HardwareProfileKind } from '@odh-dashboard/k8s-core';
import { mockHardwareProfile } from '@odh-dashboard/hardware-profiles/__mocks__/mockHardwareProfile';
import { isHardwareProfileWithAcceleratorPrefix } from '@odh-dashboard/hardware-profiles/shared';
import { mockServingRuntimeTemplateK8sResource } from '../../../__mocks__/mockServingRuntimeTemplateK8sResource';
import {
  getHardwareProfileSupportedPredicate,
  getModelServerRecommendedAccelerators,
  isHardwareProfileWithAnyIdentifier,
} from '../hardwareProfileCompatibilityUtils';
import type { ModelServerOption } from '../fields/ModelServerTemplateSelectField';

const RECOMMENDED_ACCELERATORS = 'opendatahub.io/recommended-accelerators';

const kserveOption = (annotation?: string): ModelServerOption => {
  const template = mockServingRuntimeTemplateK8sResource({ name: 'vllm-runtime' });
  if (annotation !== undefined) {
    const runtime = template.objects[0];
    runtime.metadata.annotations = {
      ...runtime.metadata.annotations,
      [RECOMMENDED_ACCELERATORS]: annotation,
    };
  }
  return { name: 'vllm-runtime', template };
};

const llmdOption = (annotation?: string): ModelServerOption => ({
  name: 'llmd-config',
  template: {
    apiVersion: 'serving.kserve.io/v1alpha1',
    kind: 'LLMInferenceServiceConfig',
    metadata: {
      name: 'llmd-config',
      annotations: annotation !== undefined ? { [RECOMMENDED_ACCELERATORS]: annotation } : {},
    },
  },
});

const profileWithAccelerator = (name: string, identifier: string): HardwareProfileKind =>
  mockHardwareProfile({
    name,
    displayName: name,
    identifiers: [
      {
        displayName: 'CPU',
        identifier: 'cpu',
        minCount: '1',
        maxCount: '2',
        defaultCount: '1',
        resourceType: IdentifierResourceType.CPU,
      },
      {
        displayName: 'Accelerator',
        identifier,
        minCount: 1,
        maxCount: 2,
        defaultCount: 1,
        resourceType: IdentifierResourceType.ACCELERATOR,
      },
    ],
  });

const cpuProfile = mockHardwareProfile({ name: 'cpu-profile', displayName: 'CPU Profile' });
const nvidiaProfile = profileWithAccelerator('nvidia-profile', 'nvidia.com/gpu');
const nvidiaMigProfile = profileWithAccelerator('nvidia-mig-profile', 'nvidia.com/mig-1g.5gb');
const amdProfile = profileWithAccelerator('amd-profile', 'amd.com/gpu');

describe('getModelServerRecommendedAccelerators', () => {
  it('should return no accelerators without a selection or template', () => {
    expect(getModelServerRecommendedAccelerators(undefined)).toEqual([]);
    expect(getModelServerRecommendedAccelerators({ name: 'no-template' })).toEqual([]);
  });

  it('should read the annotation from the serving runtime in a KServe template', () => {
    expect(getModelServerRecommendedAccelerators(kserveOption('["nvidia.com/gpu"]'))).toEqual([
      'nvidia.com/gpu',
    ]);
  });

  it('should ignore the annotation on the KServe template wrapper itself', () => {
    const template = mockServingRuntimeTemplateK8sResource({
      name: 'vllm-runtime',
      annotations: { [RECOMMENDED_ACCELERATORS]: '["nvidia.com/gpu"]' },
    });
    expect(getModelServerRecommendedAccelerators({ name: 'vllm-runtime', template })).toEqual([]);
  });

  it('should return no accelerators for a KServe template without the annotation', () => {
    expect(getModelServerRecommendedAccelerators(kserveOption())).toEqual([]);
  });

  it('should read the annotation directly from an LLM-d config', () => {
    expect(
      getModelServerRecommendedAccelerators(llmdOption('["nvidia.com/gpu", "amd.com/gpu"]')),
    ).toEqual(['nvidia.com/gpu', 'amd.com/gpu']);
  });

  it('should return no accelerators for an LLM-d config without the annotation', () => {
    expect(getModelServerRecommendedAccelerators(llmdOption())).toEqual([]);
  });

  it.each([
    ['KServe', kserveOption('not-json')],
    ['LLM-d', llmdOption('["nvidia.com/gpu"')],
  ])('should return no accelerators for an invalid %s annotation', (_platform, option) => {
    expect(getModelServerRecommendedAccelerators(option)).toEqual([]);
  });
});

describe('isHardwareProfileWithAnyIdentifier', () => {
  it('should match identifiers exactly', () => {
    expect(isHardwareProfileWithAnyIdentifier(nvidiaProfile, ['nvidia.com/gpu'])).toBe(true);
    expect(isHardwareProfileWithAnyIdentifier(nvidiaMigProfile, ['nvidia.com/gpu'])).toBe(false);
    expect(isHardwareProfileWithAnyIdentifier(cpuProfile, ['nvidia.com/gpu'])).toBe(false);
    expect(isHardwareProfileWithAnyIdentifier(nvidiaProfile, [])).toBe(false);
  });
});

describe('getHardwareProfileSupportedPredicate', () => {
  const isNimProfile = (profile: HardwareProfileKind) =>
    isHardwareProfileWithAcceleratorPrefix(profile, 'nvidia.com/');

  it('should return undefined when there is no NIM or runtime signal', () => {
    expect(getHardwareProfileSupportedPredicate(undefined, [])).toBeUndefined();
  });

  it('should keep the NIM prefix predicate as-is without runtime accelerators', () => {
    const predicate = getHardwareProfileSupportedPredicate(isNimProfile, []);
    expect(predicate).toBe(isNimProfile);
    expect(predicate?.(nvidiaProfile)).toBe(true);
    expect(predicate?.(nvidiaMigProfile)).toBe(true);
    expect(predicate?.(amdProfile)).toBe(false);
    expect(predicate?.(cpuProfile)).toBe(false);
  });

  it('should support only profiles matching a runtime accelerator without NIM', () => {
    const predicate = getHardwareProfileSupportedPredicate(undefined, ['amd.com/gpu']);
    expect(predicate?.(amdProfile)).toBe(true);
    expect(predicate?.(nvidiaProfile)).toBe(false);
    expect(predicate?.(cpuProfile)).toBe(false);
  });

  it('should OR the NIM prefix predicate with the runtime accelerators', () => {
    const predicate = getHardwareProfileSupportedPredicate(isNimProfile, ['amd.com/gpu']);
    expect(predicate?.(nvidiaProfile)).toBe(true);
    expect(predicate?.(nvidiaMigProfile)).toBe(true);
    expect(predicate?.(amdProfile)).toBe(true);
    expect(predicate?.(cpuProfile)).toBe(false);
  });
});
