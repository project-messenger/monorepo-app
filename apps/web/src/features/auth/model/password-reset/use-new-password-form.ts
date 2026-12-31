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

import { AUTH_TOAST_OPTIONS } from "../../config/auth";
import { passwordResetCopy } from "../../config/password-reset";
import {
  getSessionVersion,
  setSessionNeedsVerification,
  hasSessionBeenReplacedSince,
} from "../session/session-version";
import {
  type NewPasswordData,
  type NewPasswordFormValues,
  newPasswordResolver,
} from "../forms/schemas";
import {
  authErrorCodeOf,
  authServerFieldErrors,
  rateLimitedErrorMessage,
} from "../errors/auth-api-errors";
import { useResetOnPageRestore } from "../forms/use-reset-on-page-restore";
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
    setIsHandlingSubmit(true);
    const submitValidatedForm = validateForm(async (data) => {
      // Capture the authenticated session at the moment the server operation
      // starts. A later login must supersede this reset's reconciliation.
      const sessionVersionAtSubmit = getSessionVersion(queryClient);
      clearErrors("password");

      try {
        await resetPassword.mutateAsync({
          data: { ...data, token },
        });
        const sessionResult = await reconcileSessionAfterReset(
          queryClient,
          sessionVersionAtSubmit,
        );
        if (requestId !== requestGeneration.current) return;
        if (sessionResult === "superseded") return;

        if (sessionResult === "unknown") {
          // Guard blocks protected content after an uncertain `/me` result.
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
          const sessionResult = await reconcileSessionAfterReset(
            queryClient,
            sessionVersionAtSubmit,
          );
          if (requestId !== requestGeneration.current) return;
          if (sessionResult === "superseded") return;
          setCompletionState("request-unknown");
          return;
        }
        if (getSessionVersion(queryClient) !== sessionVersionAtSubmit) return;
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
  expectedSessionVersion: number,
): Promise<"active" | "ended" | "unknown" | "superseded"> {
  const getChangedSessionResult = (): "ended" | "superseded" | null => {
    if (getSessionVersion(queryClient) === expectedSessionVersion) {
      return null;
    }

    if (
      !hasSessionBeenReplacedSince(queryClient, expectedSessionVersion) &&
      queryClient.getQueryData<User | null>(sessionQueryKey) === null
    ) {
      return "ended";
    }

    return "superseded";
  };
  const beforeCancel = getChangedSessionResult();
  if (beforeCancel !== null) {
    return beforeCancel;
  }
  await queryClient.cancelQueries({ queryKey: sessionQueryKey });
  const afterCancel = getChangedSessionResult();
  if (afterCancel !== null) {
    return afterCancel;
  }
  await queryClient.invalidateQueries({ queryKey: sessionQueryKey });
  const afterVerification = getChangedSessionResult();
  if (afterVerification !== null) {
    return afterVerification;
  }

  const sessionState = queryClient.getQueryState(sessionQueryKey);
  const sessionUser = queryClient.getQueryData<User | null>(sessionQueryKey);

  if (sessionState?.error != null || sessionUser === undefined) {
    setSessionNeedsVerification(queryClient, true);
    return "unknown";
  }

  // AuthProvider owns account-owner transitions and cleanup. The reset form
  // only classifies the fresh `/me` result; it must not race the provider by
  // independently starting a second clear/store operation.
  return sessionUser === null ? "ended" : "active";
}

function isUncertainResetResult(error: unknown): boolean {
  return (
    error instanceof TypeError ||
    (error instanceof ApiError && error.status >= 500)
  );
}
