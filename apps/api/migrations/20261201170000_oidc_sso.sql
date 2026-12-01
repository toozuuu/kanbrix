-- Generic OIDC single sign-on.

-- OIDC-only users have no local password. Password login rejects NULL hashes.
ALTER TABLE users ALTER COLUMN password_hash DROP NOT NULL;

-- Short-lived, single-use authorization request state (CSRF state, nonce, PKCE verifier).
-- Only a SHA-256 hash of the state value is stored.
CREATE TABLE IF NOT EXISTS oidc_login_states (
    state_hash VARCHAR(64) PRIMARY KEY,
    nonce VARCHAR(128) NOT NULL,
    code_verifier VARCHAR(128) NOT NULL,
    expires_at TIMESTAMPTZ NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_oidc_login_states_expires
    ON oidc_login_states(expires_at);

-- Links an external (issuer, subject) identity to a Kanbrix user.
CREATE TABLE IF NOT EXISTS oidc_identities (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    issuer TEXT NOT NULL,
    subject TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (issuer, subject)
);

CREATE INDEX IF NOT EXISTS idx_oidc_identities_user ON oidc_identities(user_id);
