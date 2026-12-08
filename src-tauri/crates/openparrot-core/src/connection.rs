use crate::AppError;
use reqwest::Client;
use serde::{Deserialize, Serialize};
use std::time::Duration;
use ts_rs::TS;

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
pub struct BackendConnectionStatus {
    #[ts(type = "'reachable' | 'unreachable' | 'degraded'")]
    pub state: String,
}

// Liveness of Connect only: this does not assert that downstream services work.
pub async fn probe(client: &Client, base_url: &str) -> Result<BackendConnectionStatus, AppError> {
    let base_url = crate::validate_base_url(base_url)?;
    let state = match client
        .get(format!("{base_url}/healthz"))
        .timeout(Duration::from_secs(5))
        .send()
        .await
    {
        Err(_) => "unreachable",
        Ok(mut response) if response.status().is_success() => {
            let mut bytes = Vec::new();
            loop {
                match response.chunk().await {
                    Ok(Some(chunk)) if chunk.len() <= 4096_usize.saturating_sub(bytes.len()) => {
                        bytes.extend_from_slice(&chunk);
                    }
                    Ok(None) => break,
                    Err(_) => {
                        return Ok(BackendConnectionStatus {
                            state: "unreachable".into(),
                        });
                    }
                    Ok(Some(_)) => {
                        return Ok(BackendConnectionStatus {
                            state: "degraded".into(),
                        });
                    }
                }
            }
            match serde_json::from_slice::<serde_json::Value>(&bytes) {
                Ok(value) if value["status"] == "ok" && value["service"] == "connect" => {
                    "reachable"
                }
                _ => "degraded",
            }
        }
        Ok(_) => "degraded",
    };
    Ok(BackendConnectionStatus {
        state: state.into(),
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use httpmock::prelude::*;

    #[tokio::test]
    async fn checks_liveness_without_credentials_and_rejects_unexpected_responses() {
        let server = MockServer::start_async().await;
        let client = Client::builder()
            .redirect(reqwest::redirect::Policy::none())
            .build()
            .unwrap();
        for (status, body, expected) in [
            (200, r#"{"status":"ok","service":"connect"}"#, "reachable"),
            (200, "<html>proxy login</html>", "degraded"),
            (200, r#"{"status":"ok","service":"identity"}"#, "degraded"),
            (503, "unavailable", "degraded"),
            (401, "unauthorized", "degraded"),
        ] {
            let mock = server
                .mock_async(|when, then| {
                    when.method(GET)
                        .path("/healthz")
                        .header_missing("authorization");
                    then.status(status).body(body);
                })
                .await;
            assert_eq!(
                probe(&client, &server.base_url()).await.unwrap().state,
                expected
            );
            mock.assert_async().await;
            mock.delete_async().await;
        }
        assert!(
            probe(&client, "https://user:secret@example.com")
                .await
                .is_err()
        );
        assert!(probe(&client, "http://example.com").await.is_err());
    }

    #[tokio::test]
    async fn times_out_and_bounds_response_size() {
        let server = MockServer::start_async().await;
        let client = Client::new();
        let slow = server
            .mock_async(|when, then| {
                when.path("/healthz");
                then.delay(Duration::from_secs(6)).status(200);
            })
            .await;
        assert_eq!(
            probe(&client, &server.base_url()).await.unwrap().state,
            "unreachable"
        );
        slow.delete_async().await;
        server
            .mock_async(|when, then| {
                when.path("/healthz");
                then.status(200).body("x".repeat(4097));
            })
            .await;
        assert_eq!(
            probe(&client, &server.base_url()).await.unwrap().state,
            "degraded"
        );
    }
}
