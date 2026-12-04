import { createHash, randomUUID } from "node:crypto";

const PERSONAL_SCOPE = "";

export function scope(value) {
  return value ?? PERSONAL_SCOPE;
}

export function hashToken(token) {
  return createHash("sha256").update(token).digest("hex");
}

export class MemoryStore {
  constructor() {
    this.users = new Map();
    this.usersByProvider = new Map();
    this.sessions = new Map();
    this.organizations = new Map();
    this.memberships = new Map();
    this.settings = new Map();
    this.conversations = new Map();
    this.sandboxes = new Map();
  }

  async upsertUser({ provider, subject, email = "", name = "" }) {
    const key = `${provider}:${subject}`;
    const existingId = this.usersByProvider.get(key);
    if (existingId) {
      const user = this.users.get(existingId);
      user.email = email || user.email;
      user.name = name || user.name;
      user.lastSeenAt = new Date().toISOString();
      return { ...user };
    }
    const user = {
      id: randomUUID(),
      provider,
      subject,
      email,
      name,
      createdAt: new Date().toISOString(),
      lastSeenAt: new Date().toISOString(),
    };
    this.users.set(user.id, user);
    this.usersByProvider.set(key, user.id);
    return { ...user };
  }

  async getUser(id) {
    const user = this.users.get(id);
    return user ? { ...user } : null;
  }

  async createSession({ userId, tokenHash, expiresAt }) {
    this.sessions.set(tokenHash, {
      userId,
      expiresAt: expiresAt.toISOString(),
    });
  }

  async getSession(tokenHash) {
    const session = this.sessions.get(tokenHash);
    if (!session) return null;
    if (new Date(session.expiresAt).getTime() <= Date.now()) {
      this.sessions.delete(tokenHash);
      return null;
    }
    return { ...session };
  }

  async deleteSession(tokenHash) {
    this.sessions.delete(tokenHash);
  }

  async listOrganizations(userId) {
    return [...this.organizations.values()]
      .filter((organization) =>
        this.memberships.has(`${organization.id}:${userId}`),
      )
      .map((organization) => ({ ...organization }))
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  }

  async createOrganization({ userId, name }) {
    const organization = {
      id: randomUUID(),
      name,
      ownerId: userId,
      createdAt: new Date().toISOString(),
    };
    this.organizations.set(organization.id, organization);
    this.memberships.set(`${organization.id}:${userId}`, "owner");
    return { ...organization };
  }

  async getMembership(userId, organizationId) {
    return this.memberships.get(`${organizationId}:${userId}`) ?? null;
  }

  async getSettings(userId, organizationId) {
    return this.settings.get(`${userId}:${scope(organizationId)}`) ?? {};
  }

  async putSettings(userId, organizationId, data) {
    this.settings.set(`${userId}:${scope(organizationId)}`, data);
    return data;
  }

  async listConversations(userId, organizationId) {
    return [...this.conversations.values()]
      .filter(
        (item) =>
          item.userId === userId &&
          item.organizationId === scope(organizationId),
      )
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  async createConversation({ userId, organizationId, input }) {
    const item = {
      id: randomUUID(),
      userId,
      organizationId: scope(organizationId),
      title: input.title ?? "",
      status: input.status ?? "created",
      data: input.data ?? {},
      createdAt: new Date().toISOString(),
    };
    this.conversations.set(item.id, item);
    return item;
  }

  async deleteConversation(userId, organizationId, id) {
    const item = this.conversations.get(id);
    if (
      !item ||
      item.userId !== userId ||
      item.organizationId !== scope(organizationId)
    ) {
      return false;
    }
    this.conversations.delete(id);
    return true;
  }

  async listSandboxes(userId, organizationId) {
    return [...this.sandboxes.values()]
      .filter(
        (item) =>
          item.userId === userId &&
          item.organizationId === scope(organizationId),
      )
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  async createSandbox({ userId, organizationId, input }) {
    const item = {
      id: randomUUID(),
      userId,
      organizationId: scope(organizationId),
      status: input.status ?? "created",
      data: input.data ?? {},
      createdAt: new Date().toISOString(),
    };
    this.sandboxes.set(item.id, item);
    return item;
  }
}
