import { randomUUID } from "node:crypto";
import { scope } from "./store.mjs";

export class PostgresStore {
  constructor(pool) {
    this.pool = pool;
  }

  async upsertUser({ provider, subject, email = "", name = "" }) {
    const { rows } = await this.pool.query(
      `INSERT INTO users (id, provider, subject, email, name)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (provider, subject) DO UPDATE
         SET email = COALESCE(NULLIF(EXCLUDED.email, ''), users.email),
             name = COALESCE(NULLIF(EXCLUDED.name, ''), users.name),
             last_seen_at = now()
       RETURNING id, provider, subject, email, name, created_at, last_seen_at`,
      [randomUUID(), provider, subject, email, name],
    );
    return mapUser(rows[0]);
  }

  async getUser(id) {
    const { rows } = await this.pool.query(
      `SELECT id, provider, subject, email, name, created_at, last_seen_at
         FROM users WHERE id = $1`,
      [id],
    );
    return rows[0] ? mapUser(rows[0]) : null;
  }

  async createSession({ userId, tokenHash, expiresAt }) {
    await this.pool.query(
      `INSERT INTO sessions (token_hash, user_id, expires_at)
       VALUES ($1, $2, $3)`,
      [tokenHash, userId, expiresAt],
    );
  }

  async getSession(tokenHash) {
    const { rows } = await this.pool.query(
      `SELECT user_id, expires_at FROM sessions
        WHERE token_hash = $1 AND expires_at > now()`,
      [tokenHash],
    );
    return rows[0]
      ? { userId: rows[0].user_id, expiresAt: rows[0].expires_at }
      : null;
  }

  async deleteSession(tokenHash) {
    await this.pool.query(`DELETE FROM sessions WHERE token_hash = $1`, [
      tokenHash,
    ]);
  }

  async listOrganizations(userId) {
    const { rows } = await this.pool.query(
      `SELECT o.id, o.name, o.owner_id, o.created_at
         FROM organizations o
         JOIN memberships m ON m.organization_id = o.id
        WHERE m.user_id = $1
        ORDER BY o.created_at`,
      [userId],
    );
    return rows.map(mapOrganization);
  }

  async createOrganization({ userId, name }) {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      const id = randomUUID();
      const { rows } = await client.query(
        `INSERT INTO organizations (id, name, owner_id)
         VALUES ($1, $2, $3)
         RETURNING id, name, owner_id, created_at`,
        [id, name, userId],
      );
      await client.query(
        `INSERT INTO memberships (organization_id, user_id, role)
         VALUES ($1, $2, 'owner')`,
        [id, userId],
      );
      await client.query("COMMIT");
      return mapOrganization(rows[0]);
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }

  async getMembership(userId, organizationId) {
    const { rows } = await this.pool.query(
      `SELECT role FROM memberships WHERE user_id = $1 AND organization_id = $2`,
      [userId, organizationId],
    );
    return rows[0]?.role ?? null;
  }

  async getSettings(userId, organizationId) {
    const { rows } = await this.pool.query(
      `SELECT data FROM settings WHERE user_id = $1 AND organization_id = $2`,
      [userId, scope(organizationId)],
    );
    return rows[0]?.data ?? {};
  }

  async putSettings(userId, organizationId, data) {
    await this.pool.query(
      `INSERT INTO settings (user_id, organization_id, data, updated_at)
       VALUES ($1, $2, $3, now())
       ON CONFLICT (user_id, organization_id) DO UPDATE
         SET data = EXCLUDED.data, updated_at = now()`,
      [userId, scope(organizationId), data],
    );
    return data;
  }

  async listConversations(userId, organizationId) {
    const { rows } = await this.pool.query(
      `SELECT id, user_id, organization_id, title, status, data, created_at
         FROM app_conversations
        WHERE user_id = $1 AND organization_id = $2
        ORDER BY created_at DESC`,
      [userId, scope(organizationId)],
    );
    return rows.map(mapConversation);
  }

  async createConversation({ userId, organizationId, input }) {
    const { rows } = await this.pool.query(
      `INSERT INTO app_conversations
         (id, user_id, organization_id, title, status, data)
       VALUES ($1, $2, $3, $4, $5, $6)
       RETURNING id, user_id, organization_id, title, status, data, created_at`,
      [
        randomUUID(),
        userId,
        scope(organizationId),
        input.title ?? "",
        input.status ?? "created",
        input.data ?? {},
      ],
    );
    return mapConversation(rows[0]);
  }

  async deleteConversation(userId, organizationId, id) {
    const { rowCount } = await this.pool.query(
      `DELETE FROM app_conversations
        WHERE id = $1 AND user_id = $2 AND organization_id = $3`,
      [id, userId, scope(organizationId)],
    );
    return rowCount > 0;
  }

  async listSandboxes(userId, organizationId) {
    const { rows } = await this.pool.query(
      `SELECT id, user_id, organization_id, status, data, created_at
         FROM sandboxes
        WHERE user_id = $1 AND organization_id = $2
        ORDER BY created_at DESC`,
      [userId, scope(organizationId)],
    );
    return rows.map(mapSandbox);
  }

  async createSandbox({ userId, organizationId, input }) {
    const { rows } = await this.pool.query(
      `INSERT INTO sandboxes (id, user_id, organization_id, status, data)
       VALUES ($1, $2, $3, $4, $5)
       RETURNING id, user_id, organization_id, status, data, created_at`,
      [
        randomUUID(),
        userId,
        scope(organizationId),
        input.status ?? "created",
        input.data ?? {},
      ],
    );
    return mapSandbox(rows[0]);
  }
}

function mapUser(row) {
  return {
    id: row.id,
    provider: row.provider,
    subject: row.subject,
    email: row.email,
    name: row.name,
    createdAt: row.created_at,
    lastSeenAt: row.last_seen_at,
  };
}

function mapOrganization(row) {
  return {
    id: row.id,
    name: row.name,
    ownerId: row.owner_id,
    createdAt: row.created_at,
  };
}

function mapConversation(row) {
  return {
    id: row.id,
    userId: row.user_id,
    organizationId: row.organization_id,
    title: row.title,
    status: row.status,
    data: row.data,
    createdAt: row.created_at,
  };
}

function mapSandbox(row) {
  return {
    id: row.id,
    userId: row.user_id,
    organizationId: row.organization_id,
    status: row.status,
    data: row.data,
    createdAt: row.created_at,
  };
}
