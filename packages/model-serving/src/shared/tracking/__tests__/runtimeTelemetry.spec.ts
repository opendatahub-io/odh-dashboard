import type { K8sResourceCommon } from '@openshift/dynamic-plugin-sdk-utils';
import { getRhaiisVersion, getRuntimeTelemetry } from '../runtimeTelemetry';

const config = (annotations: Record<string, unknown>): K8sResourceCommon =>
  ({
    apiVersion: 'serving.kserve.io/v1alpha2',
    kind: 'LLMInferenceServiceConfig',
    metadata: { name: 'custom-config', annotations },
  } as K8sResourceCommon);

describe('getRuntimeTelemetry', () => {
  it('should prefer the inner Template version and classify fast independently of support', () => {
    const template = {
      apiVersion: 'template.openshift.io/v1',
      kind: 'Template',
      metadata: {
        name: 'custom-template',
        annotations: {
          'opendatahub.io/fast-version': '2',
          'opendatahub.io/runtime-version': '1.0.0',
        },
      },
      objects: [
        { metadata: { annotations: { 'opendatahub.io/runtime-version': '0.11.0+rhai5' } } },
      ],
    };
    expect(getRuntimeTelemetry(template)).toEqual({
      runtimeResourceType: 'serving-runtime-template',
      supportStatus: 'supported',
      isFastRhaiisBuild: true,
      rhaiisVersion: '0.11.0+rhai5',
    });
  });

  it('should fall back to outer Template annotations when inner metadata is missing', () => {
    const template = {
      apiVersion: 'template.openshift.io/v1',
      kind: 'Template',
      metadata: {
        name: 'custom-template',
        annotations: { 'opendatahub.io/runtime-version': 'v0.8.4.3' },
      },
      objects: [{}],
    };
    expect(getRuntimeTelemetry(template)).toEqual({
      runtimeResourceType: 'serving-runtime-template',
      supportStatus: 'supported',
      isFastRhaiisBuild: false,
      rhaiisVersion: 'v0.8.4.3',
    });
  });

  it.each([undefined, '  ', 2])(
    'should not classify unsupported with fast marker %p as fast',
    (marker) => {
      expect(
        getRuntimeTelemetry(
          config({
            'opendatahub.io/support-status': 'unsupported',
            'opendatahub.io/fast-version': marker,
          }),
        ),
      ).toEqual({
        runtimeResourceType: 'llm-inference-service-config',
        supportStatus: 'unsupported',
        isFastRhaiisBuild: false,
      });
    },
  );

  it.each([
    undefined,
    { apiVersion: 'serving.kserve.io/v1alpha1', kind: 'ServingRuntime', metadata: {} },
    { apiVersion: 'template.openshift.io/v1', kind: 'Template' },
    { apiVersion: 'template.openshift.io/v1', kind: 'Template', metadata: {} },
    { apiVersion: '', kind: 'LLMInferenceServiceConfig', metadata: { name: 'config' } },
  ])('should omit classification for %p', (resource) =>
    expect(getRuntimeTelemetry(resource)).toEqual({}),
  );
});

describe('getRhaiisVersion', () => {
  it('should trim a release-like version', () => {
    expect(getRhaiisVersion(config({ 'opendatahub.io/runtime-version': ' v0.1 ' }))).toBe('v0.1');
  });

  it.each(['latest', 'my private custom version', ' ', 1, `1.0+${'a'.repeat(61)}`])(
    'should omit invalid version %p',
    (version) =>
      expect(
        getRhaiisVersion(config({ 'opendatahub.io/runtime-version': version })),
      ).toBeUndefined(),
  );
});
