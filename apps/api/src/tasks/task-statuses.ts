/**
 * The default columns of every project (KAN-122). The migration
 * `20261219213844_steady_anthem` inserts the same rows for projects that
 * existed before the tasks feature; keep the names and positions in sync.
 */
export const DEFAULT_TASK_STATUSES = [
  { name: 'Нужно сделать', position: '1024' },
  { name: 'В работе', position: '2048' },
  { name: 'На проверке', position: '3072' },
  { name: 'Готово', position: '4096' },
] as const;

/** The gap between neighboring task/checklist items/status positions. */
export const POSITION_STEP = 1024n;
