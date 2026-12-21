import { IdentifiedLabelledToValuedLabelled } from '~/app/types';
import type { EmbeddableConnectionWizardProps } from '~/types';
import type { CreateConnectionWizardProps } from '~/app/components/CreateConnectionWizard/CreateConnectionWizard';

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

describe('CreateConnectionWizardProps', () => {
  it('discriminates create and edit props', () => {
    const createProps: CreateConnectionWizardProps = {
      isOpen: true,
      namespace: 'test-project',
      onClose: (_outcome: 'created' | 'cancelled'): void => undefined,
    };
    // @ts-expect-error edit mode requires connectionId and onUpdate
    const invalidEditProps: CreateConnectionWizardProps = {
      mode: 'edit',
      isOpen: true,
      namespace: 'test-project',
      onClose: () => undefined,
    };

    expect(createProps).toBeDefined();
    expect(invalidEditProps).toBeDefined();
  });
});
