-- 032: drop the dead `connection_checks` table
--
-- 它由 021 建出来，只为 `repo::connection::record_check` 服务；那个函数从来没有调用方，
-- 表也从来没有被 SELECT 过（2026-09-22 全仓审查确认）。函数已删，表也一起清掉，
-- 免得 schema 里留一段"看着像功能、其实没人用"的历史。
DROP TABLE IF EXISTS connection_checks;
