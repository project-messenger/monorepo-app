"use client";

import { zodResolver } from "@hookform/resolvers/zod";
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

import {
  ASSIGNABLE_ROLE_ITEMS,
  type AssignableRole,
} from "../model/role-items";
import {
  type InviteMemberData,
  type InviteMemberFormValues,
  inviteMemberSchema,
} from "../model/invite-schema";

interface RoleItem {
  value: AssignableRole;
  label: string;
}

interface InviteMemberFormProps {
  /** Отправляет приглашение; `false` — ошибка, поля не сбрасываем. */
  onInvite: (data: InviteMemberData) => Promise<boolean>;
  isPending?: boolean;
  roleItems?: RoleItem[];
}

function InviteMemberForm({
  onInvite,
  isPending = false,
  roleItems = ASSIGNABLE_ROLE_ITEMS,
}: InviteMemberFormProps) {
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
    resolver: zodResolver(inviteMemberSchema),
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

      <Button
        type="submit"
        size="app"
        className="h-12 md:self-end"
        disabled={isPending}
      >
        {isPending ? "Отправляем…" : "Отправить"}
      </Button>
    </form>
  );
}

export { InviteMemberForm };
export type { InviteMemberFormProps };
