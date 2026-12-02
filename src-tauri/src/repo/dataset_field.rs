use crate::domain::dataset_field::{
    CreateDatasetField, DatasetField, DisplayFormat, FieldDisplayConfig, FieldDtype, SemanticRole,
};
use crate::error::AppError;
use rusqlite::{params, Connection};
use uuid::Uuid;

pub trait DatasetFieldRepository {
    fn create_bulk(&self, fields: Vec<CreateDatasetField>) -> Result<Vec<DatasetField>, AppError>;
    fn list_for_version(&self, version_id: &str) -> Result<Vec<DatasetField>, AppError>;
    /// Fetch a single field by id.
    fn get(&self, id: &str) -> Result<Option<DatasetField>, AppError>;
    /// Rename a field (schema metadata only — the parquet file is untouched).
    fn rename(&self, id: &str, name: &str) -> Result<DatasetField, AppError>;
    /// Change a field's dtype (metadata only).
    fn set_dtype(&self, id: &str, dtype: FieldDtype) -> Result<DatasetField, AppError>;
    /// Show/hide a field (metadata only). Hiding keeps the schema row so the
    /// field can be re-shown later; downstream consumers stop reading it.
    fn set_visible(&self, id: &str, visible: bool) -> Result<DatasetField, AppError>;

    /// 设字段角色（维度 / 度量 / 自动）。只看 `semantic_role` 这一列，不动物理列。
    fn set_semantic_role(&self, id: &str, role: SemanticRole) -> Result<DatasetField, AppError>;
    /// Update the display format params (style/decimals/thousands).
    fn set_display_format(
        &self,
        id: &str,
        format: DisplayFormat,
        decimals: i32,
        thousands: bool,
    ) -> Result<DatasetField, AppError>;
    /// Update the field's custom NULL placeholder (free text).
    fn set_null_display(&self, id: &str, null_display: &str) -> Result<DatasetField, AppError>;
    /// Update the field's display alignment + max display length.
    fn set_display_layout(
        &self,
        id: &str,
        align: &str,
        max_len: i32,
    ) -> Result<DatasetField, AppError>;
    /// Update the field's text display metadata (prefix/suffix/wrap).
    fn set_text_display(
        &self,
        id: &str,
        prefix: &str,
        suffix: &str,
        wrap: bool,
    ) -> Result<DatasetField, AppError>;
    /// Update ALL display metadata in one statement (the single entry point
    /// used by the unified field editor; keeps the 9 columns consistent).
    fn set_display_config(
        &self,
        id: &str,
        config: &FieldDisplayConfig,
    ) -> Result<DatasetField, AppError>;
}

fn row_to_field(r: &rusqlite::Row<'_>) -> rusqlite::Result<DatasetField> {
    let dtype_str: String = r.get(3)?;
    let dtype = FieldDtype::try_from(dtype_str.as_str()).unwrap_or(FieldDtype::Unknown);
    let nullable: i64 = r.get(4)?;
    let ordinal: i64 = r.get(5)?;
    let visible: i64 = r.get(6)?;
    let display_format_str: String = r.get(7)?;
    let display_format =
        DisplayFormat::try_from(display_format_str.as_str()).unwrap_or(DisplayFormat::Plain);
    let display_decimals: i64 = r.get(8)?;
    let display_thousands: i64 = r.get(9)?;
    let null_display: String = r.get(10)?;
    let display_align: String = r.get(11)?;
    let display_max_len: i64 = r.get(12)?;
    let display_prefix: String = r.get(13)?;
    let display_suffix: String = r.get(14)?;
    let display_wrap: i64 = r.get(15)?;
    let display_unit: String = r.get(16)?;
    let display_negative: String = r.get(17)?;
    let display_date_format: String = r.get(18)?;
    let display_boolean_style: String = r.get(19)?;
    let display_boolean_true: String = r.get(20)?;
    let display_boolean_false: String = r.get(21)?;
    let display_as_text: i64 = r.get(22)?;
    let display_valign: String = r.get(23)?;
    let role_str: String = r.get(24)?;
    Ok(DatasetField {
        id: r.get(0)?,
        version_id: r.get(1)?,
        name: r.get(2)?,
        dtype,
        nullable: nullable != 0,
        ordinal: ordinal as u32,
        visible: visible != 0,
        display_format,
        display_decimals: display_decimals as i32,
        display_thousands: display_thousands != 0,
        null_display,
        display_align,
        display_valign,
        display_max_len: display_max_len as i32,
        display_prefix,
        display_suffix,
        display_wrap: display_wrap != 0,
        display_unit,
        display_negative,
        display_date_format,
        display_boolean_style,
        display_boolean_true,
        display_boolean_false,
        display_as_text: display_as_text != 0,
        semantic_role: SemanticRole::parse(&role_str).unwrap_or(SemanticRole::Auto),
    })
}

const SELECT_COLS: &str =
    "id, version_id, name, dtype, nullable, ordinal, visible, display_format, display_decimals, display_thousands, null_display, display_align, display_max_len, display_prefix, display_suffix, display_wrap, display_unit, display_negative, display_date_format, display_boolean_style, display_boolean_true, display_boolean_false, display_as_text, display_valign, semantic_role";

pub struct SqliteDatasetFieldRepo<'a>(pub &'a Connection);

impl DatasetFieldRepository for SqliteDatasetFieldRepo<'_> {
    fn create_bulk(&self, fields: Vec<CreateDatasetField>) -> Result<Vec<DatasetField>, AppError> {
        let mut result = Vec::with_capacity(fields.len());
        for f in fields {
            let id = Uuid::new_v4().to_string();
            self.0.execute(
                "INSERT INTO dataset_fields (id, version_id, name, dtype, nullable, ordinal, display_format, display_decimals, display_thousands, null_display, display_align, display_max_len, display_prefix, display_suffix, display_wrap, display_unit, display_negative, display_date_format, display_boolean_style, display_boolean_true, display_boolean_false, display_as_text, display_valign, semantic_role)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18, ?19, ?20, ?21, ?22, ?23, ?24);",
                params![
                    id,
                    f.version_id,
                    f.name,
                    f.dtype.as_str(),
                    if f.nullable { 1i64 } else { 0i64 },
                    f.ordinal as i64,
                    f.display_format,
                    f.display_decimals as i64,
                    if f.display_thousands { 1i64 } else { 0i64 },
                    f.null_display,
                    f.display_align,
                    f.display_max_len as i64,
                    f.display_prefix,
                    f.display_suffix,
                    if f.display_wrap { 1i64 } else { 0i64 },
                    f.display_unit,
                    f.display_negative,
                    f.display_date_format,
                    f.display_boolean_style,
                    f.display_boolean_true,
                    f.display_boolean_false,
                    if f.display_as_text { 1i64 } else { 0i64 },
                    f.display_valign,
                    f.semantic_role,
                ],
            )?;
            result.push(DatasetField {
                id,
                version_id: f.version_id,
                name: f.name,
                dtype: f.dtype,
                nullable: f.nullable,
                ordinal: f.ordinal,
                visible: true,
                display_format: DisplayFormat::try_from(f.display_format.as_str())
                    .unwrap_or(DisplayFormat::Plain),
                display_decimals: f.display_decimals,
                display_thousands: f.display_thousands,
                null_display: f.null_display,
                display_align: f.display_align,
                display_valign: f.display_valign,
                display_max_len: f.display_max_len,
                display_prefix: f.display_prefix,
                display_suffix: f.display_suffix,
                display_wrap: f.display_wrap,
                display_unit: f.display_unit,
                display_negative: f.display_negative,
                display_date_format: f.display_date_format,
                display_boolean_style: f.display_boolean_style,
                display_boolean_true: f.display_boolean_true,
                display_boolean_false: f.display_boolean_false,
                display_as_text: f.display_as_text,
                semantic_role: SemanticRole::parse(&f.semantic_role).unwrap_or(SemanticRole::Auto),
            });
        }
        Ok(result)
    }

    fn list_for_version(&self, version_id: &str) -> Result<Vec<DatasetField>, AppError> {
        let mut stmt = self.0.prepare(&format!(
            "SELECT {SELECT_COLS} FROM dataset_fields WHERE version_id = ?1 ORDER BY ordinal;"
        ))?;
        let rows = stmt.query_map([version_id], row_to_field)?;
        rows.collect::<Result<Vec<_>, _>>().map_err(AppError::from)
    }

    fn get(&self, id: &str) -> Result<Option<DatasetField>, AppError> {
        let mut stmt = self.0.prepare(&format!(
            "SELECT {SELECT_COLS} FROM dataset_fields WHERE id = ?1;"
        ))?;
        let mut rows = stmt.query_map([id], row_to_field)?;
        match rows.next() {
            Some(r) => Ok(Some(r?)),
            None => Ok(None),
        }
    }

    fn rename(&self, id: &str, name: &str) -> Result<DatasetField, AppError> {
        let changed = self.0.execute(
            "UPDATE dataset_fields SET name = ?1 WHERE id = ?2;",
            params![name, id],
        )?;
        if changed == 0 {
            return Err(AppError::NotFound(format!("dataset field {id}")));
        }
        self.get(id)?
            .ok_or_else(|| AppError::Internal("field vanished after rename".into()))
    }

    fn set_dtype(&self, id: &str, dtype: FieldDtype) -> Result<DatasetField, AppError> {
        let changed = self.0.execute(
            "UPDATE dataset_fields SET dtype = ?1 WHERE id = ?2;",
            params![dtype.as_str(), id],
        )?;
        if changed == 0 {
            return Err(AppError::NotFound(format!("dataset field {id}")));
        }
        self.get(id)?
            .ok_or_else(|| AppError::Internal("field vanished after set_dtype".into()))
    }

    fn set_semantic_role(&self, id: &str, role: SemanticRole) -> Result<DatasetField, AppError> {
        let n = self.0.execute(
            "UPDATE dataset_fields SET semantic_role = ?2 WHERE id = ?1;",
            params![id, role.as_str()],
        )?;
        if n == 0 {
            return Err(AppError::NotFound(format!("dataset field {id}")));
        }
        self.get(id)?
            .ok_or_else(|| AppError::NotFound(format!("dataset field {id}")))
    }

    fn set_visible(&self, id: &str, visible: bool) -> Result<DatasetField, AppError> {
        let changed = self.0.execute(
            "UPDATE dataset_fields SET visible = ?1 WHERE id = ?2;",
            params![if visible { 1i64 } else { 0i64 }, id],
        )?;
        if changed == 0 {
            return Err(AppError::NotFound(format!("dataset field {id}")));
        }
        self.get(id)?
            .ok_or_else(|| AppError::Internal("field vanished after set_visible".into()))
    }

    fn set_display_format(
        &self,
        id: &str,
        format: DisplayFormat,
        decimals: i32,
        thousands: bool,
    ) -> Result<DatasetField, AppError> {
        let changed = self.0.execute(
            "UPDATE dataset_fields SET display_format = ?1, display_decimals = ?2, display_thousands = ?3 WHERE id = ?4;",
            params![format.as_str(), decimals as i64, if thousands { 1i64 } else { 0i64 }, id],
        )?;
        if changed == 0 {
            return Err(AppError::NotFound(format!("dataset field {id}")));
        }
        self.get(id)?
            .ok_or_else(|| AppError::Internal("field vanished after set_display_format".into()))
    }

    fn set_null_display(&self, id: &str, null_display: &str) -> Result<DatasetField, AppError> {
        let changed = self.0.execute(
            "UPDATE dataset_fields SET null_display = ?1 WHERE id = ?2;",
            params![null_display, id],
        )?;
        if changed == 0 {
            return Err(AppError::NotFound(format!("dataset field {id}")));
        }
        self.get(id)?
            .ok_or_else(|| AppError::Internal("field vanished after set_null_display".into()))
    }

    fn set_display_layout(
        &self,
        id: &str,
        align: &str,
        max_len: i32,
    ) -> Result<DatasetField, AppError> {
        let changed = self.0.execute(
            "UPDATE dataset_fields SET display_align = ?1, display_max_len = ?2 WHERE id = ?3;",
            params![align, max_len as i64, id],
        )?;
        if changed == 0 {
            return Err(AppError::NotFound(format!("dataset field {id}")));
        }
        self.get(id)?
            .ok_or_else(|| AppError::Internal("field vanished after set_display_layout".into()))
    }

    fn set_text_display(
        &self,
        id: &str,
        prefix: &str,
        suffix: &str,
        wrap: bool,
    ) -> Result<DatasetField, AppError> {
        let changed = self.0.execute(
            "UPDATE dataset_fields SET display_prefix = ?1, display_suffix = ?2, display_wrap = ?3 WHERE id = ?4;",
            params![prefix, suffix, if wrap { 1i64 } else { 0i64 }, id],
        )?;
        if changed == 0 {
            return Err(AppError::NotFound(format!("dataset field {id}")));
        }
        self.get(id)?
            .ok_or_else(|| AppError::Internal("field vanished after set_text_display".into()))
    }

    fn set_display_config(
        &self,
        id: &str,
        config: &FieldDisplayConfig,
    ) -> Result<DatasetField, AppError> {
        let changed = self.0.execute(
            "UPDATE dataset_fields SET display_format = ?1, display_decimals = ?2, display_thousands = ?3, null_display = ?4, display_align = ?5, display_max_len = ?6, display_prefix = ?7, display_suffix = ?8, display_wrap = ?9, display_unit = ?10, display_negative = ?11, display_date_format = ?12, display_boolean_style = ?13, display_boolean_true = ?14, display_boolean_false = ?15, display_as_text = ?16, display_valign = ?17 WHERE id = ?18;",
            params![
                config.display_format,
                config.display_decimals as i64,
                if config.display_thousands { 1i64 } else { 0i64 },
                config.null_display,
                config.display_align,
                config.display_max_len as i64,
                config.display_prefix,
                config.display_suffix,
                if config.display_wrap { 1i64 } else { 0i64 },
                config.display_unit,
                config.display_negative,
                config.display_date_format,
                config.display_boolean_style,
                config.display_boolean_true,
                config.display_boolean_false,
                if config.display_as_text { 1i64 } else { 0i64 },
                config.display_valign,
                id,
            ],
        )?;
        if changed == 0 {
            return Err(AppError::NotFound(format!("dataset field {id}")));
        }
        self.get(id)?
            .ok_or_else(|| AppError::Internal("field vanished after set_display_config".into()))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::migrations::{self, tests::in_memory};
    use crate::domain::dataset::{CreateDataset, SourceKind};
    use crate::domain::dataset_version::CreateDatasetVersion;
    use crate::domain::project::CreateProject;
    use crate::repo::dataset::{DatasetRepository, SqliteDatasetRepo};
    use crate::repo::dataset_version::{DatasetVersionRepository, SqliteDatasetVersionRepo};
    use crate::repo::project::{ProjectRepository, SqliteProjectRepo};

    fn setup() -> (rusqlite::Connection, String) {
        let mut conn = in_memory();
        migrations::run(&mut conn).unwrap();
        let pid = SqliteProjectRepo(&conn)
            .create(CreateProject {
                name: "P".into(),
                description: "".into(),
            })
            .unwrap()
            .id;
        let ds_id = SqliteDatasetRepo(&conn)
            .create(CreateDataset {
                name: "DS".into(),
                source_kind: SourceKind::File,
            })
            .unwrap()
            .id;
        conn.execute(
            "INSERT INTO project_dataset_links (id, project_id, dataset_id) VALUES (?1, ?2, ?3);",
            rusqlite::params![uuid::Uuid::new_v4().to_string(), pid, ds_id],
        )
        .unwrap();
        let ver_id = SqliteDatasetVersionRepo(&conn)
            .create(CreateDatasetVersion {
                dataset_id: ds_id,
                version_num: 1,
            })
            .unwrap()
            .id;
        (conn, ver_id)
    }

    #[test]
    fn create_and_list_fields() {
        let (conn, ver_id) = setup();
        let repo = SqliteDatasetFieldRepo(&conn);
        let fields = repo
            .create_bulk(vec![
                CreateDatasetField {
                    version_id: ver_id.clone(),
                    name: "id".into(),
                    dtype: FieldDtype::Integer,
                    nullable: false,
                    ordinal: 0,
                    display_format: "plain".into(),
                    display_decimals: -1,
                    display_thousands: true,
                    null_display: String::new(),
                    display_align: "auto".into(),
                    display_valign: "top".into(),
                    display_max_len: 0,
                    display_prefix: "".into(),
                    display_suffix: "".into(),
                    display_wrap: false,
                    display_unit: "none".into(),
                    display_negative: "minus".into(),
                    display_date_format: "iso".into(),
                    display_boolean_style: "yesno".into(),
                    display_boolean_true: "".into(),
                    display_boolean_false: "".into(),
                    display_as_text: false,
                    semantic_role: "auto".into(),
                },
                CreateDatasetField {
                    version_id: ver_id.clone(),
                    name: "name".into(),
                    dtype: FieldDtype::String,
                    nullable: true,
                    ordinal: 1,
                    display_format: "plain".into(),
                    display_decimals: -1,
                    display_thousands: true,
                    null_display: String::new(),
                    display_align: "auto".into(),
                    display_valign: "top".into(),
                    display_max_len: 0,
                    display_prefix: "".into(),
                    display_suffix: "".into(),
                    display_wrap: false,
                    display_unit: "none".into(),
                    display_negative: "minus".into(),
                    display_date_format: "iso".into(),
                    display_boolean_style: "yesno".into(),
                    display_boolean_true: "".into(),
                    display_boolean_false: "".into(),
                    display_as_text: false,
                    semantic_role: "auto".into(),
                },
            ])
            .unwrap();
        assert_eq!(fields.len(), 2);

        let listed = repo.list_for_version(&ver_id).unwrap();
        assert_eq!(listed.len(), 2);
        assert_eq!(listed[0].name, "id");
        assert_eq!(listed[0].dtype, FieldDtype::Integer);
        assert!(!listed[0].nullable);
        assert_eq!(listed[1].name, "name");
        assert!(listed[1].nullable);
    }

    #[test]
    fn rename_set_dtype_and_toggle_visible() {
        let (conn, ver_id) = setup();
        let repo = SqliteDatasetFieldRepo(&conn);
        let fields = repo
            .create_bulk(vec![CreateDatasetField {
                version_id: ver_id.clone(),
                name: "id".into(),
                dtype: FieldDtype::Integer,
                nullable: false,
                ordinal: 0,
                display_format: "plain".into(),
                display_decimals: -1,
                display_thousands: true,
                null_display: String::new(),
                display_align: "auto".into(),
                display_valign: "top".into(),
                display_max_len: 0,
                display_prefix: "".into(),
                display_suffix: "".into(),
                display_wrap: false,
                display_unit: "none".into(),
                display_negative: "minus".into(),
                display_date_format: "iso".into(),
                display_boolean_style: "yesno".into(),
                display_boolean_true: "".into(),
                display_boolean_false: "".into(),
                display_as_text: false,
                semantic_role: "auto".into(),
            }])
            .unwrap();
        let id = fields[0].id.clone();

        let renamed = repo.rename(&id, "user_id").unwrap();
        assert_eq!(renamed.name, "user_id");

        let retyped = repo.set_dtype(&id, FieldDtype::String).unwrap();
        assert_eq!(retyped.dtype, FieldDtype::String);

        assert!(repo.get(&id).unwrap().unwrap().visible);
        let hidden = repo.set_visible(&id, false).unwrap();
        assert!(!hidden.visible);
        // Still present (re-showable), not deleted.
        assert!(repo.get(&id).unwrap().is_some());
        let shown = repo.set_visible(&id, true).unwrap();
        assert!(shown.visible);
    }

    #[test]
    fn set_text_display_updates_prefix_suffix_and_wrap() {
        let (conn, ver_id) = setup();
        let repo = SqliteDatasetFieldRepo(&conn);
        let fields = repo
            .create_bulk(vec![CreateDatasetField {
                version_id: ver_id.clone(),
                name: "name".into(),
                dtype: FieldDtype::String,
                nullable: true,
                ordinal: 0,
                display_format: "plain".into(),
                display_decimals: -1,
                display_thousands: true,
                null_display: String::new(),
                display_align: "auto".into(),
                display_valign: "top".into(),
                display_max_len: 0,
                display_prefix: "".into(),
                display_suffix: "".into(),
                display_wrap: false,
                display_unit: "none".into(),
                display_negative: "minus".into(),
                display_date_format: "iso".into(),
                display_boolean_style: "yesno".into(),
                display_boolean_true: "".into(),
                display_boolean_false: "".into(),
                display_as_text: false,
                semantic_role: "auto".into(),
            }])
            .unwrap();
        let id = fields[0].id.clone();

        let updated = repo.set_text_display(&id, "[", "]", true).unwrap();
        assert_eq!(updated.display_prefix, "[");
        assert_eq!(updated.display_suffix, "]");
        assert!(updated.display_wrap);

        let missing = repo.set_text_display("nope", "x", "y", false);
        assert!(matches!(missing, Err(AppError::NotFound(_))));
    }

    #[test]
    fn set_display_config_updates_all_display_columns() {
        let (conn, ver_id) = setup();
        let repo = SqliteDatasetFieldRepo(&conn);
        let fields = repo
            .create_bulk(vec![CreateDatasetField {
                version_id: ver_id.clone(),
                name: "name".into(),
                dtype: FieldDtype::String,
                nullable: true,
                ordinal: 0,
                display_format: "plain".into(),
                display_decimals: -1,
                display_thousands: true,
                null_display: String::new(),
                display_align: "auto".into(),
                display_valign: "top".into(),
                display_max_len: 0,
                display_prefix: "".into(),
                display_suffix: "".into(),
                display_wrap: false,
                display_unit: "none".into(),
                display_negative: "minus".into(),
                display_date_format: "iso".into(),
                display_boolean_style: "yesno".into(),
                display_boolean_true: "".into(),
                display_boolean_false: "".into(),
                display_as_text: false,
                semantic_role: "auto".into(),
            }])
            .unwrap();
        let id = fields[0].id.clone();

        let cfg = FieldDisplayConfig {
            display_format: "percent".into(),
            display_decimals: 2,
            display_thousands: false,
            null_display: "—".into(),
            display_align: "center".into(),
            display_valign: "top".into(),
            display_max_len: 12,
            display_prefix: "[".into(),
            display_suffix: "]".into(),
            display_wrap: true,
            display_unit: "m".into(),
            display_negative: "parens".into(),
            display_date_format: "cn".into(),
            display_boolean_style: "custom".into(),
            display_boolean_true: "通过".into(),
            display_boolean_false: "未通过".into(),
            display_as_text: true,
        }
        .normalized();

        let updated = repo.set_display_config(&id, &cfg).unwrap();
        assert_eq!(updated.display_format, DisplayFormat::Percent);
        assert_eq!(updated.display_decimals, 2);
        assert!(!updated.display_thousands);
        assert_eq!(updated.null_display, "—");
        assert_eq!(updated.display_align, "center");
        assert_eq!(updated.display_max_len, 12);
        assert_eq!(updated.display_prefix, "[");
        assert_eq!(updated.display_suffix, "]");
        assert!(updated.display_wrap);
        assert_eq!(updated.display_unit, "m");
        assert_eq!(updated.display_negative, "parens");
        assert_eq!(updated.display_date_format, "cn");
        assert_eq!(updated.display_boolean_style, "custom");
        assert_eq!(updated.display_boolean_true, "通过");
        assert_eq!(updated.display_boolean_false, "未通过");
    }

    #[test]
    fn field_display_config_normalizes_values() {
        let c = FieldDisplayConfig {
            display_format: "bogus".into(),
            display_decimals: -5,
            display_thousands: true,
            null_display: "  dash  ".into(),
            display_align: "left".into(),
            display_valign: "top".into(),
            display_max_len: 9999,
            display_prefix: "  [".into(),
            display_suffix: "xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx".into(),
            display_wrap: false,
            display_unit: "z".into(),
            display_negative: "brackets".into(),
            display_date_format: "euro".into(),
            display_boolean_style: "emoji".into(),
            display_boolean_true: "  通过  ".into(),
            display_boolean_false: "xxxxxxxxxxxxxxxxxxxxxxxxx".into(),
            display_as_text: false,
        }
        .normalized();
        assert_eq!(c.display_format, "plain");
        assert_eq!(c.display_decimals, -1);
        assert_eq!(c.null_display, "dash");
        assert_eq!(c.display_max_len, 200);
        assert_eq!(c.display_prefix, "[");
        assert_eq!(c.display_suffix.len(), 32);
        assert_eq!(c.display_unit, "none");
        assert_eq!(c.display_negative, "minus");
        assert_eq!(c.display_date_format, "iso");
        assert_eq!(c.display_boolean_style, "yesno");
        assert_eq!(c.display_boolean_true, "通过");
        assert_eq!(c.display_boolean_false.len(), 16);
    }
}
