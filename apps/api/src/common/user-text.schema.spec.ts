import { userTextSchema } from './user-text.schema.js';

describe('userTextSchema', () => {
  const schema = userTextSchema({ min: 2, max: 5 });

  it('trims the text and checks the length after trimming', () => {
    expect(schema.parse('  Ann  ')).toBe('Ann');
    expect(schema.safeParse('  A  ').success).toBe(false);
    expect(schema.safeParse('Annabel').success).toBe(false);
  });

  it('rejects a NUL character anywhere: PostgreSQL cannot store it', () => {
    for (const text of ['A\u0000n', 'Ann\u0000', '\u0000Ann']) {
      const result = schema.safeParse(text);

      expect(result.success).toBe(false);
      expect(result.error?.issues).toEqual([
        expect.objectContaining({ code: 'custom' }),
      ]);
    }
  });

  it('accepts other Unicode text', () => {
    expect(schema.parse('Ёжик')).toBe('Ёжик');
  });
});
