#[cfg(desktop)]
mod note_export;
#[cfg(desktop)]
use note_export::*;
mod pictures;
use pictures::*;
mod chat_navigation;
use chat_navigation::{list_chat_navigation, move_chat_navigation, update_chat_navigation};
mod projects;
use projects::project_request;
mod commands;
mod dto;
mod error;
mod native_notifications;
mod platform;
mod secure_store;
mod state;

use commands::*;
use native_notifications::*;
use platform::app_environment;
use tauri::Manager;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let builder = tauri::Builder::default()
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_clipboard_manager::init())
        .plugin(tauri_plugin_opener::init());
    #[cfg(not(any(target_os = "android", target_os = "ios")))]
    let builder = builder.plugin(tauri_plugin_window_state::Builder::default().build());
    #[cfg(target_os = "macos")]
    let builder = builder.menu(platform::macos_menu);
    let builder = builder.setup(|app| {
        let preferences_path = app.path().app_config_dir()?.join("login-preferences.json");
        let options = state::AppStateOptions {
            login_preferences_path: preferences_path,
            authentication_device_name: platform::authentication_device_name().into(),
            secure_storage_unavailable_message: platform::secure_storage_unavailable_message()
                .into(),
            http_user_agent: "OpenParrotAI-Tauri/1.0".into(),
        };
        app.manage(state::AppState::new(
            options,
            std::sync::Arc::new(secure_store::SecureStore::default()),
        )?);
        platform::configure_mobile_webview(app)?;
        Ok(())
    });
    #[cfg(not(any(target_os = "android", target_os = "ios")))]
    let builder = builder.invoke_handler(tauri::generate_handler![
        initialize_session,
        session_summary,
        compatibility_status,
        check_backend_connection,
        check_client_compatibility,
        clear_compatibility_for_server_change,
        check_for_updates,
        open_release_download,
        import_legacy_session,
        login,
        request_password_reset,
        redeem_password_reset,
        logout,
        delete_account,
        list_agents,
        get_agent,
        get_agent_order,
        save_agent_order,
        list_chat_sessions,
        get_chat_session,
        list_chat_navigation,
        update_chat_navigation,
        move_chat_navigation,
        create_chat_session,
        rename_chat_session,
        delete_chat_session,
        get_chat_messages,
        get_chat_activity,
        get_chat_usage,
        send_chat_message,
        clear_chat_history,
        delete_chat_message_pair,
        start_chat_history_compression,
        get_chat_history_compression,
        get_agent_memory,
        save_agent_memory,
        list_tasks,
        create_task,
        update_task,
        delete_task,
        dispatch_task,
        project_request,
        get_personal_vault,
        save_personal_vault_preferences,
        list_workspaces,
        list_workspace_entries,
        list_workspace_folders,
        search_workspace,
        preview_workspace_entry,
        download_workspace_note,
        download_workspace_file,
        save_workspace_note_as,
        list_pictures,
        picture_tags,
        fetch_picture,
        upload_picture,
        update_picture_tags,
        delete_picture,
        mutate_workspace_entry,
        list_workflows,
        invocation_catalog,
        save_workflow,
        delete_workflow,
        workflow_deletion_impact,
        run_workflow,
        list_workflow_runs,
        stop_workflow_run,
        list_workflow_result_shares,
        share_workflow_result,
        revoke_workflow_result_share,
        delete_workflow_result,
        delegation_targets,
        list_jobs,
        save_job,
        delete_job,
        job_deletion_impact,
        list_skills,
        save_skill,
        delete_skill,
        skill_deletion_impact,
        admin_api,
        get_profile,
        get_localization,
        save_localization,
        upload_avatar,
        delete_avatar,
        fetch_admin_user_avatar,
        upload_admin_user_avatar,
        delete_admin_user_avatar,
        upload_admin_agent_avatar,
        delete_admin_agent_avatar,
        read_dropped_avatar_image,
        export_admin_markdown,
        admin_get_workflow_plan,
        fetch_media,
        usage_limit,
        list_notifications,
        mark_notification_read,
        mark_all_notifications_read,
        list_pending_questions,
        answer_question,
        skip_question,
        stop_question,
        show_native_notification,
        select_attachments,
        app_environment
    ]);
    #[cfg(any(target_os = "android", target_os = "ios"))]
    let builder = builder.invoke_handler(tauri::generate_handler![
        app_environment,
        initialize_session,
        session_summary,
        compatibility_status,
        check_backend_connection,
        check_client_compatibility,
        clear_compatibility_for_server_change,
        check_for_updates,
        open_release_download,
        login,
        request_password_reset,
        redeem_password_reset,
        logout,
        delete_account,
        list_agents,
        get_agent,
        get_agent_order,
        save_agent_order,
        list_chat_sessions,
        get_chat_session,
        list_chat_navigation,
        update_chat_navigation,
        move_chat_navigation,
        create_chat_session,
        rename_chat_session,
        delete_chat_session,
        get_chat_messages,
        get_chat_activity,
        get_chat_usage,
        send_chat_message,
        clear_chat_history,
        start_chat_history_compression,
        get_chat_history_compression,
        get_agent_memory,
        save_agent_memory,
        list_tasks,
        create_task,
        update_task,
        delete_task,
        dispatch_task,
        project_request,
        get_personal_vault,
        save_personal_vault_preferences,
        list_workspaces,
        list_workspace_entries,
        list_workspace_folders,
        search_workspace,
        preview_workspace_entry,
        download_workspace_note,
        download_workspace_file,
        list_pictures,
        picture_tags,
        fetch_picture,
        update_picture_tags,
        delete_picture,
        mutate_workspace_entry,
        list_workflows,
        invocation_catalog,
        run_workflow,
        list_workflow_result_shares,
        share_workflow_result,
        revoke_workflow_result_share,
        delete_workflow_result,
        list_jobs,
        save_job,
        delete_job,
        job_deletion_impact,
        list_skills,
        get_profile,
        get_localization,
        save_localization,
        upload_avatar,
        delete_avatar,
        fetch_media,
        usage_limit,
        list_notifications,
        mark_notification_read,
        mark_all_notifications_read,
        list_pending_questions,
        answer_question,
        skip_question,
        stop_question,
        show_native_notification,
        select_attachments
    ]);
    builder
        .run(tauri::generate_context!())
        .expect("error while running OpenParrotAI");
}
