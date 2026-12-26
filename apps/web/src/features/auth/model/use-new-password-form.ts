"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import { useForm } from "react-hook-form";

import {
  ApiError,
  sessionQueryKey,
  useAuthControllerResetPassword,
  type User,
} from "@/shared/api";
import { ROUTES } from "@/shared/config";

import { AUTH_TOAST_OPTIONS } from "../config/auth";
import { passwordResetCopy } from "../config/password-reset";
import { clearSession } from "./handle-expired-session";
import { storeSessionUser } from "./store-session-user";
import { newPasswordResolver } from "./schemas";
import type { NewPasswordData, NewPasswordFormValues } from "./schemas";
import {
  authErrorCodeOf,
  authServerFieldErrors,
  rateLimitedErrorMessage,
} from "./auth-api-errors";
import { useResetOnPageRestore } from "./use-reset-on-page-restore";
import { toast } from "sonner";

export function useNewPasswordForm(token: string) {
  const {
    register,
    handleSubmit: validateForm,
    setError,
    clearErrors,
    reset,
    formState: { errors },
  } = useForm<NewPasswordFormValues, unknown, NewPasswordData>({
    resolver: newPasswordResolver,
    defaultValues: { password: "" },
  });
  const resetPassword = useAuthControllerResetPassword();
  const queryClient = useQueryClient();
  const submitInFlight = useRef(false);
  const requestGeneration = useRef(0);
  const currentToken = useRef(token);
  const router = useRouter();
  const [isHandlingSubmit, setIsHandlingSubmit] = useState(false);
  const [completionState, setCompletionState] = useState<
    "active-session" | "session-check-failed" | "request-unknown" | null
  >(null);

  useEffect(() => {
    if (currentToken.current !== token) {
      currentToken.current = token;
      reset({ password: "" });
      setIsHandlingSubmit(false);
      setCompletionState(null);
    }

    return () => {
      requestGeneration.current += 1;
      submitInFlight.current = false;
    };
  }, [reset, token]);

  const onFormSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    if (submitInFlight.current) {
      event.preventDefault();
      return;
    }

    submitInFlight.current = true;
    const requestId = ++requestGeneration.current;
    const previousSessionUser = queryClient.getQueryData<User | null>(
      sessionQueryKey,
    );
    setIsHandlingSubmit(true);
    const submitValidatedForm = validateForm(async (data) => {
      clearErrors("password");

      try {
        await resetPassword.mutateAsync({
          data: { ...data, token },
        });
        const sessionResult = await reconcileSessionAfterReset(
          queryClient,
          previousSessionUser,
        );
        if (requestId !== requestGeneration.current) return;

        if (sessionResult === "unknown") {
          // Guard блокирует protected-контент при ошибке /me; сохраняем
          // сессию, приватный кэш и черновики для повторной проверки.
          setCompletionState("session-check-failed");
          return;
        }
        if (sessionResult === "active") {
          setCompletionState("active-session");
          return;
        }

        toast.success(
          passwordResetCopy.reset.requestSuccess,
          AUTH_TOAST_OPTIONS,
        );
        router.replace(ROUTES.LOGIN);
      } catch (caught) {
        if (isUncertainResetResult(caught)) {
          await reconcileSessionAfterReset(queryClient, previousSessionUser);
          if (requestId !== requestGeneration.current) return;
          setCompletionState("request-unknown");
          return;
        }
        if (requestId !== requestGeneration.current) return;

        const errorCode = authErrorCodeOf(caught);
        if (errorCode === "validation_failed") {
          const passwordError = authServerFieldErrors(caught)?.password;
          if (passwordError) {
            setError("password", { type: "server", message: passwordError });
            return;
          }
        } else if (errorCode === "invalid_reset_token") {
          router.replace(ROUTES.RESET_PASSWORD);
          return;
        }

        toast.error(
          errorCode === "rate_limited"
            ? rateLimitedErrorMessage
            : passwordResetCopy.reset.requestError,
          AUTH_TOAST_OPTIONS,
        );
      }
    });

    void submitValidatedForm(event).finally(() => {
      if (requestId === requestGeneration.current) {
        submitInFlight.current = false;
        setIsHandlingSubmit(false);
      }
    });
  };

  const passwordField = register("password", {
    onChange: () => {
      clearErrors("password");
    },
  });

  const resetForm = useCallback(() => {
    requestGeneration.current += 1;
    submitInFlight.current = false;
    setIsHandlingSubmit(false);
    reset({ password: "" });
  }, [reset]);
  useResetOnPageRestore(resetForm);

  return {
    passwordField,
    passwordError: errors.password,
    isPending: resetPassword.isPending || isHandlingSubmit,
    completionState,
    onFormSubmit,
  };
}

async function reconcileSessionAfterReset(
  queryClient: ReturnType<typeof useQueryClient>,
  previousSessionUser: User | null | undefined,
): Promise<"active" | "ended" | "unknown"> {
  await queryClient.cancelQueries({ queryKey: sessionQueryKey });
  await queryClient.invalidateQueries({ queryKey: sessionQueryKey });

  const sessionState = queryClient.getQueryState(sessionQueryKey);
  const sessionUser = queryClient.getQueryData<User | null>(sessionQueryKey);
  if (sessionState?.error != null || sessionUser === undefined)
    return "unknown";
  if (sessionUser === null) {
    await clearSession(queryClient);
    return "ended";
  }
  if (previousSessionUser?.id !== sessionUser.id) {
    await storeSessionUser(queryClient, sessionUser);
  }
  return "active";
}

function isUncertainResetResult(error: unknown): boolean {
  return (
    error instanceof TypeError ||
    (error instanceof ApiError && error.status >= 500)
  );
}
