use anyhow::Result;
use binance_bot::config::BotConfig;
use binance_bot::supervisor::UniverseSupervisor;
use std::path::PathBuf;
use tracing_subscriber::EnvFilter;

#[derive(Debug, PartialEq, Eq)]
enum CliCommand {
    Setup,
    Help,
    Run {
        config_path: PathBuf,
        web_addr: Option<String>,
    },
}

fn parse_cli_args(args: impl IntoIterator<Item = String>) -> Result<CliCommand> {
    let mut iter = args.into_iter().peekable();
    if matches!(iter.peek().map(String::as_str), Some("setup" | "keygen")) {
        iter.next();
        if let Some(extra) = iter.next() {
            anyhow::bail!("unexpected argument '{extra}' after setup");
        }
        return Ok(CliCommand::Setup);
    }

    let mut config_path: Option<PathBuf> = None;
    let mut web_addr: Option<String> = None;
    while let Some(arg) = iter.next() {
        match arg.as_str() {
            "-h" | "--help" => return Ok(CliCommand::Help),
            "--config" => {
                let val = iter
                    .next()
                    .ok_or_else(|| anyhow::anyhow!("--config requires a file path"))?;
                if val.trim().is_empty() {
                    anyhow::bail!("--config path must not be empty");
                }
                config_path = Some(PathBuf::from(val));
            }
            _ if arg.starts_with("--config=") => {
                let val = &arg["--config=".len()..];
                if val.trim().is_empty() {
                    anyhow::bail!("--config= path must not be empty");
                }
                config_path = Some(PathBuf::from(val));
            }
            "--web" => {
                if let Some(next) = iter.peek()
                    && !next.starts_with('-')
                {
                    let addr = iter.next().unwrap();
                    web_addr = Some(addr);
                } else {
                    web_addr = Some("127.0.0.1:8080".to_string());
                }
            }
            _ if arg.starts_with("--web=") => {
                let val = &arg["--web=".len()..];
                if val.trim().is_empty() {
                    anyhow::bail!("--web= address must not be empty");
                }
                web_addr = Some(val.to_string());
            }
            other => anyhow::bail!("unknown argument '{other}'. Use --help for usage."),
        }
    }

    Ok(CliCommand::Run {
        config_path: config_path.unwrap_or_else(|| PathBuf::from("config.toml")),
        web_addr,
    })
}

#[tokio::main]
async fn main() -> Result<()> {
    tracing_subscriber::fmt()
        .with_env_filter(
            EnvFilter::try_from_default_env()
                .unwrap_or_else(|_| EnvFilter::new("info,binance_bot=debug")),
        )
        .init();

    match parse_cli_args(std::env::args().skip(1))? {
        CliCommand::Setup => binance_bot::setup::run_setup_wizard().await,
        CliCommand::Help => {
            println!("Usage: binance-bot [setup | keygen | --config <path> [--web [ip:port]]]");
            Ok(())
        }
        CliCommand::Run {
            config_path,
            web_addr,
        } => {
            if !config_path.exists() {
                anyhow::bail!(
                    "config file '{}' not found. Copy config.example.toml to config.toml or pass --config <path>.",
                    config_path.display()
                );
            }
            let config = BotConfig::load(&config_path)?;
            let effective_web_addr = web_addr.or_else(|| {
                config
                    .web
                    .enabled
                    .then(|| config.web.listen_addr.clone())
            });
            if let Some(addr) = effective_web_addr {
                let token_env = config
                    .web
                    .auth_token_env
                    .as_deref()
                    .unwrap_or("WEB_AUTH_TOKEN");
                let token = std::env::var(token_env).ok();
                let (bridge, control_rx) =
                    binance_bot::web::state::WebBridge::new(config.clone(), Some(config_path));
                let _server_handle =
                    binance_bot::web::start_web_server(&addr, token, bridge.clone()).await?;
                UniverseSupervisor::run_with_web(config, Some((bridge, control_rx))).await
            } else {
                UniverseSupervisor::run(config).await
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_parse_cli_args() {
        assert_eq!(
            parse_cli_args([]).unwrap(),
            CliCommand::Run {
                config_path: PathBuf::from("config.toml"),
                web_addr: None
            }
        );
        assert_eq!(parse_cli_args(["setup".into()]).unwrap(), CliCommand::Setup);
        assert_eq!(parse_cli_args(["--help".into()]).unwrap(), CliCommand::Help);
        assert_eq!(
            parse_cli_args(["--config".into(), "my.toml".into()]).unwrap(),
            CliCommand::Run {
                config_path: PathBuf::from("my.toml"),
                web_addr: None
            }
        );
        assert_eq!(
            parse_cli_args(["--config=my.toml".into(), "--web".into()]).unwrap(),
            CliCommand::Run {
                config_path: PathBuf::from("my.toml"),
                web_addr: Some("127.0.0.1:8080".into())
            }
        );
        assert_eq!(
            parse_cli_args(["--web=0.0.0.0:9000".into()]).unwrap(),
            CliCommand::Run {
                config_path: PathBuf::from("config.toml"),
                web_addr: Some("0.0.0.0:9000".into())
            }
        );
        assert!(parse_cli_args(["--config".into()]).is_err());
        assert!(parse_cli_args(["--unknown".into()]).is_err());
    }
}
