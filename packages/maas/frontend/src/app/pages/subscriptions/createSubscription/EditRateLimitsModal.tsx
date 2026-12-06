import React from 'react';
import {
  Button,
  HelperText,
  HelperTextItem,
  Modal,
  ModalBody,
  ModalFooter,
  ModalHeader,
  Radio,
  Stack,
  StackItem,
} from '@patternfly/react-core';
import { PlusCircleIcon } from '@patternfly/react-icons';
import { RateLimit, TokenRateLimit } from '~/app/types/subscriptions';
import {
  DEFAULT_RATE_LIMIT,
  rateLimitsSchema,
  getCountDigitError,
  getTimeDigitError,
  parseWindow,
  toRateLimit,
  toTokenRateLimit,
} from '~/app/utilities/rateLimits';
import { RateLimitRow } from './RateLimitRow';

type EditRateLimitsModalProps = {
  modelName: string;
  unlimited: boolean;
  rateLimits: TokenRateLimit[];
  onSave: (rateLimits: TokenRateLimit[], unlimited: boolean) => void;
  onClose: () => void;
};

type DraftRateLimit = {
  rateLimit: RateLimit;
  originalWindow?: string;
};

const isPositiveWholeNumber = (value: number): boolean => Number.isInteger(value) && value > 0;

const EditRateLimitsModal: React.FC<EditRateLimitsModalProps> = ({
  modelName,
  unlimited,
  rateLimits,
  onSave,
  onClose,
}) => {
  const [isUnlimited, setIsUnlimited] = React.useState(unlimited);
  const [draftLimits, setDraftLimits] = React.useState<DraftRateLimit[]>(() =>
    rateLimits.length > 0
      ? rateLimits.map((limit) => ({
          rateLimit: toRateLimit(limit),
          originalWindow: limit.window,
        }))
      : [{ rateLimit: DEFAULT_RATE_LIMIT }],
  );
  const validationHintId = React.useId();
  const localLimits = draftLimits.map(({ rateLimit }) => rateLimit);
  const hasInvalidWholeNumbers = localLimits.some(
    ({ count, time }) => !isPositiveWholeNumber(count) || !isPositiveWholeNumber(time),
  );
  const canSave = isUnlimited || rateLimitsSchema.safeParse(localLimits).success;

  const handleRowChange = (index: number, updated: RateLimit) => {
    setDraftLimits((prev) =>
      prev.map((item, i) => (i === index ? { ...item, rateLimit: updated } : item)),
    );
  };

  const handleRemove = (index: number) => {
    setDraftLimits((prev) => prev.filter((_, i) => i !== index));
  };

  const handleAdd = () => {
    setDraftLimits((prev) => [...prev, { rateLimit: DEFAULT_RATE_LIMIT }]);
  };

  const handleSave = () => {
    if (isUnlimited) {
      onSave([], true);
      return;
    }
    if (!canSave) {
      return;
    }
    const savedLimits = draftLimits.map(({ rateLimit, originalWindow }) => {
      if (originalWindow !== undefined) {
        const { time, unit } = parseWindow(originalWindow);
        if (rateLimit.time === time && rateLimit.unit === unit) {
          return { limit: rateLimit.count, window: originalWindow };
        }
      }
      return toTokenRateLimit(rateLimit);
    });
    onSave(savedLimits, false);
  };

  const title = 'Edit subscription token limits';
  const description = (
    <>
      Choose whether to limit token consumption for <strong>{modelName}</strong> in this
      subscription.
    </>
  );

  return (
    <Modal isOpen onClose={onClose} variant="medium" aria-label={title}>
      <ModalHeader title={title} description={description} />
      <ModalBody>
        <Stack hasGutter>
          <StackItem>
            <Stack role="radiogroup" aria-label="Token limit" hasGutter>
              <StackItem>
                <Radio
                  id="unlimited-rate-limits"
                  name="token-rate-limit-mode"
                  label="Unlimited"
                  description="No token rate limit for this model in this subscription."
                  isChecked={isUnlimited}
                  onChange={() => setIsUnlimited(true)}
                  data-testid="unlimited-rate-limits"
                />
              </StackItem>
              <StackItem>
                <Radio
                  id="custom-rate-limits"
                  name="token-rate-limit-mode"
                  label="Custom limit"
                  isChecked={!isUnlimited}
                  onChange={() => setIsUnlimited(false)}
                  data-testid="custom-rate-limits"
                />
              </StackItem>
            </Stack>
          </StackItem>
          {isUnlimited ? null : (
            <StackItem>
              <HelperText id={validationHintId} isLiveRegion>
                {hasInvalidWholeNumbers ? (
                  <HelperTextItem variant="error">
                    Enter whole numbers greater than 0 for tokens and time periods.
                  </HelperTextItem>
                ) : null}
              </HelperText>
              <Stack hasGutter>
                {localLimits.map((limit, index) => (
                  <StackItem key={index}>
                    <RateLimitRow
                      id={`edit-token-limit-${index}`}
                      rateLimit={limit}
                      onChange={(updated) => handleRowChange(index, updated)}
                      onRemove={() => handleRemove(index)}
                      showRemove={localLimits.length > 1}
                      validationHintId={validationHintId}
                      countError={getCountDigitError(limit)}
                      timeError={getTimeDigitError(limit)}
                    />
                  </StackItem>
                ))}
                <StackItem>
                  <Button
                    variant="link"
                    icon={<PlusCircleIcon />}
                    onClick={handleAdd}
                    data-testid="add-token-rate-limit"
                  >
                    Add token rate limit
                  </Button>
                </StackItem>
              </Stack>
            </StackItem>
          )}
        </Stack>
      </ModalBody>
      <ModalFooter>
        <Button
          variant="primary"
          onClick={handleSave}
          isDisabled={!canSave}
          data-testid="save-rate-limits"
        >
          Save
        </Button>
        <Button variant="link" onClick={onClose}>
          Cancel
        </Button>
      </ModalFooter>
    </Modal>
  );
};

export default EditRateLimitsModal;
