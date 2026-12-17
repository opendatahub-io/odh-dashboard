import {
  parseModelCapabilities,
  MODEL_CAPABILITIES_ANNOTATION,
  getModelCapabilityLabelColor,
  resolveWellKnownModelCapability,
} from '../modelCapabilities';

describe('parseModelCapabilities', () => {
  it('should return undefined when annotations are undefined', () => {
    expect(parseModelCapabilities(undefined)).toBeUndefined();
  });

  it('should return undefined when the annotation is absent', () => {
    expect(parseModelCapabilities({ 'some-other-annotation': 'value' })).toBeUndefined();
  });

  it('should return undefined when the annotation is empty string', () => {
    expect(parseModelCapabilities({ [MODEL_CAPABILITIES_ANNOTATION]: '' })).toBeUndefined();
  });

  it('should return undefined when the annotation is malformed JSON', () => {
    expect(parseModelCapabilities({ [MODEL_CAPABILITIES_ANNOTATION]: 'not-json' })).toBeUndefined();
  });

  it('should return undefined when the annotation is not a string array', () => {
    expect(
      parseModelCapabilities({ [MODEL_CAPABILITIES_ANNOTATION]: JSON.stringify({ key: 'value' }) }),
    ).toBeUndefined();
  });

  it('should return undefined when the array contains non-string elements', () => {
    expect(
      parseModelCapabilities({ [MODEL_CAPABILITIES_ANNOTATION]: JSON.stringify([1, 2, 3]) }),
    ).toBeUndefined();
  });

  it('should parse a valid single-capability annotation', () => {
    expect(
      parseModelCapabilities({
        [MODEL_CAPABILITIES_ANNOTATION]: JSON.stringify(['vision']),
      }),
    ).toEqual(['vision']);
  });

  it('should parse a valid multi-capability annotation verbatim', () => {
    const capabilities = ['vision', 'audio-transcription', 'Vision', '  Custom capability  '];

    expect(
      parseModelCapabilities({
        [MODEL_CAPABILITIES_ANNOTATION]: JSON.stringify(capabilities),
      }),
    ).toEqual(capabilities);
  });

  it('should return an empty array for an empty JSON array', () => {
    expect(parseModelCapabilities({ [MODEL_CAPABILITIES_ANNOTATION]: JSON.stringify([]) })).toEqual(
      [],
    );
  });
});

describe('modelCapabilities', () => {
  describe('getModelCapabilityLabelColor', () => {
    it('should return well-known colors for canonical capabilities', () => {
      expect(getModelCapabilityLabelColor('vision')).toBe('blue');
      expect(getModelCapabilityLabelColor('audio-transcription')).toBe('orange');
    });

    it('should return grey for legacy and custom capabilities', () => {
      expect(getModelCapabilityLabelColor('Vision')).toBe('grey');
      expect(getModelCapabilityLabelColor('Transcription')).toBe('grey');
      expect(getModelCapabilityLabelColor('Custom capability')).toBe('grey');
    });
  });

  describe('resolveWellKnownModelCapability', () => {
    it('should resolve exact canonical capabilities', () => {
      expect(resolveWellKnownModelCapability('vision')).toBe('vision');
      expect(resolveWellKnownModelCapability('audio-transcription')).toBe('audio-transcription');
    });

    it('should return undefined for legacy and custom capabilities', () => {
      expect(resolveWellKnownModelCapability('Vision')).toBeUndefined();
      expect(resolveWellKnownModelCapability('Transcription')).toBeUndefined();
      expect(resolveWellKnownModelCapability('MyCustomCap')).toBeUndefined();
    });
  });
});
