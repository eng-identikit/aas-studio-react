import { useApiWrapper } from '@/api/apiWrapper';

// Debug AAS servers. The browser never reaches aas-server-runner directly:
// every call goes through aas-studio-api (/v1/runner/*), which forwards to the
// runner control API on behalf of the logged-in user. A user can run several
// debug servers at once (one per model); each is reachable at its own URL.

export interface RunnerModelSummary {
  idShort: string | null;
  version: string | null;
  shells: number;
  submodels: number;
  conceptDescriptions?: number;
}

export interface RunnerServer {
  id: string;
  name: string;
  /** Path of the server on the debug gateway, e.g. "/d-1a2b3c4d5e". */
  path: string;
  /** Browser-reachable base URL of this debug server, computed by the API. */
  debugUrl: string;
  createdAt: string;
  deployedAt: string;
  lastAccessAt: string;
  uptimeSeconds: number;
  requests: number;
  deployments: number;
  model: RunnerModelSummary;
}

export interface RunnerLimits {
  maxServers: number;
  maxPerOwner: number;
  idleTtlMinutes: number;
  maxEnvironmentBytes: number;
  running: number;
  runningForOwner: number;
}

/** Runner server names allow letters, digits, space and . : @ / _ - (1-100). */
export function runnerServerName(raw: string | null | undefined): string {
  const cleaned = (raw || '').replace(/[^\w .:@/-]/g, '_').trim().slice(0, 100);
  return cleaned || 'default';
}

export const useAASRunner = () => {
  const api = useApiWrapper();
  const BASE = '/v1/runner';

  /** The caller's debug servers (statusCode 503 ⇒ runner unreachable). */
  const list = () => api.get<RunnerServer[]>(`${BASE}/servers`);

  /** Start a server, or redeploy the caller's server with this name (same id and URL). */
  const deploy = (name: string, environment: unknown) =>
    api.post<RunnerServer>(`${BASE}/servers`, { name, environment });

  /** Replace the content of a running server, keeping its URL. */
  const redeploy = (id: string, environment: unknown) =>
    api.put<RunnerServer>(`${BASE}/servers/${encodeURIComponent(id)}/environment`, { environment });

  const stop = (id: string) => api.delete<{ id: string }>(`${BASE}/servers/${encodeURIComponent(id)}`);

  /** Lifecycle events and access log of one server. */
  const logs = (id: string, tail = 200) =>
    api.get<{ lines: string[] }>(`${BASE}/servers/${encodeURIComponent(id)}/logs?tail=${tail}`);

  const limits = () => api.get<RunnerLimits>(`${BASE}/limits`);

  return { list, deploy, redeploy, stop, logs, limits };
};
