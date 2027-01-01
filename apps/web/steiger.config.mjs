import fsd from "@feature-sliced/steiger-plugin";
import { defineConfig } from "steiger";

export default defineConfig([
  ...fsd.configs.recommended,
  {
    // По гайду FSD для Next.js слои app и pages называются _app и _pages:
    // папку src/pages Next принял бы за Pages Router. Как слои steiger их распознаёт
    // (запрет импортов вверх и между слайсами работает), но считает имена опечаткой.
    files: ["./src/_app/**", "./src/_pages/**"],
    rules: {
      "fsd/typo-in-layer-name": "off",
    },
  },
  {
    // Тесты любого слоя подключают MSW-сервер из @/shared/api/mocks/node.
    // В публичный API shared/api его не кладём: msw/node попал бы в бандл.
    files: ["./src/**/*.test.*"],
    rules: {
      "fsd/no-public-api-sidestep": "off",
    },
  },
  {
    // KAN-111: временное исключение до согласования архитектуры с командой.
    // Открытие личной переписки — самостоятельное пользовательское действие.
    files: ["./src/features/open-direct-message/**"],
    rules: {
      "fsd/insignificant-slice": "warn",
    },
  },
  {
    ignores: ["./src/shared/api/generated/**"],
  },
]);
