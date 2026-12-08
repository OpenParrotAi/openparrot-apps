use crate::error::AppError;
use base64::Engine;
use serde::{Deserialize, Serialize};
use std::{fs::OpenOptions, io::Write, path::Path};
use tauri_plugin_dialog::{DialogExt, MessageDialogButtons};
use ts_rs::TS;

const MAX_EXPORT: usize = 100 * 1024 * 1024;
#[derive(Debug, Deserialize, Serialize, TS)]
#[serde(rename_all = "lowercase")]
#[ts(export)]
pub enum ExportLanguage {
    En,
    De,
}
#[derive(Debug, Deserialize, Serialize, TS)]
#[serde(rename_all = "lowercase")]
#[ts(export)]
pub enum NoteFormat {
    Markdown,
    Docx,
    Pdf,
}
impl NoteFormat {
    fn extension(&self) -> &'static str {
        match self {
            Self::Markdown => "md",
            Self::Docx => "docx",
            Self::Pdf => "pdf",
        }
    }
}
#[derive(Debug, Deserialize, Serialize, TS)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
#[ts(export)]
pub struct SaveWorkspaceNoteAsRequest {
    pub language: Option<ExportLanguage>,
    pub file_name: String,
    pub format: NoteFormat,
    pub base64_data: String,
}
#[derive(Debug, Serialize, TS)]
#[serde(tag = "status", rename_all = "camelCase")]
#[ts(export)]
pub enum SaveNoteResult {
    Cancelled,
    Saved {
        #[serde(rename = "fileName")]
        file_name: String,
    },
}

fn decode(request: &SaveWorkspaceNoteAsRequest) -> Result<Vec<u8>, AppError> {
    let limit = if matches!(request.format, NoteFormat::Markdown) {
        10 * 1024 * 1024
    } else {
        MAX_EXPORT
    };
    if request.base64_data.len() > limit.div_ceil(3) * 4 {
        return Err(AppError::validation("The document is too large."));
    }
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(&request.base64_data)
        .map_err(|_| AppError::validation("Invalid document data."))?;
    let valid = bytes.len() <= limit
        && match request.format {
            NoteFormat::Markdown => std::str::from_utf8(&bytes).is_ok(),
            NoteFormat::Pdf => bytes.starts_with(b"%PDF-"),
            NoteFormat::Docx => bytes.starts_with(b"PK\x03\x04"),
        };
    if !valid {
        return Err(AppError::validation(
            "The document does not match the selected format.",
        ));
    }
    Ok(bytes)
}
fn suggested_name(raw: &str, format: &NoteFormat) -> String {
    let name = raw.rsplit(['/', '\\']).next().unwrap_or("note");
    let stem = Path::new(name)
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or("note");
    let safe: String = stem
        .chars()
        .filter(|c| {
            !c.is_control() && !matches!(c, '/' | '\\' | ':' | '*' | '?' | '"' | '<' | '>' | '|')
        })
        .take(120)
        .collect();
    let safe = safe.trim_matches([' ', '.']);
    format!(
        "{}.{}",
        if safe.is_empty() { "note" } else { safe },
        format.extension()
    )
}
fn write_document(path: &Path, bytes: &[u8], replace: bool) -> Result<(), AppError> {
    let fail = || AppError::new("export_failed", "The document could not be saved.");
    let parent = path
        .parent()
        .ok_or_else(fail)?
        .canonicalize()
        .map_err(|_| fail())?;
    let destination = parent.join(path.file_name().ok_or_else(fail)?);
    if let Ok(metadata) = std::fs::symlink_metadata(&destination)
        && (!replace || !metadata.is_file() || metadata.file_type().is_symlink())
    {
        return Err(fail());
    }
    let temporary = parent.join(format!(".openparrot-export-{}.tmp", uuid::Uuid::new_v4()));
    let result = (|| -> std::io::Result<()> {
        let mut options = OpenOptions::new();
        options.write(true).create_new(true);
        #[cfg(unix)]
        {
            use std::os::unix::fs::OpenOptionsExt;
            options.mode(0o600);
        }
        let mut file = options.open(&temporary)?;
        file.write_all(bytes)?;
        file.sync_all()?;
        drop(file);
        if replace {
            std::fs::rename(&temporary, &destination)?;
        } else {
            std::fs::hard_link(&temporary, &destination)?;
        }
        Ok(())
    })();
    let _ = std::fs::remove_file(&temporary);
    result.map_err(|_| fail())
}
#[tauri::command]
pub async fn save_workspace_note_as(
    app: tauri::AppHandle,
    request: SaveWorkspaceNoteAsRequest,
) -> Result<SaveNoteResult, AppError> {
    let bytes = decode(&request)?;
    let extension = request.format.extension();
    let (sender, receiver) = tokio::sync::oneshot::channel();
    app.dialog()
        .file()
        .set_file_name(suggested_name(&request.file_name, &request.format))
        .add_filter(extension.to_uppercase(), &[extension])
        .save_file(move |file| {
            let _ = sender.send(file);
        });
    let selection = receiver
        .await
        .map_err(|_| AppError::new("dialog_error", "The save dialog could not be opened."))?;
    let Some(selection) = selection else {
        return Ok(SaveNoteResult::Cancelled);
    };
    let mut path = selection
        .into_path()
        .map_err(|_| AppError::validation("Only local export paths are supported."))?;
    if path.extension().is_none() {
        path.set_extension(extension);
    }
    if !path
        .extension()
        .and_then(|e| e.to_str())
        .is_some_and(|e| e.eq_ignore_ascii_case(extension))
    {
        return Err(AppError::validation(
            "The filename extension must match the selected format.",
        ));
    }
    let exists = path.symlink_metadata().is_ok();
    if exists {
        let (sender, receiver) = tokio::sync::oneshot::channel();
        app.dialog()
            .message(if matches!(request.language, Some(ExportLanguage::De)) {
                "Vorhandene Datei ersetzen?"
            } else {
                "Replace the existing file?"
            })
            .buttons(MessageDialogButtons::OkCancel)
            .show(move |answer| {
                let _ = sender.send(answer);
            });
        if !receiver.await.unwrap_or(false) {
            return Ok(SaveNoteResult::Cancelled);
        }
    }
    let file_name = path
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("note")
        .to_owned();
    tauri::async_runtime::spawn_blocking(move || write_document(&path, &bytes, exists))
        .await
        .map_err(|_| AppError::new("export_failed", "The document could not be saved."))??;
    Ok(SaveNoteResult::Saved { file_name })
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn validates_formats_and_safe_names() {
        let request = SaveWorkspaceNoteAsRequest {
            language: None,
            file_name: "../note.md".into(),
            format: NoteFormat::Pdf,
            base64_data: base64::engine::general_purpose::STANDARD.encode(b"not pdf"),
        };
        assert!(decode(&request).is_err());
        assert_eq!(suggested_name("../note.md", &NoteFormat::Docx), "note.docx");
        assert_eq!(
            suggested_name("C:\\notes\\hello.md", &NoteFormat::Pdf),
            "hello.pdf"
        );
        assert!(serde_json::from_str::<NoteFormat>("\"exe\"").is_err());
    }
    #[test]
    fn writes_atomically_and_does_not_overwrite_without_confirmation() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("note.pdf");
        write_document(&path, b"old", false).unwrap();
        assert!(write_document(&path, b"new", false).is_err());
        assert_eq!(std::fs::read(&path).unwrap(), b"old");
        write_document(&path, b"new", true).unwrap();
        assert_eq!(std::fs::read(&path).unwrap(), b"new");
        assert_eq!(std::fs::read_dir(dir.path()).unwrap().count(), 1);
    }
    #[cfg(unix)]
    #[test]
    fn rejects_symlink_destinations() {
        let dir = tempfile::tempdir().unwrap();
        let original = dir.path().join("original");
        let link = dir.path().join("note.pdf");
        std::fs::write(&original, b"preserve").unwrap();
        std::os::unix::fs::symlink(&original, &link).unwrap();
        assert!(write_document(&link, b"replace", true).is_err());
        assert_eq!(std::fs::read(&original).unwrap(), b"preserve");
    }
}
