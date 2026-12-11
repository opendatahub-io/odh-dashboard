/** Wait for MaaS to expose the current run's subscription to the Portal session. */
export const verifyPortalSubscriptionVisible = (
  portalUrl: string,
  subscriptionName: string,
): void => {
  const retry = (deadline: number, lastResult: string): Cypress.Chainable<void> => {
    const waitMs = Math.min(3000, deadline - Date.now());
    if (waitMs <= 0) {
      throw new Error(
        `Subscription ${subscriptionName} was not visible to the Portal user within 120 seconds; last response: ${lastResult}`,
      );
    }
    // eslint-disable-next-line cypress/no-unnecessary-waiting -- bounded polling for MaaS subscription propagation
    return cy.wait(waitMs, { log: false }).then(() => poll(deadline));
  };

  const poll = (deadline: number): Cypress.Chainable<void> => {
    return cy
      .request({
        url: `${portalUrl.replace(/\/$/, '')}/maas/api/v1/subscriptions`,
        failOnStatusCode: false,
        log: false,
      })
      .then((response) => {
        if (response.status >= 500) {
          return retry(deadline, `HTTP ${response.status}`);
        }
        if (response.status !== 200) {
          throw new Error(
            `Portal subscriptions request failed with HTTP ${response.status} while waiting for ${subscriptionName}`,
          );
        }

        const subscriptions = response.body?.data as
          | Array<{ subscription_id_header?: string }>
          | undefined;
        expect(subscriptions, 'Portal subscriptions response').to.be.an('array');
        const names = (subscriptions ?? []).map((item) => item.subscription_id_header);
        if (names.includes(subscriptionName)) {
          return cy.wrap(undefined as void, { log: false });
        }
        return retry(deadline, `HTTP 200; returned: ${names.join(', ') || '(none)'}`);
      });
  };

  cy.then(() => poll(Date.now() + 120000));
};
