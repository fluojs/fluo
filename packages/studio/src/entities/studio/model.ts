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
// Match the sidecar's replay depth without depending on its implementation.
const IN_FLIGHT_REPLAY_WINDOW = 1_000;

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

interface InFlightEviction {
  requestId: string;
  sequence: number;
}

interface StudioRequestRetention {
  evictedInFlight: ReadonlyMap<string, InFlightEviction>;
  forgotInFlight: boolean;
  lastAppliedSequence?: number;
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
  requestRetention: {
    evictedInFlight: new Map(),
    forgotInFlight: false,
    retiredEvictions: new Set(),
    snapshotRequestCount: 0,
  },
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

// Only compare explicit, zoned instants. Date.parse alone accepts ambiguous strings,
// normalizes invalid calendar dates and truncates precision beyond milliseconds.
function startInstant(startedAt: string) {
  const match = /^(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d)(?:\.(\d+))?(Z|[+-]\d\d:\d\d)$/.exec(startedAt.toUpperCase());
  if (!match) {
    return undefined;
  }
  const [, local, fraction = '', zone] = match;
  const calendar = new Date(`${local}Z`);
  const time = Date.parse(local + zone);
  if (!Number.isFinite(time) || !Number.isFinite(calendar.getTime()) || calendar.toISOString().slice(0, 19) !== local) {
    return undefined;
  }
  let precision = fraction.length;
  while (precision > 0 && fraction[precision - 1] === '0') {
    precision--;
  }
  return { time, fraction: fraction.slice(0, precision) };
}

// Runtime captures these fields once. Route, handler and outcome can change
// during a request, and a caller-supplied ID can recur within one millisecond.
function requestIdentity({ requestId, startedAt, method, path, url }: StudioRequestTrace): string {
  return JSON.stringify([requestId, startInstant(startedAt) ?? startedAt, method, path, url]);
}

function predatesWindow(next: StudioRequestTrace, requests: StudioRequestTrace[]): boolean {
  const start = startInstant(next.startedAt);
  if (!start) {
    return false;
  }
  return requests.every((request) => {
    const other = startInstant(request.startedAt);
    return other && (other.time > start.time || (other.time === start.time && other.fraction > start.fraction));
  });
}

function isInFlight(status: StudioRequestTrace['status']): boolean {
  return status === 'started' || status === 'matched';
}

function copyRetention(retention: StudioRequestRetention) {
  return {
    ...retention,
    evictedInFlight: new Map(retention.evictedInFlight),
    retiredEvictions: new Set(retention.retiredEvictions),
  };
}

function trimInFlight(
  history: ReturnType<typeof copyRetention>,
  requests: StudioRequestTrace[],
  sequence: number,
): void {
  const { evictedInFlight, retiredEvictions } = history;
  for (const [identity, tracked] of evictedInFlight) {
    if (evictedInFlight.size <= IN_FLIGHT_REPLAY_WINDOW && tracked.sequence > sequence - IN_FLIGHT_REPLAY_WINDOW) {
      break;
    }
    evictedInFlight.delete(identity);
    // An earlier incarnation can still overwrite its visible successor. Keep its
    // exact identity in the bounded retired set, not a time cutoff for the ID.
    if (requests.some((request) => request.requestId === tracked.requestId)) {
      rememberRetiredEviction(retiredEvictions, identity);
    }
    history.forgotInFlight = true;
  }
}

/**
 * Expire in-flight eviction evidence once it is a replay window behind the current event.
 *
 * @param retention The session's request retention state.
 * @param requests Visible rows whose predecessors may still send late updates.
 * @param sequence The current sidecar event sequence, increasing within the session.
 * @returns Retention with expired predecessors of visible IDs retired and other expired entries removed.
 */
export function expireInFlightEvictions(
  retention: StudioRequestRetention,
  requests: StudioRequestTrace[],
  sequence: number,
): StudioRequestRetention {
  const oldest = retention.evictedInFlight.values().next();
  if (oldest.done || oldest.value.sequence > sequence - IN_FLIGHT_REPLAY_WINDOW) {
    return retention;
  }
  const history = copyRetention(retention);
  trimInFlight(history, requests, sequence);
  return history;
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

function rememberEviction(
  history: ReturnType<typeof copyRetention>,
  requests: StudioRequestTrace[],
  request: StudioRequestTrace,
  sequence: number,
  identity = requestIdentity(request),
): void {
  const { evictedInFlight, retiredEvictions } = history;
  if (!isInFlight(request.status)) {
    evictedInFlight.delete(identity);
    rememberRetiredEviction(retiredEvictions, identity);
  } else if (!evictedInFlight.has(identity) && !retiredEvictions.has(identity)) {
    evictedInFlight.set(identity, { requestId: request.requestId, sequence });
    if (evictedInFlight.size > IN_FLIGHT_REPLAY_WINDOW) {
      trimInFlight(history, requests, sequence);
    }
  }
}

/**
 * Load the last 80 snapshot requests without changing their supplied order.
 *
 * @param snapshotRequests Request rows supplied by the new snapshot.
 * @param retention Evicted request identities already tracked in this session.
 * @param sequence Sidecar sequence of the snapshot event.
 * @returns The visible rows and updated retention. Visible identities are removed from eviction tracking;
 * trimmed identities enter bounded in-flight or retired tracking according to their status.
 */
export function loadSnapshotRequests(
  snapshotRequests: StudioRequestTrace[],
  retention: StudioRequestRetention,
  sequence: number,
): StudioRequestWindow {
  const firstRetained = Math.max(0, snapshotRequests.length - MAX_RECENT_REQUESTS);
  const requests = snapshotRequests.slice(firstRetained);
  const visible = new Set(requests.map(requestIdentity));
  const history = copyRetention(retention);
  history.snapshotRequestCount = requests.length;
  for (const identity of visible) {
    history.evictedInFlight.delete(identity);
    history.retiredEvictions.delete(identity);
  }
  for (let index = 0; index < firstRetained; index++) {
    const request = snapshotRequests[index];
    const identity = requestIdentity(request);
    if (!visible.has(identity)) {
      rememberEviction(history, requests, request, sequence, identity);
    }
  }
  return { requests, retention: history };
}

/**
 * Update a retained request in place or prepend a new observation, replacing a reused ID's old row.
 *
 * On overflow, remove the first remaining snapshot row in supplied order, regardless of start
 * time. Once only live rows remain, remove the last row (the earliest live observation).
 *
 * Keep at most 1,000 evicted in-flight identities, each for up to 1,000 subsequent sidecar
 * sequence steps, and at most 80 retired identities including expired predecessors of visible IDs.
 * An untracked start for a visible ID replaces that row even without a start event. After in-flight
 * evidence is lost, a non-start trace for an absent ID strictly older than every visible row cannot
 * displace a full window. Late updates outside both histories may look like first observations.
 *
 * @param requests Currently visible rows, with newest-observed live rows before the snapshot rows.
 * @param next Incoming trace, matched by request ID, start instant, method, path and sanitized URL.
 * @param retention The number of remaining snapshot rows and the recent eviction history for this session.
 * @param sequence Sidecar sequence of the incoming request event.
 * @returns The resulting request window. Tracked evictions leave the rows unchanged, and a
 * terminal event retires a tracked in-flight eviction.
 */
export function upsertRequest(
  requests: StudioRequestTrace[],
  next: StudioRequestTrace,
  retention: StudioRequestRetention,
  sequence: number,
): StudioRequestWindow {
  const { evictedInFlight, retiredEvictions, snapshotRequestCount } = retention;
  const index = requests.findIndex((request) => request.requestId === next.requestId);
  const visible = requests[index];
  const identity = requestIdentity(next);
  if (visible && requestIdentity(visible) === identity) {
    const updated = [...requests];
    updated[index] = { ...visible, ...next };
    return { requests: updated, retention };
  }

  if (retiredEvictions.has(identity)) {
    return { requests, retention };
  }
  if (evictedInFlight.has(identity)) {
    if (isInFlight(next.status)) {
      return { requests, retention };
    }
    const history = copyRetention(retention);
    rememberEviction(history, requests, next, sequence, identity);
    return { requests, retention: history };
  }

  const retained = [next, ...requests];
  if (!visible && retained.length <= MAX_RECENT_REQUESTS) {
    return { requests: retained, retention };
  }
  if (!visible && retention.forgotInFlight && next.status !== 'started' && predatesWindow(next, requests)) {
    return { requests, retention };
  }

  const snapshotStart = retained.length - snapshotRequestCount;
  const removeAt = visible ? index + 1 : Math.min(snapshotStart, retained.length - 1);
  const [evicted] = retained.splice(removeAt, 1);
  const history = copyRetention(retention);
  history.snapshotRequestCount -= Number(removeAt >= snapshotStart);
  rememberEviction(history, retained, evicted, sequence);
  return { requests: retained, retention: history };
}
