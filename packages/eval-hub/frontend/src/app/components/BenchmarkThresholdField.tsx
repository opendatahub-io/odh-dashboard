import * as React from 'react';
import {
  FormGroup,
  InputGroup,
  InputGroupItem,
  InputGroupText,
  Slider,
  TextInput,
  type SliderOnChangeEvent,
} from '@patternfly/react-core';
import FormGroupLabel from '~/app/components/FormGroupLabel';
import {
  getMetricUnit,
  isPercentageMetric,
  isWholeNumberThresholdMetric,
} from '~/app/utilities/evaluationUtils';
import './BenchmarkThresholdField.scss';

type BenchmarkThresholdFieldProps = {
  value: number;
  onChange: (value: number) => void;
  label?: string;
  description?: string;
  helpText?: string;
  fieldId?: string;
  metric?: string | null;
  allowNegative?: boolean;
  allowDecimals?: boolean;
  isDisabled?: boolean;
};

const BenchmarkThresholdField: React.FC<BenchmarkThresholdFieldProps> = ({
  value,
  onChange,
  label = 'Benchmark threshold',
  helpText,
  description = 'Set the minimum passing score for this evaluation. Results below this threshold will be marked as failing.',
  fieldId = 'benchmark-threshold',
  metric,
  allowNegative = false,
  allowDecimals = false,
  isDisabled = false,
}) => {
  const isPercentage = isPercentageMetric(metric);
  const isWholeNumber = !allowDecimals && isWholeNumberThresholdMetric(metric);
  const metricUnit = getMetricUnit(metric);
  const [sliderValue, setSliderValue] = React.useState(value);
  const [inputValue, setInputValue] = React.useState(value);
  const [rawInputValue, setRawInputValue] = React.useState(String(value));

  React.useEffect(() => {
    setSliderValue(value);
    setInputValue(value);
    setRawInputValue(String(value));
  }, [value]);

  const handleChange = React.useCallback(
    (
      _event: SliderOnChangeEvent,
      newSliderValue: number,
      newInputValue?: number,
      setThumbValue?: React.Dispatch<React.SetStateAction<number>>,
    ) => {
      let resolved: number;

      if (newInputValue === undefined) {
        resolved = Math.round(newSliderValue);
      } else if (newInputValue > 100) {
        resolved = 100;
        setThumbValue?.(100);
      } else if (newInputValue < 0) {
        resolved = 0;
        setThumbValue?.(0);
      } else {
        resolved = Math.round(newInputValue);
      }

      setSliderValue(resolved);
      setInputValue(resolved);
      onChange(resolved);
    },
    [onChange],
  );

  const handleRawInputBlur = React.useCallback(() => {
    const parsedValue = Number(rawInputValue);
    if (
      rawInputValue.trim() === '' ||
      !Number.isFinite(parsedValue) ||
      (!allowNegative && parsedValue < 0)
    ) {
      setRawInputValue(String(value));
      return;
    }

    const resolved = isWholeNumber ? Math.round(parsedValue) : parsedValue;
    setRawInputValue(String(resolved));
    if (resolved !== value) {
      onChange(resolved);
    }
  }, [allowNegative, isWholeNumber, onChange, rawInputValue, value]);

  const rawMetricInput = (
    <InputGroup className="pf-v6-u-w-50">
      <InputGroupItem isFill>
        <TextInput
          id={fieldId}
          data-testid={fieldId}
          type="number"
          min={allowNegative ? undefined : 0}
          step={isWholeNumber ? 1 : 'any'}
          value={rawInputValue}
          aria-label={label}
          isDisabled={isDisabled}
          onChange={(_event, newValue) => setRawInputValue(newValue)}
          onBlur={handleRawInputBlur}
        />
      </InputGroupItem>
      {metricUnit && <InputGroupText isPlain>{metricUnit}</InputGroupText>}
    </InputGroup>
  );

  return (
    <FormGroup
      className="evalhub-form-group--with-description"
      label={
        <FormGroupLabel
          label={label}
          description={description}
          helpPopover={
            helpText
              ? { ariaLabel: `More info for ${label.toLowerCase()}`, content: helpText }
              : undefined
          }
        />
      }
      fieldId={fieldId}
    >
      {/* Percentage metrics use a normalized 0-100 slider. Known rate and latency thresholds
          use whole-number inputs; other raw metrics retain their provider-defined decimal scale. */}
      {isPercentage ? (
        <Slider
          className="evalhub-benchmark-threshold-field__slider"
          data-testid={fieldId}
          min={0}
          max={100}
          value={sliderValue}
          inputValue={inputValue}
          onChange={handleChange}
          isDisabled={isDisabled}
          isInputVisible
          showBoundaries
          inputAriaLabel={label}
        />
      ) : (
        rawMetricInput
      )}
    </FormGroup>
  );
};

export default BenchmarkThresholdField;
