// Проверка сообщений коммитов: <тип>: <ключ-Jira> <описание изменения>.
// Принятый формат и список типов — docs/workflow.md, раздел «Сообщения коммитов».

const JIRA_PROJECT_KEY = "KAN";

// Типы из docs/workflow.md. Скоуп в формате не предусмотрен, поэтому запрещён ниже.
const COMMIT_TYPES = [
  "feat",
  "fix",
  "docs",
  "style",
  "refactor",
  "perf",
  "test",
  "build",
  "ci",
  "chore",
  "revert",
];

const jiraKeyPlugin = {
  rules: {
    "jira-key": ({ subject }) => {
      // Пустой subject отклонит встроенное правило subject-empty.
      if (typeof subject !== "string" || subject.trim() === "") {
        return [true];
      }

      const startsWithKey = new RegExp(`^${JIRA_PROJECT_KEY}-\\d+ \\S`).test(subject);

      return [
        startsWithKey,
        `subject must start with the Jira issue key and a description, e.g. "${JIRA_PROJECT_KEY}-67 add commit message check"`,
      ];
    },
  },
};

export default {
  // Даёт базовые правила Conventional Commits: тип, subject, длина заголовка и т. д.
  extends: ["@commitlint/config-conventional"],
  plugins: [jiraKeyPlugin],
  rules: {
    "type-enum": [2, "always", COMMIT_TYPES],
    "scope-empty": [2, "always"],
    // В config-conventional правило запрещает subject в sentence-case, а он начинается
    // с ключа Jira (KAN-67) — то есть с заглавной буквы. Для нашего формата правило не подходит.
    "subject-case": [0],
    "jira-key": [2, "always"],
  },
};
