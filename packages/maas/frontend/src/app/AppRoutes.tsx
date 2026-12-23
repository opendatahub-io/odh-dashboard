import * as React from 'react';
import { Navigate, Route, Routes, useLocation } from 'react-router-dom';
import NotFound from '@odh-dashboard/ui-core/components/NotFound';
import ViewSubscriptionPage from '~/app/pages/subscriptions/ViewSubscriptionPage';
import EditSubscriptionPage from '~/app/pages/subscriptions/EditSubscriptionPage';
import CreateSubscriptionPage from '~/app/pages/subscriptions/CreateSubscriptionPage';
import ApiKeysAndSubscriptionsPage from '~/app/pages/keys-and-subs/ApiKeysAndSubscriptionsPage';
import { URL_PREFIX } from '~/app/utilities/const';
import CreateAuthPolicyPage from '~/app/pages/auth-policies/CreateAuthPolicyPage';
import EditAuthPolicyPage from '~/app/pages/auth-policies/EditAuthPolicyPage';
import ViewAuthPoliciesPage from '~/app/pages/auth-policies/ViewAuthPoliciesPage';
import ViewMySubscriptionPage from './pages/keys-and-subs/mySubscriptions/ViewMySubscriptionPage';
import { MaaSGovernanceProvider } from './context/MaaSGovernanceContext';
import MaaSGovernancePage from './pages/maas-governance/MaaSGovernancePage';
import { KeysAndSubsProvider } from './context/KeysAndSubsContext';
import { MaaSTenantProvider } from './context/MaaSTenantContext';

const AppRoutes: React.FC = () => {
  const { pathname } = useLocation();
  const isKeysAndSubs = pathname.startsWith(`${URL_PREFIX}/keys-and-subs`);
  const isMaaSGovernance = pathname.startsWith(`${URL_PREFIX}/maas-governance`);

  if (isMaaSGovernance) {
    return (
      <MaaSGovernanceProvider>
        <Routes>
          <Route path="/" element={<MaaSGovernancePage />} />
          <Route path="/:tab" element={<MaaSGovernancePage />} />
          <Route path="/subscriptions/create" element={<CreateSubscriptionPage />} />
          <Route path="/subscriptions/view/:subscriptionName" element={<ViewSubscriptionPage />} />
          <Route path="/subscriptions/edit/:subscriptionName" element={<EditSubscriptionPage />} />
          <Route path="/auth-policies/create" element={<CreateAuthPolicyPage />} />
          <Route path="/auth-policies/view/:authPolicyName" element={<ViewAuthPoliciesPage />} />
          <Route path="/auth-policies/edit/:authPolicyName" element={<EditAuthPolicyPage />} />
          <Route path="*" element={<NotFound />} />
        </Routes>
      </MaaSGovernanceProvider>
    );
  }
  if (isKeysAndSubs) {
    return (
      <MaaSTenantProvider>
        <KeysAndSubsProvider>
          <Routes>
            <Route path="/" element={<ApiKeysAndSubscriptionsPage />} />
            <Route path="/:tab" element={<ApiKeysAndSubscriptionsPage />} />
            <Route path="/subscriptions/:subscriptionName" element={<ViewMySubscriptionPage />} />
            <Route path="*" element={<Navigate to={`${URL_PREFIX}/keys-and-subs`} replace />} />
          </Routes>
        </KeysAndSubsProvider>
      </MaaSTenantProvider>
    );
  }

  return (
    <MaaSTenantProvider>
      <KeysAndSubsProvider>
        <Routes>
          <Route path="/" element={<ApiKeysAndSubscriptionsPage />} />
          <Route path="*" element={<Navigate to={`${URL_PREFIX}/tokens`} replace />} />
        </Routes>
      </KeysAndSubsProvider>
    </MaaSTenantProvider>
  );
};

export default AppRoutes;
