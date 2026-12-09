import { IdentifiedLabelledToValuedLabelled } from '~/app/types';
import type { EmbeddableConnectionWizardProps } from '~/types';

describe('IdentifiedLabelledToValuedLabelled', () => {
  it('should key the converted option by id and preserve its label', () => {
    expect(
      IdentifiedLabelledToValuedLabelled({ id: 'full_integration', label: 'Full integration' }),
    ).toEqual({
      full_integration: {
        value: 'full_integration',
        label: 'Full integration',
      },
    });
  });
});

describe('EmbeddableConnectionWizardProps', () => {
  it('accepts a host onClose handler typed for created/cancelled outcomes', () => {
    const onClose = (_outcome: 'created' | 'cancelled'): void => undefined;
    const props: Pick<EmbeddableConnectionWizardProps, 'onClose'> = { onClose };

    expect(props.onClose).toBe(onClose);
  });
});
