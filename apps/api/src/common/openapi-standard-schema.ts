import type { SwaggerDocumentOptions } from '@nestjs/swagger';

type StandardSchemaConverter = NonNullable<
  SwaggerDocumentOptions['standardSchemaConverter']
>;

type JsonObject = Record<string, unknown>;

function isJsonObject(value: unknown): value is JsonObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function refName(ref: unknown): string | undefined {
  if (typeof ref !== 'string') return undefined;
  for (const prefix of [
    '#/definitions/',
    '#/$defs/',
    '#/components/schemas/',
  ]) {
    if (ref.startsWith(prefix)) return ref.slice(prefix.length);
  }
  return undefined;
}

function referencedType(
  ref: unknown,
  definitions: JsonObject,
  seen = new Set<string>(),
): string | undefined {
  const name = refName(ref);
  if (name === undefined || seen.has(name)) return undefined;
  const target = definitions[name];
  if (!isJsonObject(target)) return undefined;
  if (typeof target.type === 'string') return target.type;
  seen.add(name);
  return referencedType(target.$ref, definitions, seen);
}

function typeForAllOf(
  allOf: unknown[],
  definitions: JsonObject,
): string | undefined {
  for (const member of allOf) {
    if (!isJsonObject(member)) continue;
    if (typeof member.type === 'string') return member.type;
    if (typeof member.$ref === 'string') {
      const type = referencedType(member.$ref, definitions);
      if (type !== undefined) return type;
    }
  }
  return undefined;
}

/**
 * OpenAPI 3.0 applies `nullable` to `type` in the same schema object, while
 * Zod renders `X.nullable()` for an object or enum as
 * `{ nullable: true, allOf: [{ $ref: ... }] }` without `type`. Copy the
 * referenced schema's type into the nullable wrapper (`object` for TaskUser,
 * `string` for ProjectRole), so strict 3.0 readers accept both the value and
 * `null`.
 */
function addTypesToNullableRefs(
  value: unknown,
  definitions: JsonObject,
): unknown {
  if (Array.isArray(value)) {
    return value.map((item) => addTypesToNullableRefs(item, definitions));
  }
  if (!isJsonObject(value)) return value;
  const result: JsonObject = {};
  for (const [key, child] of Object.entries(value)) {
    result[key] = addTypesToNullableRefs(child, definitions);
  }
  if (
    result.nullable === true &&
    result.type === undefined &&
    Array.isArray(result.allOf)
  ) {
    result.type = typeForAllOf(result.allOf, definitions) ?? 'object';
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
 * Schema conversion with nullable references made OpenAPI 3.0 shaped. Other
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
  const fixedDefinitions = addTypesToNullableRefs(definitions, definitions);
  if (!isJsonObject(fixedDefinitions)) return undefined;
  const {
    $defs: _defs,
    definitions: _definitions,
    $schema: _schema,
    ...rest
  } = raw;
  return {
    schema: addTypesToNullableRefs(rest, definitions),
    components: fixedDefinitions,
  };
};
