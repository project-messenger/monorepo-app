// Типы разделов сайдбара.
// Данные проектов выбранного пространства загружаются из API.

export type SidebarNavItem = {
  /** Стабильный ключ проекта. */
  id: string;
  /** Название проекта. */
  label: string;
  /** Ссылка на страницу проекта. */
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
