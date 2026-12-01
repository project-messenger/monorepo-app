import { z } from 'zod';

// Text a user types that we store in PostgreSQL: names, titles, later message
// and task texts. Zod checks the string by JavaScript rules, the database has
// its own: PostgreSQL refuses U+0000 in `text` (it cannot store a zero byte),
// so without the check the insert fails and the request answers 500, not 400.
// We reject the character instead of removing it silently: the user sees why
// the value is invalid. https://www.postgresql.org/docs/current/datatype-character.html
//
// `min` and `max` count UTF-16 code units, like `String.length` (an emoji may
// count as 2), and apply after `trim()`.
export const userTextSchema = ({ min, max }: { min: number; max: number }) =>
  z
    .string()
    .trim()
    .min(min)
    .max(max)
    .refine((text) => !text.includes('\u0000'), {
      message: 'Must not contain NUL characters',
    });
