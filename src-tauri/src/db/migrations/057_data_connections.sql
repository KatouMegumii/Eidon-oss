-- 数据连接（OS-04b）：用户存下的 PostgreSQL / MySQL / SQLite / MCP 连接。全局库（跨工作区）。
--
-- `config` 是不含密钥的 JSON（`{kind, host, …}`，形状见 `domain::data_connection::ConnectionConfig`）；
-- 密码 / token / OAuth 凭据在 Keychain 的 `secret_account` 下，这里只存账号名。
CREATE TABLE IF NOT EXISTS data_connections (
    id             TEXT PRIMARY KEY,
    label          TEXT NOT NULL,
    kind           TEXT NOT NULL,
    config         TEXT NOT NULL,
    secret_account TEXT NOT NULL,
    created_at     INTEGER NOT NULL,
    last_used_at   INTEGER
);

CREATE INDEX IF NOT EXISTS idx_data_connections_used ON data_connections (last_used_at DESC);
