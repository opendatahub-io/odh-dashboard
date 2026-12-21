import { IdentifierResourceType } from '@odh-dashboard/k8s-core';
import { mockHardwareProfile } from '@odh-dashboard/hardware-profiles/__mocks__/mockHardwareProfile';
import {
  createNumericSchema,
  hardwareProfileValidationSchema,
  isHardwareProfileConfigValid,
} from '#~/concepts/hardwareProfiles/validationUtils';

describe('createNumericSchema', () => {
  it.each([
    { resourceType: IdentifierResourceType.ACCELERATOR, min: '1 device', max: '4 devices' },
    { resourceType: undefined, min: '1', max: '4' },
  ])(
    'should format validation bounds for resource type $resourceType',
    ({ resourceType, min, max }) => {
      const schema = createNumericSchema(1, 4, resourceType);

      expect(schema.safeParse(0).error?.issues[0].message).toBe(`Must be at least ${min}`);
      expect(schema.safeParse(5).error?.issues[0].message).toBe(`Must not exceed ${max}`);
      expect(schema.safeParse(1).success).toBe(true);
      expect(schema.safeParse('4').success).toBe(true);
    },
  );

  it('should reject non-numeric accelerator values without adding a unit', () => {
    const schema = createNumericSchema(1, 4, IdentifierResourceType.ACCELERATOR);

    expect(() => schema.parse('invalid')).toThrow('Value must be a number');
  });
});

describe('hardwareProfileValidationSchema', () => {
  it.each([
    { resourceType: IdentifierResourceType.ACCELERATOR, min: '1 device', max: '4 devices' },
    { resourceType: undefined, min: '1', max: '4' },
  ])(
    'should use the identifier resource type $resourceType in validation messages',
    ({ resourceType, min, max }) => {
      const identifier = 'example.com/resource';
      const result = hardwareProfileValidationSchema.safeParse({
        selectedProfile: mockHardwareProfile({
          identifiers: [
            {
              identifier,
              displayName: 'Resource',
              minCount: 1,
              maxCount: 4,
              defaultCount: 1,
              resourceType,
            },
          ],
        }),
        useExistingSettings: false,
        resources: { requests: { [identifier]: 0 }, limits: { [identifier]: 5 } },
      });

      expect(result.success).toBe(false);
      expect(result.error?.issues).toEqual([
        expect.objectContaining({
          path: ['resources', 'requests', identifier],
          message: `Must be at least ${min}`,
        }),
        expect.objectContaining({
          path: ['resources', 'limits', identifier],
          message: `Must not exceed ${max}`,
        }),
      ]);
    },
  );
});

describe('isHardwareProfileConfigValid', () => {
  it('should validate resources against the limits of a DRA hardware profile', () => {
    const identifiers = [
      {
        identifier: 'cpu',
        displayName: 'CPU',
        minCount: '1',
        maxCount: '2',
        defaultCount: '1',
      },
    ];
    const resources = {
      requests: { cpu: '8' },
      limits: { cpu: '8' },
    };
    const regularProfile = mockHardwareProfile({ name: 'regular-profile', identifiers });
    const draProfile = mockHardwareProfile({
      name: 'dra-profile',
      identifiers,
      dra: { resourceClaimTemplateName: 'single-gpu' },
    });

    expect(
      isHardwareProfileConfigValid({
        selectedProfile: regularProfile,
        useExistingSettings: false,
        resources,
      }),
    ).toBe(false);
    expect(
      isHardwareProfileConfigValid({
        selectedProfile: draProfile,
        useExistingSettings: false,
        resources,
      }),
    ).toBe(false);
    expect(
      isHardwareProfileConfigValid({
        selectedProfile: draProfile,
        useExistingSettings: false,
        resources: { requests: { cpu: '2' }, limits: { cpu: '2' } },
      }),
    ).toBe(true);
  });

  it('should not validate the resources of a profile when the existing settings are used', () => {
    const draProfile = mockHardwareProfile({
      name: 'dra-profile',
      identifiers: [
        {
          identifier: 'cpu',
          displayName: 'CPU',
          minCount: '1',
          maxCount: '2',
          defaultCount: '1',
        },
      ],
      dra: { resourceClaimTemplateName: 'single-gpu' },
    });

    expect(
      isHardwareProfileConfigValid({
        selectedProfile: draProfile,
        useExistingSettings: true,
        resources: { requests: { cpu: '8' }, limits: { cpu: '8' } },
      }),
    ).toBe(true);
  });

  it('should not validate empty resources of a DRA hardware profile with identifiers', () => {
    const identifiers = [
      {
        identifier: 'cpu',
        displayName: 'CPU',
        minCount: '1',
        maxCount: '2',
        defaultCount: '1',
      },
    ];
    const emptyResources = { requests: {}, limits: {} };

    expect(
      isHardwareProfileConfigValid({
        selectedProfile: mockHardwareProfile({
          name: 'dra-profile',
          identifiers,
          dra: { resourceClaimTemplateName: 'single-gpu' },
        }),
        useExistingSettings: false,
        resources: emptyResources,
      }),
    ).toBe(true);
    expect(
      isHardwareProfileConfigValid({
        selectedProfile: mockHardwareProfile({ name: 'regular-profile', identifiers }),
        useExistingSettings: false,
        resources: emptyResources,
      }),
    ).toBe(false);
  });

  it('should validate partially filled resources of a DRA hardware profile with identifiers', () => {
    const draProfile = mockHardwareProfile({
      name: 'dra-profile',
      identifiers: [
        {
          identifier: 'cpu',
          displayName: 'CPU',
          minCount: '1',
          maxCount: '2',
          defaultCount: '1',
        },
      ],
      dra: { resourceClaimTemplateName: 'single-gpu' },
    });

    expect(
      isHardwareProfileConfigValid({
        selectedProfile: draProfile,
        useExistingSettings: false,
        resources: { requests: { cpu: '1' }, limits: {} },
      }),
    ).toBe(false);
  });
});
