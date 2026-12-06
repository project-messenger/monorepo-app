import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";

import { server } from "@/shared/api/mocks/node";
import { API_URL } from "@/shared/config";

import { MembersAccess } from "./members-access";

const workspaceId = "6f1c1c3e-0000-4000-8000-000000000001";
const membersUrl = `${API_URL}/api/workspaces/${workspaceId}/members`;
const workspaceUrl = `${API_URL}/api/workspaces/${workspaceId}`;
const invitationsUrl = `${API_URL}/api/workspaces/${workspaceId}/invitations`;

const owner = {
  userId: "6f1c1c3e-0000-4000-8000-000000000001",
  name: "Анна Смирнова",
  email: "anna@orbital.team",
  role: "owner",
  joinedAt: "2026-11-01T10:00:00.000Z",
};
const member = {
  userId: "6f1c1c3e-0000-4000-8000-000000000002",
  name: "Илья Орлов",
  email: "ilya@orbital.team",
  role: "member",
  joinedAt: "2026-11-02T10:00:00.000Z",
};
const invitation = {
  id: "6f1c1c3e-0000-4000-8000-000000000010",
  email: "daria@orbital.team",
  role: "member",
  emailStatus: "sent",
  createdAt: "2026-11-20T10:00:00.000Z",
};

function mockSession(role = "owner") {
  server.use(
    http.get(`${API_URL}/api/auth/me`, () =>
      HttpResponse.json({
        id: owner.userId,
        name: owner.name,
        email: owner.email,
      }),
    ),
    http.get(workspaceUrl, () =>
      HttpResponse.json({ id: workspaceId, name: "Orbital", role }),
    ),
    http.get(membersUrl, () => HttpResponse.json([{ ...owner, role }, member])),
    http.get(invitationsUrl, () => HttpResponse.json([invitation])),
  );
}

function renderPage() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });

  return render(
    <QueryClientProvider client={queryClient}>
      <MembersAccess workspaceId={workspaceId} />
    </QueryClientProvider>,
  );
}

describe("MembersAccess", () => {
  it("показывает участников и счётчики табов из API", async () => {
    mockSession();
    renderPage();

    expect(
      await screen.findByRole("tab", { name: /Участники\s*2/ }),
    ).toHaveAttribute("aria-selected", "true");
    expect(
      screen.getByRole("tab", { name: /Приглашения\s*1/ }),
    ).not.toHaveAttribute("aria-selected", "true");
    expect(screen.getByText("Анна Смирнова")).toBeInTheDocument();
    expect(screen.getByText("Илья Орлов")).toBeInTheDocument();
  });

  it("показывает пустое состояние, если список участников пуст", async () => {
    mockSession();
    server.use(http.get(membersUrl, () => HttpResponse.json([])));
    renderPage();

    expect(
      await screen.findByText("В пространстве пока нет участников."),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("tab", { name: /Участники\s*0/ }),
    ).toBeInTheDocument();
  });

  it("показывает загрузку списка участников внутри таба, не скрывая табы", async () => {
    mockSession();
    server.use(
      http.get(membersUrl, async () => {
        await new Promise((resolve) => setTimeout(resolve, 200));
        return HttpResponse.json([owner, member]);
      }),
    );
    renderPage();

    expect(
      await screen.findByText("Загружаем участников…"),
    ).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: /Участники/ })).toBeInTheDocument();
    expect(
      screen.getByRole("tab", { name: /Приглашения/ }),
    ).toBeInTheDocument();

    expect(await screen.findByText("Илья Орлов")).toBeInTheDocument();
  });

  it("переключается на приглашения и показывает статус письма", async () => {
    mockSession();
    renderPage();

    await userEvent.click(
      await screen.findByRole("tab", { name: /Приглашения/ }),
    );

    expect(await screen.findByText("daria@orbital.team")).toBeInTheDocument();
    expect(screen.getAllByText("Отправлено").length).toBeGreaterThan(0);
    expect(
      screen.getByRole("button", { name: /Отозвать приглашение/ }),
    ).toBeInTheDocument();
  });

  it("отправляет приглашение и обновляет список", async () => {
    mockSession();
    const user = userEvent.setup();
    let created = false;
    server.use(
      http.post(invitationsUrl, () => {
        created = true;
        return HttpResponse.json(
          {
            id: "6f1c1c3e-0000-4000-8000-000000000011",
            email: "petr@orbital.team",
            role: "member",
            emailStatus: "sent",
            createdAt: "2026-12-02T10:00:00.000Z",
          },
          { status: 201 },
        );
      }),
    );
    server.use(
      http.get(invitationsUrl, () =>
        HttpResponse.json(
          created
            ? [
                invitation,
                {
                  id: "6f1c1c3e-0000-4000-8000-000000000011",
                  email: "petr@orbital.team",
                  role: "member",
                  emailStatus: "sent",
                  createdAt: "2026-12-02T10:00:00.000Z",
                },
              ]
            : [invitation],
        ),
      ),
    );
    renderPage();

    await user.type(
      await screen.findByLabelText("Почта участника"),
      "petr@orbital.team",
    );
    await user.click(screen.getByRole("button", { name: "Отправить" }));

    expect(created).toBe(true);
    await user.click(screen.getByRole("tab", { name: /Приглашения/ }));
    expect(await screen.findByText("petr@orbital.team")).toBeInTheDocument();
  });

  it("меняет роль участника через API", async () => {
    mockSession();
    const user = userEvent.setup();
    let patchBody: unknown;
    server.use(
      http.patch(`${membersUrl}/${member.userId}`, async ({ request }) => {
        patchBody = await request.json();
        return HttpResponse.json({ ...member, role: "admin" });
      }),
    );
    renderPage();

    await user.click(
      await screen.findByRole("combobox", {
        name: "Роль участника Илья Орлов",
      }),
    );
    await user.click(
      await screen.findByRole("option", { name: "Администратор" }),
    );

    await waitFor(() => expect(patchBody).toEqual({ role: "admin" }));
  });

  it("удаляет участника через API", async () => {
    mockSession();
    const user = userEvent.setup();
    let deleted = false;
    server.use(
      http.delete(`${membersUrl}/${member.userId}`, () => {
        deleted = true;
        return new HttpResponse(null, { status: 204 });
      }),
    );
    renderPage();

    await user.click(
      await screen.findByRole("button", {
        name: "Удалить участника Илья Орлов",
      }),
    );

    await waitFor(() => expect(deleted).toBe(true));
  });

  it("отзывает приглашение через API", async () => {
    mockSession();
    const user = userEvent.setup();
    let cancelled = false;
    server.use(
      http.delete(`${invitationsUrl}/${invitation.id}`, () => {
        cancelled = true;
        return new HttpResponse(null, { status: 204 });
      }),
    );
    renderPage();

    await user.click(await screen.findByRole("tab", { name: /Приглашения/ }));
    await user.click(
      screen.getByRole("button", {
        name: "Отозвать приглашение для daria@orbital.team",
      }),
    );

    await waitFor(() => expect(cancelled).toBe(true));
  });

  it("участник пространства не видит форму и удаление", async () => {
    mockSession("member");
    renderPage();

    expect(await screen.findByText("Анна Смирнова")).toBeInTheDocument();
    expect(screen.queryByLabelText("Почта участника")).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Удалить участника Илья Орлов" }),
    ).not.toBeInTheDocument();
  });

  it("показывает ошибку, если список не загрузился", async () => {
    mockSession();
    server.use(
      http.get(membersUrl, () =>
        HttpResponse.json(
          { statusCode: 403, message: "Forbidden" },
          { status: 403 },
        ),
      ),
    );
    renderPage();

    expect(
      await screen.findByText("Не удалось загрузить участников"),
    ).toBeInTheDocument();
    expect(screen.getByText("Недостаточно прав")).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: /Участники/ })).toBeInTheDocument();
    // При ошибке счётчик скрыт: members.length — лживый «0».
    expect(
      screen.getByRole("tab", { name: "Участники" }),
    ).not.toHaveTextContent(/\d/);

    await userEvent.click(screen.getByRole("tab", { name: /Приглашения/ }));
    expect(await screen.findByText("daria@orbital.team")).toBeInTheDocument();
  });

  it("не показывает счётчик приглашений, если приглашения не загрузились", async () => {
    mockSession();
    server.use(
      http.get(invitationsUrl, () =>
        HttpResponse.json(
          { statusCode: 500, message: "Internal Server Error" },
          { status: 500 },
        ),
      ),
    );
    renderPage();

    expect(
      await screen.findByRole("tab", { name: "Приглашения" }),
    ).not.toHaveTextContent(/\d/);
    expect(
      screen.getByRole("tab", { name: /Участники\s*2/ }),
    ).toBeInTheDocument();

    await userEvent.click(screen.getByRole("tab", { name: "Приглашения" }));
    expect(
      await screen.findByText("Не удалось загрузить приглашения"),
    ).toBeInTheDocument();
  });

  it("берёт роль из данных пространства, даже если себя нет в списке", async () => {
    mockSession();
    server.use(http.get(membersUrl, () => HttpResponse.json([member])));
    renderPage();

    expect(await screen.findByLabelText("Почта участника")).toBeInTheDocument();
    expect(
      screen.queryByText("Управление доступно владельцу и администратору"),
    ).not.toBeInTheDocument();
  });

  it("показывает ошибку, если пространство не загрузилось", async () => {
    mockSession();
    server.use(
      http.get(workspaceUrl, () =>
        HttpResponse.json(
          { statusCode: 404, message: "Not Found" },
          { status: 404 },
        ),
      ),
    );
    renderPage();

    expect(
      await screen.findByText("Не удалось загрузить пространство"),
    ).toBeInTheDocument();
    expect(screen.getByText("Пространство не найдено")).toBeInTheDocument();
  });

  it("объясняет отсутствие прав, если роль не определена", async () => {
    mockSession();
    server.use(
      http.get(workspaceUrl, () =>
        HttpResponse.json({ id: workspaceId, name: "Orbital" }),
      ),
    );
    renderPage();

    expect(
      await screen.findByText("Управление доступно владельцу и администратору"),
    ).toBeInTheDocument();
    expect(screen.queryByLabelText("Почта участника")).not.toBeInTheDocument();
  });
});
