import { expectTrackingEvents } from '../../utils/analytics';

export class DeploymentWizardTracking {
  /** Call `captureTracking()` first. Editing a deployment fires `Model Updated` instead. */
  expectModelDeployedEvent(properties: Record<string, unknown>): Cypress.Chainable {
    return expectTrackingEvents('Model Deployed', (events) => {
      expect(events).to.have.length(1);
      expect(events[0]).to.deep.include(properties);
    });
  }
}
