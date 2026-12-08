use crate::{ClientCompatibilityStatus, ReleaseDownload, UpdateStatus, compare_semver};
use reqwest::Client;
use serde::{Deserialize, Serialize};
use std::{
    cmp::Ordering,
    collections::{BTreeMap, HashSet},
    path::Path,
    time::{SystemTime, UNIX_EPOCH},
};
use url::Url;

const CATALOG_URL: &str = "https://github.com/OpenParrotAi/openparrot-apps/releases/latest/download/openparrot-app-release.json";
const MAX_CATALOG_BYTES: usize = 512 * 1024;
const CACHE_MAX_AGE_SECONDS: u64 = 24 * 60 * 60;

#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct ReleaseCatalog {
    schema_version: u32,
    releases: Vec<ReleaseEntry>,
}

#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct ReleaseEntry {
    version: String,
    supported_api_contracts: Vec<u32>,
    downloads: BTreeMap<String, String>,
    #[serde(default)]
    ios_availability: Option<String>,
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
struct CachedCatalog {
    fetched_at: u64,
    catalog: ReleaseCatalog,
}

pub async fn check(
    client: &Client,
    cache_path: &Path,
    compatibility: &ClientCompatibilityStatus,
    os: &str,
    architecture: &str,
) -> UpdateStatus {
    check_from_url(
        client,
        cache_path,
        compatibility,
        os,
        architecture,
        CATALOG_URL,
    )
    .await
}

async fn check_from_url(
    client: &Client,
    cache_path: &Path,
    compatibility: &ClientCompatibilityStatus,
    os: &str,
    architecture: &str,
    catalog_url: &str,
) -> UpdateStatus {
    let fetched = fetch(client, catalog_url).await;
    let (catalog, from_cache) = match fetched {
        Ok(catalog) => {
            let _ = write_cache(cache_path, &catalog);
            (catalog, false)
        }
        Err(message) => match read_cache(cache_path) {
            Some(catalog) => (catalog, true),
            None => return update_status("error", None, vec![], Some(message), false, false),
        },
    };
    select(catalog, compatibility, os, architecture, from_cache)
}

async fn fetch(client: &Client, catalog_url: &str) -> Result<ReleaseCatalog, String> {
    let response = client
        .get(catalog_url)
        .timeout(std::time::Duration::from_secs(8))
        .send()
        .await
        .map_err(|_| "Update information could not be loaded.".to_string())?;
    if !response.status().is_success()
        || response
            .content_length()
            .is_some_and(|length| length > MAX_CATALOG_BYTES as u64)
    {
        return Err("Update information is temporarily unavailable.".into());
    }
    let mut response = response;
    let mut bytes = Vec::new();
    loop {
        match response.chunk().await {
            Ok(Some(chunk)) if chunk.len() <= MAX_CATALOG_BYTES.saturating_sub(bytes.len()) => {
                bytes.extend_from_slice(&chunk);
            }
            Ok(None) => break,
            Ok(Some(_)) => return Err("Update information is invalid.".into()),
            Err(_) => return Err("Update information could not be read.".into()),
        }
    }
    let catalog: ReleaseCatalog =
        serde_json::from_slice(&bytes).map_err(|_| "Update information is invalid.".to_string())?;
    validate_catalog(&catalog)?;
    Ok(catalog)
}

fn validate_catalog(catalog: &ReleaseCatalog) -> Result<(), String> {
    if catalog.schema_version != 1 {
        return Err("Update information is invalid.".into());
    }
    let mut versions = HashSet::new();
    for release in &catalog.releases {
        if release.version.contains('-')
            || compare_semver(&release.version, &release.version).is_none()
            || release.supported_api_contracts.is_empty()
            || release.supported_api_contracts.contains(&0)
            || release
                .supported_api_contracts
                .iter()
                .collect::<HashSet<_>>()
                .len()
                != release.supported_api_contracts.len()
            || !versions.insert(release.version.as_str())
            || release
                .downloads
                .values()
                .any(|url| !is_allowed_download_url(url))
        {
            return Err("Update information is invalid.".into());
        }
    }
    Ok(())
}

pub fn is_allowed_download_url(value: &str) -> bool {
    let Ok(url) = Url::parse(value) else {
        return false;
    };
    if url.scheme() != "https" || url.username() != "" || url.password().is_some() {
        return false;
    }
    match url.host_str() {
        Some("github.com") => {
            url.path()
                .starts_with("/OpenParrotAi/openparrot-apps/releases/download/")
                || url.path() == "/OpenParrotAi/openparrot-apps/releases/latest"
        }
        Some("testflight.apple.com") => url.path().starts_with("/join/"),
        _ => false,
    }
}

fn select(
    catalog: ReleaseCatalog,
    compatibility: &ClientCompatibilityStatus,
    os: &str,
    architecture: &str,
    from_cache: bool,
) -> UpdateStatus {
    let contract = compatibility.api_contract;
    let mut releases = catalog
        .releases
        .into_iter()
        .filter(|release| {
            compare_semver(&release.version, env!("CARGO_PKG_VERSION")) == Some(Ordering::Greater)
        })
        .filter(|release| {
            contract.is_none_or(|contract| release.supported_api_contracts.contains(&contract))
        })
        .collect::<Vec<_>>();
    releases.sort_by(|left, right| {
        compare_semver(&right.version, &left.version).unwrap_or(Ordering::Equal)
    });
    let Some(release) = releases
        .into_iter()
        .find(|release| !downloads_for(release, os, architecture).is_empty())
    else {
        return update_status(
            "upToDate",
            None,
            vec![],
            None,
            contract.is_some(),
            from_cache,
        );
    };
    let downloads = downloads_for(&release, os, architecture);
    let message = if os == "ios" && release.ios_availability.as_deref() != Some("available") {
        Some("A newer TestFlight build was submitted. Apple availability has not been confirmed yet.".into())
    } else if contract.is_none() {
        Some(
            "A newer app is available, but compatibility with this backend could not be confirmed."
                .into(),
        )
    } else {
        Some("A compatible OpenParrotAI app update is available.".into())
    };
    update_status(
        "available",
        Some(release.version),
        downloads,
        message,
        contract.is_some(),
        from_cache,
    )
}

fn downloads_for(release: &ReleaseEntry, os: &str, architecture: &str) -> Vec<ReleaseDownload> {
    let keys: Vec<(&str, &str)> = match (os, architecture) {
        ("windows", "x86_64") => vec![("windows-x86_64", "Download for Windows")],
        ("macos", "aarch64") => vec![("macos-aarch64", "Download for Apple silicon")],
        ("macos", "x86_64") => vec![("macos-x86_64", "Download for Intel Mac")],
        ("linux", "x86_64") => vec![
            ("linux-x86_64-appimage", "Download AppImage"),
            ("linux-x86_64-deb", "Download DEB"),
        ],
        ("android", "aarch64") => vec![("android-aarch64", "Download Android APK")],
        ("ios", _) => vec![("ios", "Open TestFlight")],
        _ => vec![],
    };
    keys.into_iter()
        .filter_map(|(key, label)| {
            release.downloads.get(key).map(|url| ReleaseDownload {
                label: label.into(),
                url: url.clone(),
            })
        })
        .collect()
}

fn update_status(
    state: &str,
    latest_version: Option<String>,
    downloads: Vec<ReleaseDownload>,
    message: Option<String>,
    compatibility_confirmed: bool,
    from_cache: bool,
) -> UpdateStatus {
    UpdateStatus {
        state: state.into(),
        current_version: env!("CARGO_PKG_VERSION").into(),
        latest_version,
        downloads,
        message,
        compatibility_confirmed,
        from_cache,
    }
}

fn read_cache(path: &Path) -> Option<ReleaseCatalog> {
    let raw = std::fs::read(path).ok()?;
    if raw.len() > MAX_CATALOG_BYTES {
        return None;
    }
    let cached: CachedCatalog = serde_json::from_slice(&raw).ok()?;
    let now = SystemTime::now().duration_since(UNIX_EPOCH).ok()?.as_secs();
    if now.saturating_sub(cached.fetched_at) > CACHE_MAX_AGE_SECONDS
        || validate_catalog(&cached.catalog).is_err()
    {
        return None;
    }
    Some(cached.catalog)
}

fn write_cache(path: &Path, catalog: &ReleaseCatalog) -> std::io::Result<()> {
    let parent = path
        .parent()
        .ok_or_else(|| std::io::Error::other("cache path has no parent"))?;
    std::fs::create_dir_all(parent)?;
    let fetched_at = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs();
    let raw = serde_json::to_vec(&CachedCatalog {
        fetched_at,
        catalog: catalog.clone(),
    })
    .map_err(std::io::Error::other)?;
    let temporary = path.with_extension("tmp");
    std::fs::write(&temporary, raw)?;
    #[cfg(windows)]
    if path.exists() {
        std::fs::remove_file(path)?;
    }
    std::fs::rename(temporary, path)
}

#[cfg(test)]
mod tests {
    use super::*;
    use httpmock::{Method::GET, MockServer};

    fn compatibility(contract: Option<u32>) -> ClientCompatibilityStatus {
        ClientCompatibilityStatus {
            state: "compatible".into(),
            app_version: env!("CARGO_PKG_VERSION").into(),
            base_url: None,
            backend_version: None,
            api_contract: contract,
            minimum_app_version: None,
            message: None,
        }
    }

    fn future_version(offset: u64) -> String {
        let (prefix, patch) = env!("CARGO_PKG_VERSION").rsplit_once('.').unwrap();
        format!("{prefix}.{}", patch.parse::<u64>().unwrap() + offset)
    }

    #[test]
    fn selects_newest_compatible_platform_release() {
        let compatible = future_version(1);
        let incompatible = future_version(2);
        let catalog = ReleaseCatalog {
            schema_version: 1,
            releases: vec![
                ReleaseEntry {
                    version: incompatible.clone(),
                    supported_api_contracts: vec![2],
                    downloads: BTreeMap::from([(
                        "windows-x86_64".into(),
                        format!(
                            "https://github.com/OpenParrotAi/openparrot-apps/releases/download/v{incompatible}/app.exe"
                        ),
                    )]),
                    ios_availability: None,
                },
                ReleaseEntry {
                    version: compatible.clone(),
                    supported_api_contracts: vec![1],
                    downloads: BTreeMap::from([(
                        "windows-x86_64".into(),
                        format!(
                            "https://github.com/OpenParrotAi/openparrot-apps/releases/download/v{compatible}/app.exe"
                        ),
                    )]),
                    ios_availability: None,
                },
            ],
        };
        let result = select(catalog, &compatibility(Some(1)), "windows", "x86_64", false);
        assert_eq!(result.latest_version.as_deref(), Some(compatible.as_str()));
        assert!(result.compatibility_confirmed);
    }

    #[test]
    fn rejects_untrusted_download_hosts() {
        assert!(!is_allowed_download_url("https://evil.example/app.exe"));
        assert!(is_allowed_download_url(
            "https://testflight.apple.com/join/abc123"
        ));
    }

    #[tokio::test]
    async fn uses_a_recent_valid_cache_when_the_catalog_request_fails() {
        let server = MockServer::start_async().await;
        server
            .mock_async(|when, then| {
                when.method(GET).path("/catalog.json");
                then.status(503);
            })
            .await;
        let directory = tempfile::tempdir().expect("temporary directory");
        let cache_path = directory.path().join("catalog.json");
        let compatible = future_version(1);
        let catalog = ReleaseCatalog {
            schema_version: 1,
            releases: vec![ReleaseEntry {
                version: compatible.clone(),
                supported_api_contracts: vec![1],
                downloads: BTreeMap::from([(
                    "linux-x86_64-appimage".into(),
                    format!(
                        "https://github.com/OpenParrotAi/openparrot-apps/releases/download/v{compatible}/app.AppImage"
                    ),
                )]),
                ios_availability: None,
            }],
        };
        write_cache(&cache_path, &catalog).expect("cache written");

        let status = check_from_url(
            &Client::new(),
            &cache_path,
            &compatibility(Some(1)),
            "linux",
            "x86_64",
            &format!("{}/catalog.json", server.base_url()),
        )
        .await;

        assert_eq!(status.state, "available");
        assert!(status.from_cache);
    }

    #[tokio::test]
    async fn rejects_invalid_catalog_metadata() {
        let server = MockServer::start_async().await;
        server
            .mock_async(|when, then| {
                when.method(GET).path("/catalog.json");
                then.status(200).json_body(serde_json::json!({
                    "schemaVersion": 1,
                    "releases": [{
                        "version": "0.9.1-rc.1",
                        "supportedApiContracts": [2],
                        "downloads": {"windows-x86_64": "https://example.test/app.exe"}
                    }]
                }));
            })
            .await;

        let result = fetch(
            &Client::new(),
            &format!("{}/catalog.json", server.base_url()),
        )
        .await;

        assert!(result.is_err());
    }
}
