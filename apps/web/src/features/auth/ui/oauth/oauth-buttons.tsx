"use client";

import { useSearchParams } from "next/navigation";
import { Suspense } from "react";

import { Button } from "@/shared/ui/button";
import { Field, FieldError } from "@/shared/ui/field";
import {
  OAUTH_BUTTON_LABELS,
  VISIBLE_OAUTH_PROVIDERS,
} from "../../config/providers";
import { buildOAuthUrl, oauthErrorMessage } from "../../lib/oauth";
import { providerIcons } from "./provider-icons";
import type { AuthMode } from "../../model/forms/types";

type OAuthButtonListProps = {
  intent: AuthMode;
  returnTo?: string | null;
  error?: string | null;
};

function OAuthButtonList({ intent, returnTo, error }: OAuthButtonListProps) {
  return (
    <Field>
      {error && <FieldError className="text-center">{error}</FieldError>}
      {VISIBLE_OAUTH_PROVIDERS.map((provider) => {
        const Icon = providerIcons[provider.id];
        return (
          // Полный переход, а не next/link: OAuth уходит на бэкенд и к провайдеру.
          <Button
            key={provider.id}
            variant="secondary"
            size="auth"
            className="justify-start"
            nativeButton={false}
            render={<a href={buildOAuthUrl(provider.id, returnTo)} />}
          >
            <Icon data-icon="inline-start" />
            {OAUTH_BUTTON_LABELS[intent](provider.name)}
          </Button>
        );
      })}
    </Field>
  );
}

function OAuthButtonsFromUrl({ intent }: { intent: AuthMode }) {
  const searchParams = useSearchParams();
  return (
    <OAuthButtonList
      intent={intent}
      returnTo={searchParams.get("returnTo")}
      error={oauthErrorMessage(searchParams.get("error"))}
    />
  );
}

/**
 * Кнопки входа через OAuth-провайдеров. returnTo и код ошибки берутся из URL
 * (/login?returnTo=/chats, /login?error=access_denied). useSearchParams
 * требует Suspense, иначе страница не пререндерится, поэтому до гидрации
 * показываем те же кнопки с возвратом на главную.
 */
export function OAuthButtons({ intent }: { intent: AuthMode }) {
  return (
    <Suspense fallback={<OAuthButtonList intent={intent} />}>
      <OAuthButtonsFromUrl intent={intent} />
    </Suspense>
  );
}
