import { ConflictException, Injectable } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { eq, isNull, sql } from 'drizzle-orm';
import type { Database } from '../database/database.js';
import { isUniqueViolation } from '../database/unique-violation.js';
import { users } from './users.table.js';

/**
 * A user without the password hash: what goes on the request
 * (`@CurrentUser()`) and back to the client.
 */
export type PublicUser = Pick<
  typeof users.$inferSelect,
  'id' | 'email' | 'name'
>;

export type NewUser = Pick<
  typeof users.$inferInsert,
  'email' | 'name' | 'passwordHash'
>;

// Listed column by column, so a new column (or the hash) never leaks by itself.
const publicColumns = { id: users.id, email: users.email, name: users.name };

@Injectable()
export class UsersService {
  constructor(@InjectDrizzle() private readonly db: Database) {}

  async findById(id: string): Promise<PublicUser | undefined> {
    const [user] = await this.db
      .select(publicColumns)
      .from(users)
      .where(eq(users.id, id))
      .limit(1);
    return user;
  }

  /**
   * The user and their password hash, for checking a password at sign-in.
   * The hash is kept apart from `user`, so returning `user` can't leak it.
   * `email` must be normalized already (the request schema does it).
   */
  async findCredentialsByEmail(
    email: string,
  ): Promise<
    | { user: PublicUser; passwordHash: string | null; emailVerified: boolean }
    | undefined
  > {
    const [found] = await this.db
      .select({
        user: publicColumns,
        passwordHash: users.passwordHash,
        emailVerified: sql<boolean>`${users.emailVerifiedAt} IS NOT NULL`,
      })
      .from(users)
      .where(eq(users.email, email))
      .limit(1);
    return found;
  }

  /**
   * Registration by the form (ADR-0017), one statement for every case:
   * - the email is free → a new unverified account;
   * - it has an unverified account → its name and password are overwritten
   *   (whoever took the address first must not keep it);
   * - it has a verified account → nothing changes, and `undefined` comes back.
   *
   * No "does it exist?" SELECT first: two requests at once could both see the
   * email free. The unique constraint on `email` decides who inserts.
   */
  async registerUnverified(data: NewUser): Promise<PublicUser | undefined> {
    const [user] = await this.db
      .insert(users)
      .values(data)
      .onConflictDoUpdate({
        target: users.email,
        // `excluded` is the row this INSERT tried to add.
        set: {
          name: sql`excluded.name`,
          passwordHash: sql`excluded.password_hash`,
        },
        setWhere: isNull(users.emailVerifiedAt),
      })
      .returning(publicColumns);
    return user;
  }

  /**
   * Throws 409 `email_taken` when the email is already registered. For
   * accounts that need no email code (the invitation link, KAN-79).
   */
  async create(data: NewUser): Promise<PublicUser> {
    try {
      const [user] = await this.db
        .insert(users)
        .values(data)
        .returning(publicColumns);
      return user;
    } catch (err) {
      // No "is the email free?" SELECT first: two requests could both see it
      // free. The unique constraint decides, and we translate its error.
      if (isUniqueViolation(err, 'users_email_unique')) {
        throw new ConflictException('Email is already taken', {
          errorCode: 'email_taken',
        });
      }
      throw err;
    }
  }
}
