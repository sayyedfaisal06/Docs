/**
 * The database schema. Every statement can be run again safely, so migrating is running it all.
 *
 * Only the API server reads these tables. Supabase can also expose the `public` schema through its
 * Data API, so row-level security is on with no policies: the browser's key can read nothing.
 */
export const SCHEMA = `
  CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,
    email TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL,
    password_hash TEXT NOT NULL,
    created_at BIGINT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS sessions (
    token_hash TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at BIGINT NOT NULL,
    expires_at BIGINT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS sessions_by_user ON sessions (user_id);
  CREATE INDEX IF NOT EXISTS sessions_by_expiry ON sessions (expires_at);

  CREATE TABLE IF NOT EXISTS documents (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    channel_key TEXT NOT NULL,
    created_at BIGINT NOT NULL,
    updated_at BIGINT NOT NULL,
    revision INTEGER NOT NULL DEFAULT 0,
    snapshot TEXT,
    snapshot_revision INTEGER NOT NULL DEFAULT 0
  );
  CREATE INDEX IF NOT EXISTS documents_by_owner ON documents (owner_id, updated_at DESC);

  CREATE TABLE IF NOT EXISTS document_operations (
    document_id TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
    revision INTEGER NOT NULL,
    session_id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    user_name TEXT NOT NULL,
    ops TEXT NOT NULL,
    created_at BIGINT NOT NULL,
    PRIMARY KEY (document_id, revision)
  );

  CREATE TABLE IF NOT EXISTS document_thumbnails (
    document_id TEXT PRIMARY KEY REFERENCES documents(id) ON DELETE CASCADE,
    image BYTEA NOT NULL,
    updated_at BIGINT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS document_shares (
    document_id TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    role TEXT NOT NULL CHECK (role IN ('viewer', 'editor')),
    created_at BIGINT NOT NULL,
    PRIMARY KEY (document_id, user_id)
  );
  CREATE INDEX IF NOT EXISTS document_shares_by_user ON document_shares (user_id);

  ALTER TABLE users ENABLE ROW LEVEL SECURITY;
  ALTER TABLE sessions ENABLE ROW LEVEL SECURITY;
  ALTER TABLE documents ENABLE ROW LEVEL SECURITY;
  ALTER TABLE document_operations ENABLE ROW LEVEL SECURITY;
  ALTER TABLE document_thumbnails ENABLE ROW LEVEL SECURITY;
  ALTER TABLE document_shares ENABLE ROW LEVEL SECURITY;
`;
