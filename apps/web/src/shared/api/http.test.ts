import { http, HttpResponse } from "msw";
import { afterEach, describe, expect, it, vi } from "vitest";

import { API_URL } from "@/shared/config";

import { ApiError, apiFetch } from "./http";
import { server } from "./mocks/node";

const user = {
  id: "7f1c3a52-9a0e-4b3a-8f53-2a5f2b6f1e10",
  email: "you@company.ru",
  name: "Иван",
};

afterEach(() => {
  vi.restoreAllMocks();
});

describe("apiFetch", () => {
  it("ходит на адрес бэкенда с cookie и возвращает само тело", async () => {
    // MSW в Node не сохраняет credentials в request, поэтому смотрим,
    // с чем вызван fetch. Шпион пропускает вызов дальше — ответит MSW.
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    server.use(
      http.get(`${API_URL}/api/auth/me`, () => HttpResponse.json(user)),
    );

    await expect(apiFetch("/api/auth/me")).resolves.toEqual(user);
    expect(fetchSpy).toHaveBeenCalledWith(
      `${API_URL}/api/auth/me`,
      expect.objectContaining({ credentials: "include" }),
    );
  });

  it("на 204 возвращает undefined", async () => {
    server.use(
      http.post(
        `${API_URL}/api/auth/logout`,
        () => new HttpResponse(null, { status: 204 }),
      ),
    );

    await expect(
      apiFetch("/api/auth/logout", { method: "POST" }),
    ).resolves.toBeUndefined();
  });

  it("на 4xx бросает ApiError со статусом и телом ответа", async () => {
    const body = {
      statusCode: 409,
      message: "Email уже занят",
      errorCode: "EMAIL_TAKEN",
    };
    server.use(
      http.post(`${API_URL}/api/auth/register`, () =>
        HttpResponse.json(body, { status: 409 }),
      ),
    );

    const error = await apiFetch("/api/auth/register", {
      method: "POST",
    }).catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({
      status: 409,
      body,
      message: "POST /api/auth/register → 409",
    });
  });

  it("на ошибку с телом null кладёт в body undefined", async () => {
    server.use(
      http.get(`${API_URL}/api/auth/me`, () =>
        HttpResponse.json(null, { status: 401 }),
      ),
    );

    const error = await apiFetch("/api/auth/me").catch(
      (caught: unknown) => caught,
    );

    expect(error).toBeInstanceOf(ApiError);
    expect(error).toHaveProperty("body", undefined);
  });

  it("на 5xx без JSON кладёт в body текст ответа", async () => {
    server.use(
      http.get(
        `${API_URL}/api/health`,
        () => new HttpResponse("Bad Gateway", { status: 502 }),
      ),
    );

    await expect(apiFetch("/api/health")).rejects.toMatchObject({
      message: "GET /api/health → 502",
      status: 502,
      body: "Bad Gateway",
    });
  });
});
