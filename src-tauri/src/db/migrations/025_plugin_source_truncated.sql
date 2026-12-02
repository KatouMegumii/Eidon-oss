-- 数据源自身的截断事实（P4 → P5 的 quality 一等标记）。
--
-- 报表类来源的下载接口自带一个上限：超过时如实告知，数据到此为止。
-- 这个事实以前只活在导入弹窗里——弹窗一关就没了，之后再看到的数据集/分析结果
-- 看不出「这是一份被源头截断的数据」。这里把它跟着来源快照一起持久化。
--
-- 1 = 源端截断（结果不是全量），0 = 正常。默认 0，历史行不受影响。
ALTER TABLE dataset_source_details ADD COLUMN artnova_exceed_limit INTEGER NOT NULL DEFAULT 0;
