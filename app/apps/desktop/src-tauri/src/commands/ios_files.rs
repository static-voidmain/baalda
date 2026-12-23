// SPDX-License-Identifier: Apache-2.0
//! Files exposes our existing Documents directory. Keep the lookup table in
//! Library, never in Markdown, the sync stamp, or a provider's folder.
use super::*;
use baalda_core::host::files_identity as identity;
use std::fs;

#[derive(Clone, Serialize, Deserialize)]
pub(super) struct Folder {
    id: String,
    pub(super) cloud_key: String,
}

fn real_directory(path: &Path) -> AppResult<fs::Metadata> {
    let meta = fs::symlink_metadata(path)?;
    if !meta.is_dir() {
        return Err(AppError::new(
            "Choose a folder, not a link, in Baalda Vaults.",
        ));
    }
    Ok(meta)
}

fn safe_name(name: &str) -> bool {
    !name.trim().is_empty() && !name.starts_with('.') && !name.contains(['/', '\\', '\0'])
}

pub(super) fn check_path(root: &Path, path: &Path) -> AppResult<()> {
    real_directory(root)?;
    if path.parent() != Some(root)
        || !path
            .file_name()
            .and_then(|n| n.to_str())
            .is_some_and(safe_name)
    {
        return Err(AppError::new(
            "Choose a folder directly inside Baalda Vaults in Files.",
        ));
    }
    Ok(())
}

fn stamp(path: &Path) -> AppResult<VaultStamp> {
    real_directory(path)?;
    for file in [path.join(".context"), path.join(".context/config.json")] {
        match fs::symlink_metadata(&file) {
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(VaultStamp::default()),
            Err(e) => return Err(e.into()),
            Ok(m) if m.is_symlink() => {
                return Err(AppError::new("Linked vault metadata is not supported."))
            }
            _ => {}
        }
    }
    Ok(serde_json::from_reader(fs::File::open(
        path.join(".context/config.json"),
    )?)?)
}

pub(super) fn check_open(root: &Path, path: &Path) -> AppResult<()> {
    check_path(root, path)?;
    stamp(path)?;
    Ok(())
}

pub(super) fn check_local(path: &Path, id: &str) -> AppResult<()> {
    let stamp = stamp(path)?;
    if stamp.organization_id.is_some() || stamp.server_vault_id.is_some() || identity(path)? != id {
        return Err(AppError::new(
            "This vault changed. Open Vaults in Files again.",
        ));
    }
    Ok(())
}

fn directories(root: &Path) -> AppResult<Vec<PathBuf>> {
    real_directory(root)?;
    let mut dirs = Vec::new();
    for entry in fs::read_dir(root)? {
        let entry = entry?;
        if entry.file_type()?.is_dir() && entry.file_name().to_str().is_some_and(safe_name) {
            dirs.push(entry.path());
        }
    }
    Ok(dirs)
}

impl AppConfig {
    pub(super) fn track_folder(
        &mut self,
        path: &Path,
        legacy_key: Option<String>,
    ) -> AppResult<()> {
        let id = identity(path)?;
        let key = path.to_string_lossy().into_owned();
        if !self.ios_folders.get(&key).is_some_and(|f| f.id == id) {
            self.ios_folders.insert(
                key,
                Folder {
                    id,
                    cloud_key: legacy_key.unwrap_or_else(|| uuid::Uuid::new_v4().to_string()),
                },
            );
        }
        Ok(())
    }

    // Resolve all references from one snapshot, so a rename followed by
    // creating a new folder at the old path cannot redirect a recent entry.
    pub(super) fn follow_moves(&mut self, root: &Path) -> AppResult<()> {
        if self.ios_folders.is_empty() || !root.try_exists()? {
            return Ok(());
        }
        let mut by_id = HashMap::new();
        for path in directories(root)? {
            by_id.insert(identity(&path)?, path.to_string_lossy().into_owned());
        }
        let mut moves = HashMap::new();
        let mut known = HashMap::new();
        for (old, folder) in &self.ios_folders {
            if let Some(new) = by_id.get(&folder.id) {
                moves.insert(old.clone(), Some(new.clone()));
                known.insert(new.clone(), folder.clone());
            } else if Path::new(old).try_exists()? {
                // Replaced at the same path. Never open the replacement as the original.
                moves.insert(old.clone(), None);
            } else {
                known.insert(old.clone(), folder.clone());
            }
        }
        self.ios_folders = known;
        self.recent_vaults.retain_mut(|v| match moves.get(&v.path) {
            Some(Some(new)) => {
                v.path = new.clone();
                v.name = vault_info(Path::new(new), 0).name;
                true
            }
            Some(None) => false,
            None => true,
        });
        if let Some(path) = self.last_vault.as_ref().and_then(|p| moves.get(p)) {
            self.last_vault = path.clone();
        }
        Ok(())
    }
}

#[cfg(target_os = "ios")]
pub(crate) fn cloud_key(
    app: &AppHandle,
    state: &State<AppState>,
    root: &Path,
) -> AppResult<String> {
    let id = identity(root)?;
    read_config(app, state)
        .ios_folders
        .get(root.to_string_lossy().as_ref())
        .filter(|f| f.id == id)
        .map(|f| f.cloud_key.clone())
        .ok_or_else(|| AppError::new("Reopen the vault before syncing."))
}

#[cfg(target_os = "ios")]
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FilesVault {
    path: PathBuf,
    id: String,
    organization_id: Option<String>,
}

#[cfg(target_os = "ios")]
#[tauri::command]
pub async fn reveal_files_vaults(app: AppHandle, window: tauri::Webview) -> AppResult<()> {
    use tauri_plugin_cloud_drive::Drive;
    crate::agent_runner::trusted_window(&window)?;
    real_directory(&default_vaults_root(&app)?)?;
    let _: serde_json::Value = app
        .state::<Drive<tauri::Wry>>()
        .0
        .run_mobile_plugin_async("revealVaults", serde_json::json!({}))
        .await
        .map_err(|e| AppError::new(e.to_string()))?;
    Ok(())
}

#[cfg(target_os = "ios")]
#[tauri::command(async)]
pub fn list_files_vaults(app: AppHandle) -> AppResult<Vec<FilesVault>> {
    let root = default_vaults_root(&app)?;
    let mut result = Vec::new();
    for path in directories(&root)? {
        // Never classify unreadable team metadata as a local vault.
        let Ok(stamp) = stamp(&path) else { continue };
        if stamp.server_vault_id.is_some() && stamp.organization_id.is_none() {
            continue;
        }
        result.push(FilesVault {
            id: identity(&path)?,
            path,
            organization_id: stamp.organization_id,
        });
    }
    Ok(result)
}

fn destination(root: &Path, from: &Path, new_name: Option<&str>) -> AppResult<PathBuf> {
    let dest = match new_name {
        Some(name) if safe_name(name) => root.join(name),
        Some(_) => {
            return Err(AppError::new(
                "Choose a visible folder name without slashes.",
            ))
        }
        None => {
            let trash = root.parent().unwrap().join("Deleted Vaults");
            if !trash.try_exists()? {
                fs::create_dir(&trash)?;
            }
            real_directory(&trash)?;
            let name = from.file_name().unwrap().to_string_lossy();
            free_vault_dir(&trash, &name).ok_or_else(|| AppError::new("Deleted Vaults is full."))?
        }
    };
    if fs::symlink_metadata(&dest).is_ok() {
        return Err(AppError::new("A folder with that name already exists."));
    }
    Ok(dest)
}

#[cfg(target_os = "ios")]
pub(super) async fn move_folder(
    app: &AppHandle,
    state: &State<'_, AppState>,
    from: &Path,
    name: Option<&str>,
    expected_id: Option<&str>,
    organization_id: Option<&str>,
) -> AppResult<PathBuf> {
    use tauri_plugin_cloud_drive::Drive;
    let root = default_vaults_root(app)?;
    check_path(&root, from)?;
    let current = identity(from)?;
    let stamp = stamp(from)?;
    let mut cfg = read_config(app, state);
    let expected =
        expected_id.or_else(|| cfg.ios_folders.get(from.to_str()?).map(|f| f.id.as_str()));
    if expected != Some(current.as_str())
        || stamp.organization_id.as_deref() != organization_id
        || (organization_id.is_none() && stamp.server_vault_id.is_some())
    {
        return Err(AppError::new(
            "This vault changed. Open Vaults in Files again.",
        ));
    }
    let to = destination(&root, from, name)?;
    cfg.track_folder(from, None)?;
    write_config(app, state, &cfg)?;
    release_if_open(state, from);
    let _: serde_json::Value = app.state::<Drive<tauri::Wry>>().0.run_mobile_plugin_async(
        "moveVault", serde_json::json!({"source": from, "destination": to, "fileNumber": current.split(':').next()})
    ).await.map_err(|e| AppError::new(e.to_string()))?;
    // The pre-move record also lets a relaunch recover if the app quits here.
    cfg.follow_moves(&root)?;
    write_config(app, state, &cfg)?;
    Ok(to)
}

#[cfg(target_os = "ios")]
#[tauri::command]
pub async fn rename_files_vault(
    app: AppHandle,
    window: tauri::Webview,
    state: State<'_, AppState>,
    path: String,
    id: String,
    name: String,
) -> AppResult<PathBuf> {
    crate::agent_runner::trusted_window(&window)?;
    move_folder(
        &app,
        &state,
        Path::new(&path),
        Some(name.trim()),
        Some(&id),
        None,
    )
    .await
}

#[cfg(test)]
mod tests {
    use super::*;

    fn fixture() -> (tempfile::TempDir, PathBuf, PathBuf, AppConfig) {
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path().join("Baalda Vaults");
        let path = root.join("Notes");
        fs::create_dir_all(path.join(".context")).unwrap();
        fs::write(path.join("keep.md"), "original").unwrap();
        let key = path.to_string_lossy().into_owned();
        let mut cfg = AppConfig {
            last_vault: Some(key.clone()),
            recent_vaults: vec![RecentVault {
                path: key.clone(),
                name: "Notes".into(),
                opened_at: 42,
            }],
            ..Default::default()
        };
        cfg.track_folder(&path, Some(key)).unwrap();
        (tmp, root, path, cfg)
    }

    #[test]
    fn ios_files_rename_preserves_recents_stamp_and_copy_key_even_if_name_is_reused() {
        let (_tmp, root, old, mut cfg) = fixture();
        let data = br#"{"organizationId":"org","serverVaultId":"vault","docs":{"id":"keep.md"}}"#;
        fs::write(old.join(".context/config.json"), data).unwrap();
        let new = destination(&root, &old, Some("Renamed")).unwrap();
        fs::rename(&old, &new).unwrap();
        fs::create_dir(&old).unwrap();
        cfg.follow_moves(&root).unwrap();
        assert_eq!(cfg.last_vault.as_deref(), new.to_str());
        assert_eq!(cfg.recent_vaults[0].name, "Renamed");
        assert_eq!(cfg.recent_vaults[0].opened_at, 42);
        assert_eq!(
            cfg.ios_folders[new.to_str().unwrap()].cloud_key,
            old.to_string_lossy()
        );
        assert_eq!(
            stamp(&new).unwrap().server_vault_id.as_deref(),
            Some("vault")
        );
        assert!(check_local(&new, &identity(&new).unwrap()).is_err());
        assert_eq!(fs::read(new.join(".context/config.json")).unwrap(), data);
        assert_eq!(fs::read(new.join("keep.md")).unwrap(), b"original");
    }

    #[test]
    fn ios_files_never_adopt_a_replacement_or_overwrite_another_folder() {
        let (_tmp, root, old, mut cfg) = fixture();
        assert!(destination(&root, &old, Some("Notes")).is_err());
        let saved = destination(&root, &old, None).unwrap();
        fs::rename(&old, &saved).unwrap();
        fs::create_dir(&old).unwrap();
        assert!(check_local(&old, &identity(&saved).unwrap()).is_err());
        assert_ne!(saved, destination(&root, &old, None).unwrap());
        cfg.follow_moves(&root).unwrap();
        assert!(cfg.last_vault.is_none());
        assert!(cfg.recent_vaults.is_empty());
        assert_eq!(fs::read(saved.join("keep.md")).unwrap(), b"original");
    }

    #[test]
    fn ios_files_refuse_escape_links_and_invalid_stamps() {
        let (tmp, root, vault, _) = fixture();
        for name in [".", "..", ".context", " ", "a/b", "../escape", "a\\b"] {
            assert!(destination(&root, &vault, Some(name)).is_err());
        }
        assert!(check_open(&root, tmp.path()).is_err());
        let link = root.join("linked");
        std::os::unix::fs::symlink(tmp.path(), &link).unwrap();
        assert!(check_open(&root, &link).is_err());
        assert_eq!(directories(&root).unwrap(), vec![vault.clone()]);
        fs::write(vault.join(".context/config.json"), "incomplete").unwrap();
        assert!(check_open(&root, &vault).is_err());
    }
}
