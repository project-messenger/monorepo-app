// Статичный текст правой панели «После создания проекта».
// Имя администратора подставляется из сессии при рендере, поэтому здесь его нет.

/** Шаг-подсказка правой панели: номер, заголовок и описание. */
type AfterCreateStep = {
  id: string;
  number: string;
  title: string;
  description: string;
};

const AFTER_CREATE_TITLE = "После создания проекта";

const AFTER_CREATE_STEPS: AfterCreateStep[] = [
  {
    id: "channels",
    number: "01",
    title: "Создать каналы",
    description:
      "Общие каналы для участников. Закрытые каналы — по приглашению.",
  },
  {
    id: "kanban",
    number: "02",
    title: "Канбан-доска",
    description: "Нужно сделать → В работе → На проверке → Готово",
  },
  {
    id: "context",
    number: "03",
    title: "Контекст команды",
    description:
      "Стендапы, решения и ИИ-помощник. GitHub можно подключить позже.",
  },
];

const AFTER_CREATE_ADMIN_LABEL = "Администратор проекта";

const AFTER_CREATE_ADMIN_HINT = "Управляет каналами и интеграциями.";

export {
  AFTER_CREATE_TITLE,
  AFTER_CREATE_STEPS,
  AFTER_CREATE_ADMIN_LABEL,
  AFTER_CREATE_ADMIN_HINT,
};
export type { AfterCreateStep };
