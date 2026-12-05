"use client";

import { Controller, useForm } from "react-hook-form";

import { Button } from "@/shared/ui/button";
import { Field, FieldError, FieldLabel } from "@/shared/ui/field";
import { Input } from "@/shared/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/shared/ui/select";
import { Typography } from "@/shared/ui/typography";

import {
  ASSIGNABLE_ROLE_ITEMS,
  type AssignableRole,
} from "../model/role-items";
import {
  type InviteMemberData,
  type InviteMemberFormValues,
  inviteMemberResolver,
} from "../model/invite-schema";

type RoleItem = {
  value: AssignableRole;
  label: string;
};

type InviteMemberFormProps = {
  /** Отправляет приглашение; `false` — ошибка, поля не сбрасываем. */
  onInvite: (data: InviteMemberData) => Promise<boolean>;
  isPending?: boolean;
  roleItems?: RoleItem[];
};

function InviteMemberForm(props: InviteMemberFormProps) {
  const {
    onInvite,
    isPending = false,
    roleItems = ASSIGNABLE_ROLE_ITEMS,
  } = props;

  const defaultValues: InviteMemberFormValues = {
    email: "",
    role: roleItems[0]?.value ?? "member",
  };

  const {
    register,
    control,
    handleSubmit,
    reset,
    formState: { errors },
  } = useForm<InviteMemberFormValues, unknown, InviteMemberData>({
    resolver: inviteMemberResolver,
    defaultValues,
  });

  async function onSubmit(data: InviteMemberData) {
    const sent = await onInvite(data);

    if (sent) reset(defaultValues);
  }

  const invalid = (name: keyof InviteMemberFormValues) =>
    !!errors[name] || undefined;

  return (
    <form
      noValidate
      onSubmit={handleSubmit(onSubmit)}
      className="grid gap-4 md:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_auto] md:items-start"
    >
      <Field data-invalid={invalid("email")}>
        <FieldLabel htmlFor="invite-email" className="text-muted-foreground">
          Почта участника
        </FieldLabel>
        <Input
          id="invite-email"
          type="email"
          variant="app"
          autoComplete="email"
          placeholder="name@company.ru"
          aria-invalid={invalid("email")}
          {...register("email")}
        />
        <FieldError errors={[errors.email]} />
      </Field>

      <Controller
        control={control}
        name="role"
        render={({ field }) => (
          <Field data-invalid={invalid("role")}>
            <FieldLabel htmlFor="invite-role" className="text-muted-foreground">
              Роль
            </FieldLabel>
            <Select
              items={roleItems}
              value={field.value}
              onValueChange={(value) => field.onChange(value)}
            >
              <SelectTrigger
                id="invite-role"
                variant="app"
                className="w-full"
                aria-invalid={invalid("role")}
                onBlur={field.onBlur}
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {roleItems.map((item) => (
                  <SelectItem key={item.value} value={item.value}>
                    {item.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <FieldError errors={[errors.role]} />
          </Field>
        )}
      />

      {/* Пустая подпись той же роли, что у полей: кнопка встаёт на линию
          полей и не уезжает вниз, когда под полем появляется ошибка. */}
      <div className="flex flex-col gap-2">
        <Typography
          as="span"
          variant="label-field"
          aria-hidden
          className="invisible"
        >
          Действие
        </Typography>
        <Button type="submit" size="app" className="h-12" disabled={isPending}>
          {isPending ? "Отправляем…" : "Отправить"}
        </Button>
      </div>
    </form>
  );
}

export { InviteMemberForm };
export type { InviteMemberFormProps };
