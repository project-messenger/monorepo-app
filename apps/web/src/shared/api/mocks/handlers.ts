import { http, HttpResponse, type RequestHandler } from "msw";

import { API_URL } from "@/shared/config";

const mockUser = {
  id: "7f1c3a52-9a0e-4b3a-8f53-2a5f2b6f1e10",
  email: "anna@orbital.team",
  name: "Анна Смирнова",
};

async function getRequestEmail(request: Request) {
  const body = (await request.json()) as { email: string };
  return body.email;
}

const authHandlers: RequestHandler[] = [
  http.post(`${API_URL}/api/auth/register`, async ({ request }) =>
    HttpResponse.json(
      { email: await getRequestEmail(request) },
      { status: 202 },
    ),
  ),
  http.post(`${API_URL}/api/auth/login`, async ({ request }) =>
    HttpResponse.json({
      ...mockUser,
      email: await getRequestEmail(request),
    }),
  ),
  http.post(`${API_URL}/api/auth/verify-email`, async ({ request }) =>
    HttpResponse.json({
      ...mockUser,
      email: await getRequestEmail(request),
    }),
  ),
  http.post(
    `${API_URL}/api/auth/verify-email/resend`,
    () => new HttpResponse(null, { status: 204 }),
  ),
];

const workspaceHandlers: RequestHandler[] = [
  http.get(`${API_URL}/api/workspaces/:workspaceId/projects`, () =>
    HttpResponse.json([]),
  ),
  http.get(`${API_URL}/api/workspaces/:workspaceId/direct-messages`, () =>
    HttpResponse.json([]),
  ),
];

// Обработчики MSW по умолчанию для тестов и Storybook.
// В отдельном тесте переопределяются через server.use(...).
export const handlers: RequestHandler[] = [
  ...authHandlers,
  ...workspaceHandlers,
];
