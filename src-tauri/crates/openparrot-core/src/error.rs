use serde::Serialize;
use std::collections::BTreeMap;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AppError {
    pub code: String,
    pub message: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub status: Option<u16>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub retry_after_seconds: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub field_errors: Option<BTreeMap<String, Vec<String>>>,
}

impl AppError {
    pub fn new(code: impl Into<String>, message: impl Into<String>) -> Self {
        Self {
            code: code.into(),
            message: sanitize_message(&message.into()),
            status: None,
            retry_after_seconds: None,
            field_errors: None,
        }
    }

    pub fn status(mut self, status: u16) -> Self {
        self.status = Some(status);
        self
    }

    pub fn storage(message: impl Into<String>) -> Self {
        Self::new("secure_storage_unavailable", message)
    }

    pub fn network() -> Self {
        Self::new(
            "network_error",
            "The OpenParrot service could not be reached.",
        )
    }

    pub fn unauthenticated() -> Self {
        Self::new("not_authenticated", "You are not signed in.").status(401)
    }

    pub fn validation(message: impl Into<String>) -> Self {
        Self::new("validation_error", message)
    }
}

impl std::fmt::Display for AppError {
    fn fmt(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        formatter.write_str(&self.message)
    }
}

impl std::error::Error for AppError {}

pub fn sanitize_message(message: &str) -> String {
    let visible = message
        .lines()
        .map(str::trim)
        .find(|line| {
            !line.is_empty()
                && !line.starts_with("at ")
                && !line.starts_with("---")
                && !line.starts_with("Traceback")
                && !line.contains("Authorization:")
                && !line.to_ascii_lowercase().contains("bearer ")
        })
        .unwrap_or("Request failed.");

    let trimmed = visible
        .split_once(": at ")
        .map(|(safe, _)| safe)
        .unwrap_or(visible)
        .trim();

    if trimmed.chars().count() > 500 {
        format!("{}…", trimmed.chars().take(500).collect::<String>())
    } else {
        trimmed.to_string()
    }
}

impl From<url::ParseError> for AppError {
    fn from(_: url::ParseError) -> Self {
        Self::validation("Enter a valid OpenParrot service URL.")
    }
}

impl From<serde_json::Error> for AppError {
    fn from(_: serde_json::Error) -> Self {
        Self::new(
            "invalid_response",
            "The service returned an unexpected response.",
        )
    }
}

#[cfg(test)]
mod tests {
    use super::sanitize_message;

    #[test]
    fn sanitizes_stack_and_authorization_details() {
        assert_eq!(sanitize_message("Traceback\nat secret"), "Request failed.");
        assert_eq!(
            sanitize_message("Authorization: Bearer secret\nSafe failure"),
            "Safe failure"
        );
    }

    #[test]
    fn truncates_unicode_on_character_boundaries() {
        let value = "🦜".repeat(501);
        assert_eq!(sanitize_message(&value).chars().count(), 501);
    }
}
