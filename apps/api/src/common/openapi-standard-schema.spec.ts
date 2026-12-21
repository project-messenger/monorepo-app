import { MessageSchema } from '../conversations/conversations.schema.js';
import { ProjectSchema } from '../projects/projects.schema.js';
import {
  CreateTaskRequestSchema,
  TaskCardSchema,
  TaskHistoryEntrySchema,
  TaskListQuerySchema,
  TaskSchema,
  TaskSourceSchema,
} from '../tasks/tasks.schema.js';
import { standardSchemaConverter } from './openapi-standard-schema.js';

type JsonObject = Record<string, unknown>;

function convert(schema: unknown) {
  const result = standardSchemaConverter(schema, { schemaType: 'input' });
  if (!result) throw new Error('The schema was not converted');
  return result as unknown as {
    schema: JsonObject;
    components: Record<string, JsonObject>;
  };
}

function properties(value: JsonObject): Record<string, JsonObject> {
  const properties = value.properties;
  if (typeof properties !== 'object' || properties === null) {
    throw new Error('No properties');
  }
  return properties as Record<string, JsonObject>;
}

function rootProperties(converted: {
  schema: JsonObject;
  components: Record<string, JsonObject>;
}) {
  const ref = converted.schema.$ref;
  if (typeof ref === 'string') {
    const name = ref.split('/').at(-1);
    const target = name ? converted.components[name] : undefined;
    if (!target) throw new Error(`No component for ${ref}`);
    return properties(target);
  }
  return properties(converted.schema);
}

function isJsonObject(value: unknown): value is JsonObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function hasType(type: unknown, value: unknown): boolean {
  switch (type) {
    case 'object':
      return isJsonObject(value);
    case 'array':
      return Array.isArray(value);
    case 'string':
      return typeof value === 'string';
    case 'boolean':
      return typeof value === 'boolean';
    case 'integer':
      return typeof value === 'number' && Number.isInteger(value);
    case 'number':
      return typeof value === 'number' && Number.isFinite(value);
    default:
      throw new Error(`Unsupported type ${String(type)}`);
  }
}

// The OpenAPI 3.0 Schema Object keywords these task/project/message schemas
// use: $ref, allOf, anyOf, nullable with type, enum, object properties and
// required, string pattern and maxLength. As OpenAPI 3.0 specifies, nullable
// only admits null for a `type` in the same schema object, while allOf/anyOf
// members still have to pass.
function validatesOas30(
  schema: JsonObject,
  value: unknown,
  components: Record<string, JsonObject>,
): boolean {
  if (typeof schema.$ref === 'string') {
    const name = schema.$ref.split('/').at(-1);
    const target = name ? components[name] : undefined;
    if (!target) throw new Error(`Unresolved $ref ${schema.$ref}`);
    return validatesOas30(target, value, components);
  }
  if (
    Array.isArray(schema.allOf) &&
    !schema.allOf.every(
      (part) => isJsonObject(part) && validatesOas30(part, value, components),
    )
  ) {
    return false;
  }
  if (
    Array.isArray(schema.anyOf) &&
    !schema.anyOf.some(
      (part) => isJsonObject(part) && validatesOas30(part, value, components),
    )
  ) {
    return false;
  }
  if (
    Array.isArray(schema.enum) &&
    !schema.enum.some((allowed) => allowed === value)
  ) {
    return false;
  }
  if (schema.type !== undefined) {
    if (value === null) {
      if (schema.nullable !== true) return false;
    } else if (!hasType(schema.type, value)) {
      return false;
    }
  }
  if (typeof value === 'string') {
    if (
      typeof schema.pattern === 'string' &&
      !new RegExp(schema.pattern).test(value)
    ) {
      return false;
    }
    if (
      typeof schema.maxLength === 'number' &&
      value.length > schema.maxLength
    ) {
      return false;
    }
  }
  if (isJsonObject(value)) {
    if (Array.isArray(schema.required)) {
      for (const key of schema.required) {
        if (typeof key === 'string' && !(key in value)) return false;
      }
    }
    if (isJsonObject(schema.properties)) {
      for (const [key, property] of Object.entries(schema.properties)) {
        if (
          key in value &&
          isJsonObject(property) &&
          !validatesOas30(property, value[key], components)
        ) {
          return false;
        }
      }
    }
  }
  return true;
}

describe('standardSchemaConverter', () => {
  const nullableFields = [
    ['TaskCard', 'assignee', 'TaskUser'],
    ['TaskCard', 'source', 'TaskSource'],
    ['Task', 'assignee', 'TaskUser'],
    ['Task', 'source', 'TaskSource'],
    ['CreateTaskRequest', 'source', 'TaskSource'],
    ['TaskHistoryEntry', 'author', 'TaskUser'],
    ['Message', 'savedFrom', 'SavedFrom'],
    ['Project', 'role', 'ProjectRole'],
  ] as const;

  const convertedBySchema = new Map<string, ReturnType<typeof convert>>();
  const testSchemas: Record<string, unknown> = {
    TaskCard: TaskCardSchema,
    Task: TaskSchema,
    CreateTaskRequest: CreateTaskRequestSchema,
    TaskHistoryEntry: TaskHistoryEntrySchema,
    Message: MessageSchema,
    Project: ProjectSchema,
  };
  const convertedFor = (name: string) => {
    const existing = convertedBySchema.get(name);
    if (existing) return existing;
    const schema = testSchemas[name];
    if (!schema) throw new Error(`No test schema for ${name}`);
    const converted = convert(schema);
    convertedBySchema.set(name, converted);
    return converted;
  };

  it('turns nullable object and enum references into anyOf with a null branch for OpenAPI 3.0', () => {
    for (const [name, property, ref] of nullableFields) {
      const schema = rootProperties(convertedFor(name))[property];
      expect(schema).toEqual({
        nullable: true,
        anyOf: [{ $ref: `#/definitions/${ref}` }, { enum: [null] }],
      });
    }

    // Shared definitions are also used by required fields and must not become
    // nullable themselves.
    const card = convertedFor('TaskCard');
    expect(card.components.TaskUser).toMatchObject({ type: 'object' });
    expect(card.components.TaskUser).not.toHaveProperty('nullable');
    expect(rootProperties(card).author).toEqual({
      $ref: '#/definitions/TaskUser',
    });

    const project = convertedFor('Project');
    expect(project.components.ProjectRole).toMatchObject({
      type: 'string',
      enum: ['project_admin', 'developer'],
    });
    expect(project.components.ProjectRole).not.toHaveProperty('nullable');
  });

  it('accepts null and a valid value for nullable fields and rejects invalid values', () => {
    const id = '6f1d2c3b-4a5e-4f60-8b7c-9d0e1f2a3b4c';
    const taskUser = { id, name: 'Ann' };
    const taskSource = { conversationId: id, messageId: '42' };
    const valid: Record<string, unknown> = {
      TaskUser: taskUser,
      TaskSource: taskSource,
      SavedFrom: taskSource,
      ProjectRole: 'developer',
    };
    const invalid: Record<string, unknown[]> = {
      TaskUser: [
        'Ann',
        { id },
        { id: 'not-a-uuid', name: 'Ann' },
        { id, name: 42 },
      ],
      TaskSource: [
        '42',
        { conversationId: id },
        { conversationId: id, messageId: '0' },
        { conversationId: id, messageId: 42 },
      ],
      SavedFrom: [
        true,
        { conversationId: id },
        { conversationId: id, messageId: '01' },
      ],
      ProjectRole: ['owner', 123],
    };

    for (const [name, property, ref] of nullableFields) {
      const converted = convertedFor(name);
      const schema = rootProperties(converted)[property];
      expect(
        validatesOas30(schema, null, converted.components),
        `${name}.${property} accepts null`,
      ).toBe(true);
      const value = valid[ref];
      expect(
        validatesOas30(schema, value, converted.components),
        `${name}.${property} accepts ${JSON.stringify(value)}`,
      ).toBe(true);
      for (const bad of invalid[ref] ?? []) {
        expect(
          validatesOas30(schema, bad, converted.components),
          `${name}.${property} rejects ${JSON.stringify(bad)}`,
        ).toBe(false);
      }
    }
  });

  it('moves definitions to components and leaves no definitions in the root schema', () => {
    const converted = convert(TaskSourceSchema);

    expect(converted.schema).not.toHaveProperty('definitions');
    expect(converted.schema).not.toHaveProperty('$defs');
    expect(converted.schema).not.toHaveProperty('$schema');
    expect(converted.components).toHaveProperty('TaskSource');
  });

  it('exposes the message id bigint bound in OpenAPI', () => {
    const source = convert(TaskSourceSchema);
    const definition = source.components.TaskSource;
    if (!definition) throw new Error('TaskSource definition is missing');
    expect(properties(definition).messageId).toMatchObject({
      type: 'string',
      maxLength: 19,
      pattern: '^[1-9][0-9]{0,18}$',
      description: expect.stringContaining('9223372036854775807'),
    });

    expect(
      rootProperties(convert(TaskListQuerySchema)).sourceMessageId,
    ).toMatchObject({
      type: 'string',
      maxLength: 19,
      pattern: '^[1-9][0-9]{0,18}$',
    });
  });
});
