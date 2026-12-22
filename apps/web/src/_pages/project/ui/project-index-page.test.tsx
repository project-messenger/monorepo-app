import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { server } from "@/shared/api/mocks/node";
import { API_URL, ROUTES } from "@/shared/config";

import { ProjectIndexPage } from "./project-index-page";

const replace = vi.fn();
vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace }),
}));

const workspaceId = "6f1c1c3e-0000-4000-8000-000000000301";
const projectId = "6f1c1c3e-0000-4000-8000-000000000302";
const channelId = "6f1c1c3e-0000-4000-8000-000000000303";

function channelsPath() {
  return `${API_URL}/api/workspaces/${workspaceId}/projects/${projectId}/channels`;
}

function renderPage() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <ProjectIndexPage workspaceId={workspaceId} projectId={projectId} />
    </QueryClientProvider>,
  );
}

describe("ProjectIndexPage", () => {
  beforeEach(() => {
    replace.mockClear();
  });

  it("ведёт в первый доступный канал проекта", async () => {
    server.use(
      http.get(channelsPath(), () =>
        HttpResponse.json([
          {
            id: "private-channel",
            workspaceId,
            projectId,
            name: "Закрытый",
            isPrivate: true,
            isMember: false,
            lastChangeSeq: "0",
            lastMessageAt: null,
            createdAt: "2026-12-22T10:00:00Z",
          },
          {
            id: channelId,
            workspaceId,
            projectId,
            name: "Обсуждения",
            isPrivate: false,
            isMember: true,
            lastChangeSeq: "0",
            lastMessageAt: null,
            createdAt: "2026-12-22T10:00:00Z",
          },
        ]),
      ),
    );

    renderPage();

    await waitFor(() =>
      expect(replace).toHaveBeenCalledWith(
        ROUTES.workspaceProjectChannel(workspaceId, projectId, channelId),
      ),
    );
    expect(screen.getByText("Открываем проект…")).toBeInTheDocument();
  });

  it("ведёт на доску, если доступных каналов нет", async () => {
    server.use(http.get(channelsPath(), () => HttpResponse.json([])));

    renderPage();

    await waitFor(() =>
      expect(replace).toHaveBeenCalledWith(
        ROUTES.workspaceProjectBoard(workspaceId, projectId),
      ),
    );
  });

  it("ведёт на доску при ошибке загрузки каналов", async () => {
    server.use(
      http.get(channelsPath(), () =>
        HttpResponse.json({ message: "error" }, { status: 503 }),
      ),
    );

    renderPage();

    await waitFor(() =>
      expect(replace).toHaveBeenCalledWith(
        ROUTES.workspaceProjectBoard(workspaceId, projectId),
      ),
    );
  });
});
