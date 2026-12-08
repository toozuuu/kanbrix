-- Kanbrix Forge+ Phase 3: Native Pull Requests, Inline Code Reviews & Issue Linking

CREATE TABLE IF NOT EXISTS pull_requests (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    repository_id UUID NOT NULL REFERENCES repositories(id) ON DELETE CASCADE,
    number INT NOT NULL,
    title VARCHAR(255) NOT NULL,
    body TEXT NOT NULL DEFAULT '',
    state VARCHAR(20) NOT NULL DEFAULT 'open'
        CHECK (state IN ('open', 'merged', 'closed')),
    is_draft BOOLEAN NOT NULL DEFAULT FALSE,
    source_branch VARCHAR(120) NOT NULL,
    target_branch VARCHAR(120) NOT NULL,
    head_sha VARCHAR(64) NOT NULL DEFAULT '',
    base_sha VARCHAR(64) NOT NULL DEFAULT '',
    merge_commit_sha VARCHAR(64),
    merge_strategy VARCHAR(20),
    author_id UUID REFERENCES users(id) ON DELETE SET NULL,
    merged_by UUID REFERENCES users(id) ON DELETE SET NULL,
    merged_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (repository_id, number)
);

CREATE INDEX IF NOT EXISTS idx_pull_requests_repo_state
    ON pull_requests (repository_id, state, updated_at DESC);

CREATE TABLE IF NOT EXISTS pull_request_reviews (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    pull_request_id UUID NOT NULL REFERENCES pull_requests(id) ON DELETE CASCADE,
    reviewer_id UUID REFERENCES users(id) ON DELETE SET NULL,
    reviewer_label VARCHAR(120),
    state VARCHAR(30) NOT NULL DEFAULT 'commented'
        CHECK (state IN ('approved', 'changes_requested', 'commented')),
    body TEXT NOT NULL DEFAULT '',
    commit_sha VARCHAR(64) NOT NULL DEFAULT '',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_pr_reviews_pr
    ON pull_request_reviews (pull_request_id, created_at ASC);

CREATE TABLE IF NOT EXISTS pull_request_line_comments (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    pull_request_id UUID NOT NULL REFERENCES pull_requests(id) ON DELETE CASCADE,
    review_id UUID REFERENCES pull_request_reviews(id) ON DELETE SET NULL,
    path VARCHAR(500) NOT NULL,
    side VARCHAR(10) NOT NULL DEFAULT 'new' CHECK (side IN ('old', 'new')),
    line INT NOT NULL CHECK (line > 0),
    body TEXT NOT NULL,
    resolved_at TIMESTAMPTZ,
    author_id UUID REFERENCES users(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_pr_line_comments_pr
    ON pull_request_line_comments (pull_request_id, path, line);

CREATE TABLE IF NOT EXISTS pull_request_issues (
    pull_request_id UUID NOT NULL REFERENCES pull_requests(id) ON DELETE CASCADE,
    issue_id UUID NOT NULL REFERENCES issues(id) ON DELETE CASCADE,
    auto_close BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (pull_request_id, issue_id)
);

CREATE INDEX IF NOT EXISTS idx_pr_issues_issue
    ON pull_request_issues (issue_id);
