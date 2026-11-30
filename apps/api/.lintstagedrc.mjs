// lint-staged ставится в корне монорепы и для файлов apps/api берёт этот конфиг
// (ближайший к файлу). Задачи lint-staged запускает из корня репозитория, поэтому
// oxlint и Prettier явно вызываются из apps/api: там их конфиги и бинарники.
const apiDir = import.meta.dirname.replaceAll("\\", "/");

const inApi = (command, files) =>
  `pnpm --dir "${apiDir}" exec ${command} ${files.map((file) => `"${file}"`).join(" ")}`;

const config = {
  // --type-aware нужен для правил вроде no-floating-promises: без него oxlint их
  // не проверяет. На отдельных файлах он работает быстро (меньше секунды).
  // Ошибка oxlint останавливает коммит; Prettier форматирует и добавляет правки.
  "*.ts": (files) => [inApi("oxlint --type-aware", files), inApi("prettier --write", files)],
};

export default config;
