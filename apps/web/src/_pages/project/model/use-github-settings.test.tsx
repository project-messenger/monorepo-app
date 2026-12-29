import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  getGithubControllerFindSettingsQueryKey,
  type GithubSettings,
} from "@/shared/api";
import { server } from "@/shared/api/mocks/node";
import { API_URL } from "@/shared/config";

import { useGithubUnlinkAccount } from "./use-github-settings";

const { toastError, toastSuccess } = vi.hoisted(() => ({
  toastError: vi.fn(),
  toastSuccess: vi.fn(),
}));
vi.mock("sonner", () => ({
  toast: { error: toastError, success: toastSuccess },
}));

const workspaceId = "6f1c1c3e-0000-4000-8000-000000000001";
const projectId = "6f1c1c3e-0000-4000-8000-000000000002";
const otherProjectId = "6f1c1c3e-0000-4000-8000-000000000009";

function settings(installUrl: string): GithubSettings {
  return {
    configured: true,
    installUrl,
    viewer: { githubLogin: "octocat", githubLinked: true, hasPassword: true },
    connection: null,
  };
}

describe("useGithubUnlinkAccount", () => {
  beforeEach(() => {
    toastError.mockClear();
    toastSuccess.mockClear();
  });

  it("обновляет настройки GitHub всех закэшированных проектов после отвязки", async () => {
    server.use(
      http.delete(
        `${API_URL}/api/auth/github/link`,
        () => new HttpResponse(null, { status: 204 }),
      ),
    );
    const queryClient = new QueryClient({
      defaultOptions: {
        queries: { retry: false },
        mutations: { retry: false },
      },
    });
    const currentKey = getGithubControllerFindSettingsQueryKey(
      workspaceId,
      projectId,
    );
    const otherKey = getGithubControllerFindSettingsQueryKey(
      workspaceId,
      otherProjectId,
    );
    queryClient.setQueryData(currentKey, settings("https://example.test/a"));
    queryClient.setQueryData(otherKey, settings("https://example.test/b"));
    const { result } = renderHook(() => useGithubUnlinkAccount(), {
      wrapper: ({ children }) => (
        <QueryClientProvider client={queryClient}>
          {children}
        </QueryClientProvider>
      ),
    });

    await act(() => result.current.unlink());

    expect(queryClient.getQueryData(currentKey)).toMatchObject({
      installUrl: "https://example.test/a",
      viewer: { githubLogin: null, githubLinked: false, hasPassword: true },
    });
    expect(queryClient.getQueryData(otherKey)).toMatchObject({
      installUrl: "https://example.test/b",
      viewer: { githubLogin: null, githubLinked: false, hasPassword: true },
    });
    expect(toastSuccess).toHaveBeenCalledWith("GitHub-аккаунт отключён");
  });
});
