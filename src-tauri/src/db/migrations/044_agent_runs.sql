-- 运行记录（P7 · 拓展）：**每一轮**跑完写一行。
--
-- 为什么要有它 —— transcript 里其实已经存了每轮的 usage 与耗时（消息整条序列化）。
-- 但有一件事 transcript 做不到：**`regenerate` / 编辑重发会把 transcript 截断**，
-- 那些被截掉的轮次就没了，可它们真的跑过、真的花了钱。运行记录是那份**不会被改写**的账。
--
-- 所以它不是 transcript 的副本，而是"实际发生过什么"的账本。反过来，界面上的
-- 每轮花费仍然读 transcript（那才是"这段对话现在的内容"），两者语义不同、各自都对。
CREATE TABLE IF NOT EXISTS agent_runs (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    session_id  TEXT    NOT NULL,
    -- running / done / failed / cancelled（与 `agent_sessions.status` 同一套白名单）。
    status      TEXT    NOT NULL,
    -- 这一轮开始与结束的 unix 秒。耗时以 `duration_ms` 为准（它是模型自己报的），
    -- 两者都在是为了"排序 + 跨会话看时间线"不用去算。
    started_at  INTEGER NOT NULL,
    ended_at    INTEGER NOT NULL,
    duration_ms INTEGER,
    tokens      INTEGER,
    -- 实际服务的模型（端点回的上游真名）。换模型之后还能看出"这一轮是谁跑的"。
    model       TEXT,
    -- 失败原因。与界面上给用户看的是同一份数据（不是新的信任边界），但**截断**。
    error       TEXT
);

-- 会话内的运行按时间倒序读；跨会话的"最近运行"也走这个索引。
CREATE INDEX IF NOT EXISTS idx_agent_runs_session ON agent_runs (session_id, ended_at DESC);
CREATE INDEX IF NOT EXISTS idx_agent_runs_recent ON agent_runs (ended_at DESC);
