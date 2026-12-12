import { z } from "zod";
import { zodResolver } from "@hookform/resolvers/zod";
import { CreateProjectRequest } from "@/shared/api/generated/model";
import { createProjectFieldErrorMessage } from "./error-messages";

// Проверки длины названия приходят из контракта через pipe,
// пустое поле даёт своё сообщение, потому что pipe не запускается,
// если проверка min(1) не прошла.
const requiredText = (message: string) =>
  z.string().trim().min(1, { error: message });

// Название обязано быть непустым, остальное — правила контракта `CreateProjectRequest`
// (длины и число участников не дублируем).
const createProjectSchema = CreateProjectRequest.extend({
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
