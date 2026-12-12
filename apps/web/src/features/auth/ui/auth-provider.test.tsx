import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { afterEach, describe, expect, it, vi } from "vitest";

import { AuthProvider, useAuth } from "@/features/auth";
import { server } from "@/shared/api/mocks/node";
import { API_URL } from "@/shared/config";

const meUrl = `${API_URL}/api/auth/me`;

const user = {
  id: "6f1c1c3e-0000-4000-8000-000000000000",
  email: "you@company.ru",
  name: "Иван",
};

function Probe() {
  useAuth();
  return <p>ok</p>;
}

function SessionProbe() {
  const session = useAuth();
  return <p>{session.data?.email}</p>;
}

describe("useAuth", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("бросает ошибку, если вызван без AuthProvider", () => {
    vi.spyOn(console, "error").mockImplementation(() => {});

    expect(() => render(<Probe />)).toThrow(/AuthProvider/);
  });

  it("передаёт сессию children через AuthProvider", async () => {
    server.use(http.get(meUrl, () => HttpResponse.json(user)));

    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });

    render(
      <QueryClientProvider client={queryClient}>
        <AuthProvider>
          <SessionProbe />
        </AuthProvider>
      </QueryClientProvider>,
    );

    expect(await screen.findByText(user.email)).toBeInTheDocument();
  });
});
