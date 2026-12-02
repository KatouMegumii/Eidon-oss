-- 本机资料（OS-05，`docs/ENGINEERING.md` §7）：侧栏与设置「账户」只读这一行。
--
-- Eidon 是本地应用、不登录：这里只有一个名字（头像是按名字画的首字母，不存）。
-- 没有这一行 = 用户还没改过，读的时候取系统用户名。全局库：换工作区不换人。
CREATE TABLE local_profile (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    name TEXT NOT NULL,
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
