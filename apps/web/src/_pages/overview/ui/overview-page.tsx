"use client";

import { useState } from "react";
import NextLink from "next/link";
import { ChevronDownIcon } from "lucide-react";

import { Button } from "@/shared/ui/button";
import { Card } from "@/shared/ui/card";
import { Logo } from "@/shared/ui/logo";
import { Typography } from "@/shared/ui/typography";
import { WorkspaceSwitcher } from "@/shared/ui/workspace-switcher";
import { ROUTES } from "@/shared/config";

import { overviewSteps } from "../config/steps";
import { useOverview } from "../model/use-overview";

function OverviewPage() {
  const {
    session,
    workspaces,
    invitations,
    accept,
    decline,
    logout,
    notice,
    respond,
    unauthorized,
  } = useOverview();
  const [menuOpen, setMenuOpen] = useState(false);

  if (session.isPending)
    return (
      <p role="status" className="p-8">
        Загрузка…
      </p>
    );
  if (session.isError)
    return (
      <div className="p-8">
        <p role="alert">Не удалось проверить сессию.</p>
        <Button onClick={() => void session.refetch()}>Повторить</Button>
      </div>
    );
  if (!session.data || unauthorized)
    return (
      <p role="status" className="p-8">
        Переход на страницу входа…
      </p>
    );

  const loading = workspaces.isPending || invitations.isPending;
  const dataError = workspaces.isError || invitations.isError;
  const pending = accept.isPending || decline.isPending;
  const hasInvitations = !!invitations.data?.length;
  const hasWorkspaces = !!workspaces.data?.length;

  return (
    <div className="min-h-dvh min-w-0 bg-background text-foreground lg:grid lg:grid-cols-[15rem_minmax(0,1fr)]">
      <aside
        aria-label="Навигация обзора"
        className="flex min-w-0 flex-col gap-6 bg-sidebar px-4 py-6 text-sidebar-foreground lg:min-h-dvh"
      >
        <NextLink
          href={ROUTES.OVERVIEW}
          className="ml-1.5 inline-flex w-fit rounded-sm text-sidebar-foreground outline-none focus-visible:ring-3 focus-visible:ring-sidebar-ring"
        >
          <Logo />
        </NextLink>
        <div>
          <WorkspaceSwitcher
            className="text-sidebar-foreground"
            aria-expanded={menuOpen}
            aria-controls="overview-workspaces"
            onClick={() => setMenuOpen(!menuOpen)}
          >
            Пространства
          </WorkspaceSwitcher>
          {menuOpen && (
            <div
              id="overview-workspaces"
              className="mt-3 space-y-3 rounded-lg bg-sidebar-accent p-3"
            >
              {/* TODO(KAN-68): подключить создание и выбор пространства после согласования маршрутов. */}
              <Button
                disabled
                variant="sidebar-accent"
                className="w-full whitespace-normal"
              >
                Создать пространство
              </Button>
              {workspaces.isPending ? (
                <p>Загрузка пространств…</p>
              ) : workspaces.isError ? (
                <p>Не удалось загрузить пространства.</p>
              ) : hasWorkspaces ? (
                <ul className="space-y-2">
                  {workspaces.data?.map((workspace) => (
                    <li key={workspace.id} className="wrap-anywhere">
                      <span>{workspace.name}</span>
                    </li>
                  ))}
                </ul>
              ) : (
                <Typography variant="body-small">
                  Нет доступных пространств
                </Typography>
              )}
            </div>
          )}
        </div>
        <div className="space-y-3 lg:mt-auto">
          {/* TODO(KAN-68): личные настройки — отдельный экран, URL ещё не согласован. */}
          <Button disabled variant="ghost" className="text-sidebar-foreground">
            Личные настройки
          </Button>
          <details className="group/profile">
            <summary className="flex cursor-pointer list-none items-center gap-2 rounded-sm px-2 text-body-small outline-none focus-visible:ring-3 focus-visible:ring-sidebar-ring">
              <span aria-hidden="true">●</span>
              <span className="min-w-0 flex-1 wrap-anywhere">
                {session.data.name}
              </span>
              <ChevronDownIcon aria-hidden="true" className="size-4 shrink-0" />
            </summary>
            <Button
              className="mt-3 w-full"
              variant="sidebar-accent"
              disabled={logout.isPending}
              onClick={() => logout.mutate()}
            >
              {logout.isPending ? "Выходим…" : "Выйти"}
            </Button>
          </details>
          {logout.isError && (
            <p role="alert">Не удалось выйти. Попробуйте ещё раз.</p>
          )}
        </div>
      </aside>
      <main className="min-w-0 px-4 py-8 sm:px-8 lg:py-16">
        <Typography as="h1" variant="heading-page">
          Соберите команду в одном месте
        </Typography>
        <Typography
          className="mt-4 text-muted-foreground"
          variant="body-landing"
        >
          {hasInvitations
            ? "Создайте своё пространство или примите приглашение команды."
            : hasWorkspaces
              ? "Переключайтесь между командами через меню «Пространства» или создайте новую."
              : "Создайте пространство для своей команды — здесь начнётся совместная работа."}
        </Typography>
        <ol className="mt-16 grid gap-6 xl:grid-cols-2 xl:gap-10">
          {overviewSteps.map((step) => (
            <li key={step.title} className="min-w-0">
              <Card className="min-h-[7.6875rem] gap-3 rounded-[0.625rem] border-0 bg-surface px-5 py-4.5">
                <Typography as="h2" variant="heading-subsection">
                  {step.title}
                </Typography>
                <Typography variant="body" className="text-muted-foreground">
                  {step.lines.map((line) => (
                    <span className="block" key={line}>
                      {line}
                    </span>
                  ))}
                </Typography>
              </Card>
            </li>
          ))}
        </ol>
        {/* TODO(KAN-68): экран 04 и его маршрут — отдельная задача. */}
        <Button size="landing" disabled className="mt-6 w-full sm:w-[16.25rem]">
          Создать пространство
        </Button>
        <section
          aria-label="Пространства и приглашения"
          className="mt-[4.375rem]"
        >
          {notice && (
            <p role="status" className="mb-4 text-primary">
              {notice}
            </p>
          )}
          {dataError ? (
            <div>
              <p role="alert">
                Не удалось загрузить пространства и приглашения.
              </p>
              <Button
                className="mt-3"
                onClick={() => {
                  void workspaces.refetch();
                  void invitations.refetch();
                }}
              >
                Повторить
              </Button>
            </div>
          ) : loading ? (
            <p role="status">Загрузка пространств и приглашений…</p>
          ) : (
            <>
              {hasInvitations ? (
                <>
                  <Typography as="h2" variant="heading-section">
                    Входящие приглашения ({invitations.data?.length})
                  </Typography>
                  <Typography className="mt-2 text-muted-foreground">
                    Выберите команду — создавать новое пространство не
                    обязательно.
                  </Typography>
                  <ul className="mt-8 space-y-4">
                    {invitations.data?.map((invitation) => (
                      <li key={invitation.id}>
                        <Card className="flex-col gap-4 rounded-[0.625rem] border-0 bg-surface px-6 py-5 lg:flex-row lg:items-center lg:justify-between">
                          <div className="min-w-0">
                            <Typography
                              as="h3"
                              variant="heading-subsection"
                              className="wrap-anywhere"
                            >
                              {invitation.workspace.name}
                            </Typography>
                            <Typography className="mt-3 text-muted-foreground">
                              Приглашение в пространство команды
                            </Typography>
                          </div>
                          <div className="flex flex-wrap gap-4 lg:gap-10">
                            <Button
                              className="w-full sm:w-[9.375rem]"
                              variant="secondary"
                              size="app"
                              disabled={pending}
                              aria-label={`Отклонить приглашение в ${invitation.workspace.name}`}
                              onClick={() => respond(invitation.id, "decline")}
                            >
                              Отклонить
                            </Button>
                            <Button
                              className="w-full sm:w-[9.375rem]"
                              size="app"
                              disabled={pending}
                              aria-label={`Принять приглашение в ${invitation.workspace.name}`}
                              onClick={() => respond(invitation.id, "accept")}
                            >
                              Принять
                            </Button>
                          </div>
                        </Card>
                      </li>
                    ))}
                  </ul>
                  <Typography
                    variant="body-small"
                    className="mt-6 text-muted-foreground"
                  >
                    Можно создать своё пространство и принять приглашения позже.
                  </Typography>
                </>
              ) : (
                <Typography className="text-muted-foreground">
                  {hasWorkspaces
                    ? "Доступные пространства — в меню «Пространства» слева."
                    : "Пока нет пространств. Начните со своей команды — это займёт всего пару минут."}
                </Typography>
              )}
            </>
          )}
          {(accept.isError || decline.isError) && (
            <p role="alert" className="mt-4 text-destructive">
              Не удалось обработать приглашение. Возможно, оно уже не действует.
              Попробуйте ещё раз.
            </p>
          )}
        </section>
      </main>
    </div>
  );
}

export { OverviewPage };
