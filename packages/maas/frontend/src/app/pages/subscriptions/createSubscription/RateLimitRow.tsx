import React from 'react';
import {
  Button,
  Dropdown,
  DropdownItem,
  DropdownList,
  Flex,
  FlexItem,
  FormHelperText,
  HelperText,
  HelperTextItem,
  MenuToggle,
  NumberInput,
  Stack,
  StackItem,
  ValidatedOptions,
} from '@patternfly/react-core';
import { MinusCircleIcon } from '@patternfly/react-icons';
import { RateLimit } from '~/app/types/subscriptions';
import { UNIT_OPTIONS } from '~/app/utilities/rateLimits';

export type RateLimitRowProps = {
  id: string;
  rateLimit: RateLimit;
  onChange: (rateLimit: RateLimit) => void;
  onRemove?: () => void;
  showRemove: boolean;
  validationHintId: string;
  countError?: string;
  timeError?: string;
};

const COUNT_STEP = 1000;

export const RateLimitRow: React.FC<RateLimitRowProps> = ({
  id,
  rateLimit,
  onChange,
  onRemove,
  showRemove,
  validationHintId,
  countError,
  timeError,
}) => {
  const [unitDropdownOpen, setUnitDropdownOpen] = React.useState(false);

  // Get the display label for the selected unit, falling back to the raw value
  const selectedUnitLabel =
    UNIT_OPTIONS.find((opt) => opt.value === rateLimit.unit)?.label ?? rateLimit.unit;
  const errorId = `${id}-helper-text`;

  return (
    <Stack hasGutter>
      <StackItem>
        <Flex gap={{ default: 'gapSm' }} alignItems={{ default: 'alignItemsCenter' }}>
          <FlexItem>
            <NumberInput
              validated={countError ? ValidatedOptions.error : ValidatedOptions.default}
              id={`${id}-count`}
              data-testid={`${id}-count`}
              inputAriaLabel="Token count"
              inputProps={{
                'aria-describedby': countError
                  ? `${validationHintId} ${errorId}`
                  : validationHintId,
              }}
              widthChars={7}
              value={Number.isNaN(rateLimit.count) ? '' : rateLimit.count}
              min={1}
              max={Number.MAX_SAFE_INTEGER}
              onMinus={() =>
                onChange({
                  ...rateLimit,
                  count: Math.max(1, (rateLimit.count || COUNT_STEP) - COUNT_STEP),
                })
              }
              onPlus={() =>
                onChange({
                  ...rateLimit,
                  count: Math.min(Number.MAX_SAFE_INTEGER, (rateLimit.count || 0) + COUNT_STEP),
                })
              }
              onChange={({ currentTarget }) =>
                onChange({ ...rateLimit, count: currentTarget.valueAsNumber })
              }
            />
          </FlexItem>
          <FlexItem>tokens per</FlexItem>
          <FlexItem>
            <NumberInput
              validated={timeError ? ValidatedOptions.error : ValidatedOptions.default}
              id={`${id}-time`}
              data-testid={`${id}-time`}
              inputAriaLabel="Time period"
              inputProps={{
                'aria-describedby': timeError ? `${validationHintId} ${errorId}` : validationHintId,
              }}
              value={Number.isNaN(rateLimit.time) ? '' : rateLimit.time}
              min={1}
              max={Number.MAX_SAFE_INTEGER}
              onMinus={() =>
                onChange({
                  ...rateLimit,
                  time: Math.max(1, (rateLimit.time || 1) - 1),
                })
              }
              onPlus={() =>
                onChange({
                  ...rateLimit,
                  time: Math.min(Number.MAX_SAFE_INTEGER, (rateLimit.time || 0) + 1),
                })
              }
              onChange={({ currentTarget }) =>
                onChange({ ...rateLimit, time: currentTarget.valueAsNumber })
              }
            />
          </FlexItem>
          <FlexItem>
            <Dropdown
              isOpen={unitDropdownOpen}
              onOpenChange={setUnitDropdownOpen}
              popperProps={{ appendTo: 'inline', preventOverflow: true }}
              shouldFocusToggleOnSelect
              toggle={(toggleRef) => (
                <MenuToggle
                  ref={toggleRef}
                  onClick={() => setUnitDropdownOpen(!unitDropdownOpen)}
                  isExpanded={unitDropdownOpen}
                  data-testid={`${id}-unit`}
                >
                  {selectedUnitLabel}
                </MenuToggle>
              )}
            >
              <DropdownList>
                {UNIT_OPTIONS.map((option) => (
                  <DropdownItem
                    key={option.value}
                    onClick={() => {
                      onChange({ ...rateLimit, unit: option.value });
                      setUnitDropdownOpen(false);
                    }}
                  >
                    {option.label}
                  </DropdownItem>
                ))}
              </DropdownList>
            </Dropdown>
          </FlexItem>
          {showRemove && (
            <FlexItem>
              <Button
                variant="plain"
                aria-label="Remove rate limit"
                onClick={onRemove}
                data-testid={`${id}-remove`}
              >
                <MinusCircleIcon />
              </Button>
            </FlexItem>
          )}
        </Flex>
      </StackItem>
      {countError || timeError ? (
        <StackItem>
          <FormHelperText data-testid={errorId}>
            <HelperText id={errorId} isLiveRegion>
              {countError && <HelperTextItem variant="error">{countError}</HelperTextItem>}
              {timeError && <HelperTextItem variant="error">{timeError}</HelperTextItem>}
            </HelperText>
          </FormHelperText>
        </StackItem>
      ) : null}
    </Stack>
  );
};
