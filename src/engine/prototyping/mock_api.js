/**
 * DesignForge AI Prototyping Engine — Mock API Simulation & Seeded Data Service
 * Conforms to PRD Section 9.4 & 10.2
 * - Matches configured mock endpoints safely (zero unrestricted external network calls)
 * - Simulates virtual latency, success, error, and timeout scenarios
 * - Integrates with PrototypeDataLayer for isolated collection CRUD
 */

export class MockApiEngine {
  constructor(dataLayer = null) {
    this.dataLayer = dataLayer;
    this.endpoints = new Map(); // `${METHOD}:${path}` -> endpointConfig
    this.callHistory = [];
    this.scenarioOverrides = new Map(); // endpointId -> 'success' | 'error' | 'timeout' | scenarioName
  }

  registerEndpoint(endpointDef) {
    if (!endpointDef || !endpointDef.path) {
      throw new Error('Mock API endpoint requires a path.');
    }
    const method = String(endpointDef.method || 'GET').toUpperCase();
    const key = `${method}:${endpointDef.path}`;
    const normalized = {
      id: endpointDef.id || `api_${method.toLowerCase()}_${endpointDef.path.replace(/[^a-zA-Z0-9]/g, '_')}`,
      method,
      path: endpointDef.path,
      latencyMs: Number.isFinite(endpointDef.latencyMs) ? endpointDef.latencyMs : 250,
      status: endpointDef.status || 200,
      response: endpointDef.response !== undefined ? endpointDef.response : { ok: true },
      errorResponse: endpointDef.errorResponse || { status: 500, body: { error: 'Simulated server error' } },
      scenarios: endpointDef.scenarios || {}
    };
    this.endpoints.set(key, normalized);
    return normalized;
  }

  loadEndpoints(endpoints = []) {
    this.endpoints.clear();
    for (const ep of endpoints) {
      this.registerEndpoint(ep);
    }
  }

  setScenarioOverride(endpointIdOrPath, scenarioName) {
    this.scenarioOverrides.set(endpointIdOrPath, scenarioName);
  }

  clearScenarioOverrides() {
    this.scenarioOverrides.clear();
  }

  matchEndpoint(method, path) {
    const m = String(method || 'GET').toUpperCase();
    const exactKey = `${m}:${path}`;
    if (this.endpoints.has(exactKey)) {
      return this.endpoints.get(exactKey);
    }
    // Simple param matching e.g. /api/items/:id
    for (const ep of this.endpoints.values()) {
      if (ep.method !== m) continue;
      const pattern = '^' + ep.path.replace(/:[^/]+/g, '([^/]+)') + '$';
      if (new RegExp(pattern).test(path)) {
        return ep;
      }
    }
    return null;
  }

  /**
   * Executes a deterministic mock API request.
   * In virtualClockMode, latency is accounted for deterministically without real wall-clock sleep.
   */
  async executeRequest({ method = 'GET', path, body = null, headers = {}, scenario = null, virtualClock = null } = {}) {
    const ep = this.matchEndpoint(method, path);
    const timestamp = virtualClock ? virtualClock.now() : Date.now();

    if (!ep) {
      const miss = {
        ok: false,
        status: 404,
        latencyMs: 0,
        data: { error: `Mock endpoint not registered: ${method} ${path}` },
        scenario: 'not_found',
        timestamp
      };
      this.callHistory.push({ method, path, body, result: miss });
      return miss;
    }

    const activeScenario = scenario || this.scenarioOverrides.get(ep.id) || this.scenarioOverrides.get(ep.path) || 'default';
    let status = ep.status;
    let data = structuredCloneSafe(ep.response);
    let latencyMs = ep.latencyMs;
    let ok = status >= 200 && status < 300;

    if (activeScenario === 'error') {
      status = ep.errorResponse?.status || 500;
      data = structuredCloneSafe(ep.errorResponse?.body || { error: 'Simulated error' });
      ok = false;
    } else if (activeScenario === 'timeout') {
      status = 408;
      data = { error: 'Simulated request timeout' };
      latencyMs = Math.max(latencyMs, 5000);
      ok = false;
    } else if (activeScenario !== 'default' && ep.scenarios?.[activeScenario]) {
      const sc = ep.scenarios[activeScenario];
      status = sc.status ?? status;
      data = sc.response !== undefined ? structuredCloneSafe(sc.response) : data;
      latencyMs = sc.latencyMs ?? latencyMs;
      ok = status >= 200 && status < 300;
    }

    if (virtualClock && typeof virtualClock.advance === 'function') {
      virtualClock.advance(latencyMs);
    }

    const result = {
      ok,
      status,
      latencyMs,
      data,
      headers: { 'x-designforge-mock': 'true', ...headers },
      scenario: activeScenario,
      timestamp: virtualClock ? virtualClock.now() : timestamp + latencyMs
    };

    this.callHistory.push({ endpointId: ep.id, method: ep.method, path, body, result });
    return result;
  }

  reset() {
    this.callHistory = [];
    this.scenarioOverrides.clear();
  }
}

function structuredCloneSafe(val) {
  if (val === undefined) return undefined;
  return JSON.parse(JSON.stringify(val));
}
