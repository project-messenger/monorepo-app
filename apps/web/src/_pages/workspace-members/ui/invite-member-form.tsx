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

import { ASSIGNABLE_ROLE_ITEMS } from "../model/role-items";
import {
  type InviteMemberData,
  type InviteMemberFormValues,
  inviteMemberSchema,
} from "../model/invite-schema";

const defaultValues: InviteMemberFormValues = { email: "", role: "member" };

interface InviteMemberFormProps {
  onInvite: (data: InviteMemberData) => void;
}

function InviteMemberForm({ onInvite }: InviteMemberFormProps) {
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

  // TODO: подключить бэкенд приглашений
  function onSubmit(data: InviteMemberData) {
    onInvite(data);
    reset(defaultValues);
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
              items={ASSIGNABLE_ROLE_ITEMS}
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
                {ASSIGNABLE_ROLE_ITEMS.map((item) => (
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

      <Button type="submit" size="app" className="h-12 md:self-end">
        Отправить
      </Button>
    </form>
  );
}

export { InviteMemberForm };
export type { InviteMemberFormProps };
