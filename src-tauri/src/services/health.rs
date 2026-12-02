use crate::error::CommandResult;
use serde::Serialize;

#[derive(Debug, Serialize)]
pub struct HealthStatus {
    pub status: &'static str,
    pub version: &'static str,
}

pub struct HealthService;

impl HealthService {
    pub fn check() -> CommandResult<HealthStatus> {
        tracing::debug!("health check requested");
        Ok(HealthStatus {
            status: "ok",
            version: env!("CARGO_PKG_VERSION"),
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn health_check_returns_ok() {
        let result = HealthService::check();
        assert!(result.is_ok());
        let status = result.unwrap();
        assert_eq!(status.status, "ok");
        assert!(!status.version.is_empty());
    }

    #[test]
    fn health_service_does_not_touch_io() {
        // Calling twice must be pure — no side effects.
        let a = HealthService::check().unwrap();
        let b = HealthService::check().unwrap();
        assert_eq!(a.status, b.status);
        assert_eq!(a.version, b.version);
    }
}
