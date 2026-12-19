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

describe('standardSchemaConverter', () => {
  it('adds a type to nullable object and enum references for OpenAPI 3.0', () => {
    const card = rootProperties(convert(TaskCardSchema));
    expect(card.assignee).toMatchObject({
      nullable: true,
      type: 'object',
      allOf: [{ $ref: '#/definitions/TaskUser' }],
    });
    expect(card.source).toMatchObject({
      nullable: true,
      type: 'object',
      allOf: [{ $ref: '#/definitions/TaskSource' }],
    });

    const task = rootProperties(convert(TaskSchema));
    expect(task.assignee).toMatchObject({
      nullable: true,
      type: 'object',
    });
    expect(task.source).toMatchObject({
      nullable: true,
      type: 'object',
    });
    expect(rootProperties(convert(MessageSchema)).savedFrom).toMatchObject({
      nullable: true,
      type: 'object',
    });

    expect(
      rootProperties(convert(CreateTaskRequestSchema)).source,
    ).toMatchObject({ nullable: true, type: 'object' });
    expect(
      rootProperties(convert(TaskHistoryEntrySchema)).author,
    ).toMatchObject({ nullable: true, type: 'object' });
    expect(rootProperties(convert(ProjectSchema)).role).toMatchObject({
      nullable: true,
      type: 'string',
      allOf: [{ $ref: '#/definitions/ProjectRole' }],
    });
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
