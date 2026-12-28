import * as React from 'react';
import { FormGroup, TextInput } from '@patternfly/react-core';
import { isConnectionTypeDataField } from '@odh-dashboard/k8s-core';
import type { HostApiServices } from '@odh-dashboard/plugin-core/host-api';
import { trimInputOnBlur, trimInputOnPaste } from '@odh-dashboard/ui-core/utilities';

const UriConnectionFormFields: HostApiServices['ConnectionTypeFormFields'] = ({
  fields,
  isDisabled,
  onChange,
  connectionValues,
}) => {
  const fieldId = React.useId();
  const uriField = fields?.find(
    (field) => isConnectionTypeDataField(field) && field.envVar === 'URI',
  );

  if (!uriField || !isConnectionTypeDataField(uriField)) {
    return null;
  }

  const currentValue = connectionValues?.[uriField.envVar];
  const stringValue = typeof currentValue === 'string' ? currentValue : '';
  const handleChange = (value: string) => onChange?.(uriField, value);

  return (
    <FormGroup label={uriField.name} fieldId={fieldId} isRequired={uriField.required}>
      <TextInput
        autoComplete="off"
        id={fieldId}
        data-testid="rhaii-model-uri"
        value={stringValue}
        isDisabled={isDisabled}
        isRequired={uriField.required}
        onChange={(_event, value) => handleChange(value)}
        onBlur={trimInputOnBlur(stringValue, handleChange)}
        onPaste={trimInputOnPaste(handleChange)}
      />
    </FormGroup>
  );
};

export default UriConnectionFormFields;
