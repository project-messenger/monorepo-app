import { z } from "zod";
import { zodResolver } from "@hookform/resolvers/zod";
import { CreateInvitationRequest } from "@/shared/api/generated/model";
import { inviteErrorMessage } from "./error-messages";

// Проверки почты (max 254 и regex) приходят из контракта через pipe,
// пустое поле даёт своё сообщение, потому что pipe не запускается,
// если проверка min(1) не прошла. Роль не переопределяем — берём enum из
// контракта, тексты его ошибок задаёт `inviteErrorMessage`.
const requiredText = (message: string) =>
  z.string().trim().min(1, { error: message });

export const inviteMemberSchema = CreateInvitationRequest.extend({
  email: requiredText("Введите почту").pipe(
    CreateInvitationRequest.shape.email,
  ),
});

export type InviteMemberFormValues = z.input<typeof inviteMemberSchema>;
export type InviteMemberData = z.output<typeof inviteMemberSchema>;

// Резолвер отдаём вместе со схемой: тексты для ошибок контракта задаются здесь же,
// иначе форма получит английские сообщения Zod. Подключается в `useForm`.
export const inviteMemberResolver = zodResolver(inviteMemberSchema, {
  error: inviteErrorMessage,
});
