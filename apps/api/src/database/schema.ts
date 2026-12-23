// All database tables, for drizzle-kit (see drizzle.config.ts). Tables live
// next to their domain in src/<domain>/<domain>.table.ts; re-export each
// table file here, e.g. `export * from '../users/users.table.js';`.
// A table missing here gets no migration.
export * from '../users/users.table.js';
export * from '../auth/sessions.table.js';
export * from '../auth/user-github-accounts.table.js';
export * from '../auth/email-verification-codes.table.js';
export * from '../auth/email-tokens.table.js';
export * from '../workspaces/workspaces.table.js';
export * from '../conversations/conversations.table.js';
export * from '../projects/projects.table.js';
export * from '../tasks/tasks.table.js';
export * from '../github/github.table.js';
export * from '../notifications/notifications.table.js';
