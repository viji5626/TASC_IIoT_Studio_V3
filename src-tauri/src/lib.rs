use serde::Serialize;
use std::env;
use std::fs;
use std::net::{SocketAddr, TcpStream};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::time::Duration;

#[cfg(windows)]
use std::os::windows::process::CommandExt;

pub const SERVICE_NAME: &str = "TascScadaCore";
pub const SERVICE_DISPLAY_NAME: &str = "TASC IIoT Studio SCADA Core Service";
pub const SERVICE_DESCRIPTION: &str =
    "24/7 Industrial SCADA Polling, Historian, Alarm Engine & Embedded AI Daemon";
pub const TARGET_PORT: u16 = 3000;
pub const CREATE_NO_WINDOW: u32 = 0x0800_0000;

#[derive(Debug, Clone, Serialize)]
pub struct RuntimePaths {
    pub install_dir: PathBuf,
    pub data_dir: PathBuf,
    pub log_dir: PathBuf,
    pub node_exe: Option<PathBuf>,
    pub server_script: Option<PathBuf>,
}

/// Resolves the root folder containing `server.cjs`, `dist/`, `nodejs/`, `python_engine/`.
pub fn resolve_install_dir() -> PathBuf {
    if let Ok(exe_path) = env::current_exe() {
        if let Some(exe_dir) = exe_path.parent() {
            if exe_dir.join("server.cjs").exists() || exe_dir.join("dist").join("server.cjs").exists()
            {
                return exe_dir.to_path_buf();
            }
            // During dev/cargo target/release testing, walk ancestors up to repo root
            for ancestor in exe_dir.ancestors().skip(1).take(5) {
                if ancestor.join("staging").join("server.cjs").exists() {
                    return ancestor.join("staging");
                }
                if ancestor.join("dist").join("server.cjs").exists() {
                    return ancestor.to_path_buf();
                }
            }
        }
    }
    env::current_dir().unwrap_or_else(|_| PathBuf::from("."))
}

/// Resolves `%ProgramData%\TASC IIoT Studio\data` in installed/service mode,
/// falling back to `<install_dir>\data` if ProgramData is unavailable.
pub fn resolve_data_dir(install_dir: &Path) -> PathBuf {
    if let Ok(program_data) = env::var("ProgramData") {
        let pd = PathBuf::from(program_data)
            .join("TASC IIoT Studio")
            .join("data");
        if fs::create_dir_all(&pd).is_ok() {
            return pd;
        }
    }
    let local_data = install_dir.join("data");
    let _ = fs::create_dir_all(&local_data);
    local_data
}

pub fn resolve_log_dir(data_dir: &Path) -> PathBuf {
    let logs = data_dir.join("logs");
    let _ = fs::create_dir_all(&logs);
    logs
}

pub fn find_node_exe(install_dir: &Path) -> Option<PathBuf> {
    let candidates = [
        install_dir.join("nodejs").join("node.exe"),
        install_dir.join("node.exe"),
        PathBuf::from(r"C:\Program Files\nodejs\node.exe"),
    ];
    for c in candidates {
        if c.exists() {
            return Some(c);
        }
    }
    // Search PATH
    if let Ok(path_var) = env::var("PATH") {
        for dir in env::split_paths(&path_var) {
            let p = dir.join("node.exe");
            if p.exists() {
                return Some(p);
            }
        }
    }
    None
}

pub fn find_server_script(install_dir: &Path) -> Option<PathBuf> {
    let candidates = [
        install_dir.join("server.cjs"),
        install_dir.join("dist").join("server.cjs"),
    ];
    candidates.into_iter().find(|p| p.exists())
}

pub fn discover_runtime_paths() -> RuntimePaths {
    let install_dir = resolve_install_dir();
    let data_dir = resolve_data_dir(&install_dir);
    let log_dir = resolve_log_dir(&data_dir);
    let node_exe = find_node_exe(&install_dir);
    let server_script = find_server_script(&install_dir);
    RuntimePaths {
        install_dir,
        data_dir,
        log_dir,
        node_exe,
        server_script,
    }
}

pub fn is_port_listening(port: u16) -> bool {
    let addr = SocketAddr::from(([127, 0, 0, 1], port));
    TcpStream::connect_timeout(&addr, Duration::from_millis(350)).is_ok()
}

pub fn spawn_node_core(paths: &RuntimePaths, service_mode: bool) -> Result<Child, String> {
    let node_exe = paths
        .node_exe
        .as_ref()
        .ok_or_else(|| "Bundled or system node.exe not found.".to_string())?;
    let server_script = paths
        .server_script
        .as_ref()
        .ok_or_else(|| "server.cjs backend bundle not found.".to_string())?;

    let _ = fs::create_dir_all(&paths.data_dir);
    let _ = fs::create_dir_all(&paths.log_dir);

    let log_file = fs::OpenOptions::new()
        .create(true)
        .append(true)
        .open(paths.log_dir.join("core_service_stdout.log"))
        .ok();

    let err_file = fs::OpenOptions::new()
        .create(true)
        .append(true)
        .open(paths.log_dir.join("core_service_stderr.log"))
        .ok();

    let mut cmd = Command::new(node_exe);
    cmd.arg(server_script)
        .current_dir(&paths.install_dir)
        .env("PORT", TARGET_PORT.to_string())
        .env("NODE_ENV", "production")
        .env("TASC_STUDIO_STANDALONE", "1")
        .env("TASC_INSTALL_DIR", &paths.install_dir)
        .env("TASC_DATA_DIR", &paths.data_dir)
        .env("TASC_LOG_DIR", &paths.log_dir)
        .stdin(Stdio::null());

    if service_mode {
        cmd.env("TASC_SERVICE_MODE", "1");
    }

    if let Some(f) = log_file {
        cmd.stdout(Stdio::from(f));
    } else {
        cmd.stdout(Stdio::null());
    }
    if let Some(f) = err_file {
        cmd.stderr(Stdio::from(f));
    } else {
        cmd.stderr(Stdio::null());
    }

    #[cfg(windows)]
    cmd.creation_flags(CREATE_NO_WINDOW);

    cmd.spawn()
        .map_err(|e| format!("Failed to spawn Node core ({:?}): {}", node_exe, e))
}

/// Attempts graceful kill of a spawned child process tree on Windows.
pub fn kill_process_tree(child: &mut Child) {
    let pid = child.id();
    #[cfg(windows)]
    {
        let mut tk = Command::new("taskkill");
        tk.args(["/F", "/T", "/PID", &pid.to_string()])
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .creation_flags(CREATE_NO_WINDOW);
        let _ = tk.status();
    }
    let _ = child.kill();
    let _ = child.wait();
}

pub fn query_windows_service_state() -> String {
    use windows_service::service::{ServiceAccess, ServiceState};
    use windows_service::service_manager::{ServiceManager, ServiceManagerAccess};

    let Ok(manager) =
        ServiceManager::local_computer(None::<&str>, ServiceManagerAccess::CONNECT)
    else {
        return "UNKNOWN".to_string();
    };
    let Ok(service) = manager.open_service(SERVICE_NAME, ServiceAccess::QUERY_STATUS) else {
        return "NOT_INSTALLED".to_string();
    };
    match service.query_status() {
        Ok(status) => match status.current_state {
            ServiceState::Running => "RUNNING",
            ServiceState::StartPending => "START_PENDING",
            ServiceState::StopPending => "STOP_PENDING",
            ServiceState::Stopped => "STOPPED",
            ServiceState::Paused => "PAUSED",
            _ => "OTHER",
        }
        .to_string(),
        Err(_) => "UNKNOWN".to_string(),
    }
}

pub fn try_start_windows_service() -> bool {
    let mut cmd = Command::new("sc.exe");
    cmd.args(["start", SERVICE_NAME])
        .stdout(Stdio::null())
        .stderr(Stdio::null());
    #[cfg(windows)]
    cmd.creation_flags(CREATE_NO_WINDOW);
    cmd.status().map(|s| s.success()).unwrap_or(false)
}
