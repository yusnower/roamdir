//! Identity for undo is read from the directory entry itself, including dangling links.

use crate::error::{AppError, AppResult};
use crate::git::display_path;
use std::{io, path::Path};

#[derive(Debug, serde::Serialize)]
pub struct MovedEntry {
    pub path: String,
    pub id: Option<String>,
}

impl MovedEntry {
    pub(super) fn at(path: &Path) -> Self {
        Self {
            path: display_path(path),
            id: entry_identity(path).ok(),
        }
    }
}

pub(super) fn verify_move_identity(path: &Path, expected: Option<&str>) -> AppResult<()> {
    let Some(expected) = expected else {
        return Ok(());
    };
    match entry_identity(path) {
        Ok(actual) if actual == expected => Ok(()),
        Err(error) if error.kind() != io::ErrorKind::NotFound => Err(error.into()),
        _ => Err(AppError::new(
            "stale_move",
            "The moved item was removed or replaced",
        )),
    }
}

#[cfg(unix)]
fn entry_identity(path: &Path) -> io::Result<String> {
    use std::os::unix::fs::MetadataExt;

    let metadata = std::fs::symlink_metadata(path)?;
    // An inode may be reused after unlink. Birth time survives in-place edits.
    // Filesystems without a birth time still support moving without an undo token.
    let birth = metadata
        .created()?
        .duration_since(std::time::UNIX_EPOCH)
        .map_err(io::Error::other)?
        .as_nanos();
    Ok(format!("{}:{}:{birth}", metadata.dev(), metadata.ino()))
}

#[cfg(windows)]
fn entry_identity(path: &Path) -> io::Result<String> {
    use std::os::windows::{
        fs::{MetadataExt, OpenOptionsExt},
        io::AsRawHandle,
    };
    use windows_sys::Win32::Storage::FileSystem::{
        FileIdInfo, GetFileInformationByHandleEx, FILE_FLAG_BACKUP_SEMANTICS,
        FILE_FLAG_OPEN_REPARSE_POINT, FILE_ID_INFO, FILE_READ_ATTRIBUTES,
    };

    let handle = std::fs::OpenOptions::new()
        .access_mode(FILE_READ_ATTRIBUTES)
        .custom_flags(FILE_FLAG_BACKUP_SEMANTICS | FILE_FLAG_OPEN_REPARSE_POINT)
        .open(path)?;
    let mut info = FILE_ID_INFO::default();
    // The handle stays open for both queries. FILE_ID_INFO includes the full 128-bit ReFS ID.
    if unsafe {
        GetFileInformationByHandleEx(
            handle.as_raw_handle(),
            FileIdInfo,
            (&raw mut info).cast(),
            std::mem::size_of::<FILE_ID_INFO>() as u32,
        )
    } == 0
    {
        return Err(io::Error::last_os_error());
    }
    let birth = handle.metadata()?.creation_time();
    let id = u128::from_le_bytes(info.FileId.Identifier);
    Ok(format!("{}:{id}:{birth}", info.VolumeSerialNumber))
}

#[cfg(all(test, unix))]
mod tests {
    use super::*;
    use std::fs;

    #[test]
    fn identifies_the_link_even_after_its_target_is_removed() {
        use std::os::unix::fs::symlink;
        let temp = tempfile::tempdir().unwrap();
        let target = temp.path().join("target");
        let link = temp.path().join("link");
        fs::write(&target, "data").unwrap();
        symlink(&target, &link).unwrap();
        let id = entry_identity(&link).unwrap();
        assert_ne!(id, entry_identity(&target).unwrap());
        fs::remove_file(&target).unwrap();
        verify_move_identity(&link, Some(&id)).unwrap();
        fs::rename(&link, temp.path().join("old-link")).unwrap();
        symlink(&target, &link).unwrap();
        assert_eq!(
            verify_move_identity(&link, Some(&id)).unwrap_err().code,
            "stale_move"
        );
    }
}
