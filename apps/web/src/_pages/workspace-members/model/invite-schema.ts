import { z } from "zod";

// Пустое поле и неверный формат — разные сообщения: pipe запускает z.email()
// только если строка непустая.
const email = z
  .string()
  .trim()
  .min(1, { error: "Введите почту" })
  .pipe(z.email({ error: "Некорректный email" }));

// Владельца назначают передачей владения, приглашением — только Admin и Member.
export const inviteMemberSchema = z.object({
  email,
  role: z.enum(["admin", "member"], { error: "Выберите роль" }),
});

export type InviteMemberFormValues = z.input<typeof inviteMemberSchema>;
export type InviteMemberData = z.output<typeof inviteMemberSchema>;
