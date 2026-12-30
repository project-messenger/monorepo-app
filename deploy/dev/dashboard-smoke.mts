/** Run only against the temporary smoke stack. Emit promtool fixtures on stdout. */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { dashboards as expectedDashboards } from './dashboards.mts';

const [, , scratch, port, requestId] = process.argv;
function grafana(path: string, ...args: string[]) {
  return JSON.parse(execFileSync('curl', [
    '--fail-with-body', '--silent', '--show-error', '--max-time', '15',
    '--cacert', scratch + '/tls/fullchain.pem', '--config', scratch + '/grafana-curl.conf',
    'https://localhost:' + port + '/grafana/api/' + path, ...args,
  ], { encoding: 'utf8' }));
}

let apiErrorPercentage: string | undefined;
const dashboards = new Map<string, Set<number>>();
for (const [name, { uid, panels }] of Object.entries(expectedDashboards)) {
  const { dashboard, meta } = grafana('dashboards/uid/' + uid);
  assert.equal(meta.provisioned, true);
  assert.equal(dashboard.panels.length, panels.length, uid);
  const ids = new Set<number>();
  dashboards.set(uid, ids);
  for (const panel of dashboard.panels) {
    assert(!ids.has(panel.id));
    ids.add(panel.id);
    for (const target of panel.targets ?? []) {
      const query = (route = '.*') => String(target.expr)
        .replaceAll('$__range', '1h').replaceAll('$__auto', '5m')
        .replaceAll('$requestId', requestId).replace(/\$(service|method|route|event)\b/g, '.*')
        .replaceAll('${route:regex}', route).replaceAll('${method:regex}', '.*')
        .replace(/\$\{(module|operation|level):regex\}|\$search/g, '');
      const loki = panel.datasource.uid === 'loki';
      const endpoint = loki ? 'loki/loki/api/v1/query_range' : 'prometheus/api/v1/query';
      const run = (route?: string) => grafana('datasources/proxy/uid/' + endpoint, '--get', '--data-urlencode', 'query=' + query(route));
      const response = run();
      assert.equal(response.status, 'success', panel.title);
      if (name === 'databases' && panel.id === 13) {
        assert.equal(response.data.result.length, 1, target.legendFormat);
        assert(Number(response.data.result[0].value[1]) > 0, target.legendFormat);
      }
      if (name === 'application' && panel.id === 5 && target.refId === 'B') {
        apiErrorPercentage = target.expr;
      }
      if (name === 'diagnostics' && panel.id === 7) {
        const routes = (result: { stream: { route: string } }[]) => new Set(result.map(r => r.stream.route));
        assert(routes(response.data.result).has('/api/workspaces/:id'));
        assert.deepEqual(routes(run('/api/workspaces').data.result), new Set(['/api/workspaces']));
      }
      if (target.expr.includes('$requestId')) {
        const services = response.data.result.map((r: { stream: { service: string } }) => r.stream.service);
        assert(services.includes('api') && services.includes('nginx'), 'Missing correlated logs');
      }
    }
  }
}

assert(apiErrorPercentage);
const receivers = grafana('alertmanager/grafana/config/api/v1/alerts').alertmanager_config.receivers;
assert.deepEqual(receivers.find((r: { name: string }) => r.name === 'empty'), { name: 'empty' });
const rules = grafana('v1/provisioning/alert-rules');
assert.equal(rules.length, 6);
const checks: string[] = [];
for (const rule of rules) {
  const { __dashboardUid__, __panelId__ } = rule.annotations;
  assert(dashboards.get(__dashboardUid__)?.has(Number(__panelId__)), rule.title);
  assert.equal(rule.notification_settings.receiver, 'empty');
  assert.equal(rule.provenance, 'file');
  const [query, threshold] = rule.data;
  const { type, params } = threshold.model.conditions[0].evaluator;
  assert.equal(type, 'gt');
  checks.push('count((' + query.model.expr + ') > ' + params[0] + ') or vector(0)');
}

// The real Prometheus image evaluates the provisioned expressions with deterministic samples.
function scenario(failure: boolean, requests: string, expectedPercentage: number | null) {
  const series = (name: string, values: string) => ({ series: name, values });
  const http = 'job="api",route="/messages"';
  return {
    interval: '1m',
    input_series: [
      series('node_cpu_seconds_total{mode="idle"}', failure ? '0+3x15' : '0+45x15'),
      series('node_memory_MemTotal_bytes', '100+0x15'),
      series('node_memory_MemAvailable_bytes', failure ? '5+0x15' : '60+0x15'),
      series('node_filesystem_size_bytes{mountpoint="/"}', '100+0x15'),
      series('node_filesystem_avail_bytes{mountpoint="/"}', failure ? '10+0x15' : '70+0x15'),
      ...Array.from({ length: 6 }, (_, i) => series('up{job="job' + i + '"}', '1+0x15')),
      ...Array.from({ length: 13 }, (_, i) => series('messenger_container_state{service="svc' + i + '",state="running"}', '1+0x15')),
      series('messenger_host_snapshot_timestamp_seconds', '0+60x15'),
      series('pg_up', failure ? '0+0x15' : '1+0x15'),
      series('redis_up', '1+0x15'),
      series('http_application_responses_total{job="api",result="5xx"}', failure ? '0+0x14 3' : requests),
      series('http_application_responses_total{job="api",result="other"}', failure ? '0+0x14 17' : '0+0x15'),
      series('http_requests_total{job="api",route="/api/ready",status_class="2xx"}', '0+100x15'),
      series('http_request_duration_seconds_count{' + http + '}', requests),
      ...['2.5', '+Inf'].map(le => series('http_request_duration_seconds_bucket{' + http + ',le="' + le + '"}', requests)),
    ],
    promql_expr_test: [
      ...checks.map(expr => ({
        expr, eval_time: '15m', exp_samples: [{ labels: '{}', value: Number(failure) }],
      })),
      {
        expr: apiErrorPercentage, eval_time: '15m',
        exp_samples: expectedPercentage === null ? [] : [{ labels: '{}', value: expectedPercentage }],
      },
    ],
  };
}
console.log(JSON.stringify({ tests: [
  scenario(false, '0+0x15', null), // Only readiness probes.
  scenario(false, '0+0x14 1', 100), // A single slow 5xx.
  scenario(false, '0+1x15', 100), // Below both traffic thresholds.
  scenario(true, '0+3x15', 15), // First three 5xx in a single scrape interval among 20 responses.
] }));
