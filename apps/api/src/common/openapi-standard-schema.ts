import type { SwaggerDocumentOptions } from '@nestjs/swagger';

type StandardSchemaConverter = NonNullable<
  SwaggerDocumentOptions['standardSchemaConverter']
>;

type JsonObject = Record<string, unknown>;

function isJsonObject(value: unknown): value is JsonObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * OpenAPI 3.0 applies `nullable` only to a `type` in the same Schema Object,
 * and every `allOf` member keeps its own constraints. Zod renders
 * `X.nullable()` for an object or enum as
 * `{ nullable: true, allOf: [{ $ref: ... }] }`: adding a type there is not
 * enough, because the referenced schema still rejects `null`. Replace the
 * `allOf` wrapper with an `anyOf` that keeps the non-null composition and adds
 * an explicit null-only branch (`enum: [null]`), leaving shared definitions
 * non-nullable. Orval recognizes this OpenAPI 3.0 spelling of a nullable
 * composition for the generated client.
 */
function makeNullableCompositionsOas30(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map((item) => makeNullableCompositionsOas30(item));
  }
  if (!isJsonObject(value)) return value;
  const result: JsonObject = {};
  for (const [key, child] of Object.entries(value)) {
    result[key] = makeNullableCompositionsOas30(child);
  }
  if (
    result.nullable === true &&
    Array.isArray(result.allOf) &&
    result.anyOf === undefined
  ) {
    const allOf = result.allOf;
    delete result.allOf;
    result.anyOf = [
      ...(allOf.length === 1 ? allOf : [{ allOf }]),
      { enum: [null] },
    ];
  }
  return result;
}

function standardJsonSchemaOf(schema: unknown): JsonObject | undefined {
  if (!schema || (typeof schema !== 'object' && typeof schema !== 'function')) {
    return undefined;
  }
  const standard = (schema as { '~standard'?: unknown })['~standard'];
  if (!isJsonObject(standard) || !isJsonObject(standard.jsonSchema)) {
    return undefined;
  }
  return standard.jsonSchema;
}

/**
 * Schema converter for SwaggerModule.createDocument(): Zod's standard JSON
 * Schema conversion with nullable references made OpenAPI 3.0 valid. Other
 * schemas are left to the Nest default (returning undefined).
 */
export const standardSchemaConverter: StandardSchemaConverter = (
  schema,
  { schemaType },
) => {
  const jsonSchema = standardJsonSchemaOf(schema);
  if (!jsonSchema) return undefined;
  const convert = jsonSchema[schemaType];
  if (typeof convert !== 'function') return undefined;
  const raw: unknown = Reflect.apply(convert, jsonSchema, [
    { target: 'openapi-3.0' },
  ]);
  if (!isJsonObject(raw)) return undefined;

  const definitions = isJsonObject(raw.$defs)
    ? raw.$defs
    : isJsonObject(raw.definitions)
      ? raw.definitions
      : {};
  const fixedDefinitions = makeNullableCompositionsOas30(definitions);
  if (!isJsonObject(fixedDefinitions)) return undefined;
  const {
    $defs: _defs,
    definitions: _definitions,
    $schema: _schema,
    ...rest
  } = raw;
  return {
    schema: makeNullableCompositionsOas30(rest),
    components: fixedDefinitions,
  };
};
