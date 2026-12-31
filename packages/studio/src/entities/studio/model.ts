import type {
  BootstrapTimingDiagnostics,
  FilterState,
  PlatformSnapshot,
  StudioConnectionState,
  StudioLiveDiagnostic,
  StudioNormalizedRouteDescriptor,
  StudioParsedInspectionSnapshot,
  StudioParsedLiveEvent,
  StudioParsedLiveSnapshot,
  StudioParsedPayload,
  StudioRequestTrace,
} from '../../contracts.js';
import { applyFilters } from '../../contracts.js';

const MAX_RECENT_REQUESTS = 80;
const MAX_RETIRED_EVICTIONS = 80;

/**
 * Defines Studio Mode values used by the Studio devtool.
 */
export type StudioMode = 'live' | 'static';

/**
 * Describes Static Report State data used by the Studio devtool.
 */
export interface StaticReportState {
  filteredSnapshot?: StudioParsedInspectionSnapshot;
  payload?: StudioParsedPayload;
  rawJson?: string;
  selectedComponentId?: string;
}

interface StudioRequestRetention {
  evictedInFlight: ReadonlySet<string>;
  retiredEvictions: ReadonlySet<string>;
  snapshotRequestCount: number;
}

interface StudioRequestWindow {
  requests: StudioRequestTrace[];
  retention: StudioRequestRetention;
}

/**
 * Describes Studio Dashboard State data used by the Studio devtool.
 */
export interface StudioDashboardState {
  appId?: string;
  connection: StudioConnectionState;
  epoch?: string;
  events: StudioParsedLiveEvent[];
  filter: FilterState;
  liveSnapshot?: StudioParsedLiveSnapshot;
  message?: string;
  mode: StudioMode;
  requestRetention: StudioRequestRetention;
  selectedGraphNodeId?: string;
  selectedRequestId?: string;
  selectedRouteId?: string;
  staticReport: StaticReportState;
}

type StudioDisplayRouteDescriptor = StudioNormalizedRouteDescriptor;

/**
 * Provides initial Studio State defaults for the Studio devtool.
 */
export const initialStudioState: StudioDashboardState = {
  connection: {
    message: 'Studio is waiting for a live sidecar or a static diagnostics file.',
    status: 'static',
  },
  events: [],
  filter: {
    query: '',
    readinessStatuses: [],
    severities: [],
  },
  mode: 'static',
  requestRetention: { evictedInFlight: new Set(), retiredEvictions: new Set(), snapshotRequestCount: 0 },
  staticReport: {},
};

/**
 * Provides select Static Snapshot behavior for the Studio devtool.
 *
 * @param state state value used by select Static Snapshot.
 * @returns The select Static Snapshot result.
 */
export function selectStaticSnapshot(state: StudioDashboardState): StudioParsedInspectionSnapshot | undefined {
  return state.staticReport.filteredSnapshot;
}

/**
 * Provides select Original Static Snapshot behavior for the Studio devtool.
 *
 * @param state state value used by select Original Static Snapshot.
 * @returns The unfiltered static snapshot, when one has been loaded.
 */
export function selectOriginalStaticSnapshot(state: StudioDashboardState): StudioParsedInspectionSnapshot | undefined {
  return state.staticReport.payload?.snapshot;
}

/**
 * Provides select Static Timing behavior for the Studio devtool.
 *
 * @param state state value used by select Static Timing.
 * @returns The select Static Timing result.
 */
export function selectStaticTiming(state: StudioDashboardState): BootstrapTimingDiagnostics | undefined {
  return state.staticReport.payload?.timing;
}

/**
 * Provides select Live Timing behavior for the Studio devtool.
 *
 * @param state state value used by select Live Timing.
 * @returns The select Live Timing result.
 */
export function selectLiveTiming(state: StudioDashboardState): BootstrapTimingDiagnostics | undefined {
  return state.liveSnapshot?.timing;
}

/**
 * Provides select Live Requests behavior for the Studio devtool.
 *
 * @param state state value used by select Live Requests.
 * @returns The select Live Requests result.
 */
export function selectLiveRequests(state: StudioDashboardState): StudioRequestTrace[] {
  return state.liveSnapshot?.requests ?? [];
}

/**
 * Provides select Live Diagnostics behavior for the Studio devtool.
 *
 * @param state state value used by select Live Diagnostics.
 * @returns The select Live Diagnostics result.
 */
export function selectLiveDiagnostics(state: StudioDashboardState): StudioLiveDiagnostic[] {
  return state.liveSnapshot?.diagnostics ?? [];
}

/**
 * Provides select Live Routes behavior for the Studio devtool.
 *
 * @param state state value used by select Live Routes.
 * @returns The select Live Routes result.
 */
export function selectLiveRoutes(state: StudioDashboardState): StudioNormalizedRouteDescriptor[] {
  return state.liveSnapshot?.routes ?? [];
}

/**
 * Selects the route diagnostics for the active Studio mode.
 *
 * @param state Studio dashboard state containing live and static route sources.
 * @returns Live routes in live mode or compiled routes from the loaded static snapshot.
 */
export function selectRoutes(state: StudioDashboardState): StudioDisplayRouteDescriptor[] {
  return state.mode === 'live' ? selectLiveRoutes(state) : (state.staticReport.payload?.snapshot?.routes ?? []);
}

/**
 * Provides select Selected Static Component behavior for the Studio devtool.
 *
 * @param state state value used by select Selected Static Component.
 * @returns The select Selected Static Component result.
 */
export function selectSelectedStaticComponent(state: StudioDashboardState): PlatformSnapshot | undefined {
  const snapshot = selectStaticSnapshot(state);
  if (!snapshot || snapshot.components.length === 0) {
    return undefined;
  }

  const originalSnapshot = selectOriginalStaticSnapshot(state);
  const selected = state.staticReport.selectedComponentId
    ? (snapshot.components.find((component) => component.id === state.staticReport.selectedComponentId) ??
      originalSnapshot?.components.find((component) => component.id === state.staticReport.selectedComponentId))
    : undefined;
  return selected ?? snapshot.components[0];
}

/**
 * Provides select Selected Route behavior for the Studio devtool.
 *
 * @param state state value used by select Selected Route.
 * @returns The select Selected Route result.
 */
export function selectSelectedRoute(state: StudioDashboardState): StudioDisplayRouteDescriptor | undefined {
  const routes = selectRoutes(state);
  if (routes.length === 0) {
    return undefined;
  }

  return routes.find((route) => route.id === state.selectedRouteId) ?? routes[0];
}

/**
 * Provides select Selected Request behavior for the Studio devtool.
 *
 * @param state state value used by select Selected Request.
 * @returns The select Selected Request result.
 */
export function selectSelectedRequest(state: StudioDashboardState): StudioRequestTrace | undefined {
  const requests = selectLiveRequests(state);
  if (requests.length === 0) {
    return undefined;
  }

  return requests.find((request) => request.requestId === state.selectedRequestId) ?? requests[0];
}

/**
 * Provides filter Static Snapshot behavior for the Studio devtool.
 *
 * @param payload payload value used by filter Static Snapshot.
 * @param filter filter value used by filter Static Snapshot.
 * @returns The filter Static Snapshot result.
 */
export function filterStaticSnapshot(
  payload: StaticReportState['payload'],
  filter: FilterState,
): StudioParsedInspectionSnapshot | undefined {
  return payload?.snapshot ? applyFilters(payload.snapshot, filter) : undefined;
}

/**
 * Provides retain Recent Events behavior for the Studio devtool.
 *
 * @param events events value used by retain Recent Events.
 * @param maxEvents max Events value used by retain Recent Events.
 * @returns The retain Recent Events result.
 */
export function retainRecentEvents(events: StudioParsedLiveEvent[], maxEvents = 120): StudioParsedLiveEvent[] {
  return events.length > maxEvents ? events.slice(events.length - maxEvents) : events;
}

function requestIdentity(request: StudioRequestTrace): string {
  return JSON.stringify([request.requestId, request.startedAt]);
}

function isInFlight(status: StudioRequestTrace['status']): boolean {
  return status === 'started' || status === 'matched';
}

function rememberRetiredEviction(retiredEvictions: Set<string>, identity: string): void {
  retiredEvictions.delete(identity);
  retiredEvictions.add(identity);
  if (retiredEvictions.size > MAX_RETIRED_EVICTIONS) {
    const oldest = retiredEvictions.values().next();
    if (!oldest.done) {
      retiredEvictions.delete(oldest.value);
    }
  }
}

function retireEviction(retention: StudioRequestRetention, identity: string): StudioRequestRetention {
  const retiredEvictions = new Set(retention.retiredEvictions);
  rememberRetiredEviction(retiredEvictions, identity);
  const evictedInFlight = retention.evictedInFlight.has(identity) ? new Set(retention.evictedInFlight) : undefined;
  evictedInFlight?.delete(identity);
  return { ...retention, evictedInFlight: evictedInFlight ?? retention.evictedInFlight, retiredEvictions };
}

/**
 * Load the last 80 snapshot requests without changing their supplied order.
 *
 * @param snapshotRequests Request rows supplied by the new snapshot.
 * @param retention Evicted request identities already tracked in this session.
 * @returns The visible rows and updated retention. Visible pairs are removed from eviction tracking;
 * trimmed pairs are tracked until settled, or added to the bounded retired history if already settled.
 */
export function loadSnapshotRequests(
  snapshotRequests: StudioRequestTrace[],
  retention: StudioRequestRetention,
): StudioRequestWindow {
  const firstRetained = Math.max(0, snapshotRequests.length - MAX_RECENT_REQUESTS);
  const requests = snapshotRequests.slice(firstRetained);
  const visible = new Set(requests.map(requestIdentity));
  const evictedInFlight = new Set(retention.evictedInFlight);
  const retiredEvictions = new Set(retention.retiredEvictions);
  for (const identity of visible) {
    evictedInFlight.delete(identity);
    retiredEvictions.delete(identity);
  }
  for (let index = 0; index < firstRetained; index++) {
    const request = snapshotRequests[index];
    const identity = requestIdentity(request);
    if (visible.has(identity)) {
      continue;
    }
    if (isInFlight(request.status)) {
      if (!retiredEvictions.has(identity)) {
        evictedInFlight.add(identity);
      }
    } else {
      evictedInFlight.delete(identity);
      rememberRetiredEviction(retiredEvictions, identity);
    }
  }
  return { requests, retention: { evictedInFlight, retiredEvictions, snapshotRequestCount: requests.length } };
}

/**
 * Update a retained row in its current position or prepend a first observation.
 *
 * At the 80-row limit, remove the snapshot row with the earliest start time, or the earliest
 * observed live row when no snapshot rows remain. Keep evicted in-flight identities until
 * a terminal event or session reset, and at most 80 retired identities.
 *
 * @param requests Currently visible rows, with newest-observed live rows before the snapshot rows.
 * @param next Incoming trace, matched to a row by request ID and to eviction history by ID and start time.
 * @param retention The number of remaining snapshot rows and the recent eviction history for this session.
 * @returns The resulting request window. An event for a tracked eviction leaves the rows unchanged,
 * even if a different request with the same ID is now visible. A terminal event retires the identity.
 */
export function upsertRequest(
  requests: StudioRequestTrace[],
  next: StudioRequestTrace,
  retention: StudioRequestRetention,
): StudioRequestWindow {
  const { evictedInFlight, retiredEvictions, snapshotRequestCount } = retention;
  const index = requests.findIndex((request) => request.requestId === next.requestId);
  if (requests[index]?.startedAt !== next.startedAt) {
    const identity = requestIdentity(next);
    if (retiredEvictions.has(identity)) {
      return { requests, retention };
    }
    if (evictedInFlight.has(identity)) {
      return { requests, retention: isInFlight(next.status) ? retention : retireEviction(retention, identity) };
    }
  }
  if (index !== -1) {
    const updated = [...requests];
    updated[index] = { ...updated[index], ...next };
    return { requests: updated, retention };
  }
  const retained = [next, ...requests];
  if (retained.length <= MAX_RECENT_REQUESTS) {
    return { requests: retained, retention };
  }

  // Live rows are already newest first. Only the snapshot suffix needs a timestamp comparison.
  let oldestIndex = retained.length - 1;
  let oldestStartedAt = Infinity;
  for (let row = oldestIndex; row >= retained.length - snapshotRequestCount; row--) {
    const startedAt = Date.parse(retained[row].startedAt);
    if (startedAt < oldestStartedAt) {
      oldestIndex = row;
      oldestStartedAt = startedAt;
    }
  }
  const [evicted] = retained.splice(oldestIndex, 1);
  const identity = requestIdentity(evicted);
  const updatedRetention = isInFlight(evicted.status)
    ? { ...retention, evictedInFlight: new Set(evictedInFlight).add(identity) }
    : retireEviction(retention, identity);
  return {
    requests: retained,
    retention: {
      ...updatedRetention,
      snapshotRequestCount: Math.max(0, snapshotRequestCount - 1),
    },
  };
}
