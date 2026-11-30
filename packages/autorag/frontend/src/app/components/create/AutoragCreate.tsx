import {
  FormGroup,
  FormHelperText,
  HelperText,
  HelperTextItem,
  TextArea,
  TextInput,
} from '@patternfly/react-core';
import React from 'react';
import { Controller, useFormContext } from 'react-hook-form';
import type { SecretSelection } from '@odh-dashboard/autox-core/ui/components/feature';
import { ConfigureSchema } from '~/app/schemas/configure.schema';

type AutoragCreateProps = {
  /**
   * Retained for the reconfigure/page composition contract. MaaS access is
   * intentionally selected in the model-access tear sheet, not this step.
   */
  initialMaaSSecret?: SecretSelection;
};

const AutoragCreate: React.FC<AutoragCreateProps> = () => {
  const form = useFormContext<ConfigureSchema>();

  // Use a div instead of PF's <Form> to avoid nested <form> elements, since
  // AutoragConfigurePage already renders <Stack component="form">.
  return (
    <div className="pf-v6-c-form pf-m-limit-width">
      <Controller
        control={form.control}
        name="display_name"
        render={({ field, fieldState }) => (
          <FormGroup fieldId={field.name} label="Name" isRequired>
            <TextInput
              {...field}
              id={field.name}
              data-testid="autorag-name-input"
              type="text"
              isRequired
              validated={fieldState.invalid ? 'error' : undefined}
            />
            {fieldState.error ? (
              <FormHelperText>
                <HelperText>
                  <HelperTextItem variant="error">{fieldState.error.message}</HelperTextItem>
                </HelperText>
              </FormHelperText>
            ) : null}
          </FormGroup>
        )}
      />
      <Controller
        control={form.control}
        name="description"
        render={({ field, fieldState }) => (
          <FormGroup fieldId={field.name} label="Description">
            <TextArea
              {...field}
              id={field.name}
              data-testid="autorag-description-input"
              validated={fieldState.invalid ? 'error' : undefined}
            />
            {fieldState.error ? (
              <FormHelperText>
                <HelperText>
                  <HelperTextItem variant="error">{fieldState.error.message}</HelperTextItem>
                </HelperText>
              </FormHelperText>
            ) : null}
          </FormGroup>
        )}
      />
    </div>
  );
};

export default AutoragCreate;
