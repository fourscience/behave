import bcrypt from 'bcryptjs';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { config } from './config.ts';
import { randomToken, sha256 } from './crypto.ts';
import { sql } from './db.ts';
import type { Role } from './domain.ts';

export type User = { id: string; email: string; name: string; is_admin: boolean };
export type Access = 'admin' | 'editor' | 'viewer';
export type Membership = { access: Access; roles: Role[] };

declare module 'fastify' {
  interface FastifyRequest {
    user?: User;
  }
}

export const httpError = (statusCode: number, message: string) => Object.assign(new Error(message), { statusCode });

const COOKIE = 'helion_session';
const SESSION_DAYS = 30;

async function createSession(reply: FastifyReply, userId: string) {
  const token = randomToken();
  await sql`insert into sessions (id, user_id, expires_at) values (${sha256(token)}, ${userId}, now() + ${SESSION_DAYS + ' days'}::interval)`;
  reply.setCookie(COOKIE, token, { path: '/', httpOnly: true, sameSite: 'lax', secure: config.secureCookies, maxAge: SESSION_DAYS * 86400 });
}

export async function userFromToken(token: string | undefined): Promise<User | undefined> {
  if (!token) return undefined;
  const [u] = await sql<User[]>`
    select u.id, u.email, u.name, u.is_admin from sessions s join users u on u.id = s.user_id
    where s.id = ${sha256(token)} and s.expires_at > now()`;
  return u;
}

async function userFromApiToken(token: string): Promise<User | undefined> {
  const [u] = await sql<User[]>`
    update api_tokens t set last_used_at = now() from users u
    where t.token_hash = ${sha256(token)} and u.id = t.user_id
    returning u.id, u.email, u.name, u.is_admin`;
  return u;
}

export async function authenticate(req: FastifyRequest) {
  const bearer = req.headers.authorization?.match(/^Bearer\s+(.+)$/i)?.[1];
  req.user = bearer ? await userFromApiToken(bearer) : await userFromToken(req.cookies[COOKIE]);
}

export function requireUser(req: FastifyRequest): User {
  if (!req.user) throw httpError(401, 'Sign in first');
  return req.user;
}

export async function membership(projectId: string, userId: string): Promise<Membership | undefined> {
  const [m] = await sql<Membership[]>`select access, roles from project_members where project_id = ${projectId} and user_id = ${userId}`;
  return m;
}

const RANK: Record<Access, number> = { viewer: 0, editor: 1, admin: 2 };

/** Throws unless the user is a member with at least `min` access. Instance admins pass. */
export async function requireProject(req: FastifyRequest, projectId: string, min: Access = 'viewer') {
  const user = requireUser(req);
  const m = await membership(projectId, user.id);
  if (!m && user.is_admin) return { user, member: { access: 'admin', roles: [] } as Membership };
  if (!m) throw httpError(404, 'Project not found');
  if (RANK[m.access] < RANK[min]) throw httpError(403, `Needs ${min} access`);
  return { user, member: m };
}

export async function projectIdFromKey(key: string) {
  const [p] = await sql<{ id: string }[]>`select id from projects where key = ${key.toUpperCase()}`;
  if (!p) throw httpError(404, 'Project not found');
  return p.id;
}

export function authRoutes(app: FastifyInstance) {
  app.get('/api/auth/me', async (req) => {
    const [{ count }] = await sql<{ count: number }[]>`select count(*)::int as count from users`;
    return { user: req.user ?? null, needsSetup: count === 0 };
  });

  app.post('/api/auth/signup', async (req, reply) => {
    const body = z.object({ email: z.string().email(), name: z.string().min(1), password: z.string().min(8), invite: z.string().optional() }).parse(req.body);
    const [{ count }] = await sql<{ count: number }[]>`select count(*)::int as count from users`;
    const open = process.env.OPEN_SIGNUP !== 'false';
    if (count > 0 && !open && !body.invite) throw httpError(403, 'Sign-up needs an invite');
    const email = body.email.toLowerCase();
    const [exists] = await sql`select 1 from users where email = ${email}`;
    if (exists) throw httpError(409, 'Email already registered');
    const [user] = await sql<User[]>`
      insert into users (email, name, password_hash, is_admin)
      values (${email}, ${body.name}, ${await bcrypt.hash(body.password, 10)}, ${count === 0})
      returning id, email, name, is_admin`;
    await createSession(reply, user.id);
    return { user };
  });

  app.post('/api/auth/login', async (req, reply) => {
    const body = z.object({ email: z.string(), password: z.string() }).parse(req.body);
    const [row] = await sql<(User & { password_hash: string })[]>`select * from users where email = ${body.email.toLowerCase()}`;
    if (!row || !(await bcrypt.compare(body.password, row.password_hash))) throw httpError(401, 'Wrong email or password');
    await createSession(reply, row.id);
    return { user: { id: row.id, email: row.email, name: row.name, is_admin: row.is_admin } };
  });

  app.post('/api/auth/logout', async (req, reply) => {
    const token = req.cookies[COOKIE];
    if (token) await sql`delete from sessions where id = ${sha256(token)}`;
    reply.clearCookie(COOKIE, { path: '/' });
    return { ok: true };
  });

  // Personal API tokens: used by the MCP bridge and harnesses (Claude Code, Copilot, CI).
  app.get('/api/auth/tokens', async (req) => {
    const user = requireUser(req);
    return sql`select id, name, created_at, last_used_at from api_tokens where user_id = ${user.id} order by created_at desc`;
  });
  app.post('/api/auth/tokens', async (req) => {
    const user = requireUser(req);
    const { name } = z.object({ name: z.string().min(1) }).parse(req.body);
    const token = 'hln_' + randomToken(24);
    const [row] = await sql`insert into api_tokens (user_id, name, token_hash) values (${user.id}, ${name}, ${sha256(token)}) returning id, name, created_at`;
    return { ...row, token };
  });
  app.delete('/api/auth/tokens/:id', async (req) => {
    const user = requireUser(req);
    await sql`delete from api_tokens where id = ${(req.params as { id: string }).id} and user_id = ${user.id}`;
    return { ok: true };
  });

  app.get('/api/users', async (req) => {
    requireUser(req);
    return sql`select id, name, email from users order by name`;
  });
}
