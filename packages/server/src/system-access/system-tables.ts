import { sql } from 'kysely';
import type { ServerConfig } from '../config/server-config.js';
import type { DatabaseClient } from '../db/database-types.js';
import { hashPassword } from './password-hash.js';

export const SYSTEM_TABLE_NAMES = [
  'system_users',
  'system_roles',
  'system_policies',
  'system_role_policies',
  'system_user_roles',
  'system_user_policies',
  'system_sessions',
  'system_password_resets',
  'system_relations',
  'system_files',
  'system_api_tokens',
] as const;

export type SystemTableName = (typeof SYSTEM_TABLE_NAMES)[number];

export interface SystemUserRow {
  id: string;
  email: string | null;
  password_hash: string | null;
  kind: 'human' | 'ai';
  is_admin: boolean;
  status: 'active' | 'suspended';
  created_at: string;
  updated_at: string;
}

export interface SystemRoleRow {
  id: string;
  name: string;
  description: string | null;
  created_at: string;
}

export interface PolicyRuleDefinition {
  table: string;
  action: 'read' | 'create' | 'update' | 'delete' | '*';
  fields: '*' | string[];
  rowFilter?: Record<string, unknown> | null;
  checkFilter?: Record<string, unknown> | null;
}

export interface SystemPolicyRow {
  id: string;
  name: string;
  description: string | null;
  rules: PolicyRuleDefinition[];
  created_at: string;
}

export interface SystemFileRow {
  id: string;
  storage: 'local' | 's3';
  storage_key: string;
  filename_download: string;
  title: string | null;
  mime_type: string;
  size_bytes: string;
  checksum_sha256: string;
  uploaded_by: string | null;
  metadata: Record<string, unknown>;
  created_at: string;
  updated_at: string;
}

export interface SystemApiTokenRow {
  id: string;
  user_id: string;
  name: string;
  token_prefix: string;
  token_hash: string;
  expires_at: string | null;
  last_used_at: string | null;
  created_at: string;
}

export async function bootstrapSystemTables(
  dbClient: DatabaseClient,
  config: ServerConfig,
): Promise<void> {
  const schema = config.databaseSchema;

  await dbClient.ensureSystemTableCreateRights(schema);

  await dbClient.withTimeout(async (trx) => {
    await sql`
      CREATE TABLE IF NOT EXISTS ${sql.id(schema, 'system_users')} (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        email text UNIQUE,
        password_hash text,
        kind text NOT NULL DEFAULT 'human' CHECK (kind IN ('human', 'ai')),
        is_admin boolean NOT NULL DEFAULT false,
        status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'suspended')),
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now()
      )
    `.execute(trx);

    await sql`
      CREATE UNIQUE INDEX IF NOT EXISTS idx_system_users_email_lower
      ON ${sql.id(schema, 'system_users')} (LOWER(email))
      WHERE email IS NOT NULL
    `.execute(trx);

    await sql`
      CREATE TABLE IF NOT EXISTS ${sql.id(schema, 'system_roles')} (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        name text NOT NULL UNIQUE,
        description text,
        created_at timestamptz NOT NULL DEFAULT now()
      )
    `.execute(trx);

    await sql`
      CREATE TABLE IF NOT EXISTS ${sql.id(schema, 'system_policies')} (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        name text NOT NULL UNIQUE,
        description text,
        rules jsonb NOT NULL DEFAULT '[]'::jsonb,
        created_at timestamptz NOT NULL DEFAULT now()
      )
    `.execute(trx);

    await sql`
      CREATE TABLE IF NOT EXISTS ${sql.id(schema, 'system_role_policies')} (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        role_id uuid NOT NULL REFERENCES ${sql.id(schema, 'system_roles')}(id) ON DELETE CASCADE,
        policy_id uuid NOT NULL REFERENCES ${sql.id(schema, 'system_policies')}(id) ON DELETE CASCADE,
        UNIQUE (role_id, policy_id)
      )
    `.execute(trx);

    await sql`
      CREATE INDEX IF NOT EXISTS ${sql.id('idx_system_role_policies_role_id')}
      ON ${sql.id(schema, 'system_role_policies')} (role_id)
    `.execute(trx);

    await sql`
      CREATE INDEX IF NOT EXISTS ${sql.id('idx_system_role_policies_policy_id')}
      ON ${sql.id(schema, 'system_role_policies')} (policy_id)
    `.execute(trx);

    await sql`
      CREATE TABLE IF NOT EXISTS ${sql.id(schema, 'system_user_roles')} (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        user_id uuid NOT NULL REFERENCES ${sql.id(schema, 'system_users')}(id) ON DELETE CASCADE,
        role_id uuid NOT NULL REFERENCES ${sql.id(schema, 'system_roles')}(id) ON DELETE CASCADE,
        UNIQUE (user_id, role_id)
      )
    `.execute(trx);

    await sql`
      CREATE INDEX IF NOT EXISTS ${sql.id('idx_system_user_roles_user_id')}
      ON ${sql.id(schema, 'system_user_roles')} (user_id)
    `.execute(trx);

    await sql`
      CREATE INDEX IF NOT EXISTS ${sql.id('idx_system_user_roles_role_id')}
      ON ${sql.id(schema, 'system_user_roles')} (role_id)
    `.execute(trx);

    await sql`
      CREATE TABLE IF NOT EXISTS ${sql.id(schema, 'system_user_policies')} (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        user_id uuid NOT NULL REFERENCES ${sql.id(schema, 'system_users')}(id) ON DELETE CASCADE,
        policy_id uuid NOT NULL REFERENCES ${sql.id(schema, 'system_policies')}(id) ON DELETE CASCADE,
        UNIQUE (user_id, policy_id)
      )
    `.execute(trx);

    await sql`
      CREATE INDEX IF NOT EXISTS ${sql.id('idx_system_user_policies_user_id')}
      ON ${sql.id(schema, 'system_user_policies')} (user_id)
    `.execute(trx);

    await sql`
      CREATE INDEX IF NOT EXISTS ${sql.id('idx_system_user_policies_policy_id')}
      ON ${sql.id(schema, 'system_user_policies')} (policy_id)
    `.execute(trx);

    await sql`
      CREATE TABLE IF NOT EXISTS ${sql.id(schema, 'system_sessions')} (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        user_id uuid NOT NULL REFERENCES ${sql.id(schema, 'system_users')}(id) ON DELETE CASCADE,
        refresh_token_hash text NOT NULL UNIQUE,
        expires_at timestamptz NOT NULL,
        created_at timestamptz NOT NULL DEFAULT now()
      )
    `.execute(trx);

    await sql`
      CREATE INDEX IF NOT EXISTS ${sql.id('idx_system_sessions_user_id')}
      ON ${sql.id(schema, 'system_sessions')} (user_id)
    `.execute(trx);

    await sql`
      CREATE TABLE IF NOT EXISTS ${sql.id(schema, 'system_password_resets')} (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        user_id uuid NOT NULL REFERENCES ${sql.id(schema, 'system_users')}(id) ON DELETE CASCADE,
        token_hash text NOT NULL UNIQUE,
        expires_at timestamptz NOT NULL,
        used_at timestamptz,
        created_at timestamptz NOT NULL DEFAULT now()
      )
    `.execute(trx);

    await sql`
      CREATE INDEX IF NOT EXISTS ${sql.id('idx_system_password_resets_user_id')}
      ON ${sql.id(schema, 'system_password_resets')} (user_id)
    `.execute(trx);

    await sql`
      CREATE TABLE IF NOT EXISTS ${sql.id(schema, 'system_relations')} (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        name text NOT NULL,
        source_table text NOT NULL,
        type_column text NOT NULL,
        key_column text NOT NULL,
        allowed_tables text[] NOT NULL,
        created_at timestamptz NOT NULL DEFAULT now(),
        UNIQUE (source_table, name)
      )
    `.execute(trx);

    await sql`
      CREATE INDEX IF NOT EXISTS ${sql.id('idx_system_relations_source_table')}
      ON ${sql.id(schema, 'system_relations')} (source_table)
    `.execute(trx);

    await sql`
      CREATE TABLE IF NOT EXISTS ${sql.id(schema, 'system_files')} (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        storage text NOT NULL CHECK (storage IN ('local', 's3')),
        storage_key text NOT NULL UNIQUE,
        filename_download text NOT NULL,
        title text,
        mime_type text NOT NULL,
        size_bytes bigint NOT NULL CHECK (size_bytes >= 0),
        checksum_sha256 text NOT NULL,
        uploaded_by uuid REFERENCES ${sql.id(schema, 'system_users')}(id) ON DELETE SET NULL,
        metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now()
      )
    `.execute(trx);

    await sql`
      CREATE INDEX IF NOT EXISTS ${sql.id('idx_system_files_uploaded_by')}
      ON ${sql.id(schema, 'system_files')} (uploaded_by)
    `.execute(trx);

    await sql`
      CREATE TABLE IF NOT EXISTS ${sql.id(schema, 'system_api_tokens')} (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        user_id uuid NOT NULL REFERENCES ${sql.id(schema, 'system_users')}(id) ON DELETE CASCADE,
        name text NOT NULL,
        token_prefix text NOT NULL,
        token_hash text NOT NULL UNIQUE,
        expires_at timestamptz,
        last_used_at timestamptz,
        created_at timestamptz NOT NULL DEFAULT now()
      )
    `.execute(trx);

    await sql`
      CREATE INDEX IF NOT EXISTS ${sql.id('idx_system_api_tokens_user_id')}
      ON ${sql.id(schema, 'system_api_tokens')} (user_id)
    `.execute(trx);
  });

  const rawAdminEmail = config.adminEmail?.trim();
  const rawAdminPassword = config.adminPassword;

  if (rawAdminEmail && rawAdminPassword) {
    const normalizedEmail = rawAdminEmail.toLowerCase();

    const existingAdminCheck = await dbClient.withTimeout(async (trx) => {
      return sql<{ id: string }>`
        SELECT id
        FROM ${sql.id(schema, 'system_users')}
        WHERE is_admin = true OR LOWER(email) = LOWER(${normalizedEmail})
        LIMIT 1
      `.execute(trx);
    });

    if (existingAdminCheck.rows.length === 0) {
      const passwordHash = await hashPassword(rawAdminPassword);

      await dbClient.withTimeout(async (trx) => {
        const recheck = await sql<{ id: string }>`
          SELECT id
          FROM ${sql.id(schema, 'system_users')}
          WHERE is_admin = true OR LOWER(email) = LOWER(${normalizedEmail})
          LIMIT 1
        `.execute(trx);

        if (recheck.rows.length === 0) {
          await sql`
            INSERT INTO ${sql.id(schema, 'system_users')} (
              email,
              password_hash,
              kind,
              is_admin,
              status
            )
            VALUES (
              ${normalizedEmail},
              ${passwordHash},
              'human',
              true,
              'active'
            )
            ON CONFLICT DO NOTHING
          `.execute(trx);
        }
      });
    }
  }
}
