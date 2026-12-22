import type { ProjectRole } from "@/shared/api";

// Типы разделов сайдбара: секции собирает `model/use-sidebar-nav-data` из API
// выбранного пространства (проекты и личные сообщения). Мок-константа
// SIDEBAR_NAV_SECTIONS удалена вместе с пунктами без бэкенда.

export type SidebarNavItem = {
  /** Стабильный ключ сущности (проекта, переписки). */
  id: string;
  /** Имя проекта или собеседника. */
  label: string;
  /** Ссылка на страницу. */
  href: string;
};

/** Пункт проекта верхнего уровня: от роли зависит доступность GitHub. */
export type SidebarProjectItem = SidebarNavItem & {
  role: ProjectRole | null;
};

/** Действие-иконка справа от заголовка секции. */
export type SidebarSectionAction = {
  id: "create-project";
  /** Текст для aria-label иконки. */
  label: string;
};

export type SidebarNavSection<Item extends SidebarNavItem = SidebarNavItem> = {
  id: string;
  /** Заголовок секции; у верхнего блока пунктов его нет. */
  label?: string;
  action?: SidebarSectionAction;
  items: Item[];
};
