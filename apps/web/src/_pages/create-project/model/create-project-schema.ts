import { z } from "zod";
import { zodResolver } from "@hookform/resolvers/zod";
import { CreateProjectRequest } from "@/shared/api/generated/model";
import { createProjectFieldErrorMessage } from "./error-messages";

// Проверки длины названия приходят из контракта через pipe,
// пустое поле даёт своё сообщение, потому что pipe не запускается,
// если проверка min(1) не прошла.
const requiredText = (message: string) =>
  z.string().trim().min(1, { error: message });

// Название обязательно непустое, ключ дополнительно очищается от пробелов и
// приводится к верхнему регистру, как на сервере; остальное — правила контракта
// `CreateProjectRequest` (длины, формат и число участников не дублируем).
const createProjectSchema = CreateProjectRequest.extend({
  key: requiredText("Введите ключ проекта")
    .transform((value) => value.toUpperCase())
    .pipe(CreateProjectRequest.shape.key),
  name: requiredText("Введите название проекта").pipe(
    CreateProjectRequest.shape.name,
  ),
});

type CreateProjectFormValues = z.input<typeof createProjectSchema>;
type CreateProjectData = z.output<typeof createProjectSchema>;

// Резолвер отдаём вместе со схемой: тексты для ошибок контракта задаются здесь же,
// иначе форма получит английские сообщения Zod. Подключается в `useForm`.
const createProjectResolver = zodResolver(createProjectSchema, {
  error: createProjectFieldErrorMessage,
});

export { createProjectSchema, createProjectResolver };
export type { CreateProjectFormValues, CreateProjectData };
