import { z } from 'zod';
import { idSchema } from './id.schema.js';

describe('idSchema', () => {
  it('lower-cases a UUID, as PostgreSQL returns it', () => {
    expect(idSchema.parse('6F1D2C3B-4A5E-4F60-8B7C-9D0E1F2A3B4C')).toBe(
      '6f1d2c3b-4a5e-4f60-8b7c-9d0e1f2a3b4c',
    );
  });

  it('rejects anything that is not a UUID', () => {
    expect(idSchema.safeParse('ann').success).toBe(false);
  });

  // The OpenAPI document (and so the Orval client) must not change.
  it('describes the same JSON Schema as z.uuid()', () => {
    expect(z.toJSONSchema(idSchema)).toEqual(z.toJSONSchema(z.uuid()));
  });
});
