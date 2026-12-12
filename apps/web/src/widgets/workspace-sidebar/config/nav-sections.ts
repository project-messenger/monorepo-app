// Пункты сайдбара по макету «Участники и приглашения». В «Проектах» заголовок
// уже с рабочей «+» (страница создания проекта), остальные разделы пока живут
// без бэкенда: рисуем их на месте и показываем неактивными, чтобы каркас
// совпадал с макетом (docs/backlog/workspace-ui.md).

export type SidebarNavItem = {
  id: string;
  label: string;
  /** Счётчик справа: задачи «Моя работа», уведомления, непрочитанные. */
  count?: number;
  /** Точка-аватар у личных сообщений. */
  avatar?: boolean;
  /** Раскрыт ли узел проекта; `undefined` — у пункта нет детей. */
  expanded?: boolean;
  children?: SidebarNavItem[];
};

/** Действие-иконка справа от заголовка секции. */
export type SidebarSectionAction = {
  id: "create-project";
  /** Текст для aria-label иконки. */
  label: string;
};

export type SidebarNavSection = {
  id: string;
  /** Заголовок секции; у верхнего блока пунктов его нет. */
  label?: string;
  action?: SidebarSectionAction;
  items: SidebarNavItem[];
};

export const SIDEBAR_NAV_SECTIONS: SidebarNavSection[] = [
  {
    id: "main",
    items: [
      { id: "my-work", label: "Моя работа", count: 6 },
      { id: "notifications", label: "Уведомления", count: 3 },
      { id: "ai-assistant", label: "ИИ-помощник" },
      { id: "search", label: "Поиск" },
    ],
  },
  {
    id: "projects",
    label: "Проекты",
    action: { id: "create-project", label: "Создать проект" },
    items: [
      {
        id: "project-web",
        label: "Веб-платформа",
        expanded: true,
        children: [
          { id: "project-web-dev", label: "# разработка" },
          { id: "project-web-releases", label: "# релизы" },
          { id: "project-web-board", label: "Доска задач" },
          { id: "project-web-standups", label: "Стендапы" },
          { id: "project-web-decisions", label: "Решения" },
          { id: "project-web-github", label: "GitHub" },
        ],
      },
      {
        id: "project-mobile",
        label: "Мобильное приложение",
        expanded: false,
      },
    ],
  },
  {
    id: "direct-messages",
    label: "Личные сообщения",
    items: [
      { id: "dm-maxim", label: "Максим Волков", avatar: true },
      { id: "dm-design", label: "Дизайн и фронтенд", avatar: true, count: 2 },
    ],
  },
];
