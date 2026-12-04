import * as React from 'react';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import '@testing-library/jest-dom';
import EditRateLimitsModal from '~/app/pages/subscriptions/createSubscription/EditRateLimitsModal';
import { TokenRateLimit } from '~/app/types/subscriptions';

const renderModal = (unlimited: boolean, rateLimits: TokenRateLimit[] = []) => {
  const user = userEvent.setup();
  const onSave = jest.fn();
  const onClose = jest.fn();
  render(
    <EditRateLimitsModal
      modelName="Test model"
      unlimited={unlimited}
      rateLimits={rateLimits}
      onSave={onSave}
      onClose={onClose}
    />,
  );
  return { user, onSave, onClose };
};

const getRateInput = (index: number, field: 'count' | 'time') =>
  within(screen.getByTestId(`edit-token-limit-${index}-${field}`)).getByRole('spinbutton');

const wholeNumberHint = 'Enter whole numbers greater than 0 for tokens and time periods.';

describe('EditRateLimitsModal', () => {
  it('should allow entering a custom rate for an unlimited model', async () => {
    const { user, onSave } = renderModal(true);
    const unlimited = screen.getByRole('radio', { name: 'Unlimited' });
    const save = screen.getByTestId('save-rate-limits');
    expect(unlimited).toBeChecked();
    expect(unlimited).toHaveAccessibleDescription(
      'No token rate limit for this model in this subscription.',
    );
    expect(screen.queryByTestId('edit-token-limit-0-count')).not.toBeInTheDocument();
    expect(save).toBeEnabled();

    await user.click(screen.getByRole('radio', { name: 'Custom limit' }));
    const count = getRateInput(0, 'count');
    expect(count).toHaveValue(0);
    expect(getRateInput(0, 'time')).toHaveValue(1);
    const unit = screen.getByTestId('edit-token-limit-0-unit');
    expect(unit).toHaveTextContent('minute');
    await user.click(unit);
    const dialog = screen.getByRole('dialog', { name: 'Edit subscription token limits' });
    await user.click(within(dialog).getByRole('menuitem', { name: 'minute' }));
    expect(screen.getByText(wholeNumberHint)).toBeVisible();
    expect(save).toBeDisabled();

    await user.clear(count);
    await user.type(count, '2.5');
    expect(count).toHaveValue(2.5);
    expect(save).toBeDisabled();

    await user.clear(count);
    await user.type(count, '2000');
    expect(screen.queryByText(wholeNumberHint)).not.toBeInTheDocument();
    expect(save).toBeEnabled();
    await user.click(save);

    expect(onSave).toHaveBeenCalledWith([{ limit: 2000, window: '1m' }], false);
  });

  it('should allow saving unlimited after a custom rate fails validation', async () => {
    const { user, onSave } = renderModal(false, [{ limit: 1000, window: '24h' }]);
    expect(screen.getByTestId('custom-rate-limits')).toBeChecked();

    const save = screen.getByTestId('save-rate-limits');
    const time = getRateInput(0, 'time');
    await user.clear(time);
    await user.type(time, '0');
    expect(screen.getByText(wholeNumberHint)).toBeVisible();
    expect(save).toBeDisabled();

    await user.click(screen.getByTestId('unlimited-rate-limits'));
    expect(screen.queryByText(wholeNumberHint)).not.toBeInTheDocument();
    expect(save).toBeEnabled();
    await user.click(save);

    expect(onSave).toHaveBeenCalledWith([], true);
  });

  it('should preserve an original window when its row moves and another window changes', async () => {
    const { user, onSave } = renderModal(false, [
      { limit: 1000, window: '2 hours' },
      { limit: 2000, window: '24 hours' },
      { limit: 3000, window: '30 minutes' },
    ]);

    await user.click(screen.getByTestId('edit-token-limit-0-remove'));
    const time = getRateInput(1, 'time');
    await user.clear(time);
    await user.type(time, '45');
    await user.click(screen.getByTestId('save-rate-limits'));

    expect(onSave).toHaveBeenCalledWith(
      [
        { limit: 2000, window: '24 hours' },
        { limit: 3000, window: '45m' },
      ],
      false,
    );
  });

  it('should discard a mode change on Cancel', async () => {
    const { user, onSave, onClose } = renderModal(false, [{ limit: 1000, window: '24h' }]);

    await user.click(screen.getByTestId('unlimited-rate-limits'));
    await user.click(screen.getByRole('button', { name: 'Cancel' }));

    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onSave).not.toHaveBeenCalled();
  });
});
