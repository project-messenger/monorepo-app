import { Injectable } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { eq } from 'drizzle-orm';
import type { Database } from '../database/database.js';
import { users } from './users.table.js';

/**
 * A user without the password hash: what goes on the request
 * (`@CurrentUser()`) and back to the client.
 */
export type PublicUser = Pick<
  typeof users.$inferSelect,
  'id' | 'email' | 'name'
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
}
