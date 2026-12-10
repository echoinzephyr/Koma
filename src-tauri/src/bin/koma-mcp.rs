#[tokio::main]
async fn main() -> std::process::ExitCode {
    if let Err(error) = koma_lib::mcp::run_stdio(std::env::args_os().skip(1)).await {
        eprintln!("{error}");
        return std::process::ExitCode::FAILURE;
    }
    std::process::ExitCode::SUCCESS
}
