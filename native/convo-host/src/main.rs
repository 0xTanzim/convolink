use std::env;
use std::io::{self, Read, Write};
#[cfg(unix)]
use std::io::{BufRead, BufReader};
#[cfg(not(unix))]
use std::net::TcpStream;
#[cfg(unix)]
use std::os::unix::net::UnixStream;
use std::path::PathBuf;
use std::process::{Command, Stdio};
use std::thread;
use std::time::{Duration, Instant};

const MAX_NATIVE_FRAME_BYTES: usize = 1024 * 1024;
const HOT_SOCKET_COMMANDS: &[&str] = &["context", "list"];

fn home_dir() -> PathBuf {
    if let Ok(h) = env::var("HOME") {
        if !h.is_empty() {
            return PathBuf::from(h);
        }
    }
    if let Ok(up) = env::var("USERPROFILE") {
        if !up.is_empty() {
            return PathBuf::from(up);
        }
    }
    PathBuf::from("/tmp")
}

fn socket_path() -> PathBuf {
    if let Ok(runtime) = env::var("XDG_RUNTIME_DIR") {
        if !runtime.is_empty() {
            return PathBuf::from(runtime).join("convolink").join("bridge.sock");
        }
    }
    home_dir().join(".config").join("convolink").join("bridge.sock")
}

fn bridge_token_path() -> PathBuf {
    if let Ok(xdg) = env::var("XDG_CONFIG_HOME") {
        if !xdg.is_empty() {
            return PathBuf::from(xdg).join("convolink").join("bridge-token.json");
        }
    }
    #[cfg(windows)]
    if let Ok(appdata) = env::var("APPDATA") {
        if !appdata.is_empty() {
            return PathBuf::from(appdata).join("convolink").join("bridge-token.json");
        }
    }
    home_dir().join(".config").join("convolink").join("bridge-token.json")
}

fn read_bridge_token() -> Option<String> {
    let raw = std::fs::read_to_string(bridge_token_path()).ok()?;
    extract_json_string_field(&raw, "token").filter(|t| !t.is_empty())
}

pub fn build_native_response(alive: bool, sock: &PathBuf, token: Option<&str>) -> String {
    if !alive {
        return "{\"ok\":false,\"daemon\":\"absent\",\"error\":\"daemon failed to start\"}".to_string();
    }
    let sock_escaped = json_escape(&sock.display().to_string());
    match token {
        Some(t) if !t.is_empty() => format!(
            "{{\"ok\":true,\"daemon\":\"running\",\"endpoint\":\"ws://127.0.0.1:9224\",\"socket\":\"{}\",\"bridgeToken\":\"{}\"}}",
            sock_escaped,
            json_escape(t)
        ),
        _ => format!(
            "{{\"ok\":true,\"daemon\":\"running\",\"endpoint\":\"ws://127.0.0.1:9224\",\"socket\":\"{}\"}}",
            sock_escaped
        ),
    }
}

pub fn encode_native_frame(payload: &[u8]) -> Result<Vec<u8>, &'static str> {
    if payload.len() > MAX_NATIVE_FRAME_BYTES {
        return Err("frame exceeds 1 MiB limit");
    }
    let len = (payload.len() as u32).to_le_bytes();
    let mut out = Vec::with_capacity(4 + payload.len());
    out.extend_from_slice(&len);
    out.extend_from_slice(payload);
    Ok(out)
}

pub fn decode_native_frame<R: Read>(reader: &mut R) -> io::Result<Option<Vec<u8>>> {
    let mut len_buf = [0u8; 4];
    match reader.read_exact(&mut len_buf) {
        Ok(()) => {}
        Err(e) if e.kind() == io::ErrorKind::UnexpectedEof => return Ok(None),
        Err(e) => return Err(e),
    }
    let len = u32::from_le_bytes(len_buf) as usize;
    if len > MAX_NATIVE_FRAME_BYTES {
        return Err(io::Error::new(io::ErrorKind::InvalidData, "oversized native frame"));
    }
    let mut buf = vec![0u8; len];
    reader.read_exact(&mut buf)?;
    Ok(Some(buf))
}

pub fn is_hot_command(cmd: &str) -> bool {
    HOT_SOCKET_COMMANDS.contains(&cmd)
}

fn json_escape(s: &str) -> String {
    s.replace('\\', "\\\\").replace('"', "\\\"").replace('\n', "\\n")
}

fn resolve_cli_entry() -> String {
    if let Ok(val) = env::var("CONVOLINK_CLI_ENTRY") {
        if !val.is_empty() {
            return val;
        }
    }
    if let Ok(exe) = env::current_exe() {
        for ancestor in exe.ancestors().skip(1).take(6) {
            let candidate = ancestor.join("dist").join("cli.js");
            if candidate.exists() {
                return candidate.display().to_string();
            }
        }
    }
    let fallback_hint = home_dir().join(".convo").join("bin").join("cli-entry.txt");
    if let Ok(hint) = std::fs::read_to_string(fallback_hint) {
        let trimmed = hint.trim();
        if !trimmed.is_empty() {
            return trimmed.to_string();
        }
    }
    "dist/cli.js".to_string()
}

fn extract_json_string_field(json: &str, field: &str) -> Option<String> {
    let key = format!("\"{}\"", field);
    let mut pos = 0;
    while let Some(idx) = json[pos..].find(&key) {
        let after_key = json[pos + idx + key.len()..].trim_start();
        if let Some(after_colon) = after_key.strip_prefix(':') {
            let after_ws = after_colon.trim_start();
            if let Some(val_start) = after_ws.strip_prefix('"') {
                let mut out = String::new();
                let mut chars = val_start.chars();
                while let Some(c) = chars.next() {
                    if c == '"' {
                        return Some(out);
                    }
                    if c == '\\' {
                        match chars.next()? {
                            'n' => out.push('\n'),
                            'r' => out.push('\r'),
                            't' => out.push('\t'),
                            '"' => out.push('"'),
                            '\\' => out.push('\\'),
                            other => out.push(other),
                        }
                    } else {
                        out.push(c);
                    }
                }
                return None;
            }
        }
        pos += idx + key.len();
    }
    None
}

fn extract_exit_code(json: &str) -> i32 {
    let needle = "\"exitCode\":";
    if let Some(pos) = json.find(needle) {
        let rest = &json[pos + needle.len()..];
        let digits: String = rest.chars().take_while(|c| c.is_ascii_digit()).collect();
        if let Ok(code) = digits.parse::<i32>() {
            return code;
        }
    }
    1
}

fn daemon_reachable(sock: &PathBuf) -> bool {
    #[cfg(unix)]
    {
        UnixStream::connect(sock).is_ok()
    }
    #[cfg(not(unix))]
    {
        let _ = sock;
        TcpStream::connect_timeout(&"127.0.0.1:9224".parse().unwrap(), Duration::from_millis(250)).is_ok()
    }
}

fn ensure_daemon_socket(sock: &PathBuf) -> bool {
    if daemon_reachable(sock) {
        return true;
    }
    let bun = env::var("CONVOLINK_BUN").unwrap_or_else(|_| "bun".to_string());
    let cli = resolve_cli_entry();
    let _ = Command::new(&bun)
        .args([&cli, "daemon", "start", "--foreground"])
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn();

    let deadline = Instant::now() + Duration::from_secs(5);
    while Instant::now() < deadline {
        if daemon_reachable(sock) {
            return true;
        }
        thread::sleep(Duration::from_millis(50));
    }
    false
}

fn run_native_host() -> i32 {
    let mut stdin = io::stdin().lock();
    let mut stdout = io::stdout().lock();
    let sock = socket_path();

    let Ok(Some(req)) = decode_native_frame(&mut stdin) else {
        return 0;
    };
    let req_str = String::from_utf8_lossy(&req);
    let alive = if req_str.contains("\"status\"") {
        daemon_reachable(&sock)
    } else {
        ensure_daemon_socket(&sock)
    };

    let token = if alive { read_bridge_token() } else { None };
    let resp = build_native_response(alive, &sock, token.as_deref());

    if let Ok(frame) = encode_native_frame(resp.as_bytes()) {
        let _ = stdout.write_all(&frame);
        let _ = stdout.flush();
    }
    if alive { 0 } else { 1 }
}

fn delegate_to_bun(args: &[String]) -> i32 {
    let bun = env::var("CONVOLINK_BUN").unwrap_or_else(|_| "bun".to_string());
    let entry = resolve_cli_entry();
    let status = Command::new(&bun).arg(&entry).args(args).status();
    match status {
        Ok(s) => s.code().unwrap_or(1),
        Err(_) => 1,
    }
}

#[cfg(not(unix))]
fn try_fast_socket_proxy(_cmd: &str, _args: &[String]) -> Option<i32> {
    None
}

#[cfg(unix)]
fn try_fast_socket_proxy(cmd: &str, args: &[String]) -> Option<i32> {
    if !is_hot_command(cmd) || args.iter().any(|a| a == "--help" || a == "-h" || a == "--json" || a == "-j") {
        return None;
    }
    if cmd == "context" && args.iter().any(|a| a == "--if-active") {
        let cwd_path = env::current_dir().ok()?;
        let has_session = cwd_path.join(".convo").join("session.json").exists();
        let has_context = cwd_path.join(".convo").join("CONTEXT.md").exists();
        if !has_session && !has_context {
            return Some(0);
        }
    }
    let sock = socket_path();
    let mut stream = UnixStream::connect(&sock).ok()?;
    let cwd = env::current_dir().map(|p| p.display().to_string()).unwrap_or_default();
    let req = format!("{{\"id\":\"rust-1\",\"command\":\"{}\",\"cwd\":\"{}\"}}\n", cmd, json_escape(&cwd));
    stream.write_all(req.as_bytes()).ok()?;

    let reader = BufReader::new(stream);
    for line in reader.lines().map_while(Result::ok) {
        if line.contains("\"type\":\"event\"") {
            eprintln!("{}", line);
            continue;
        }
        if line.contains("\"ok\":true") {
            if let Some(compact) = extract_json_string_field(&line, "compact") {
                println!("{}", compact);
                return Some(0);
            }
            println!("{}", line);
            return Some(0);
        }
        if line.contains("\"ok\":false") {
            eprintln!("{}", line);
            return Some(extract_exit_code(&line));
        }
    }
    None
}

fn main() {
    let args: Vec<String> = env::args().collect();
    let prog = args.first().map(|s| s.as_str()).unwrap_or("");
    let first_arg = args.get(1).map(|s| s.as_str());
    let is_browser_native_launch = first_arg
        .map(|a| a == "--native-host" || a.starts_with("chrome-extension://") || a.ends_with(".json"))
        .unwrap_or(true);
    if first_arg == Some("--native-host") || ((prog.ends_with("convo-host") || prog.ends_with("convo-host.exe")) && is_browser_native_launch) {
        std::process::exit(run_native_host());
    }

    let cmd = args.get(1).map(|s| s.as_str()).unwrap_or("help");
    if let Some(code) = try_fast_socket_proxy(cmd, &args[1..]) {
        std::process::exit(code);
    }

    std::process::exit(delegate_to_bun(&args[1..]));
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Cursor;

    #[test]
    fn frame_roundtrip_and_oversized_rejection() {
        let msg = br#"{"command":"ensure"}"#;
        let encoded = encode_native_frame(msg).expect("encode");
        let mut cursor = Cursor::new(encoded);
        let decoded = decode_native_frame(&mut cursor).expect("decode").expect("some");
        assert_eq!(decoded, msg);

        let big = vec![0u8; MAX_NATIVE_FRAME_BYTES + 1];
        assert!(encode_native_frame(&big).is_err());

        let mut bad_header = Cursor::new((MAX_NATIVE_FRAME_BYTES as u32 + 1).to_le_bytes().to_vec());
        assert!(decode_native_frame(&mut bad_header).is_err());
    }

    #[test]
    fn classifies_hot_vs_admin_commands() {
        assert!(is_hot_command("context"));
        assert!(is_hot_command("list"));
        assert!(!is_hot_command("init"));
        assert!(!is_hot_command("ext"));
    }

    #[test]
    fn extracts_escaped_json_fields_and_exit_codes() {
        let ok = r#"{"id":"1","ok":true,"result":{"compact":"line1\n\"quoted\"\t\\end"}}"#;
        assert_eq!(extract_json_string_field(ok, "compact").as_deref(), Some("line1\n\"quoted\"\t\\end"));
        let err = r#"{"id":"1","ok":false,"exitCode":3,"error":"offline"}"#;
        assert_eq!(extract_exit_code(err), 3);
        let pretty = "{\n  \"token\": \"abc-123\"\n}";
        assert_eq!(extract_json_string_field(pretty, "token").as_deref(), Some("abc-123"));
    }

    #[test]
    fn uses_bridge_sock_and_includes_bridge_token() {
        let sock = socket_path();
        assert_eq!(sock.file_name().and_then(|s| s.to_str()), Some("bridge.sock"));
        let with_tok = build_native_response(true, &sock, Some("tok-123"));
        assert!(with_tok.contains("\"bridgeToken\":\"tok-123\""));
        assert!(with_tok.contains("bridge.sock"));
        let offline = build_native_response(false, &sock, Some("tok-123"));
        assert!(offline.contains("\"ok\":false"));
        assert!(!offline.contains("tok-123"));
    }
}
