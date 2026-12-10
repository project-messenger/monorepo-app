import {
  LoginRequestSchema,
  RegisterRequestSchema,
  VerifyEmailRequestSchema,
} from './auth.schema.js';

describe('email normalization', () => {
  it('trims and lowercases the email in register and login alike', () => {
    const register = RegisterRequestSchema.parse({
      name: 'Ann',
      email: '  Ann@Example.COM ',
      password: 'secret-123',
    });
    const login = LoginRequestSchema.parse({
      email: 'ann@EXAMPLE.com\t',
      password: 'x',
    });

    expect(register.email).toBe('ann@example.com');
    expect(login.email).toBe('ann@example.com');
  });

  it('checks the format after normalizing', () => {
    const result = LoginRequestSchema.safeParse({
      email: '  not-an-email ',
      password: 'x',
    });

    expect(result.success).toBe(false);
    expect(result.error?.issues[0]).toMatchObject({
      path: ['email'],
      code: 'invalid_format',
    });
  });

  it('rejects non-ASCII addresses, so NFC only guards a future wider format', () => {
    // Zod's default email pattern is ASCII-only. If it is ever widened, NFC
    // keeps both spellings of "é" (one character, or "e" + an accent) one
    // account.
    expect(
      LoginRequestSchema.safeParse({
        email: 'cafe\u0301@example.com',
        password: 'x',
      }).success,
    ).toBe(false);
  });
});

describe('password length', () => {
  const register = (password: string) =>
    RegisterRequestSchema.safeParse({
      name: 'Ann',
      email: 'ann@example.com',
      password,
    });

  it('accepts 128 characters that stay short after NFKC', () => {
    expect(register('ё'.repeat(128)).success).toBe(true);
  });

  it('rejects 128 characters that NFKC makes longer than the hasher takes', () => {
    // U+FDFA is 18 characters (33 UTF-8 bytes) in NFKC: 128 of them are 4224
    // bytes, over PasswordHasher's 4096. Without the check it is a 500.
    const result = register('\uFDFA'.repeat(128));

    expect(result.success).toBe(false);
    expect(result.error?.issues).toEqual([
      expect.objectContaining({ path: ['password'], code: 'custom' }),
    ]);
  });
});

describe('VerifyEmailRequestSchema', () => {
  const body = { email: 'Ann@Example.com', password: 'x' };

  it('keeps leading zeros and trims a pasted code', () => {
    const parsed = VerifyEmailRequestSchema.parse({
      ...body,
      code: ' 004217 ',
    });

    expect(parsed.code).toBe('004217');
    expect(parsed.email).toBe('ann@example.com');
  });

  it.each(['12345', '1234567', '12a456', '', '12 456'])(
    'rejects %j',
    (code) => {
      const result = VerifyEmailRequestSchema.safeParse({ ...body, code });

      expect(result.error?.issues).toEqual([
        expect.objectContaining({ path: ['code'] }),
      ]);
    },
  );
});
