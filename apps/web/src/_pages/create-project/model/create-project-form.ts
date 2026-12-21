import { ROUTES } from "@/shared/config";
import { createProjectRequestMembersMax } from "@/shared/api/generated/model/createProjectRequest.zod";
import type { CreateProjectFormValues } from "./create-project-schema";

// Заголовок вкладки браузера и шапки страницы создания проекта.
export const PAGE_TITLE = "Новый проект";

// Большой заголовок над карточкой формы, как в макете.
export const PAGE_HEADING = "Дайте команде общий фокус";

// Ключ проекта: подпись поля и его плейсхолдер.
export const PROJECT_KEY_LABEL = "Ключ проекта";
export const PROJECT_KEY_PLACEHOLDER = "Например, SITE";

// Название проекта: подпись поля и его плейсхолдер.
export const PROJECT_NAME_LABEL = "Название проекта";
export const PROJECT_NAME_PLACEHOLDER = "Введите название проекта";

// Описание проекта: подпись поля и его плейсхолдер.
export const PROJECT_DESCRIPTION_LABEL = "Описание";
export const PROJECT_DESCRIPTION_PLACEHOLDER = "Описание проекта";

// Блок участников проекта: подпись и кнопка добавления участника.
export const PROJECT_MEMBERS_LABEL = "Участники проекта";
export const PROJECT_MEMBERS_ADD_LABEL = "+ Добавить";

// Подписи кнопки отправки (в том числе на время запроса) и кнопки отмены.
export const SUBMIT_PROJECT_LABEL = "Создать проект";
export const SUBMIT_PROJECT_PENDING_LABEL = "Создаём…";
export const CANCEL_PROJECT_LABEL = "Отмена";

// Диалог выбора участников проекта: заголовок, описание, пустое состояние и подписи кнопок.
const MEMBERS_DIALOG_TITLE = "Участники проекта";
const MEMBERS_DIALOG_DESCRIPTION =
  "Выберите коллег, которые сразу попадут в проект. Роль можно изменить позже.";
const MEMBERS_DIALOG_EMPTY = "В пространстве пока нет других участников.";
const MEMBERS_DIALOG_LOADING = "Загружаем участников…";
const MEMBERS_DIALOG_ERROR = "Не удалось загрузить участников.";
const MEMBERS_DIALOG_CONFIRM_LABEL = "Добавить";
const MEMBERS_DIALOG_CONFIRM_COUNT_LABEL = (count: number) =>
  `Добавить (${count})`;

// Пикер участников: подсказка пустого списка и подпись кнопки удаления участника.
const MEMBERS_EMPTY_HINT =
  "Пока никого не добавили — проект можно создать и без участников.";
const MEMBERS_REMOVE_LABEL = "Убрать";
const membersRemoveLabel = (name: string) => `Убрать участника ${name}`;
const MEMBERS_LIMIT_REACHED_HINT = `Нельзя добавить больше ${createProjectRequestMembersMax} участников`;

// Пока не определён текущий пользователь, создателя нельзя исключить из выбора.
const MEMBERS_USER_UNKNOWN_HINT =
  "Не удалось определить пользователя — выбрать участников пока нельзя.";
const MEMBERS_RETRY_LABEL = "Повторить";

// Пустые значения формы: описание и участники необязательны.
const defaultProjectValues: CreateProjectFormValues = {
  key: "",
  name: "",
  description: "",
  members: [],
};

/** Куда вернуться после создания проекта: страница «Команда и доступ» пространства. */
const afterCreateRoute = (workspaceId: string) =>
  ROUTES.workspaceMembers(workspaceId);

export {
  defaultProjectValues,
  afterCreateRoute,
  MEMBERS_DIALOG_TITLE,
  MEMBERS_DIALOG_DESCRIPTION,
  MEMBERS_DIALOG_EMPTY,
  MEMBERS_DIALOG_LOADING,
  MEMBERS_DIALOG_ERROR,
  MEMBERS_DIALOG_CONFIRM_LABEL,
  MEMBERS_DIALOG_CONFIRM_COUNT_LABEL,
  MEMBERS_EMPTY_HINT,
  MEMBERS_REMOVE_LABEL,
  membersRemoveLabel,
  MEMBERS_LIMIT_REACHED_HINT,
  MEMBERS_USER_UNKNOWN_HINT,
  MEMBERS_RETRY_LABEL,
};
