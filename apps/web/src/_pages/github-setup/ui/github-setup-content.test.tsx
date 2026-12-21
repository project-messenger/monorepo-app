import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";

import { server } from "@/shared/api/mocks/node";
import { API_URL } from "@/shared/config";

import {
  GITHUB_SETUP_TEXTS,
  githubSetupProjectHref,
} from "../model/github-setup";
import { GithubSetupContent } from "./github-setup-content";

const workspaceId = "6f1c1c3e-0000-4000-8000-000000000011";
const projectId = "6f1c1c3e-0000-4000-8000-000000000012";

function renderContent(installationId?: string) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <GithubSetupContent installationId={installationId} />
    </QueryClientProvider>,
  );
}

describe("GithubSetupContent", () => {
  it("показывает ID установки и ссылки на настройки проектов", async () => {
    server.use(
      http.get(`${API_URL}/api/workspaces`, () =>
        HttpResponse.json([
          { id: workspaceId, name: "Orbital", role: "owner" },
        ]),
      ),
      http.get(`${API_URL}/api/workspaces/${workspaceId}/projects`, () =>
        HttpResponse.json([
          {
            id: projectId,
            key: "GIT",
            name: "Веб-платформа",
            description: "",
            role: "project_admin",
          },
          {
            id: "6f1c1c3e-0000-4000-8000-000000000013",
            key: "DEV",
            name: "Только разработчик",
            description: "",
            role: "developer",
          },
        ]),
      ),
    );

    renderContent("555666777");

    expect(
      await screen.findByText("ID установки: 555666777"),
    ).toBeInTheDocument();
    const link = await screen.findByRole("link", {
      name: /Веб-платформа/,
    });
    expect(link).toHaveAttribute(
      "href",
      `/${workspaceId}/projects/${projectId}?tab=github&installationId=555666777`,
    );
    expect(
      screen.queryByRole("link", { name: /Только разработчик/ }),
    ).toBeNull();
  });

  it("без ID установки предлагает ввести его в настройках проекта", async () => {
    server.use(
      http.get(`${API_URL}/api/workspaces`, () => HttpResponse.json([])),
    );

    renderContent();

    expect(
      await screen.findByText(GITHUB_SETUP_TEXTS.missingInstallation),
    ).toBeInTheDocument();
    expect(
      await screen.findByText(GITHUB_SETUP_TEXTS.workspacesEmpty),
    ).toBeInTheDocument();
  });

  it("строит ссылку без installationId, когда его нет", () => {
    expect(githubSetupProjectHref("w", "p", undefined)).toBe(
      "/w/projects/p?tab=github",
    );
  });
});
