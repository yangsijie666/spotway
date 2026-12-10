use clap::Parser;
use spotway_cli::api::ApiClient;
use spotway_cli::cli::{Cli, RootCommand};
use spotway_cli::commands::auth::run_auth_command;
use spotway_cli::commands::budget::run_budget_command;
use spotway_cli::commands::day::run_day_command;
use spotway_cli::commands::fx::run_fx_command;
use spotway_cli::commands::item::run_item_command;
use spotway_cli::commands::media::run_media_command;
use spotway_cli::commands::schedule::run_schedule_command;
use spotway_cli::commands::trip::run_trip_command;
use spotway_cli::credentials::CredentialStore;
use spotway_cli::error::{CliError, ExitCode};
use std::process;

#[tokio::main]
async fn main() {
    let cli = Cli::parse();
    let json_mode = cli.json;

    let result = run(cli).await;
    match result {
        Ok(()) => process::exit(ExitCode::Success as i32),
        Err(err) => {
            if json_mode {
                let payload = serde_json::json!({
                    "error": {
                        "message": err.message,
                        "code": err.api_code,
                        "http_status": err.http_status,
                        "exit_code": err.exit_code as i32,
                    }
                });
                eprintln!("{}", payload);
            } else {
                eprintln!("Error: {}", err.message);
            }
            process::exit(err.exit_code as i32);
        }
    }
}

async fn run(cli: Cli) -> Result<(), CliError> {
    let store = CredentialStore::default_store()?;
    let env_token = std::env::var("SPOTWAY_TOKEN").ok();
    match cli.command {
        RootCommand::Auth { command } => {
            run_auth_command(command, &cli.server, cli.json, &store, env_token.as_deref()).await
        }
        RootCommand::Trip { command } => {
            let api = authed_api(&cli.server, &store, env_token.as_deref())?;
            run_trip_command(command, &api, cli.json).await
        }
        RootCommand::Day { command } => {
            let api = authed_api(&cli.server, &store, env_token.as_deref())?;
            run_day_command(command, &api, cli.json).await
        }
        RootCommand::Item { command } => {
            let api = authed_api(&cli.server, &store, env_token.as_deref())?;
            run_item_command(command, &api, cli.json).await
        }
        RootCommand::Schedule { command } => {
            let api = authed_api(&cli.server, &store, env_token.as_deref())?;
            run_schedule_command(command, &api, cli.json).await
        }
        RootCommand::Budget { command } => {
            let api = authed_api(&cli.server, &store, env_token.as_deref())?;
            run_budget_command(command, &api, cli.json).await
        }
        RootCommand::Media { command } => {
            let api = authed_api(&cli.server, &store, env_token.as_deref())?;
            run_media_command(command, &api, cli.json).await
        }
        RootCommand::Fx { command } => {
            let api = authed_api(&cli.server, &store, env_token.as_deref())?;
            run_fx_command(command, &api, cli.json).await
        }
    }
}

fn authed_api(
    server: &str,
    store: &CredentialStore,
    env_token: Option<&str>,
) -> Result<ApiClient, CliError> {
    let token = store.resolve_token(server, env_token)?;
    ApiClient::new(server, Some(token))
}
