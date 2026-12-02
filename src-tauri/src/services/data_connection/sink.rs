//! 查询结果去哪儿：预览收前 N 行；完整结果写 CSV 临时文件（再走内核的文件导入流水线）。

use std::fs::File;
use std::io::BufWriter;
use std::path::{Path, PathBuf};

use crate::domain::data_connection::QueryTable;
use crate::error::AppError;

use super::drivers::RowSink;

/// 收前 `limit` 行；多来一行就记 `truncated` 并让驱动停下。
pub struct PreviewSink {
    limit: usize,
    table: QueryTable,
}

impl PreviewSink {
    pub fn new(limit: usize) -> Self {
        Self {
            limit,
            table: QueryTable::default(),
        }
    }

    pub fn into_table(self) -> QueryTable {
        self.table
    }
}

impl RowSink for PreviewSink {
    fn columns(&mut self, columns: Vec<String>) -> Result<(), AppError> {
        self.table.columns = columns;
        Ok(())
    }

    fn row(&mut self, cells: Vec<Option<String>>) -> Result<bool, AppError> {
        if self.table.rows.len() >= self.limit {
            self.table.truncated = true;
            return Ok(false);
        }
        self.table.rows.push(cells);
        Ok(true)
    }
}

/// 完整结果的行数上限：再多就该在库里先聚合（本地分析不是数仓）。
pub const MAX_FETCH_ROWS: u64 = 5_000_000;
/// 每多少行报一次进度。
const PROGRESS_EVERY: u64 = 5_000;

/// 写 CSV（带表头；NULL 写成空）。重名列加后缀，免得导入时撞名。
pub struct CsvSink<F: FnMut(u64) + Send> {
    path: PathBuf,
    writer: Option<csv::Writer<BufWriter<File>>>,
    columns: Vec<String>,
    rows: u64,
    on_progress: F,
}

/// 临时文件目录（系统临时目录下一个固定子目录；导入完成后流水线会把文件拷进版本目录）。
pub fn temp_dir() -> Result<PathBuf, AppError> {
    let dir = std::env::temp_dir().join("eidon-connection-fetch");
    std::fs::create_dir_all(&dir)
        .map_err(|e| AppError::Internal(format!("创建临时目录失败：{e}")))?;
    Ok(dir)
}

fn dedupe(columns: Vec<String>) -> Vec<String> {
    let mut seen = std::collections::HashMap::<String, usize>::new();
    columns
        .into_iter()
        .enumerate()
        .map(|(i, c)| {
            let base = if c.trim().is_empty() {
                format!("column_{}", i + 1)
            } else {
                c
            };
            let n = seen.entry(base.clone()).or_insert(0);
            *n += 1;
            if *n == 1 {
                base
            } else {
                format!("{base}_{n}")
            }
        })
        .collect()
}

impl<F: FnMut(u64) + Send> CsvSink<F> {
    pub fn create(path: &Path, on_progress: F) -> Result<Self, AppError> {
        let file =
            File::create(path).map_err(|e| AppError::Internal(format!("创建结果文件失败：{e}")))?;
        Ok(Self {
            path: path.to_path_buf(),
            writer: Some(csv::Writer::from_writer(BufWriter::new(file))),
            columns: Vec::new(),
            rows: 0,
            on_progress,
        })
    }

    /// 写完收尾：刷盘，返回 `(列名, 行数)`。
    pub fn finish(mut self) -> Result<(Vec<String>, u64), AppError> {
        if let Some(mut w) = self.writer.take() {
            w.flush()
                .map_err(|e| AppError::Internal(format!("写结果文件失败：{e}")))?;
        }
        if self.columns.is_empty() {
            let _ = std::fs::remove_file(&self.path);
            return Err(AppError::InvalidInput("查询没有返回任何列".into()));
        }
        Ok((std::mem::take(&mut self.columns), self.rows))
    }

    fn writer(&mut self) -> Result<&mut csv::Writer<BufWriter<File>>, AppError> {
        self.writer
            .as_mut()
            .ok_or_else(|| AppError::Internal("result file already closed".into()))
    }
}

impl<F: FnMut(u64) + Send> RowSink for CsvSink<F> {
    fn columns(&mut self, columns: Vec<String>) -> Result<(), AppError> {
        let columns = dedupe(columns);
        self.writer()?
            .write_record(&columns)
            .map_err(|e| AppError::Internal(format!("写结果文件失败：{e}")))?;
        self.columns = columns;
        Ok(())
    }

    fn row(&mut self, cells: Vec<Option<String>>) -> Result<bool, AppError> {
        if self.rows >= MAX_FETCH_ROWS {
            return Err(AppError::InvalidInput(format!(
                "结果超过 {MAX_FETCH_ROWS} 行：请先在库里筛选或聚合再导入"
            )));
        }
        self.writer()?
            .write_record(cells.iter().map(|c| c.as_deref().unwrap_or("")))
            .map_err(|e| AppError::Internal(format!("写结果文件失败：{e}")))?;
        self.rows += 1;
        if self.rows.is_multiple_of(PROGRESS_EVERY) {
            (self.on_progress)(self.rows);
        }
        Ok(true)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn preview_marks_truncation_and_stops() {
        let mut sink = PreviewSink::new(1);
        sink.columns(vec!["a".into()]).unwrap();
        assert!(sink.row(vec![Some("1".into())]).unwrap());
        assert!(!sink.row(vec![Some("2".into())]).unwrap());
        let t = sink.into_table();
        assert!(t.truncated);
        assert_eq!(t.rows.len(), 1);
    }

    #[test]
    fn csv_writes_header_nulls_and_dedupes_names() {
        let dir = tempfile::TempDir::new().unwrap();
        let path = dir.path().join("out.csv");
        let mut sink = CsvSink::create(&path, |_| {}).unwrap();
        sink.columns(vec!["id".into(), "id".into(), "".into()])
            .unwrap();
        sink.row(vec![Some("1".into()), None, Some("a,b".into())])
            .unwrap();
        let (cols, rows) = sink.finish().unwrap();
        assert_eq!(cols, vec!["id", "id_2", "column_3"]);
        assert_eq!(rows, 1);
        let text = std::fs::read_to_string(&path).unwrap();
        assert_eq!(text, "id,id_2,column_3\n1,,\"a,b\"\n");
    }

    #[test]
    fn csv_without_columns_is_an_error_and_leaves_no_file() {
        let dir = tempfile::TempDir::new().unwrap();
        let path = dir.path().join("empty.csv");
        let sink = CsvSink::create(&path, |_| {}).unwrap();
        assert!(sink.finish().is_err());
        assert!(!path.exists());
    }
}
