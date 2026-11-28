use std::env;
use std::ffi::OsString;
use std::process::{Child, Command, Stdio};
use std::sync::mpsc;
use std::time::{Duration, Instant};
use tasc_iiot_studio::{
    discover_runtime_paths, kill_process_tree, query_windows_service_state, spawn_node_core,
    CREATE_NO_WINDOW, SERVICE_DESCRIPTION, SERVICE_DISPLAY_NAME, SERVICE_NAME,
};
use windows_service::service::{
    ServiceAccess, ServiceControl, ServiceControlAccept, ServiceErrorControl, ServiceExitCode,
    ServiceInfo, ServiceStartType, ServiceState, ServiceStatus, ServiceType,
};
use windows_service::service_control_handler::{self, ServiceControlHandlerResult};
use windows_service::service_manager::{ServiceManager, ServiceManagerAccess};
use windows_service::{define_windows_service, service_dispatcher};

#[cfg(windows)]
use std::os::windows::process::CommandExt;

define_windows_service!(ffi_service_main, scada_service_main);

fn main() {
    let args: Vec<String> = env::args().skip(1).collect();
    if let Some(cmd) = args.first().map(|s| s.to_ascii_lowercase()) {
        match cmd.as_str() {
            "--help" | "-h" | "/?" => {
                println!(
                    "TASC IIoT Studio Native Windows Service ({})\n\
                     Usage:\n\
                       tasc-scada-service.exe              Run as Windows Service (SCM)\n\
                       tasc-scada-service.exe --console    Run interactively in console\n\
                       tasc-scada-service.exe --install    Register Windows Service (Admin)\n\
                       tasc-scada-service.exe --uninstall  Stop & remove Windows Service (Admin)\n\
                       tasc-scada-service.exe --status     Print current Windows Service state",
                    SERVICE_NAME
                );
                return;
            }
            "--status" => {
                println!("{}: {}", SERVICE_NAME, query_windows_service_state());
                return;
            }
            "--console" => {
                run_console_supervisor();
                return;
            }
            "--install" => {
                if let Err(e) = install_service() {
                    eprintln!("[{}] Install failed: {}", SERVICE_NAME, e);
                    std::process::exit(1);
                }
                println!("[{}] Installed successfully.", SERVICE_NAME);
                return;
            }
            "--uninstall" => {
                if let Err(e) = uninstall_service() {
                    eprintln!("[{}] Uninstall failed: {}", SERVICE_NAME, e);
                    std::process::exit(1);
                }
                println!("[{}] Uninstalled successfully.", SERVICE_NAME);
                return;
            }
            _ => {}
        }
    }

    if let Err(e) = service_dispatcher::start(SERVICE_NAME, ffi_service_main) {
        eprintln!(
            "[{}] Failed to start Windows Service dispatcher (run with --console or --install): {}",
            SERVICE_NAME, e
        );
        std::process::exit(1);
    }
}

fn scada_service_main(_arguments: Vec<OsString>) {
    if let Err(e) = run_scm_service() {
        eprintln!("[{}] Service error: {}", SERVICE_NAME, e);
    }
}

fn run_scm_service() -> windows_service::Result<()> {
    let (shutdown_tx, shutdown_rx) = mpsc::channel::<()>();

    let event_handler = move |control_event| -> ServiceControlHandlerResult {
        match control_event {
            ServiceControl::Stop | ServiceControl::Shutdown => {
                let _ = shutdown_tx.send(());
                ServiceControlHandlerResult::NoError
            }
            ServiceControl::Interrogate => ServiceControlHandlerResult::NoError,
            _ => ServiceControlHandlerResult::NotImplemented,
        }
    };

    let status_handle = service_control_handler::register(SERVICE_NAME, event_handler)?;

    status_handle.set_service_status(ServiceStatus {
        service_type: ServiceType::OWN_PROCESS,
        current_state: ServiceState::StartPending,
        controls_accepted: ServiceControlAccept::empty(),
        exit_code: ServiceExitCode::Win32(0),
        checkpoint: 0,
        wait_hint: Duration::from_secs(10),
        process_id: None,
    })?;

    let paths = discover_runtime_paths();
    let mut child: Option<Child> = match spawn_node_core(&paths, true) {
        Ok(c) => Some(c),
        Err(e) => {
            eprintln!("[{}] Initial core spawn failed: {}", SERVICE_NAME, e);
            status_handle.set_service_status(ServiceStatus {
                service_type: ServiceType::OWN_PROCESS,
                current_state: ServiceState::Stopped,
                controls_accepted: ServiceControlAccept::empty(),
                exit_code: ServiceExitCode::ServiceSpecific(1),
                checkpoint: 0,
                wait_hint: Duration::default(),
                process_id: None,
            })?;
            return Ok(());
        }
    };

    status_handle.set_service_status(ServiceStatus {
        service_type: ServiceType::OWN_PROCESS,
        current_state: ServiceState::Running,
        controls_accepted: ServiceControlAccept::STOP | ServiceControlAccept::SHUTDOWN,
        exit_code: ServiceExitCode::Win32(0),
        checkpoint: 0,
        wait_hint: Duration::default(),
        process_id: None,
    })?;

    let mut last_restart = Instant::now();
    loop {
        if shutdown_rx.recv_timeout(Duration::from_secs(1)).is_ok() {
            break;
        }
        let needs_restart = match child.as_mut() {
            Some(c) => matches!(c.try_wait(), Ok(Some(_)) | Err(_)),
            None => true,
        };
        if needs_restart && last_restart.elapsed() >= Duration::from_secs(3) {
            last_restart = Instant::now();
            let refreshed = discover_runtime_paths();
            match spawn_node_core(&refreshed, true) {
                Ok(c) => child = Some(c),
                Err(e) => eprintln!("[{}] Core restart failed: {}", SERVICE_NAME, e),
            }
        }
    }

    status_handle.set_service_status(ServiceStatus {
        service_type: ServiceType::OWN_PROCESS,
        current_state: ServiceState::StopPending,
        controls_accepted: ServiceControlAccept::empty(),
        exit_code: ServiceExitCode::Win32(0),
        checkpoint: 0,
        wait_hint: Duration::from_secs(10),
        process_id: None,
    })?;

    if let Some(mut c) = child.take() {
        kill_process_tree(&mut c);
    }

    status_handle.set_service_status(ServiceStatus {
        service_type: ServiceType::OWN_PROCESS,
        current_state: ServiceState::Stopped,
        controls_accepted: ServiceControlAccept::empty(),
        exit_code: ServiceExitCode::Win32(0),
        checkpoint: 0,
        wait_hint: Duration::default(),
        process_id: None,
    })?;

    Ok(())
}

fn run_console_supervisor() {
    let paths = discover_runtime_paths();
    println!(
        "[{}] Starting console supervisor\n  install_dir: {:?}\n  data_dir:    {:?}",
        SERVICE_NAME, paths.install_dir, paths.data_dir
    );
    let mut child = match spawn_node_core(&paths, true) {
        Ok(c) => c,
        Err(e) => {
            eprintln!("[{}] Failed to start core: {}", SERVICE_NAME, e);
            std::process::exit(1);
        }
    };
    let status = child.wait();
    println!("[{}] Node core exited with status: {:?}", SERVICE_NAME, status);
}

fn install_service() -> Result<(), String> {
    let exe_path = env::current_exe().map_err(|e| e.to_string())?;
    let manager = ServiceManager::local_computer(
        None::<&str>,
        ServiceManagerAccess::CONNECT | ServiceManagerAccess::CREATE_SERVICE,
    )
    .map_err(|e| e.to_string())?;

    let info = ServiceInfo {
        name: OsString::from(SERVICE_NAME),
        display_name: OsString::from(SERVICE_DISPLAY_NAME),
        service_type: ServiceType::OWN_PROCESS,
        start_type: ServiceStartType::AutoStart,
        error_control: ServiceErrorControl::Normal,
        executable_path: exe_path,
        launch_arguments: vec![],
        dependencies: vec![],
        account_name: None,
        account_password: None,
    };

    let service = match manager.open_service(SERVICE_NAME, ServiceAccess::CHANGE_CONFIG | ServiceAccess::START) {
        Ok(existing) => {
            existing.change_config(&info).map_err(|e| e.to_string())?;
            existing
        }
        Err(_) => manager
            .create_service(&info, ServiceAccess::CHANGE_CONFIG | ServiceAccess::START)
            .map_err(|e| e.to_string())?,
    };

    let _ = service.set_description(SERVICE_DESCRIPTION);

    // Configure automatic SCM restart recovery on unexpected crash
    let mut cmd = Command::new("sc.exe");
    cmd.args([
        "failure",
        SERVICE_NAME,
        "reset=",
        "86400",
        "actions=",
        "restart/5000/restart/5000/restart/10000",
    ])
    .stdout(Stdio::null())
    .stderr(Stdio::null());
    #[cfg(windows)]
    cmd.creation_flags(CREATE_NO_WINDOW);
    let _ = cmd.status();

    Ok(())
}

fn uninstall_service() -> Result<(), String> {
    let manager = ServiceManager::local_computer(None::<&str>, ServiceManagerAccess::CONNECT)
        .map_err(|e| e.to_string())?;
    let service = manager
        .open_service(
            SERVICE_NAME,
            ServiceAccess::STOP | ServiceAccess::DELETE | ServiceAccess::QUERY_STATUS,
        )
        .map_err(|e| e.to_string())?;

    let _ = service.stop();
    std::thread::sleep(Duration::from_secs(2));
    service.delete().map_err(|e| e.to_string())?;
    Ok(())
}
