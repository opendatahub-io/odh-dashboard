import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import { TrackingProvider } from '~/__tests__/unit/testUtils/TrackingProvider';
import {
  MaaSEndpointFieldWizardField,
  maasFieldSchema,
  type MaaSFieldValue,
} from '~/odh/modelServingExtensions/modelDeploymentWizard/MaaSEndpointCheckbox';

jest.mock('~/odh/modelServingExtensions/modelDeploymentWizard/useMaaSAudiencePermission', () => ({
  useMaaSAudiencePermission: () => ({ allowed: true, loaded: true }),
}));

describe('MaaSEndpointCheckbox', () => {
  describe('maasFieldSchema validation', () => {
    it('should validate when checkbox is unchecked', () => {
      const value: MaaSFieldValue = { isChecked: false };
      const result = maasFieldSchema.safeParse(value);
      expect(result.success).toBe(true);
    });

    it('should validate when checkbox is checked', () => {
      const value: MaaSFieldValue = { isChecked: true };
      const result = maasFieldSchema.safeParse(value);
      expect(result.success).toBe(true);
    });

    it('should reject non-boolean isChecked values', () => {
      const value = { isChecked: 'true' };
      const result = maasFieldSchema.safeParse(value);
      expect(result.success).toBe(false);
    });

    it('should reject missing isChecked', () => {
      const value = {};
      const result = maasFieldSchema.safeParse(value);
      expect(result.success).toBe(false);
    });
  });

  it('renders in the Users section', () => {
    expect(MaaSEndpointFieldWizardField.parentId).toBe('model-users');
  });

  it.each([
    ['deployment_wizard', undefined],
    ['user_access_editor', { name: 'model', namespace: 'project' }],
  ])('should set and track audience selections from %s', (source, accessEditorDeployment) => {
    const onChange = jest.fn();
    const trackEvent = jest.fn();
    const MaaSField = MaaSEndpointFieldWizardField.component;
    const fieldId = 'maas/save-as-maas-checkbox';
    const renderField = (isChecked: boolean) => (
      <TrackingProvider trackEvent={trackEvent}>
        <MaaSField
          id={fieldId}
          value={{ isChecked }}
          dependencies={{ addedAsMaas: isChecked, accessEditorDeployment }}
          onChange={onChange}
        />
      </TrackingProvider>
    );

    const { rerender } = render(renderField(false));

    const projectMembers = screen.getByTestId('project-members-radio');
    const subscribedUsers = screen.getByTestId(fieldId);

    expect(projectMembers).toBeChecked();
    expect(projectMembers).toHaveAccessibleName('Project members');
    expect(subscribedUsers).not.toBeChecked();
    expect(subscribedUsers).toHaveAccessibleName('Subscribed users');
    expect(subscribedUsers).toHaveAccessibleDescription(
      'Available as a service (MaaS) to users with an admin-assigned subscription and authorization policy.',
    );
    fireEvent.click(projectMembers);
    expect(trackEvent).not.toHaveBeenCalled();

    fireEvent.click(subscribedUsers);
    expect(onChange).toHaveBeenLastCalledWith({ isChecked: true });
    expect(trackEvent).toHaveBeenCalledTimes(1);
    expect(trackEvent).toHaveBeenLastCalledWith('Model Access Audience Selected', {
      audience: 'subscribed-users',
      source,
    });

    rerender(renderField(true));
    expect(subscribedUsers).toBeChecked();
    expect(projectMembers).not.toBeChecked();

    fireEvent.click(projectMembers);
    expect(onChange).toHaveBeenLastCalledWith({ isChecked: false });
    expect(trackEvent).toHaveBeenCalledTimes(2);
    expect(trackEvent).toHaveBeenLastCalledWith('Model Access Audience Selected', {
      audience: 'project-members',
      source,
    });
  });

  it('locks the MaaS gateway and provides its routing guidance for subscribed users', () => {
    const overrides = MaaSEndpointFieldWizardField.reducerFunctions.getFieldOverrides?.(
      {
        isChecked: true,
      },
      {},
    );
    const gateway = overrides?.['llmd-serving/gateway'];

    expect(gateway).toMatchObject({
      isDisabled: true,
      selections: [{ name: 'maas-default-gateway', namespace: 'openshift-ingress' }],
      hiddenOptions: undefined,
    });
    expect(gateway?.labelHelpPopover?.title).toBeUndefined();

    render(<>{gateway?.labelHelpPopover?.content}</>);
    expect(
      screen.getByText('Select the gateway through which users can access model deployments.'),
    ).toBeTruthy();
    expect(screen.getByText('maas-default-gateway | openshift-ingress')).toBeTruthy();
  });
});
