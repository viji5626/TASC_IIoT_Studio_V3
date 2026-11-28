#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use serde::Serialize;
use std::process::Child;
use std::sync::Mutex;
use tauri::menu::{Menu, MenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{Manager, State, WindowEvent};
use tasc_iiot_studio::{
    discover_runtime_paths, is_port_listening, kill_process_tree, query_windows_service_state,
    spawn_node_core, try_start_windows_service, TARGET_PORT,
};

struct AppRuntimeState {
    fallback_child: Mutex<Option<Child>>,
}

#[derive(Serialize)]
struct CoreStatusResponse {
    port_ready: bool,
    service_state: String,
    fallback_running: bool,
    server_url: String,
    install_dir: String,
    data_dir: String,
}

#[tauri::command]
fn get_runtime_status(state: State<'_, AppRuntimeState>) -> CoreStatusResponse {
    let paths = discover_runtime_paths();
    let fallback_running = state
        .fallback_child
        .lock()
        .map(|g| g.is_some())
        .unwrap_or(false);
    CoreStatusResponse {
        port_ready: is_port_listening(TARGET_PORT),
        service_state: query_windows_service_state(),
        fallback_running,
        server_url: format!("http://127.0.0.1:{}", TARGET_PORT),
        install_dir: paths.install_dir.to_string_lossy().to_string(),
        data_dir: paths.data_dir.to_string_lossy().to_string(),
    }
}

#[tauri::command]
fn ensure_core_started(state: State<'_, AppRuntimeState>) -> Result<CoreStatusResponse, String> {
    if !is_port_listening(TARGET_PORT) {
        let svc_state = query_windows_service_state();
        if svc_state != "RUNNING" && svc_state != "START_PENDING" {
            let started_svc = if svc_state != "NOT_INSTALLED" {
                try_start_windows_service()
            } else {
                false
            };

            if !started_svc {
                let mut guard = state
                    .fallback_child
                    .lock()
                    .map_err(|_| "Runtime lock poisoned".to_string())?;
                let alive = guard
                    .as_mut()
                    .map(|c| c.try_wait().ok().flatten().is_none())
                    .unwrap_or(false);
                if !alive {
                    let paths = discover_runtime_paths();
                    let child = spawn_node_core(&paths, false)?;
                    *guard = Some(child);
                }
            }
        }
    }

    Ok(get_runtime_status(state))
}

fn show_main_window(app: &tauri::AppHandle) {
    if let Some(win) = app.get_webview_window("main") {
        let _ = win.show();
        let _ = win.unminimize();
        let _ = win.set_focus();
    }
}

fn main() {
    let app = tauri::Builder::default()
        .manage(AppRuntimeState {
            fallback_child: Mutex::new(None),
        })
        .invoke_handler(tauri::generate_handler![
            get_runtime_status,
            ensure_core_started
        ])
        .setup(|app| {
            let open_i = MenuItem::with_id(app, "open", "Open TASC IIoT Studio", true, None::<&str>)?;
            let reload_i = MenuItem::with_id(app, "reload", "Reload UI", true, None::<&str>)?;
            let quit_i = MenuItem::with_id(app, "quit", "Quit Studio Window", true, None::<&str>)?;
            let menu = Menu::with_items(app, &[&open_i, &reload_i, &quit_i])?;

            let mut tray_builder = TrayIconBuilder::new()
                .menu(&menu)
                .tooltip("TASC IIoT Studio - Native WebView2 Host");

            if let Some(icon) = app.default_window_icon() {
                tray_builder = tray_builder.icon(icon.clone());
            }

            tray_builder
                .on_menu_event(|app, event| match event.id.as_ref() {
                    "open" => show_main_window(app),
                    "reload" => {
                        if let Some(win) = app.get_webview_window("main") {
                            let target = format!("http://127.0.0.1:{}", TARGET_PORT);
                            let _ = win.eval(&format!("window.location.replace({:?});", target));
                        }
                    }
                    "quit" => {
                        let st = app.state::<AppRuntimeState>();
                        if let Ok(mut guard) = st.fallback_child.lock() {
                            if let Some(mut c) = guard.take() {
                                kill_process_tree(&mut c);
                            }
                        };
                        app.exit(0);
                    }
                    _ => {}
                })
                .on_tray_icon_event(|tray, event| {
                    if let TrayIconEvent::Click {
                        button: MouseButton::Left,
                        button_state: MouseButtonState::Up,
                        ..
                    } = event
                    {
                        show_main_window(tray.app_handle());
                    }
                })
                .build(app)?;

            Ok(())
        })
        .on_window_event(|window, event| {
            if let WindowEvent::CloseRequested { .. } = event {
                let st = window.state::<AppRuntimeState>();
                if let Ok(mut guard) = st.fallback_child.lock() {
                    if let Some(mut c) = guard.take() {
                        kill_process_tree(&mut c);
                    }
                };
            }
        })
        .build(tauri::generate_context!())
        .expect("Failed to build TASC IIoT Studio Tauri application");

    app.run(|app_handle, event| {
        if let tauri::RunEvent::Exit = event {
            let st = app_handle.state::<AppRuntimeState>();
            if let Ok(mut guard) = st.fallback_child.lock() {
                if let Some(mut c) = guard.take() {
                    kill_process_tree(&mut c);
                }
            };
        }
    });
}
