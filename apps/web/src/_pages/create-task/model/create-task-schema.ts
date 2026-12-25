import { z } from "zod";
import { zodResolver } from "@hookform/resolvers/zod";
import { CreateTaskRequest } from "@/shared/api/generated/model";
import type { CreateTaskRequest as CreateTaskRequestData } from "@/shared/api";
import { NO_ASSIGNEE_VALUE } from "../config/create-task";
import { createTaskFieldErrorMessage } from "./error-messages";

const NO_NUL_MESSAGE = "Текст не должен содержать нулевой символ";
const TITLE_REQUIRED_MESSAGE = "Введите название задачи";
const CHECKLIST_ITEM_REQUIRED_MESSAGE = "Введите текст пункта чеклиста";
const DUE_DATE_YEAR_MESSAGE = "Год срока должен быть не меньше 0001";

const hasNoNul = (value: string) => !value.includes("\u0000");

const checklistItemContractShape =
  CreateTaskRequest.shape.checklist.unwrap().element.shape.text;

export const checklistItemSchema = z.object({
  text: z
    .string()
    .trim()
    .min(1, { error: CHECKLIST_ITEM_REQUIRED_MESSAGE })
    .refine(hasNoNul, { message: NO_NUL_MESSAGE })
    .pipe(checklistItemContractShape),
  isDone: z.boolean().optional(),
});

export const checklistDraftSchema = checklistItemSchema.shape.text;

export const createTaskSchema = z.object({
  title: z
    .string()
    .trim()
    .min(1, { error: TITLE_REQUIRED_MESSAGE })
    .refine(hasNoNul, { message: NO_NUL_MESSAGE })
    .pipe(CreateTaskRequest.shape.title),
  description: z
    .string()
    .trim()
    .refine(hasNoNul, { message: NO_NUL_MESSAGE })
    .transform((value) => (value === "" ? undefined : value))
    .pipe(CreateTaskRequest.shape.description),
  statusId: z.string().pipe(CreateTaskRequest.shape.statusId.unwrap()),
  assigneeId: z
    .string()
    .transform((value) => (value === NO_ASSIGNEE_VALUE ? undefined : value))
    .pipe(CreateTaskRequest.shape.assigneeId.unwrap().unwrap().optional()),
  priority: CreateTaskRequest.shape.priority.unwrap(),
  dueDate: z
    .string()
    .trim()
    .refine((value) => value === "" || !value.startsWith("0000-"), {
      message: DUE_DATE_YEAR_MESSAGE,
    })
    .transform((value) => (value === "" ? undefined : value))
    .pipe(CreateTaskRequest.shape.dueDate.unwrap().unwrap().optional()),
  checklist: z
    .array(checklistItemSchema)
    .pipe(CreateTaskRequest.shape.checklist.unwrap()),
});

export type CreateTaskFormValues = z.input<typeof createTaskSchema>;
export type CreateTaskData = z.output<typeof createTaskSchema>;

export const createTaskResolver = zodResolver(createTaskSchema, {
  error: createTaskFieldErrorMessage,
});

export function buildCreateTaskData(
  data: CreateTaskData,
): CreateTaskRequestData {
  return {
    title: data.title,
    statusId: data.statusId,
    priority: data.priority,
    ...(data.description !== undefined
      ? { description: data.description }
      : {}),
    ...(data.assigneeId !== undefined ? { assigneeId: data.assigneeId } : {}),
    ...(data.dueDate !== undefined ? { dueDate: data.dueDate } : {}),
    ...(data.checklist !== undefined && data.checklist.length > 0
      ? {
          checklist: data.checklist.map((item) => ({
            text: item.text,
            isDone: item.isDone ?? false,
          })),
        }
      : {}),
  };
}
