use std::fmt;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ExitCode {
    Success = 0,
    GeneralError = 1,
    InvalidArgs = 2,
    AuthRequired = 3,
}

#[derive(Debug)]
pub struct CliError {
    pub exit_code: ExitCode,
    pub message: String,
    pub api_code: Option<i32>,
    pub http_status: Option<u16>,
}

impl CliError {
    pub fn general(msg: impl Into<String>) -> Self {
        Self {
            exit_code: ExitCode::GeneralError,
            message: msg.into(),
            api_code: None,
            http_status: None,
        }
    }

    pub fn invalid_args(msg: impl Into<String>) -> Self {
        Self {
            exit_code: ExitCode::InvalidArgs,
            message: msg.into(),
            api_code: None,
            http_status: None,
        }
    }

    pub fn auth_required(msg: impl Into<String>) -> Self {
        Self {
            exit_code: ExitCode::AuthRequired,
            message: msg.into(),
            api_code: Some(20001),
            http_status: Some(401),
        }
    }

    pub fn from_api(http_status: u16, api_code: i32, msg: impl Into<String>) -> Self {
        let exit_code = if http_status == 401 || api_code == 20001 {
            ExitCode::AuthRequired
        } else if http_status == 400 && (api_code == 10001 || api_code == 30004) {
            ExitCode::InvalidArgs
        } else {
            ExitCode::GeneralError
        };
        Self {
            exit_code,
            message: msg.into(),
            api_code: Some(api_code),
            http_status: Some(http_status),
        }
    }

    pub fn is_server_error(&self) -> bool {
        matches!(self.http_status, Some(500..=599))
    }

    pub fn is_unauthorized(&self) -> bool {
        self.exit_code == ExitCode::AuthRequired
    }
}

impl fmt::Display for CliError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "{}", self.message)
    }
}

impl std::error::Error for CliError {}
