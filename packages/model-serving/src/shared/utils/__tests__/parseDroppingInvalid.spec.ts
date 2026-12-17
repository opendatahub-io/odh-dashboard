import { z } from 'zod';
import { parseDroppingInvalid } from '../parseDroppingInvalid';

const schema = z
  .object({
    name: z.string(),
    replicas: z.number().optional(),
    items: z.array(z.object({ name: z.string() }).passthrough()).optional(),
    labels: z.record(z.string()).optional(),
  })
  .passthrough();

describe('parseDroppingInvalid', () => {
  it('should return valid input with nothing dropped', () => {
    const input = { name: 'a', replicas: 1, extra: true };
    expect(parseDroppingInvalid(schema, input)).toStrictEqual({
      success: true,
      data: input,
      dropped: [],
      errors: [],
    });
  });

  it('should drop an invalid optional property, keeping the issue as written', () => {
    expect(parseDroppingInvalid(schema, { name: 'a', replicas: 'abc' })).toStrictEqual({
      success: true,
      data: { name: 'a' },
      dropped: ['replicas will be dropped: Expected number, received string'],
      errors: ['replicas: Expected number, received string'],
    });
  });

  it('should drop invalid list items, naming them by their index as written', () => {
    expect(
      parseDroppingInvalid(schema, { name: 'a', items: [null, { name: 'b' }, 1] }),
    ).toStrictEqual({
      success: true,
      data: { name: 'a', items: [{ name: 'b' }] },
      dropped: [
        'items[0] will be dropped: Expected object, received null',
        'items[2] will be dropped: Expected object, received number',
      ],
      errors: [
        'items[0]: Expected object, received null',
        'items[2]: Expected object, received number',
      ],
    });
  });

  it('should drop the parent of an invalid required property, giving that property as the reason', () => {
    expect(
      parseDroppingInvalid(schema, { name: 'a', items: [{ name: 1, other: true }] }),
    ).toStrictEqual({
      success: true,
      data: { name: 'a', items: [] },
      dropped: ['items[0] will be dropped: name: Expected string, received number'],
      errors: ['items[0].name: Expected string, received number'],
    });
  });

  it('should give the missing required property as the reason, not a sibling dropped before it', () => {
    // `size` comes first, so it's dropped before `id` is found missing
    const withRequired = z
      .object({
        name: z.string(),
        config: z.object({ size: z.number().optional(), id: z.string() }).optional(),
      })
      .passthrough();
    const input = { name: 'a', config: { size: 'big' } };
    expect(parseDroppingInvalid(withRequired, input)).toStrictEqual({
      success: true,
      data: { name: 'a' },
      dropped: ['config will be dropped: id: Required'],
      errors: ['config.size: Expected number, received string', 'config.id: Required'],
    });
  });

  it('should list every dropped key when one key reads as the start of another', () => {
    expect(
      parseDroppingInvalid(schema, {
        name: 'a',
        labels: { 'app.kubernetes.io/name': true, app: 1, kept: 'yes' },
      }),
    ).toStrictEqual({
      success: true,
      data: { name: 'a', labels: { kept: 'yes' } },
      dropped: [
        'labels.app.kubernetes.io/name will be dropped: Expected string, received boolean',
        'labels.app will be dropped: Expected string, received number',
      ],
      errors: [
        'labels.app.kubernetes.io/name: Expected string, received boolean',
        'labels.app: Expected string, received number',
      ],
    });
  });

  it('should fail with the original issues when a required top-level property is invalid', () => {
    expect(parseDroppingInvalid(schema, { name: 1, replicas: 'abc' })).toStrictEqual({
      success: false,
      errors: [
        'name: Expected string, received number',
        'replicas: Expected number, received string',
      ],
    });
  });

  it('should fail when what is left after dropping no longer passes', () => {
    const withMinimum = z
      .object({ name: z.string(), items: z.array(z.string()).min(1).optional() })
      .passthrough();
    expect(parseDroppingInvalid(withMinimum, { name: 'a', items: [1] })).toStrictEqual({
      success: false,
      errors: ['items[0]: Expected string, received number'],
    });
  });

  it('should fail instead of repeating an issue whose path has nothing to drop', () => {
    const withRefinement = z
      .object({ name: z.string(), config: z.object({}).passthrough().optional() })
      .passthrough()
      .refine(() => false, { path: ['config', 'missing', 'nested'], message: 'Never valid' });
    expect(parseDroppingInvalid(withRefinement, { name: 'a', config: {} })).toStrictEqual({
      success: false,
      errors: ['config.missing.nested: Never valid'],
    });
  });

  it('should fail when the input is not an object', () => {
    expect(parseDroppingInvalid(schema, 'not an object')).toStrictEqual({
      success: false,
      errors: ['Expected object, received string'],
    });
  });
});
