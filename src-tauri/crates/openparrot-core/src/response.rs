use crate::AppError;
use reqwest::Response;
use serde_json::Value;

pub(crate) const JSON_LIMIT: usize = 64 * 1024 * 1024;
pub(crate) const AUTH_LIMIT: usize = 64 * 1024;
pub(crate) const ERROR_LIMIT: usize = 64 * 1024;
pub(crate) const MEDIA_LIMIT: usize = 5 * 1024 * 1024;

pub(crate) async fn read(mut response: Response, limit: usize) -> Result<Vec<u8>, AppError> {
    let too_large = || {
        AppError::new(
            "response_too_large",
            "The service response exceeds the allowed size. Narrow the request and try again.",
        )
    };
    if response
        .content_length()
        .is_some_and(|size| size > limit as u64)
    {
        return Err(too_large());
    }
    let mut bytes = Vec::new();
    while let Some(chunk) = response.chunk().await.map_err(|_| {
        AppError::new(
            "invalid_response",
            "The service response could not be read completely.",
        )
    })? {
        if chunk.len() > limit.saturating_sub(bytes.len()) {
            return Err(too_large());
        }
        bytes.extend_from_slice(&chunk);
    }
    Ok(bytes)
}

pub(crate) async fn json(response: Response, limit: usize) -> Result<Value, AppError> {
    let bytes = read(response, limit).await?;
    if bytes.is_empty() {
        return Ok(Value::Null);
    }
    serde_json::from_slice(&bytes).map_err(Into::into)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{
        io::{Read, Write},
        net::TcpListener,
        time::Duration,
    };

    async fn raw_response(headers: &str, body: &str) -> Response {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let url = format!("http://{}", listener.local_addr().unwrap());
        let data = format!("HTTP/1.1 200 OK\r\nConnection: close\r\n{headers}\r\n{body}");
        std::thread::spawn(move || {
            let (mut socket, _) = listener.accept().unwrap();
            socket
                .set_read_timeout(Some(Duration::from_secs(5)))
                .unwrap();
            let mut request = Vec::new();
            let mut byte = [0];
            while !request.ends_with(b"\r\n\r\n") && request.len() < 8192 {
                if socket.read(&mut byte).unwrap_or(0) == 0 {
                    return;
                }
                request.push(byte[0]);
            }
            let _ = socket.write_all(data.as_bytes());
        });
        reqwest::Client::builder()
            .timeout(Duration::from_secs(5))
            .build()
            .unwrap()
            .get(url)
            .send()
            .await
            .unwrap()
    }

    #[tokio::test]
    async fn accepts_below_and_at_limit_and_rejects_above_for_all_transfer_modes() {
        for length in [7, 8, 9] {
            for mode in ["length", "chunked", "close"] {
                let text = "a".repeat(length);
                let (headers, body) = match mode {
                    "length" => (format!("Content-Length: {length}\r\n"), text),
                    "chunked" => (
                        "Transfer-Encoding: chunked\r\n".into(),
                        format!("{length:x}\r\n{text}\r\n0\r\n\r\n"),
                    ),
                    _ => (String::new(), text),
                };
                let result = read(raw_response(&headers, &body).await, 8).await;
                if length <= 8 {
                    assert_eq!(result.unwrap().len(), length);
                } else {
                    assert_eq!(result.unwrap_err().code, "response_too_large");
                }
            }
        }
    }

    #[tokio::test]
    async fn applies_each_budget_before_reading_an_announced_oversized_body() {
        for limit in [AUTH_LIMIT, ERROR_LIMIT, MEDIA_LIMIT, JSON_LIMIT] {
            let response = raw_response(&format!("Content-Length: {}\r\n", limit + 1), "").await;
            assert_eq!(
                read(response, limit).await.unwrap_err().code,
                "response_too_large"
            );
        }
    }

    #[tokio::test]
    async fn incomplete_bodies_are_errors_and_never_partial_json() {
        for headers in ["Content-Length: 100\r\n", "Transfer-Encoding: chunked\r\n"] {
            let body = if headers.starts_with("Transfer") {
                "a\r\n{}"
            } else {
                "{}"
            };
            assert_eq!(
                json(raw_response(headers, body).await, 200)
                    .await
                    .unwrap_err()
                    .code,
                "invalid_response"
            );
        }
    }

    #[tokio::test]
    async fn json_preserves_empty_responses_and_rejects_malformed_content() {
        assert_eq!(
            json(raw_response("Content-Length: 0\r\n", "").await, 8)
                .await
                .unwrap(),
            Value::Null
        );
        assert_eq!(
            json(raw_response("Content-Length: 1\r\n", "{").await, 8)
                .await
                .unwrap_err()
                .code,
            "invalid_response"
        );
    }
}
