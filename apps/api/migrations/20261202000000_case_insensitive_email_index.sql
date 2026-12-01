-- Enforce case-insensitive email uniqueness to match lower(email) lookups in auth, OIDC, and invitations.
CREATE UNIQUE INDEX IF NOT EXISTS idx_users_email_lower ON users (lower(email));
