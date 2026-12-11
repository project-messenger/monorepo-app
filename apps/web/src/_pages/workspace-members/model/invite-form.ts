import type { AssignableRole } from "./role-items";
import type { InviteMemberFormValues } from "./invite-schema";

// Подписи и плейсхолдеры формы приглашения вынесены отдельно,
// чтобы форма не содержала текстовых констант.
export const EMAIL_FIELD_LABEL = "Почта участника";
export const EMAIL_PLACEHOLDER = "name@company.ru";
export const ROLE_FIELD_LABEL = "Роль";

// Невидимая подпись той же роли, что у полей: кнопка встаёт на линию
// полей и не уезжает вниз, когда под полем появляется ошибка.
export const SUBMIT_ACTION_LABEL = "Действие";

// Стартовые значения формы, используемые и при инициализации, и при сбросе.
export function defaultInviteValues(
  firstRole: AssignableRole | undefined,
): InviteMemberFormValues {
  return { email: "", role: firstRole ?? "member" };
}
