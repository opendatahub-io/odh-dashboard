import * as React from 'react';
import { render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import { ModelRef, ModelSubscriptionRef } from '~/app/types/subscriptions';
import ExpandedModelsPanel from '~/app/shared/ExpandedModelsPanel';

const MODEL_DESCRIPTION =
  'Granite 3 8B Instruct is a large language model that is used for advanced tasks.';

const mockModel = (overrides: Partial<ModelSubscriptionRef> = {}): ModelSubscriptionRef => ({
  name: 'granite-3-8b-instruct',
  namespace: 'maas-models',
  displayName: 'Granite 3 8B Instruct',
  description: MODEL_DESCRIPTION,
  tokenRateLimits: [{ limit: 1000, window: '1m' }],
  ...overrides,
});

describe('ExpandedModelsPanel', () => {
  it('should render names and token limits without the model description', () => {
    render(<ExpandedModelsPanel models={[mockModel()]} />);

    expect(screen.getByTestId('subscription-expanded-model-display-name')).toHaveTextContent(
      'Granite 3 8B Instruct',
    );
    expect(screen.getByTestId('subscription-expanded-model-resource-name')).toHaveTextContent(
      'granite-3-8b-instruct',
    );
    expect(screen.getByTestId('subscription-expanded-model-token-limits')).toHaveTextContent(
      '1,000 / 1 minute',
    );
    expect(screen.queryByText(MODEL_DESCRIPTION)).not.toBeInTheDocument();
  });

  it('shows a model description when requested by Model access', () => {
    render(<ExpandedModelsPanel models={[mockModel()]} showDescription />);

    expect(screen.getByText(MODEL_DESCRIPTION)).toBeInTheDocument();
  });

  it('should not render the resource name when the display name matches the model name', () => {
    render(<ExpandedModelsPanel models={[mockModel({ displayName: 'granite-3-8b-instruct' })]} />);

    expect(
      screen.queryByTestId('subscription-expanded-model-resource-name'),
    ).not.toBeInTheDocument();
  });

  it('should render unlimited token limits', () => {
    render(<ExpandedModelsPanel models={[mockModel({ unlimited: true })]} />);

    expect(screen.getByTestId('subscription-expanded-model-token-limits')).toHaveTextContent(
      'Unlimited',
    );
  });

  it('should not render token limits for model refs that have none', () => {
    const modelRef: ModelRef = {
      name: 'granite-3-8b-instruct',
      namespace: 'maas-models',
      description: MODEL_DESCRIPTION,
    };
    render(<ExpandedModelsPanel models={[modelRef]} testIdResource="auth-policy" />);

    expect(screen.getByTestId('auth-policy-expanded-model-display-name')).toHaveTextContent(
      'granite-3-8b-instruct',
    );
    expect(screen.queryByTestId('auth-policy-expanded-model-token-limits')).not.toBeInTheDocument();
    expect(screen.queryByText(MODEL_DESCRIPTION)).not.toBeInTheDocument();
  });

  it('should render an empty state when there are no models', () => {
    render(<ExpandedModelsPanel models={[]} />);

    expect(screen.getByTestId('empty-subscription-models-expanded-panel')).toHaveTextContent(
      'No models',
    );
  });

  it('should hide the token limits column when showTokenLimits is false', () => {
    render(<ExpandedModelsPanel models={[mockModel()]} showTokenLimits={false} />);

    expect(screen.queryByText('Token limits')).not.toBeInTheDocument();
    expect(
      screen.queryByTestId('subscription-expanded-model-token-limits'),
    ).not.toBeInTheDocument();
  });
});
