import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { z, type ZodType } from "zod";
import {
  clientToServerEventDocs,
  serverToClientEventDocs,
} from "../src/socket-docs.ts";

type JsonSchema = {
  $ref?: string;
  $defs?: Readonly<Record<string, JsonSchema>>;
  type?: string | string[];
  format?: string;
  const?: unknown;
  enum?: readonly unknown[];
  anyOf?: readonly JsonSchema[];
  oneOf?: readonly JsonSchema[];
  properties?: Readonly<Record<string, JsonSchema>>;
  required?: readonly string[];
  items?: JsonSchema;
  minLength?: number;
  maxLength?: number;
  pattern?: string;
  description?: string;
};

type EventDoc = {
  summary: string;
  notes?: readonly string[];
  payload: {
    schema: ZodType;
    typeName: string;
    fields: Readonly<Record<string, string>>;
    /** Field description overrides per variant of a union, by discriminator. */
    variantFields?: Readonly<
      Record<string, Readonly<Record<string, string>>>
    >;
  };
  ack?: {
    schema: ZodType;
    typeName: string;
    fields: Readonly<Record<string, string>>;
    errorDescriptions?: Readonly<Record<string, string>>;
  };
};

export const WEBSOCKET_DOCS_PATH = join(
  import.meta.dirname,
  "..",
  "..",
  "..",
  "docs",
  "websocket.md",
);

/** `io: 'input'` for what the client sends, `'output'` for what the server sends. */
function toJsonSchema(schema: ZodType, io: "input" | "output"): JsonSchema {
  const result = z.toJSONSchema(schema, {
    io,
    unrepresentable: "any",
  }) as unknown as JsonSchema;
  // A schema with an `id` meta (e.g. `MessageSchema`) renders as a root `$ref`.
  if (result.$ref?.startsWith("#/$defs/")) {
    const name = result.$ref.split("/").at(-1) ?? "";
    return result.$defs?.[name] ?? result;
  }
  return result;
}

function escapeCell(text: string): string {
  return text.replaceAll("|", "\\|").replaceAll("\n", " ");
}

function literal(value: unknown): string {
  return `\`${String(value)}\``;
}

function renderType(schema: JsonSchema): string {
  if (schema.$ref) return literal(schema.$ref.split("/").at(-1) ?? schema.$ref);
  if ("const" in schema) return literal(schema.const);
  const union = schema.anyOf ?? schema.oneOf;
  if (union) {
    return [...new Set(union.map(renderType))].join(" \\| ");
  }
  if (schema.enum) return schema.enum.map(literal).join(" \\| ");
  if (Array.isArray(schema.type)) {
    return schema.type
      .map((type) => renderType({ ...schema, type }))
      .join(" \\| ");
  }
  switch (schema.type) {
    case "string":
      if (schema.format === "uuid") return literal("uuid");
      if (schema.format === "date-time") return literal("datetime");
      return literal("string");
    case "integer":
    case "number":
      return literal("number");
    case "boolean":
      return literal("boolean");
    case "null":
      return literal("null");
    case "array":
      return `${schema.items ? renderType(schema.items) : literal("unknown")}[]`;
    case "object":
      return literal("object");
    default:
      return literal("unknown");
  }
}

function renderConstraints(schema: JsonSchema): string {
  const union = schema.anyOf ?? schema.oneOf;
  if (union && schema.const === undefined && schema.enum === undefined) {
    return union
      .map(renderConstraints)
      .filter((part) => part !== "")
      .join(", ");
  }
  const parts: string[] = [];
  if (schema.minLength !== undefined && schema.maxLength !== undefined) {
    parts.push(`${schema.minLength}–${schema.maxLength} символов`);
  } else if (schema.minLength !== undefined) {
    parts.push(`не короче ${schema.minLength}`);
  } else if (schema.maxLength !== undefined) {
    parts.push(`не длиннее ${schema.maxLength}`);
  }
  if (schema.pattern && !schema.format) {
    parts.push(`pattern \`${escapeCell(schema.pattern)}\``);
  }
  return parts.join(", ");
}

function resolveRef(
  schema: JsonSchema | undefined,
  defs: Readonly<Record<string, JsonSchema>> | undefined,
): JsonSchema | undefined {
  const prefix = "#/$defs/";
  if (!schema?.$ref?.startsWith(prefix) || !defs) return schema;
  return defs[schema.$ref.slice(prefix.length)] ?? schema;
}

function renderFieldTable(
  schema: JsonSchema,
  descriptions: Readonly<Record<string, string>>,
): string {
  const properties = schema.properties ?? {};
  const required = new Set(schema.required ?? []);
  const rows = Object.entries(properties).map(([name, property]) => {
    const description = descriptions[name] ?? property.description ?? "—";
    return `| \`${name}\` | ${renderType(property)} | ${required.has(name) ? "да" : "нет"} | ${
      renderConstraints(property) || "—"
    } | ${escapeCell(description)} |`;
  });
  return [
    "| Поле | Тип | Обязательно | Ограничения | Описание |",
    "| --- | --- | --- | --- | --- |",
    ...rows,
  ].join("\n");
}

/**
 * Tables for a payload: one table for an object schema, or one per variant of
 * a union (e.g. a discriminated union by `type`).
 */
function renderPayloadTables(
  schema: JsonSchema,
  descriptions: Readonly<Record<string, string>>,
  variantDescriptions?: Readonly<
    Record<string, Readonly<Record<string, string>>>
  >,
): string {
  const union = schema.anyOf ?? schema.oneOf;
  if (!union) return renderFieldTable(schema, descriptions);
  return union
    .map((branch) => {
      const discriminator = branch.properties?.type?.const;
      const title =
        typeof discriminator === "string"
          ? `Вариант \`type: ${discriminator}\`:`
          : "Вариант:";
      const fields =
        typeof discriminator === "string"
          ? { ...descriptions, ...variantDescriptions?.[discriminator] }
          : descriptions;
      return `${title}\n\n${renderFieldTable(branch, fields)}`;
    })
    .join("\n\n");
}

function ackBranch(schema: JsonSchema, ok: boolean): JsonSchema | undefined {
  return (schema.oneOf ?? schema.anyOf ?? []).find(
    (branch) => branch.properties?.ok?.const === ok,
  );
}

function renderClientEvent(name: string, doc: EventDoc): string {
  const payload = toJsonSchema(doc.payload.schema, "input");
  const ack = doc.ack ? toJsonSchema(doc.ack.schema, "output") : undefined;
  const lines = [`### \`${name}\``, "", doc.summary];

  if (doc.notes?.length) {
    lines.push("", ...doc.notes.map((note) => `- ${note}`));
  }

  lines.push(
    "",
    `**Payload — \`${doc.payload.typeName}\`**`,
    "",
    renderFieldTable(payload, doc.payload.fields),
  );

  if (ack && doc.ack) {
    const success = ackBranch(ack, true);
    const failure = ackBranch(ack, false);
    lines.push("", `**Ack — \`${doc.ack.typeName}\`**`);

    if (success) {
      lines.push(
        "",
        "Успех — `ok: true`:",
        "",
        renderFieldTable(success, doc.ack.fields),
      );
    } else {
      lines.push("", renderFieldTable(ack, doc.ack.fields));
    }

    if (failure) {
      const errorSchema = failure.properties?.error;
      const codes = (errorSchema?.enum ?? []).filter(
        (code): code is string => typeof code === "string",
      );
      lines.push("", "Ошибка — `ok: false`:", "");
      if (codes.length > 0) {
        const rows = codes.map(
          (code) =>
            `| \`${code}\` | ${escapeCell(doc.ack?.errorDescriptions?.[code] ?? "—")} |`,
        );
        lines.push(
          "| Код `error` | Что значит и что делать |",
          "| --- | --- |",
          ...rows,
        );
      } else {
        lines.push(renderFieldTable(failure, doc.ack.fields));
      }
    }
  }

  return lines.join("\n");
}

function renderServerEvent(name: string, doc: EventDoc): string {
  const payload = toJsonSchema(doc.payload.schema, "output");
  const lines = [`### \`${name}\``, "", doc.summary];

  if (doc.notes?.length) {
    lines.push("", ...doc.notes.map((note) => `- ${note}`));
  }

  const fields = resolveRef(
    payload.type === "array" && payload.items ? payload.items : payload,
    payload.$defs,
  );
  if (!fields) throw new Error(`No schema for the payload of ${name}`);
  lines.push(
    "",
    `**Payload — \`${doc.payload.typeName}\`**`,
    "",
    renderPayloadTables(
      fields,
      doc.payload.fields,
      doc.payload.variantFields,
    ),
  );

  return lines.join("\n");
}

export function renderSocketDocs(): string {
  const intro = `# События WebSocket (socket.io)

[← к документации](./README.md)

Справочник контракта фронтенд ↔ бэкенд: имена событий, payload, ack и коды ошибок. Страница сгенерирована из реестра
[\`socket-docs.ts\`](../packages/shared/src/socket-docs.ts) и Zod-схем; типы событий —
[\`socket-events.ts\`](../packages/shared/src/socket-events.ts). **Не редактируйте файл вручную**: измените реестр и
выполните \`pnpm --filter @app/shared docs:generate\`.

Подключение, обработка \`connect_error\`, переподключение и синхронизация после разрыва — в
[гайде фронтенда](../apps/web/docs/state-and-data.md#websocket-socketio--realtime) и ADR:
[0018](./adr/0018-websocket-gateway.md), [0019](./adr/0019-direct-messages.md).

- **Клиент → сервер:** \`socket.timeout(ms).emitWithAck(event, payload)\` — возвращает Promise с ack. Таймаут
  обязателен: без него при пропаже связи или отказе сервера Promise не завершится.
- События без ack (например \`typing:set\`) отправляются через \`socket.emit(event, payload)\`: сервер не отвечает.
- **Сервер → клиент:** \`socket.on(event, handler)\`.
- Номера \`seq\` и \`changeSeq\` — десятичные строки (PostgreSQL \`bigint\`): сравнивайте через \`BigInt(a) < BigInt(b)\`,
  не как строки.`;

  const client = Object.entries(clientToServerEventDocs).map(([name, doc]) =>
    renderClientEvent(name, doc as EventDoc),
  );
  const server = Object.entries(serverToClientEventDocs).map(([name, doc]) =>
    renderServerEvent(name, doc as EventDoc),
  );

  return [
    intro,
    "## Клиент → сервер",
    ...client,
    "## Сервер → клиент",
    ...server,
  ]
    .join("\n\n")
    .concat("\n");
}

async function main(): Promise<void> {
  const markdown = renderSocketDocs();
  if (process.argv.includes("--check")) {
    let written: string;
    try {
      written = await readFile(WEBSOCKET_DOCS_PATH, "utf8");
    } catch {
      console.error(`WebSocket docs are missing: ${WEBSOCKET_DOCS_PATH}`);
      process.exitCode = 1;
      return;
    }
    if (written !== markdown) {
      console.error(
        "WebSocket docs are out of date: run 'pnpm --filter @app/shared docs:generate' and commit docs/websocket.md",
      );
      process.exitCode = 1;
      return;
    }
    console.log("WebSocket docs are up to date.");
    return;
  }
  await writeFile(WEBSOCKET_DOCS_PATH, markdown);
  console.log(`WebSocket docs written to ${WEBSOCKET_DOCS_PATH}`);
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  await main();
}
