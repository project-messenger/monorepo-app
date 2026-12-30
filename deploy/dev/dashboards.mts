import { mkdirSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const titles = {
  overview: 'Обзор стенда',
  resources: 'VDS и контейнеры',
  application: 'API и WebSocket',
  databases: 'PostgreSQL и Redis',
  diagnostics: 'Запросы и диагностика',
};
type Name = keyof typeof titles;
const uid = (name: string) => 'messenger-dev-' + name;
const url = (name: string) => '/grafana/d/' + uid(name) + '/' + name;
const prometheus = { uid: 'prometheus', type: 'prometheus' };
const loki = { uid: 'loki', type: 'loki' };
const annotations = {
  list: [
    {
      builtIn: 1,
      datasource: { type: 'grafana', uid: '-- Grafana --' },
      enable: true,
      hide: true,
      iconColor: 'rgba(0, 211, 255, 1)',
      name: 'Annotations & Alerts',
      type: 'dashboard',
    },
  ],
};

function variable(name: string, label: string, metric: string, datasource = prometheus) {
  return {
    name,
    label,
    type: 'query',
    query: 'label_values(' + metric + ', ' + name + ')',
    current: { text: 'All', value: '$__all' },
    datasource,
    refresh: 1,
    includeAll: true,
    allValue: '.*',
  };
}
const textbox = (name: string, label: string) => ({
  name,
  label,
  type: 'textbox',
  query: '',
  current: { text: '', value: '' },
});
const httpFilters = [
  variable('method', 'Метод', 'http_requests_total'),
  variable('route', 'Маршрут', 'http_requests_total'),
];

type Series = [label: string, expr: string];
const refId = (i: number) => String.fromCharCode(65 + i);
function targets(series: Series[], mode: 'trend' | 'instant' | 'table' | 'logs' = 'trend') {
  return series.map(([legendFormat, expr], i) => ({
    refId: refId(i),
    expr,
    legendFormat: legendFormat || undefined,
    ...(mode === 'table' || mode === 'instant' ? { instant: true, range: false } : {}),
    ...(mode === 'table' ? { format: 'table' } : {}),
    ...(mode === 'logs' ? { queryType: 'range', maxLines: 150 } : {}),
  }));
}
function row(
  h: number,
  ...panels: { id: number; title: string; type: string; width?: number; [key: string]: unknown }[]
) {
  return { h, panels };
}
function dashboard(name: Name, list: object[], rows: ReturnType<typeof row>[]) {
  let y = 0;
  const panels = rows.flatMap((row) => {
    let x = 0;
    const items = row.panels.map(({ width, ...panel }) => {
      const w = width ?? 24 / row.panels.length;
      const gridPos = { x, y, w, h: row.h };
      x += w;
      return { ...panel, gridPos };
    });
    y += row.h;
    return items;
  });
  return {
    uid: uid(name),
    title: titles[name],
    tags: ['messenger-dev'],
    schemaVersion: 41,
    time: { from: 'now-1h', to: 'now' },
    refresh: name === 'diagnostics' ? '' : '1m',
    links: Object.entries(titles)
      .filter(([key]) => key !== name)
      .map(([key, title]) => ({ type: 'link', title, url: url(key), keepTime: true })),
    templating: { list },
    panels,
    ...(name === 'resources' || name === 'application' ? { annotations } : {}),
  };
}

const journal = (params: string, title = titles.diagnostics) => [
  { title, url: url('diagnostics') + '?${__url_time_range}&' + params },
];
const serviceLog = (service: string) => journal('var-service=' + service);
const apiJournal = serviceLog('api');
const routeLog = serviceLog(
  'api&var-method=${__field.labels.method:percentencode}&var-route=${__field.labels.route:percentencode}',
);
const eventFilter = 'var-operation=${__field.labels.event:percentencode}';
const postgresLog = serviceLog('postgres');
const redisLog = serviceLog('redis');
const containerLog = serviceLog('${__field.labels.service:percentencode}');
const override = (name: string, properties: object[]) => ({ matcher: { id: 'byName', options: name }, properties });
const color = (name: string, fixedColor: string) =>
  override(name, [{ id: 'color', value: { mode: 'fixed', fixedColor } }]);
const errorColors = [color('4xx', 'orange'), color('5xx', 'red'), color('aborted', 'purple')];
const fields = (defaults: object, overrides: object[] = []) => ({ defaults, overrides });
const thresholds = (limit: number, low = 'green', high = 'red') => ({
  mode: 'absolute',
  steps: [
    { color: low, value: null },
    { color: high, value: limit },
  ],
});
const status = fields({
  unit: 'none',
  color: { mode: 'thresholds' },
  thresholds: thresholds(1, 'red', 'green'),
  mappings: [{ type: 'value', options: { 0: { text: 'Сбой' }, 1: { text: 'OK' } } }],
});
const statOptions = {
  colorMode: 'value',
  graphMode: 'none',
  reduceOptions: { calcs: ['lastNotNull'] },
  textMode: 'value_and_name',
  text: { titleSize: 13, valueSize: 16 },
};
function stat(
  id: number,
  title: string,
  series: Series[],
  fieldConfig: object | undefined = status,
  description?: string,
) {
  return {
    id,
    title,
    type: 'stat',
    description,
    datasource: prometheus,
    targets: targets(series, 'instant'),
    fieldConfig,
    options: statOptions,
  };
}
function databaseStat(id: number, series: Series[], capacity = false) {
  const panel = stat(id, '', series);
  return {
    ...panel,
    width: capacity ? 12 : 6,
    fieldConfig: capacity ? undefined : status,
    options: {
      ...panel.options,
      orientation: 'horizontal',
      colorMode: capacity ? 'none' : 'value',
      text: { titleSize: capacity ? 14 : 16, valueSize: 18 },
    },
  };
}
function alerts(id: number, title: string, normal: boolean) {
  return {
    id,
    title,
    type: 'alertlist',
    options: {
      showInstances: false,
      stateFilter: {
        normal,
        firing: !normal,
        pending: !normal,
        noData: !normal,
        error: !normal,
        ...(normal ? { recovering: false } : {}),
      },
      maxItems: 20,
      alertInstanceLabelFilter: '{grafana_folder="Messenger · Dev"}',
    },
  };
}
type Chart = {
  unit?: string;
  description?: string;
  links?: object[];
  overrides?: object[];
  limit?: number;
  legend?: 'peak' | 'current' | 'both' | 'off';
  bars?: boolean;
  autoScale?: boolean;
  axisSoftMax?: number;
};
function chart(id: number, title: string, series: Series[], config: Chart = {}) {
  const { unit = 'short', description, links, overrides, limit, legend = 'both', bars, autoScale } = config;
  const custom = bars
    ? { axisSoftMax: 2, drawStyle: 'bars', stacking: { mode: 'normal', group: 'A' }, fillOpacity: 65 }
    : limit
      ? { thresholdsStyle: { mode: 'dashed' }, axisSoftMax: config.axisSoftMax }
      : unit === 'short' && !autoScale
        ? { axisSoftMax: 1 }
        : undefined;
  const defaults = {
    unit,
    links,
    custom,
    min: unit === 'percent' || unit === 'short' ? 0 : undefined,
    max: unit === 'percent' && limit ? 100 : undefined,
    decimals: bars ? 0 : undefined,
    thresholds: limit ? thresholds(limit) : undefined,
  };
  const multi = legend === 'peak' || series.length > 1 || series[0][0].includes('{{');
  return {
    id,
    title,
    type: 'timeseries',
    description,
    datasource: bars ? loki : prometheus,
    targets: targets(series, bars ? 'logs' : 'trend'),
    fieldConfig: fields(defaults, overrides),
    options:
      legend === 'off'
        ? undefined
        : {
            legend: {
              displayMode: 'table',
              placement: legend === 'current' ? 'right' : 'bottom',
              calcs: legend === 'current' ? ['lastNotNull'] : legend === 'peak' ? ['max'] : ['lastNotNull', 'max'],
            },
            tooltip: multi ? { mode: 'multi', sort: 'desc' } : undefined,
          },
  };
}
function logs(id: number, title: string, expr: string, description?: string, prettifyLogMessage?: boolean) {
  return {
    id,
    title,
    description,
    type: 'logs',
    datasource: loki,
    targets: targets([['', expr]], 'logs'),
    options: {
      showTime: true,
      wrapLogMessage: true,
      enableLogDetails: true,
      sortOrder: 'Descending',
      prettifyLogMessage,
    },
  };
}
function table(
  id: number,
  title: string,
  series: Series[],
  description: string,
  excludeByName: object = { Time: true },
) {
  const renameByName = Object.fromEntries(
    series.map(([label], i) => ['Value #' + refId(i), label === 'aborted' ? 'Обрывы' : label]),
  );
  return {
    id,
    title,
    description,
    type: 'table',
    datasource: prometheus,
    targets: targets(series, 'table'),
    transformations: [
      { id: 'merge', options: {} },
      { id: 'organize', options: { excludeByName, renameByName } },
    ],
  };
}

const cpu = '100 * (1 - avg(rate(node_cpu_seconds_total{mode="idle"}[5m])))';
const available = 'node_memory_MemAvailable_bytes';
const memory = '100 * (1 - ' + available + ' / node_memory_MemTotal_bytes)';
const freeDisk = 'node_filesystem_avail_bytes{mountpoint="/"}';
const disk = '100 * (1 - ' + freeDisk + ' / node_filesystem_size_bytes{mountpoint="/"})';
const age = 'time() - messenger_host_snapshot_timestamp_seconds';
const fresh = ' and on() (' + age + ' <= 90)';
const postgres: Series = ['PostgreSQL', 'pg_up'];
const redis: Series = ['Redis', 'redis_up'];
const databaseChecks = [postgres, redis].map(([label, expr]): Series => ['БД · ' + label, expr]);
const jobs: Series = ['{{job}}', 'up'];
const connections = 'websocket_connections_active';
const serviceFilter = '{service=~"$service",service!="",service!="migrate"}';
const byService = (metric: string) => 'sum by (service) (' + metric + ')';
const rate = (metric: string) => 'rate(' + metric + '[5m])';
function ioRow(firstId: number, container: boolean) {
  const title = container ? 'Контейнеры' : 'VDS';
  const network = container ? 'container_network' : 'node_network';
  const read = container ? 'container_fs_reads' : 'node_disk_read';
  const write = container ? 'container_fs_writes' : 'node_disk_written';
  const options = { unit: 'Bps', links: container ? containerLog : undefined };
  function io(metric: string, label: string): Series {
    const bytes = metric + '_bytes_total';
    return container
      ? [label + ' {{service}}', byService(rate(bytes + serviceFilter))]
      : [label + ' {{device}}', rate(bytes)];
  }
  return row(
    8,
    chart(
      firstId,
      title + ' · скорость чтения и записи за 5 минут',
      [io(read, 'Чтение'), io(write, 'Запись')],
      options,
    ),
    chart(
      firstId + 1,
      title + ' · сетевой трафик в среднем за 5 минут',
      [io(network + '_receive', 'Приём'), io(network + '_transmit', 'Передача')],
      options,
    ),
  );
}
const hostLimit = (limit: number): Chart => ({
  limit,
  unit: 'percent',
  description: 'Пунктир — порог ' + limit + '%. Предупреждение срабатывает после 5 минут непрерывного превышения.',
});
const routeSeries = (metric: string): Series => ['{{method}} {{route}}', `sum by (method,route) (${metric})`];
const api = 'job="api",route!~"/api/(ready|health)/?"';
const filtered = api + ',method=~"$method",route=~"$route"';
const httpDuration = (selector: string) => 'http_request_duration_seconds_bucket{' + selector + '}';
function quantile(n: number, metric: string, byRoute = false) {
  const labels = byRoute ? 'le,method,route' : 'le';
  const window = byRoute ? '$__range' : '15m';
  return `histogram_quantile(${n}, sum by (${labels}) (rate(${metric}[${window}])))`;
}
const percentiles = (metric: string, byRoute = false): Series[] =>
  [50, 95, 99].map((n) => ['p' + n + (byRoute ? ' (с)' : ''), quantile(n / 100, metric, byRoute)]);
const requests = (selector: string) => 'http_requests_total{' + selector + '}';
const byStatus = (selector: string, period: string) =>
  'sum by (status_class) (increase(' + requests(selector) + '[' + period + ']))';
const routeCount = (status = '') =>
  'sum by (method,route) (increase(' +
  requests(filtered + (status ? ',status_class="' + status + '"' : '')) +
  '[$__range]))';
const errors = (status: string): Series => [status, 'round(' + routeCount(status) + ' or 0 * ' + routeCount() + ')'];
const total = (status: string) => 'sum(increase(' + requests(filtered + ',status_class=~"' + status + '"') + '[15m]))';
const responses = (result = '') => `sum(increase(http_application_responses_total{job="api"${result}}[15m]))`;
const apiErrorLabel = '5xx · весь API';
const filteredLabel = (status: string) => status + ' · по фильтрам';
const share = (status: string): Series => [
  filteredLabel(status),
  '100 * (' + total(status) + ' or vector(0)) / (' + total('[1-5]xx') + ' > 0)',
];
const events = (result: string, filter = ''): Series => [
  '{{event}}',
  'sum by (event) (increase(websocket_events_total{' + filter + 'result="' + result + '"}[15m]))',
];

const calls = 'increase(pg_stat_statements_calls_total[1h])';
const seconds = 'increase(pg_stat_statements_seconds_total[1h])';
const slowest = 'topk(10, ' + seconds + ' / (' + calls + ' > 0))';

const apiLog = '{environment="dev",service="api"} | json | __error__=""';
const warnings = ' | level=~"warn|error|fatal"';
const filters =
  ' | module=~`.*${module:regex}.*` | operation=~`.*${operation:regex}.*` | level=~`.*${level:regex}.*` | method=~`^${method:regex}$` | route=~`^${route:regex}$`';
const apiFormat =
  ' | line_format `[api] {{.module}} · {{.operation}}  {{.level}} {{.message}} {{.method}} {{.route}} {{.status}} {{.result}} {{if .durationMs}}{{.durationMs}} ms{{end}} requestId={{.requestId}}`';
const nginx = '{environment="dev", service="nginx"}';
const apiPaths =
  ' |~ `^[^ ]+ [A-Z]+ /api/[^ ]+ [1-5][0-9]{2} ` !~ ` /api/(ready|health|docs|docs-json|docs-yaml)(/| )`';
const parseRequest = ' | pattern `<requestId> <method> <path> <code> <_> <elapsed>` | __error__=""';
const nginxFormat =
  ' | line_format `[nginx] HTTP {{.code}}  {{.method}} {{.path}}  ·  {{.elapsed}} с  requestId={{.requestId}}`';

const nginxRequests = nginx + apiPaths;
const intervalNote =
  'Интервал зависит от масштаба графика. Фильтры приложения здесь не действуют. Проверки стенда и документация исключены.';
const nginxNote = 'Журнал Nginx. Для поиска по методу и шаблону маршрута откройте «API · операции HTTP».';
const apiRows = (extra: string, level = '') => apiLog + level + filters + extra + apiFormat;
function nginxCounts(label: string, pattern: string) {
  return `sum by (${label}) (count_over_time(${nginxRequests} | regexp \`${pattern}\` | ${label}!="" [$__auto]))`;
}
const nginxRows = (paths: string, extra = '') => paths + parseRequest + extra + nginxFormat;
const bars: Chart = { bars: true, legend: 'peak', description: intervalNote };
const apiChart = (id: number, title: string, series: Series[], config: Chart = {}) =>
  chart(id, title, series, { legend: 'peak', ...config });
const eventChart = (id: number, title: string, result: string, description?: string) =>
  apiChart(id, 'Socket.IO · ' + title + ' за 15 минут', [events(result, 'event=~"$event",')], {
    links: serviceLog('api&' + eventFilter),
    description,
  });

const overview = dashboard(
  'overview',
  [],
  [
    row(
      5,
      stat(
        1,
        'Контейнеры · состояние Docker',
        [
          [
            '{{service}}',
            'min by (service) (messenger_container_state{service!="migrate",state="running",health=~"healthy|none"} or (0 * messenger_container_state{service!="migrate"}))' +
              fresh,
          ],
        ],
        status,
        'Нужен свежий снимок за последние 90 секунд. Если панель пуста, проверьте возраст снимка на дашборде «VDS и контейнеры».',
      ),
      stat(
        2,
        'Prometheus · опрос целей и подключение к БД',
        [jobs, ...databaseChecks],
        status,
        'Опрос показывает, может ли Prometheus получить метрики. PostgreSQL и Redis отдельно показывают, удалось ли экспортёрам подключиться к базам.',
      ),
    ),
    row(
      8,
      alerts(3, 'Предупреждения · активные и ожидающие', false),
      alerts(4, 'В норме · история в карточке правила', true),
    ),
    row(
      8,
      chart(
        5,
        'VDS · загрузка CPU, использование памяти и диска',
        [
          ['CPU', cpu],
          ['RAM', memory],
          ['Диск', disk],
        ],
        {
          unit: 'percent',
          description: 'Пороги предупреждений за 5 минут подряд — CPU выше 85%, память выше 90% или диск выше 85%.',
        },
      ),
      chart(6, 'Доступная память', [['Доступно', available]], { unit: 'bytes' }),
    ),
    row(
      8,
      chart(7, 'HTTP · ответы и обрывы за 15 минут', [['{{status_class}}', byStatus(api, '15m')]], {
        links: apiJournal,
      }),
      chart(8, 'HTTP · время ответа p95 за 15 минут', [['p95', quantile(0.95, httpDuration(api))]], {
        unit: 's',
        description:
          'Около 95% запросов укладываются в это время. Для предупреждения нужны минимум 30 запросов за 15 минут и p95 выше 1 с в течение 5 минут.',
        limit: 1,
        links: apiJournal,
      }),
    ),
    row(
      8,
      chart(9, 'Socket.IO · активные соединения', [['Socket.IO', connections]]),
      chart(10, 'Socket.IO · ошибки обработчиков за 15 минут', [events('error')], { links: journal(eventFilter) }),
    ),
    row(8, logs(11, 'Последние предупреждения и ошибки API', apiLog + warnings + apiFormat)),
  ],
);

const resources = dashboard(
  'resources',
  [variable('service', 'Контейнер', 'messenger_container_state{service!="migrate"}')],
  [
    row(
      8,
      chart(1, 'Загрузка CPU · 5 минут', [['CPU', cpu]], hostLimit(85)),
      chart(
        2,
        'Средняя нагрузка · задачи за 1, 5 и 15 минут',
        [1, 5, 15].map((n) => [n + ' мин', 'node_load' + n]),
        {
          description:
            'Учитываются задачи, готовые выполняться или ожидающие ввода-вывода. Сравните с числом ядер и дисковой активностью.',
          autoScale: true,
        },
      ),
    ),
    row(
      8,
      chart(3, 'Использование RAM', [['RAM', memory]], hostLimit(90)),
      chart(
        4,
        'Доступная память и занятый swap',
        [
          ['Доступно', available],
          ['Swap', 'node_memory_SwapTotal_bytes - node_memory_SwapFree_bytes'],
        ],
        { unit: 'bytes' },
      ),
    ),
    row(
      8,
      chart(5, 'Заполнение корневого раздела', [['Занято', disk]], hostLimit(85)),
      chart(6, 'Свободное место', [['Доступно', freeDisk]], { unit: 'bytes' }),
    ),
    ioRow(7, false),
    row(
      8,
      chart(
        9,
        'CPU контейнеров · 100% на ядро за 5 минут',
        [['{{service}}', '100 * ' + byService(rate('container_cpu_usage_seconds_total' + serviceFilter))]],
        { unit: 'percent', description: '100% соответствует одному ядру.', links: containerLog },
      ),
      chart(
        10,
        'Память контейнеров · рабочий набор',
        [['{{service}}', byService('container_memory_working_set_bytes' + serviceFilter)]],
        { unit: 'bytes', links: containerLog },
      ),
    ),
    ioRow(11, true),
    row(11, {
      id: 13,
      title: 'Состояние контейнеров',
      type: 'table',
      description: 'Нажмите на сервис, чтобы открыть его журнал. none означает, что проверка не настроена.',
      datasource: prometheus,
      targets: targets([['', 'messenger_container_state' + serviceFilter + fresh]], 'table'),
      fieldConfig: fields({}, [
        override('Сервис', [{ id: 'links', value: serviceLog('${__value.raw:percentencode}') }]),
      ]),
      transformations: [
        {
          id: 'organize',
          options: {
            excludeByName: { Time: true, Value: true, 'Value #A': true, job: true, instance: true, __name__: true },
            indexByName: { service: 0, state: 1, health: 2 },
            renameByName: { service: 'Сервис', state: 'Состояние Docker', health: 'Проверка (healthcheck)' },
          },
        },
      ],
    }),
    row(
      5,
      stat(
        14,
        'Перезапуски текущих контейнеров',
        [['{{service}}', byService('messenger_container_restarts_total' + serviceFilter)]],
        fields({ unit: 'short', links: containerLog }),
      ),
      stat(15, 'Prometheus · доступность источников метрик', [jobs]),
    ),
    row(
      6,
      chart(16, 'Возраст снимка Docker', [['Возраст', age]], {
        unit: 's',
        description: 'Больше 90 секунд означает, что данные контейнеров устарели.',
        legend: 'off',
        axisSoftMax: 100,
        limit: 90,
      }),
    ),
  ],
);

const application = dashboard(
  'application',
  [...httpFilters, variable('event', 'Событие', 'websocket_events_total')],
  [
    row(
      8,
      apiChart(1, 'HTTP · запросы в секунду в среднем за 5 минут', [routeSeries(rate(requests(filtered)))], {
        unit: 'reqps',

        links: routeLog,
      }),
      apiChart(2, 'HTTP · активные запросы', [routeSeries('http_requests_active{' + filtered + '}')], {
        links: routeLog,
      }),
    ),
    row(
      8,
      apiChart(3, 'HTTP · время ответа за 15 минут', percentiles(httpDuration(filtered)), {
        unit: 's',
        description:
          'p50 — медиана. В p95 и p99 укладываются примерно 95% и 99% запросов. Гистограмма включает прерванные запросы. При малом числе запросов перцентили приблизительны.',
      }),
      {
        ...stat(
          4,
          'HTTP · оценка числа ответов и обрывов за период',
          [['{{status_class}}', byStatus(filtered, '$__range')]],
          fields({ unit: 'short', decimals: 0 }, [color('2xx', 'green'), color('3xx', 'blue'), ...errorColors]),
          'Оценка Prometheus по разнице счётчиков. Точные записи единичных запросов доступны в диагностике.',
        ),
        options: { ...statOptions, text: { titleSize: 16, valueSize: 32 } },
      },
    ),
    row(
      8,
      apiChart(
        5,
        'HTTP · доля ошибок за 15 минут',
        [share('4xx'), [apiErrorLabel, `100 * ${responses(',result="5xx"')} / (${responses()} > 0)`], share('5xx')],
        {
          unit: 'percent',
          description:
            'Для предупреждения используется доля 5xx по всему API. Фильтры метода и маршрута влияют только на ряды «по фильтрам». В них первые ошибки на новом маршруте могут не учитываться. Порог — выше 10% в течение 2 минут при наличии хотя бы 20 ответов и 3 ошибок за 15 минут.',

          overrides: [
            color(apiErrorLabel, 'red'),
            color(filteredLabel('5xx'), 'purple'),
            color(filteredLabel('4xx'), 'orange'),
          ],
        },
      ),
      apiChart(
        6,
        'HTTP · ошибки и обрывы по фильтрам за 15 минут',
        [['{{status_class}}', byStatus(filtered + ',status_class=~"4xx|5xx|aborted"', '15m')]],
        { overrides: errorColors },
      ),
    ),
    row(8, {
      ...table(
        7,
        'HTTP · маршруты за период',
        [
          ['Запросы', 'round(' + routeCount() + ')'],
          ...percentiles(httpDuration(filtered), true),
          ...['4xx', '5xx', 'aborted'].map(errors),
        ],
        'Выберите маршрут для поиска операции API. unmatched означает, что маршрут не определён. Число запросов рассчитано по приросту счётчиков. Прочерк означает, что для расчёта времени ответа недостаточно данных.',
      ),
      options: { sortBy: [{ displayName: 'Запросы', desc: true }] },
      fieldConfig: fields(
        {
          custom: { minWidth: 65 },
          mappings: [{ type: 'special', options: { match: 'nan', result: { text: '—' } } }],
          noValue: '—',
        },
        [
          override('route', [
            {
              id: 'links',
              value: journal(
                'var-method=${__data.fields.method:percentencode}&var-route=${__value.raw:percentencode}',
                'Операции API',
              ),
            },
            { id: 'custom.width', value: 280 },
          ]),
        ],
      ),
    }),
    row(
      8,
      apiChart(8, 'Socket.IO · активные соединения', [['Подключено', connections]]),
      apiChart(9, 'Socket.IO · изменения за 15 минут', [
        ['Подключения', 'increase(websocket_connections_total[15m])'],
        ['Отключения', 'increase(websocket_disconnections_total[15m])'],
      ]),
    ),
    row(
      8,
      apiChart(10, 'Socket.IO · отказы при подключении за 15 минут', [
        ['{{reason}}', 'sum by (reason) (increase(websocket_handshake_errors_total[15m]))'],
      ]),
      apiChart(
        11,
        'Socket.IO · время обработки событий за 15 минут',
        percentiles('websocket_event_duration_seconds_bucket{event=~"$event"}'),
        { unit: 's' },
      ),
    ),
    row(
      8,
      eventChart(12, 'успешные события', 'ok'),
      eventChart(
        13,
        'ожидаемые отказы',
        'rejected',
        'Обработчик отклонил событие по правилам приложения. Внутренние ошибки показаны отдельно.',
      ),
    ),
    row(8, eventChart(14, 'внутренние ошибки', 'error')),
  ],
);

const databases = dashboard(
  'databases',
  [],
  [
    row(
      2,
      databaseStat(1, [postgres]),
      databaseStat(2, [redis]),
      databaseStat(
        13,
        [
          ['Сеансы PostgreSQL', 'sum(pg_stat_database_numbackends{job="postgres"})'],
          ['Лимит подключений', 'max(pg_settings_max_connections{job="postgres"})'],
        ],
        true,
      ),
    ),
    row(
      10,
      chart(3, 'PostgreSQL · сеансы по состояниям', [['{{state}}', 'sum by (state) (pg_stat_activity_count)']], {
        description:
          'active — выполняется запрос, idle — ожидание команды, idle in transaction — открытая транзакция без активного запроса. Вверху показан общий лимит max_connections.',
        legend: 'current',
        links: postgresLog,
      }),
      chart(
        4,
        'PostgreSQL · транзакции в секунду за 5 минут',
        [
          ['Фиксации (commit)', 'sum(rate(pg_stat_database_xact_commit[5m]))'],
          ['Откаты (rollback)', 'sum(rate(pg_stat_database_xact_rollback[5m]))'],
        ],
        { links: postgresLog, autoScale: true, overrides: [color('Откаты (rollback)', 'red')] },
      ),
    ),
    row(
      10,
      chart(5, 'PostgreSQL · длинные транзакции', [['Транзакции', 'sum(pg_long_running_transactions)']], {
        description:
          'Если значение долго выше нуля, сравните данные с блокировками и временем ответа API за тот же период.',
        links: postgresLog,
      }),
      chart(6, 'PostgreSQL · блокировки по режимам', [['{{mode}}', 'sum by (mode) (pg_locks_count)']], {
        description:
          'Блокировки возникают и при обычной работе. Число блокировок не показывает, сколько запросов ждёт освобождения ресурса.',
        legend: 'current',
        links: postgresLog,
      }),
    ),
    row(
      8,
      table(
        7,
        'PostgreSQL · самые медленные запросы за час',
        [
          ['Среднее, с', slowest],
          ['Вызовы', calls + ' and ' + slowest],
          ['Всего, с', seconds + ' and ' + slowest],
        ],
        'Топ-10 по среднему времени выполнения. Сопоставьте среднее время, число вызовов и суммарное время. Текст SQL не собирается.',
        { Time: true, job: true, instance: true },
      ),
    ),
    row(
      8,
      chart(8, 'Redis · Клиенты', [['Клиенты', 'redis_connected_clients']], { links: redisLog }),
      chart(9, 'Redis · Память', [['Память', 'redis_memory_used_bytes']], {
        unit: 'bytes',
        links: redisLog,
      }),
    ),
    row(
      8,
      chart(
        10,
        'Redis · операции в секунду за 5 минут',
        [['Операции в секунду', 'rate(redis_commands_processed_total[5m])']],
        { unit: 'ops', links: redisLog },
      ),
      chart(11, 'Redis · вытесненные ключи за час', [['Вытеснения за час', 'increase(redis_evicted_keys_total[1h])']], {
        description:
          'Рост означает, что Redis удаляет ключи из-за ограничения памяти. Сравните с расходом памяти и промахами кеша.',
        links: redisLog,
      }),
    ),
    row(
      8,
      chart(
        12,
        'Redis · обращения к кешу за 15 минут',
        [
          ['Попадания', 'increase(redis_keyspace_hits_total[15m])'],
          ['Промахи', 'increase(redis_keyspace_misses_total[15m])'],
        ],
        { links: redisLog },
      ),
    ),
  ],
);

const diagnostics = dashboard(
  'diagnostics',
  [
    textbox('requestId', 'Request ID'),
    variable('service', 'Сервис в журнале', '{environment="dev"}', loki),
    textbox('module', 'Модуль'),
    textbox('operation', 'Операция'),
    textbox('level', 'Уровень'),
    ...httpFilters,
    textbox('search', 'Текст в журнале'),
  ],
  [
    row(
      5,
      logs(
        1,
        'Nginx и API · укажите Request ID для поиска связанных записей',
        '{environment="dev",service=~"nginx|api"} |= "$requestId" | regexp `(?P<rid>[0-9a-f]{32})` | rid!="" | rid="$requestId"',
        'Вставьте X-Request-ID или откройте ссылку из строки журнала. Остальные фильтры здесь не применяются.',
        false,
      ),
    ),
    row(
      5,
      logs(
        2,
        'API · предупреждения и ошибки',
        apiRows('', warnings),
        'Действуют фильтры модуля, операции, уровня, метода и маршрута. Очистите фильтры, чтобы увидеть все предупреждения и ошибки API.',
      ),
    ),
    row(
      8,
      chart(
        3,
        'Nginx · запросы по разделам API за интервал',
        [
          [
            '/api/{{section}}',
            nginxCounts(
              'section',
              ' /api/(?P<section>auth|workspaces|conversations|github|invitations|notifications)(/| )',
            ),
          ],
        ],
        bars,
      ),
      chart(
        4,
        'Nginx · ответы по HTTP-кодам за интервал',
        [['HTTP {{code}}', nginxCounts('code', '^[^ ]+ [A-Z]+ [^ ]+ (?P<code>[1-5][0-9]{2}) ')]],
        bars,
      ),
    ),
    row(8, logs(5, 'API · ответы 4xx и 5xx', nginxRows(nginxRequests, ' | code=~"[45][0-9]{2}"'), nginxNote)),
    row(8, logs(6, 'API · все запросы приложения', nginxRows(nginxRequests), nginxNote)),
    row(
      8,
      logs(
        7,
        'API · операции HTTP',
        apiRows(' | method!="" | durationMs!="" | route!~"/api/(ready|health)/?"'),
        'Фильтры модуля, операции, уровня, метода и маршрута применяются к записям API.',
      ),
    ),
    row(8, logs(8, 'Socket.IO · обработка событий', apiRows(' | result=~"ok|rejected|error"'))),
    row(
      8,
      logs(
        9,
        'Socket.IO · HTTP-запросы подключения и опроса',
        nginxRows(nginx + ' |~ `^[^ ]+ [A-Z]+ /socket[.]io/? [1-5][0-9]{2} `'),
      ),
    ),
    row(
      8,
      logs(
        10,
        'Проверки стенда · только неуспешные ответы 4xx и 5xx',
        nginxRows(nginx + ' |~ ` /api/(ready|health)/? [45][0-9]{2} `'),
      ),
    ),
    row(
      8,
      logs(
        11,
        'Журнал сервисов · фильтры «Сервис в журнале» и «Текст в журнале»',
        '{environment="dev",service=~"$service",service!=""} |= "$search" !~ ` /api/(ready|health)/? 2.. |"route":"/api/(ready|health)/?","status":2..` !~ ` /grafana/[^ ]* 2.. ` | line_format `[{{.service}}] {{ __line__ }}`',
      ),
    ),
  ],
);

export const dashboards = { overview, resources, application, databases, diagnostics };
if (import.meta.main) {
  const directory = process.argv[2];
  if (!directory) throw new Error('Specify an output directory for Grafana dashboards');
  mkdirSync(directory, { recursive: true });
  for (const [name, config] of Object.entries(dashboards)) {
    const path = join(directory, name + '.json');
    // Grafana can poll the volume while a new release is being prepared.
    writeFileSync(path + '.tmp', JSON.stringify(config, null, 2) + '\n');
    renameSync(path + '.tmp', path);
  }
}
