// Типы разделов сайдбара: секции собирает `model/use-sidebar-nav-data` из API
// выбранного пространства (проекты и личные сообщения). Мок-константа
// SIDEBAR_NAV_SECTIONS удалена вместе с пунктами без бэкенда.

export type SidebarNavItem = {
  /** Стабильный ключ сущности (проекта, переписки). */
  id: string;
  /** Имя проекта или собеседника. */
  label: string;
  /** Ссылка на будущую страницу. */
  href: string;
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
