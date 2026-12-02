// Пункты сайдбара по макету «Участники и приглашения». Разделы ниже
// «Проекты» и «Личные сообщения» пока живут без бэкенда: рисуем их на месте
// и показываем неактивными, чтобы каркас совпадал с макетом
// (docs/backlog/workspace-ui.md).

export interface SidebarNavItem {
  id: string;
  label: string;
  /** Счётчик справа: задачи «Моя работа», уведомления, непрочитанные. */
  count?: number;
  /** Точка-аватар у личных сообщений. */
  avatar?: boolean;
  /** Раскрыт ли узел проекта; `undefined` — у пункта нет детей. */
  expanded?: boolean;
  children?: SidebarNavItem[];
}

export interface SidebarNavSection {
  id: string;
  /** Заголовок секции; у верхнего блока пунктов его нет. */
  label?: string;
  items: SidebarNavItem[];
}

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
