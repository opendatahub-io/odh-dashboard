import { expectTrackingEvents } from '../../utils/analytics';

/** Checks on the events the model deployment wizard tracks. */
export class DeploymentWizardTracking {
  /**
   * Checks the one `Model Deployed` event that ended the session, from a submit or a cancel.
   * Call `captureTracking()` before the action that ends it. Editing a deployment fires
   * `Model Updated` instead.
   */
  expectModelDeployedEvent(properties: Record<string, unknown>): Cypress.Chainable {
    return expectTrackingEvents('Model Deployed', (events) => {
      expect(events).to.have.length(1);
      expect(events[0]).to.deep.include(properties);
    });
  }
}
