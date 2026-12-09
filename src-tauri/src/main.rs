#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{
    collections::HashMap,
    fs,
    path::{Path, PathBuf},
    sync::Mutex,
    time::UNIX_EPOCH,
};
use tauri::{Manager, State};
use tokio::io::AsyncReadExt;

#[derive(Debug, Serialize)]
struct NativeError {
    message: String,
    code: String,
}
impl From<std::io::Error> for NativeError {
    fn from(error: std::io::Error) -> Self {
        Self {
            code: if error.kind() == std::io::ErrorKind::NotFound {
                "ENOENT"
            } else {
                "EIO"
            }
            .into(),
            message: error.to_string(),
        }
    }
}
fn fail(message: &str) -> NativeError {
    NativeError {
        message: message.into(),
        code: "EINVAL".into(),
    }
}
type Result<T> = std::result::Result<T, NativeError>;

struct NativeState {
    roots: Mutex<Vec<PathBuf>>,
    settings: PathBuf,
    test_folders: Mutex<std::collections::VecDeque<PathBuf>>,
}
fn canonical(path: &Path) -> Result<PathBuf> {
    Ok(fs::canonicalize(path)?)
}
fn display(path: &Path) -> String {
    let text = path.to_string_lossy();
    if let Some(unc) = text.strip_prefix(r"\\?\UNC\") {
        format!(r"\\{unc}")
    } else {
        text.strip_prefix(r"\\?\").unwrap_or(&text).into()
    }
}
impl NativeState {
    fn authorize(&self, root: &Path) -> Result<String> {
        let root = canonical(root)?;
        if !root.join("paper.toml").is_file() {
            return Err(fail("paper.toml があるプロジェクトを開いてください。"));
        }
        let name = display(&root);
        let mut roots = self.roots.lock().unwrap();
        if !roots.contains(&root) {
            roots.push(root);
        }
        Ok(name)
    }
    fn path(&self, value: &str, create: bool) -> Result<PathBuf> {
        if value.contains('\0') {
            return Err(fail("パスが不正です。"));
        }
        let path = PathBuf::from(value);
        if !path.is_absolute() {
            return Err(fail("絶対パスを指定してください。"));
        }
        if path
            .components()
            .any(|p| matches!(p, std::path::Component::ParentDir))
        {
            return Err(fail("親ディレクトリを含むパスは指定できません。"));
        }
        let resolved = if create && !path.exists() {
            let mut parent = path.as_path();
            let mut names = vec![];
            while !parent.exists() {
                names.push(
                    parent
                        .file_name()
                        .ok_or_else(|| fail("パスが不正です。"))?
                        .to_owned(),
                );
                parent = parent.parent().ok_or_else(|| fail("パスが不正です。"))?;
            }
            let mut base = canonical(parent)?;
            for name in names.iter().rev() {
                base.push(name);
            }
            base
        } else {
            canonical(&path)?
        };
        if !self
            .roots
            .lock()
            .unwrap()
            .iter()
            .any(|root| resolved.starts_with(root))
        {
            return Err(fail("プロジェクト外のファイルにはアクセスできません。"));
        }
        Ok(resolved)
    }
    fn saved(&self) -> Value {
        fs::read(self.settings.join("recent-project.json"))
            .ok()
            .and_then(|s| serde_json::from_slice(&s).ok())
            .unwrap_or(json!({}))
    }
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Recent {
    root: String,
    title: String,
    last_opened: u64,
}
fn recents(state: &NativeState) -> Vec<Recent> {
    let saved = state.saved();
    if let Some(projects) = saved.get("projects").and_then(Value::as_array) {
        projects
            .iter()
            .filter_map(|p| serde_json::from_value(p.clone()).ok())
            .take(20)
            .collect()
    } else if let Some(root) = saved.get("root").and_then(Value::as_str) {
        vec![Recent {
            root: root.into(),
            title: Path::new(root)
                .file_name()
                .unwrap_or_default()
                .to_string_lossy()
                .into(),
            last_opened: 0,
        }]
    } else {
        vec![]
    }
}
#[tauri::command]
fn recent(state: State<'_, NativeState>) -> Vec<Recent> {
    recents(&state)
}
#[tauri::command]
fn authorize_recent(root: String, state: State<'_, NativeState>) -> Result<()> {
    if !recents(&state).iter().any(|p| p.root == root) {
        return Err(fail("最近のプロジェクト一覧から選択してください。"));
    }
    state.authorize(Path::new(&root))?;
    Ok(())
}
#[tauri::command]
fn remember(root: String, title: String, state: State<'_, NativeState>) -> Result<()> {
    state.path(&root, false)?;
    let mut projects = recents(&state);
    projects.retain(|p| p.root != root);
    projects.insert(
        0,
        Recent {
            root: root.clone(),
            title,
            last_opened: UNIX_EPOCH.elapsed().unwrap().as_millis() as u64,
        },
    );
    projects.truncate(20);
    let content = serde_json::to_vec(&json!({ "root": root, "projects": projects }))
        .map_err(|e| fail(&e.to_string()))?;
    let file = state.settings.join("recent-project.json");
    let temp = file.with_extension("json.tmp");
    fs::write(&temp, content)?;
    fs::rename(temp, file)?;
    Ok(())
}
#[tauri::command]
fn bootstrap(app: tauri::AppHandle, state: State<'_, NativeState>) -> Value {
    let root = if std::env::var("TRANSPLATE_SMOKE").as_deref() == Ok("1") {
        std::env::var("TRANSPLATE_PROJECT")
            .ok()
            .filter(|s| !s.is_empty())
    } else {
        None
    }
    .or_else(|| {
        state
            .saved()
            .get("root")
            .and_then(Value::as_str)
            .map(str::to_owned)
    });
    let root = root.and_then(|s| state.authorize(Path::new(&s)).ok());
    let environment: HashMap<String, String> = ["PATH", "BIBINPUTS", "BSTINPUTS"]
        .iter()
        .filter_map(|key| std::env::var(key).ok().map(|v| (key.to_string(), v)))
        .collect();
    json!({ "root": root, "home": std::env::var("USERPROFILE").unwrap_or_default(), "environment": environment, "version": app.package_info().version.to_string() })
}
#[tauri::command]
async fn choose_folder(state: State<'_, NativeState>) -> Result<Option<String>> {
    let test_folder = state.test_folders.lock().unwrap().pop_front();
    if let Some(folder) = test_folder {
        return Ok(Some(state.authorize(&folder)?));
    }
    let chosen = rfd::AsyncFileDialog::new()
        .set_title("paper.toml があるプロジェクトを開く")
        .pick_folder()
        .await;
    chosen.map(|file| state.authorize(file.path())).transpose()
}

async fn drain(mut stream: impl tokio::io::AsyncRead + Unpin) -> std::io::Result<Vec<u8>> {
    let mut buffer = [0u8; 16384];
    let mut output = Vec::new();
    loop {
        let size = stream.read(&mut buffer).await?;
        if size == 0 {
            break;
        }
        output.extend_from_slice(&buffer[..size]);
        if output.len() > 2_000_000 {
            output.drain(..output.len() - 2_000_000);
        }
    }
    Ok(output)
}
async fn run(
    command: &str,
    args: Vec<String>,
    cwd: &Path,
    env: HashMap<String, String>,
    timeout: u64,
) -> Result<String> {
    let allowed = [
        "git", "xelatex", "lualatex", "pdflatex", "uplatex", "platex", "bibtex", "biber",
        "dvipdfmx",
    ];
    if !allowed.contains(&command) {
        return Err(fail("未対応のコマンドです。"));
    }
    if command == "git"
        && !args.first().is_some_and(|s| {
            [
                "status", "remote", "add", "commit", "pull", "push", "diff", "clone",
            ]
            .contains(&s.as_str())
        })
    {
        return Err(fail("未対応の Git 操作です。"));
    }
    if command.ends_with("latex") && !args.iter().any(|s| s == "-no-shell-escape") {
        return Err(fail("TeX の shell escape は無効にしてください。"));
    }
    let mut process = tokio::process::Command::new(command);
    process
        .args(args)
        .current_dir(cwd)
        .envs(env)
        .env("GIT_TERMINAL_PROMPT", "0")
        .env("GCM_INTERACTIVE", "never")
        .stdin(std::process::Stdio::null())
        .stdout(std::process::Stdio::piped())
        .stderr(std::process::Stdio::piped())
        .kill_on_drop(true);
    #[cfg(windows)]
    process.creation_flags(0x08000000);
    let mut child = process.spawn().map_err(|e| {
        fail(&format!(
            "{command} を実行できません。インストールと PATH を確認してください。\n{e}"
        ))
    })?;
    let stdout = tokio::spawn(drain(child.stdout.take().unwrap()));
    let stderr = tokio::spawn(drain(child.stderr.take().unwrap()));
    let status = tokio::time::timeout(
        std::time::Duration::from_millis(timeout.min(180_000)),
        child.wait(),
    )
    .await;
    let status = match status {
        Ok(value) => value?,
        Err(_) => {
            let _ = child.kill().await;
            stdout.abort();
            stderr.abort();
            return Err(fail(&format!("{command} がタイムアウトしました。")));
        }
    };
    let joined = tokio::time::timeout(std::time::Duration::from_secs(5), async {
        (stdout.await, stderr.await)
    })
    .await
    .map_err(|_| fail("コマンドの出力が終了しませんでした。"))?;
    let mut bytes = joined.0.map_err(|e| fail(&e.to_string()))??;
    bytes.extend(joined.1.map_err(|e| fail(&e.to_string()))??);
    let output = String::from_utf8_lossy(&bytes).into_owned();
    if !status.success() {
        return Err(fail(&format!(
            "{command} が終了コード {:?} を返しました。\n{}",
            status.code(),
            output
                .chars()
                .rev()
                .take(10_000)
                .collect::<Vec<_>>()
                .into_iter()
                .rev()
                .collect::<String>()
        )));
    }
    Ok(output)
}
#[tauri::command]
async fn clone_project(url: String, state: State<'_, NativeState>) -> Result<Option<String>> {
    let rest = url
        .strip_prefix("https://github.com/")
        .or_else(|| url.strip_prefix("git@github.com:"))
        .ok_or_else(|| fail("GitHub の HTTPS または SSH URL を入力してください。"))?;
    let parts: Vec<_> = rest.trim_end_matches('/').split('/').collect();
    if parts.len() != 2
        || parts.iter().any(|s| {
            s.is_empty()
                || !s
                    .chars()
                    .all(|c| c.is_ascii_alphanumeric() || "._-".contains(c))
        })
    {
        return Err(fail("GitHub URL が不正です。"));
    }
    let folder = rfd::AsyncFileDialog::new()
        .set_title("クローン先の親フォルダーを選択")
        .pick_folder()
        .await;
    let Some(folder) = folder else {
        return Ok(None);
    };
    let destination = folder.path().join(parts[1].trim_end_matches(".git"));
    if destination.exists() {
        return Err(fail(
            "同名のフォルダーが存在します。別の保存先を選んでください。",
        ));
    }
    run(
        "git",
        vec!["clone".into(), "--".into(), url, display(&destination)],
        folder.path(),
        HashMap::new(),
        120_000,
    )
    .await?;
    Ok(Some(state.authorize(&destination)?))
}

#[tauri::command]
async fn native_read_binary(
    file: String,
    state: State<'_, NativeState>,
) -> Result<tauri::ipc::Response> {
    let file = state.path(&file, false)?;
    if fs::metadata(&file)?.len() > 150_000_000 {
        return Err(fail("ファイルが 150 MB を超えています。"));
    }
    Ok(tauri::ipc::Response::new(fs::read(file)?))
}
#[tauri::command]
async fn native_request(
    operation: String,
    args: Vec<Value>,
    state: State<'_, NativeState>,
) -> Result<Value> {
    let arg = |i: usize| {
        args.get(i)
            .and_then(Value::as_str)
            .ok_or_else(|| fail("引数が不正です。"))
    };
    let file = state.path(
        arg(if operation == "run" { 2 } else { 0 })?,
        ["write", "mkdir", "rm"].contains(&operation.as_str()),
    )?;
    match operation.as_str() {
        "read" => {
            if fs::metadata(&file)?.len() > 8_000_000 {
                return Err(fail("TeX ファイルが大きすぎます。"));
            }
            Ok(json!(fs::read_to_string(file)?))
        }
        "realpath" => Ok(json!(display(&file))),
        "stat" => {
            let stat = fs::metadata(file)?;
            Ok(
                json!({ "size": stat.len(), "mtimeMs": stat.modified()?.duration_since(UNIX_EPOCH).unwrap_or_default().as_millis() as u64 }),
            )
        }
        "write" => {
            use std::io::Write;
            let exclusive = args
                .get(2)
                .and_then(|v| v.get("flag"))
                .and_then(Value::as_str)
                == Some("wx");
            let mut output = fs::OpenOptions::new()
                .write(true)
                .create(!exclusive)
                .create_new(exclusive)
                .truncate(true)
                .open(file)?;
            output.write_all(arg(1)?.as_bytes())?;
            Ok(Value::Null)
        }
        "rename" => {
            let to = state.path(arg(1)?, true)?;
            fs::rename(file, to)?;
            Ok(Value::Null)
        }
        "mkdir" => {
            fs::create_dir_all(file)?;
            Ok(Value::Null)
        }
        "rm" => {
            if let Err(e) = fs::remove_file(file) {
                if e.kind() != std::io::ErrorKind::NotFound {
                    return Err(e.into());
                }
            }
            Ok(Value::Null)
        }
        "run" => {
            let arguments: Vec<String> =
                serde_json::from_value(args.get(1).cloned().unwrap_or(Value::Null))
                    .map_err(|e| fail(&e.to_string()))?;
            let env: HashMap<String, String> =
                serde_json::from_value(args.get(3).cloned().unwrap_or(json!({})))
                    .map_err(|e| fail(&e.to_string()))?;
            if env.keys().any(|k| {
                ![
                    "PATH",
                    "BIBINPUTS",
                    "BSTINPUTS",
                    "GIT_TERMINAL_PROMPT",
                    "GCM_INTERACTIVE",
                ]
                .contains(&k.as_str())
            }) {
                return Err(fail("環境変数が不正です。"));
            }
            Ok(json!(
                run(
                    arg(0)?,
                    arguments,
                    &file,
                    env,
                    args.get(4).and_then(Value::as_u64).unwrap_or(120_000)
                )
                .await?
            ))
        }
        _ => Err(fail("未対応のファイル操作です。")),
    }
}

fn main() {
    let builder = tauri::Builder::default().invoke_handler(tauri::generate_handler![
        bootstrap,
        recent,
        remember,
        authorize_recent,
        choose_folder,
        clone_project,
        native_request,
        native_read_binary
    ]);
    let builder = builder.setup(|app| {
        let smoke = std::env::var("TRANSPLATE_SMOKE").as_deref() == Ok("1");
        let settings = if smoke {
            PathBuf::from(std::env::var("TRANSPLATE_PROFILE").expect("isolated test profile"))
        } else {
            app.path().app_data_dir()?.join("tauri-evaluation")
        };
        fs::create_dir_all(&settings)?;
        let test_folders = if smoke {
            std::env::var("TRANSPLATE_TEST_FOLDERS")
                .ok()
                .and_then(|v| serde_json::from_str(&v).ok())
                .unwrap_or_default()
        } else {
            std::collections::VecDeque::new()
        };
        app.manage(NativeState {
            roots: Mutex::new(vec![]),
            settings: settings.clone(),
            test_folders: Mutex::new(test_folders),
        });
        tauri::WebviewWindowBuilder::from_config(app, &app.config().app.windows[0])?
            .data_directory(settings.join("WebView2"))
            .visible(!smoke)
            .on_navigation(|url| {
                url.as_str().starts_with("http://tauri.localhost/")
                    || (cfg!(debug_assertions)
                        && url.as_str().starts_with("http://127.0.0.1:5173/"))
            })
            .build()?;
        Ok(())
    });
    builder
        .run(tauri::generate_context!())
        .expect("Transplate could not start");
}
