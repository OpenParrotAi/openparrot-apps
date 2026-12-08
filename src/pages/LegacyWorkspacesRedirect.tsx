import { Navigate, useLocation } from 'react-router-dom';

export function LegacyWorkspacesRedirect() {
  const location = useLocation();
  if (location.pathname !== '/workspaces') return null;
  const params = new URLSearchParams(location.search);
  const target = params.has('workflowPlan') || params.has('workflowPath') ? '/workflows/results' : '/vault';
  return <Navigate replace to={{ pathname: target, search: location.search }} state={location.state} />;
}
