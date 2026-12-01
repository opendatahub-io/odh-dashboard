/** Wait for MaaS to expose the current run's subscription to the Portal session. */
export const verifyPortalSubscriptionVisible = (
  portalUrl: string,
  subscriptionName: string,
): void => {
  const poll = (deadline: number): void => {
    cy.request({
      url: `${portalUrl.replace(/\/$/, '')}/maas/api/v1/subscriptions`,
      log: false,
    }).then((response) => {
      const subscriptions = response.body?.data as
        | Array<{ subscription_id_header?: string }>
        | undefined;
      expect(subscriptions, 'Portal subscriptions response').to.be.an('array');
      const names = (subscriptions ?? []).map((item) => item.subscription_id_header);
      if (names.includes(subscriptionName)) {
        return;
      }
      if (Date.now() >= deadline) {
        throw new Error(
          `Subscription ${subscriptionName} was not visible to the Portal user; returned: ${
            names.join(', ') || '(none)'
          }`,
        );
      }
      // Bounded polling for the MaaS subscription API to pick up the new resource.
      // eslint-disable-next-line cypress/no-unnecessary-waiting
      cy.wait(3000, { log: false }).then(() => poll(deadline));
    });
  };

  cy.then(() => {
    poll(Date.now() + 120000);
  });
};
