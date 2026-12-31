import * as React from 'react';
import {
  FormGroup,
  FormHelperText,
  HelperText,
  HelperTextItem,
  TextArea,
  TextInput,
} from '@patternfly/react-core';
import { BRANDING_FIELD_LABELS } from './const';
import type { BrandingTextField } from './types';
import { getBrandingFieldId } from './utils';

type BrandingTextFormGroupProps = {
  field: BrandingTextField;
  value: string;
  onChange: (value: string) => void;
  helperText: string;
  /** What applies while the field is empty. */
  placeholder: string;
  error?: string;
  isDisabled: boolean;
  isMultiline?: boolean;
};

const BrandingTextFormGroup: React.FC<BrandingTextFormGroupProps> = ({
  field,
  value,
  onChange,
  helperText,
  placeholder,
  error,
  isDisabled,
  isMultiline,
}) => {
  const id = getBrandingFieldId(field);
  const helperId = `${id}-helper`;
  const errorId = `${id}-error`;
  const describedBy = `${errorId} ${helperId}`;
  const validated = error ? 'error' : 'default';

  return (
    <FormGroup label={BRANDING_FIELD_LABELS[field]} fieldId={id}>
      {isMultiline ? (
        <TextArea
          id={id}
          data-testid={id}
          value={value}
          onChange={(_e, newValue) => onChange(newValue)}
          placeholder={placeholder}
          isDisabled={isDisabled}
          validated={validated}
          resizeOrientation="vertical"
          rows={5}
          aria-describedby={describedBy}
        />
      ) : (
        <TextInput
          id={id}
          data-testid={id}
          value={value}
          onChange={(_e, newValue) => onChange(newValue)}
          placeholder={placeholder}
          isDisabled={isDisabled}
          validated={validated}
          aria-describedby={describedBy}
        />
      )}
      <FormHelperText>
        {/* Apart from the helper text: its character count changes with every key. */}
        <HelperText id={errorId} isLiveRegion>
          {error ? (
            <HelperTextItem
              variant="error"
              className="pf-v6-u-mb-xs"
              data-testid={`branding-error-${field}`}
            >
              {error}
            </HelperTextItem>
          ) : null}
        </HelperText>
        <HelperText id={helperId}>
          <HelperTextItem data-testid={`branding-helper-${field}`}>{helperText}</HelperTextItem>
        </HelperText>
      </FormHelperText>
    </FormGroup>
  );
};

export default BrandingTextFormGroup;
