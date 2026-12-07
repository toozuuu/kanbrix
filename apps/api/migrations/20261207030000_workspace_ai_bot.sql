CREATE TABLE IF NOT EXISTS workspace_ai_bot_settings (
    workspace_id UUID PRIMARY KEY REFERENCES workspaces(id) ON DELETE CASCADE,
    enabled BOOLEAN NOT NULL DEFAULT FALSE,
    provider VARCHAR(40) NOT NULL DEFAULT 'openai',
    bot_name VARCHAR(80) NOT NULL DEFAULT 'Kanbrix AI',
    bot_handle VARCHAR(40) NOT NULL DEFAULT 'bot',
    api_base_url TEXT NOT NULL DEFAULT 'https://api.openai.com/v1',
    model VARCHAR(120) NOT NULL DEFAULT 'gpt-4o-mini',
    api_key TEXT,
    system_prompt TEXT,
    auto_reply_mentions BOOLEAN NOT NULL DEFAULT TRUE,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
