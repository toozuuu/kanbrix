-- Public document sharing (view / comment / edit) with version history attribution and inline highlighted comments.

ALTER TABLE project_docs
    ADD COLUMN IF NOT EXISTS share_enabled BOOLEAN NOT NULL DEFAULT FALSE,
    ADD COLUMN IF NOT EXISTS share_token VARCHAR(64),
    ADD COLUMN IF NOT EXISTS share_access VARCHAR(16) NOT NULL DEFAULT 'view'
        CHECK (share_access IN ('view', 'comment', 'edit')),
    ADD COLUMN IF NOT EXISTS updated_by_guest_name VARCHAR(120);

CREATE UNIQUE INDEX IF NOT EXISTS idx_project_docs_share_token
    ON project_docs(share_token)
    WHERE share_token IS NOT NULL;

ALTER TABLE project_doc_versions
    ADD COLUMN IF NOT EXISTS created_by_guest_name VARCHAR(120);

CREATE TABLE IF NOT EXISTS project_doc_comments (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    doc_id UUID NOT NULL REFERENCES project_docs(id) ON DELETE CASCADE,
    project_id UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    author_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
    author_name VARCHAR(120) NOT NULL,
    quote TEXT,
    body TEXT NOT NULL,
    resolved BOOLEAN NOT NULL DEFAULT FALSE,
    resolved_by UUID REFERENCES users(id) ON DELETE SET NULL,
    resolved_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_project_doc_comments_doc
    ON project_doc_comments(doc_id, created_at ASC);
