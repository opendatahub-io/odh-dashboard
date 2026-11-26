import * as React from 'react';
import { Route, Routes } from 'react-router-dom';
import NotFound from './components/NotFound';
import GuardrailsPage from './pages/GuardrailsPage/GuardrailsPage';
import GuardrailDetailPage from './pages/GuardrailsPage/GuardrailDetailPage';

// Shared route table, used by both the standalone App and the federated
// wrapper. Paths are relative to the ai-safety root — see
// ~/app/utilities/routes.ts.
const AppRoutes: React.FC = () => (
  <Routes>
    <Route path="/guardrails" element={<GuardrailsPage />} />
    <Route path="/guardrails/catalog/:name" element={<GuardrailDetailPage source="catalog" />} />
    <Route
      path="/guardrails/configurations/:name"
      element={<GuardrailDetailPage source="configurations" />}
    />
    <Route path="*" element={<NotFound />} />
  </Routes>
);

export default AppRoutes;
