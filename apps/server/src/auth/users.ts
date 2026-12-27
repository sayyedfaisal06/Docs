import { createHash, randomBytes, randomUUID, scrypt, timingSafeEqual } from 'node:crypto';
import type { ScryptOptions } from 'node:crypto';

import type { Database } from '../db/database.js';

/** An account, as the app shows it (never with its password). */
export interface User {
  id: string;
  email: string;
  name: string;
}

/** How long a sign-in lasts. */
const SESSION_MS = 30 * 24 * 60 * 60 * 1000;

/** scrypt's cost (N = 2^14, r = 8, p = 1: OWASP's minimum), and the key and salt sizes. */
const SCRYPT = { N: 16_384, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };
const KEY_LENGTH = 64;
const SALT_LENGTH = 16;

function scryptKey(password: string, salt: Buffer, options: ScryptOptions): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scrypt(password.normalize('NFKC'), salt, KEY_LENGTH, options, (error, key) =>
      error ? reject(error) : resolve(key),
    );
  });
}

/** A password's hash, with what's needed to check it: `scrypt$N$r$p$salt$key`. */
async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(SALT_LENGTH);
  const key = await scryptKey(password, salt, SCRYPT);
  const { N, r, p } = SCRYPT;
  return ['scrypt', N, r, p, salt.toString('base64'), key.toString('base64')].join('$');
}

async function checkPassword(password: string, hash: string): Promise<boolean> {
  const [scheme, N, r, p, salt, key] = hash.split('$');
  if (scheme !== 'scrypt' || !salt || !key) return false;
  const expected = Buffer.from(key, 'base64');
  const actual = await scryptKey(password, Buffer.from(salt, 'base64'), {
    N: Number(N),
    r: Number(r),
    p: Number(p),
    maxmem: SCRYPT.maxmem,
  });
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

/** Checked when no account has the email, so signing in takes as long either way. */
const NO_ACCOUNT_HASH = await hashPassword(randomUUID());

/** Sessions are kept by a hash of their token, so the database alone can't sign anyone in. */
const tokenHash = (token: string) => createHash('sha256').update(token).digest('hex');

/** Accounts (email and password) and their sign-in sessions, in Postgres. */
export class UserStore {
  readonly #db: Database;

  constructor(db: Database) {
    this.#db = db;
  }

  /** A new account, or null if one already has the email. */
  async create(email: string, name: string, password: string): Promise<User | null> {
    const passwordHash = await hashPassword(password);
    const user = { id: randomUUID(), email, name };
    const inserted = await this.#db.query(
      `INSERT INTO users (id, email, name, password_hash, created_at) VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (email) DO NOTHING RETURNING id`,
      [user.id, email, name, passwordHash, Date.now()],
    );
    return inserted.length > 0 ? user : null;
  }

  /** The account with this email and password, if there is one. */
  async signIn(email: string, password: string): Promise<User | null> {
    const [row] = await this.#db.query<User & { hash: string }>(
      'SELECT id, email, name, password_hash AS hash FROM users WHERE email = $1',
      [email],
    );
    const matches = await checkPassword(password, row?.hash ?? NO_ACCOUNT_HASH);
    return row && matches ? { id: row.id, email: row.email, name: row.name } : null;
  }

  /** The account with this email, if there is one. */
  async byEmail(email: string): Promise<User | undefined> {
    const [user] = await this.#db.query<User>(
      'SELECT id, email, name FROM users WHERE email = $1',
      [email],
    );
    return user;
  }

  async rename(id: string, name: string): Promise<User | undefined> {
    const [user] = await this.#db.query<User>(
      'UPDATE users SET name = $2 WHERE id = $1 RETURNING id, email, name',
      [id, name],
    );
    return user;
  }

  /** Starts a session for an account: its token, for the cookie. */
  async startSession(userId: string): Promise<string> {
    const token = randomBytes(32).toString('base64url');
    const now = Date.now();
    // Ended sessions go now and then.
    await this.#db.query('DELETE FROM sessions WHERE expires_at <= $1', [now]);
    await this.#db.query(
      'INSERT INTO sessions (token_hash, user_id, created_at, expires_at) VALUES ($1, $2, $3, $4)',
      [tokenHash(token), userId, now, now + SESSION_MS],
    );
    return token;
  }

  /** Who a session token signs in, while it lasts. */
  async sessionUser(token: string): Promise<User | undefined> {
    const [user] = await this.#db.query<User>(
      `SELECT u.id, u.email, u.name FROM sessions s JOIN users u ON u.id = s.user_id
       WHERE s.token_hash = $1 AND s.expires_at > $2`,
      [tokenHash(token), Date.now()],
    );
    return user;
  }

  async endSession(token: string): Promise<void> {
    await this.#db.query('DELETE FROM sessions WHERE token_hash = $1', [tokenHash(token)]);
  }
}
