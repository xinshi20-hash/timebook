use std::fs;
use std::io::{Read, Write};
use std::net::{SocketAddr, TcpStream, ToSocketAddrs, UdpSocket};
use std::path::PathBuf;
use std::sync::mpsc;
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

const PORT_MIN: u16 = 8770;
const PORT_MAX: u16 = 8780;

use serde_json::{json, Value};
use tauri::{Manager, State};
use tiny_http::{Header, Method, Response, Server};

const INDEX_HTML: &str = include_str!("../../src/index.html");
const APP_CSS: &str = include_str!("../../src/css/app.css");
const UTIL_JS: &str = include_str!("../../src/js/util.js");
const STORE_JS: &str = include_str!("../../src/js/store.js");
const LUNAR_JS: &str = include_str!("../../src/js/lunar.js");
const CALDATA_JS: &str = include_str!("../../src/js/cal-data.js");
const UI_JS: &str = include_str!("../../src/js/ui.js");
const VIEWS_JS: &str = include_str!("../../src/js/views.js");
const RECORD_JS: &str = include_str!("../../src/js/record.js");
const APP_JS: &str = include_str!("../../src/js/app.js");
const VINE_PNG: &[u8] = include_bytes!("../../src/assets/vine.png");
const BG_SUMMER_PNG: &[u8] = include_bytes!("../../src/assets/bg-summer.png");
const BG_AUTUMN_PNG: &[u8] = include_bytes!("../../src/assets/bg-autumn.png");
const BG_WINTER_PNG: &[u8] = include_bytes!("../../src/assets/bg-winter.png");

pub struct SyncState {
    store_path: PathBuf,
    running: Arc<Mutex<bool>>,
    port: Arc<Mutex<u16>>,
    thread: Mutex<Option<thread::JoinHandle<()>>>,
}

fn now_ms() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

fn lan_ip() -> String {
    if let Ok(sock) = UdpSocket::bind("0.0.0.0:0") {
        if sock.connect("8.8.8.8:80").is_ok() {
            if let Ok(addr) = sock.local_addr() {
                let ip = addr.ip().to_string();
                if !ip.starts_with("127.") {
                    return ip;
                }
            }
        }
    }
    "127.0.0.1".to_string()
}

/// 取本机所在 IPv4 /24 网段前缀与本机 IP；非 IPv4 或回环时返回 None。
fn local_prefix() -> Option<(String, String)> {
    let ip = lan_ip();
    let parts: Vec<&str> = ip.split('.').collect();
    if parts.len() != 4 || parts[0] == "127" {
        return None;
    }
    let prefix = format!("{}.{}.{}", parts[0], parts[1], parts[2]);
    Some((prefix, ip))
}

/// 并发扫描本网段内可能运行同步服务的设备，返回可连通的候选地址。
fn discover() -> Vec<Value> {
    let (prefix, local_ip) = match local_prefix() {
        Some(v) => v,
        None => return vec![],
    };
    let ips: Vec<String> = (1u16..=254)
        .map(|n| format!("{}.{}", prefix, n))
        .filter(|s| s != &local_ip)
        .collect();
    let (tx, rx) = mpsc::channel::<(String, u16)>();
    std::thread::scope(|s| {
        let chunk = (ips.len() + 7) / 8;
        for piece in ips.chunks(chunk) {
            let tx = tx.clone();
            let piece: Vec<String> = piece.to_vec();
            s.spawn(move || {
                for ip in piece {
                    let Ok(ipv4) = ip.parse() else {
                        continue;
                    };
                    for port in PORT_MIN..PORT_MAX {
                        let addr = SocketAddr::new(std::net::IpAddr::V4(ipv4), port);
                        if TcpStream::connect_timeout(&addr, Duration::from_millis(200)).is_ok() {
                            let _ = tx.send((ip, port));
                            break;
                        }
                    }
                }
            });
        }
        drop(tx);
        let mut out = Vec::new();
        let overall = Duration::from_secs(5);
        let start = SystemTime::now();
        while let Ok(res) = rx.recv_timeout(Duration::from_millis(200)) {
            let (ip, port) = res;
            out.push(json!({
                "ip": ip,
                "port": port,
                "url": format!("http://{}:{}", ip, port)
            }));
            if start.elapsed().unwrap_or_default() > overall {
                break;
            }
        }
        out
    })
}

/// 从 `http://host:port` 形式的地址解析主机与端口；缺省端口 80。
fn parse_host_port(base: &str) -> Option<(String, u16)> {
    let mut u = base.trim().to_string();
    if let Some(idx) = u.find("://") {
        u = u[idx + 3..].to_string();
    }
    let u = u.trim_end_matches('/').to_string();
    let (host, port) = match u.rsplit_once(':') {
        Some((h, p)) => (h.to_string(), p.parse::<u16>().ok()?),
        None => (u, 80u16),
    };
    if host.is_empty() {
        return None;
    }
    Some((host, port))
}

struct HttpResp {
    status: u16,
    body: String,
}

/// 用裸 TcpStream 发起最小 HTTP 请求，绕开 WebView 网络栈。
/// body 为 Some 时按 POST 发送 JSON；None 时为 GET。
fn http_request(
    method: &str,
    path: &str,
    base: &str,
    pass: &str,
    body: Option<&str>,
) -> Result<HttpResp, String> {
    let (host, port) = parse_host_port(base).ok_or("同步地址无法解析")?;
    let addr: SocketAddr = (host.as_str(), port)
        .to_socket_addrs()
        .map_err(|_| "地址解析失败")?
        .next()
        .ok_or("无可用网络地址")?;

    let mut stream = TcpStream::connect_timeout(&addr, Duration::from_millis(3000))
        .map_err(|_| "连接失败：对方服务未启动或不在同一 WiFi")?;
    // 超时按请求体大小放宽：照片 base64 会让 body 到 MB 级，
    // 固定 3 秒写超时会在传完之前就断掉
    let body_len = body.map(|b| b.len()).unwrap_or(0) as u64;
    let write_ms = (3000 + body_len / 2000).min(30000);
    let read_ms = if body.is_some() { 20000u64 } else { 5000 };
    let _ = stream.set_read_timeout(Some(Duration::from_millis(read_ms)));
    let _ = stream.set_write_timeout(Some(Duration::from_millis(write_ms)));

    let body_bytes = body.unwrap_or("").as_bytes();
    let mut head = format!(
        "{} {} HTTP/1.1\r\nHost: {}:{}\r\nX-Sync-Pass: {}\r\nConnection: close\r\n",
        method, path, addr.ip(), addr.port(), pass
    );
    if body.is_some() {
        head += &format!(
            "Content-Type: application/json; charset=utf-8\r\nContent-Length: {}\r\n",
            body_bytes.len()
        );
    }
    head += "\r\n";
    stream
        .write_all(head.as_bytes())
        .map_err(|_| "发送请求失败")?;
    if body.is_some() {
        stream.write_all(body_bytes).map_err(|_| "发送数据失败")?;
    }

    let mut buf = Vec::new();
    let _ = stream.read_to_end(&mut buf);
    let text = String::from_utf8_lossy(&buf).to_string();
    let (head_part, body_part) = match text.split_once("\r\n\r\n") {
        Some((h, b)) => (h, b),
        None => (text.as_str(), ""),
    };
    let status = head_part
        .split_whitespace()
        .nth(1)
        .and_then(|s| s.parse::<u16>().ok())
        .unwrap_or(0);
    Ok(HttpResp {
        status,
        body: body_part.to_string(),
    })
}

fn hdr(k: &str, v: &str) -> Header {
    Header::from_bytes(k.as_bytes(), v.as_bytes()).expect("valid header")
}

fn load_store(path: &PathBuf) -> Value {
    if let Ok(text) = fs::read_to_string(path) {
        if let Ok(v) = serde_json::from_str::<Value>(&text) {
            if v.get("records").is_some() {
                return v;
            }
        }
    }
    json!({ "records": {} })
}

fn save_store(path: &PathBuf, store: &Value) {
    if let Some(dir) = path.parent() {
        let _ = fs::create_dir_all(dir);
    }
    let _ = fs::write(path, serde_json::to_string(store).unwrap_or_default());
}

fn record_count(store: &Value) -> usize {
    store
        .get("records")
        .and_then(|v| v.as_object())
        .map(|m| m.len())
        .unwrap_or(0)
}

/// 取出比 `since` 新的记录，按 (updatedAt, id) 升序排列。
/// `paged` 为真时按 `limit` 与 1.2MB 体积预算截断，并返回下一页游标；
/// 游标只在 (updatedAt, id) 两个维度上前进，同一毫秒写入的多条记录不会被跳过。
fn page_slice(
    store: &Value,
    since: i64,
    paged: bool,
    cursor_ts: i64,
    cursor_id: &str,
    limit: usize,
) -> (Vec<Value>, Option<(i64, String)>) {
    let mut items: Vec<(i64, String, Value)> = Vec::new();
    if let Some(map) = store.get("records").and_then(|v| v.as_object()) {
        for (id, rec) in map {
            let ts = rec.get("updatedAt").and_then(|v| v.as_i64()).unwrap_or(0);
            if ts <= since {
                continue;
            }
            if paged && (ts < cursor_ts || (ts == cursor_ts && id.as_str() <= cursor_id)) {
                continue;
            }
            items.push((ts, id.clone(), rec.clone()));
        }
    }
    items.sort_by(|a, b| a.0.cmp(&b.0).then_with(|| a.1.cmp(&b.1)));

    if !paged {
        return (items.into_iter().map(|(_, _, r)| r).collect(), None);
    }

    let mut bytes = 0usize;
    let mut idx = 0usize;
    while idx < items.len() {
        let len = serde_json::to_string(&items[idx].2)
            .map(|s| s.len())
            .unwrap_or(0);
        // 至少返回一条，保证游标每页都在前进
        if idx > 0 && (idx >= limit || bytes + len > 1200000) {
            break;
        }
        bytes += len;
        idx += 1;
    }
    let done = idx >= items.len();
    let next = if !done && idx > 0 {
        Some((items[idx - 1].0, items[idx - 1].1.clone()))
    } else {
        None
    };
    (items.drain(..idx).map(|(_, _, r)| r).collect(), next)
}

fn query_param(query: &str, key: &str) -> Option<String> {
    query.split('&').find_map(|kv| {
        let (k, v) = kv.split_once('=')?;
        if k == key {
            Some(v.to_string())
        } else {
            None
        }
    })
}

fn respond_json(req: tiny_http::Request, code: u16, body: &Value) {
    let text = serde_json::to_string(body).unwrap_or_else(|_| "{}".to_string());
    let resp = Response::from_string(text)
        .with_status_code(code)
        .with_header(hdr("Content-Type", "application/json; charset=utf-8"))
        .with_header(hdr("Access-Control-Allow-Origin", "*"))
        .with_header(hdr("Cache-Control", "no-store"));
    let _ = req.respond(resp);
}

fn respond_text(req: tiny_http::Request, code: u16, text: &str) {
    let resp = Response::from_string(text)
        .with_status_code(code)
        .with_header(hdr("Content-Type", "text/plain; charset=utf-8"))
        .with_header(hdr("Access-Control-Allow-Origin", "*"));
    let _ = req.respond(resp);
}

fn auth_header(req: &tiny_http::Request) -> String {
    req.headers()
        .iter()
        .find(|h| h.field.as_str().to_ascii_lowercase() == "x-sync-pass")
        .map(|h| h.value.to_string())
        .unwrap_or_default()
}

/// 校验共享口令。本机尚未设置口令时，首连非空口令自动配对保存；之后必须一致。
fn check_auth(req: &tiny_http::Request, store_path: &PathBuf) -> Result<(), String> {
    let provided = auth_header(req);
    let mut store = load_store(store_path);
    let stored = store
        .get("syncPass")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string();
    if stored.is_empty() {
        if provided.is_empty() {
            return Err("缺少同步口令".to_string());
        }
        store["syncPass"] = json!(provided);
        save_store(store_path, &store);
        Ok(())
    } else if provided == stored {
        Ok(())
    } else {
        Err("口令不正确".to_string())
    }
}

fn handle_request(mut req: tiny_http::Request, store_path: PathBuf) {
    let url = req.url().to_string();
    let (path, query) = match url.split_once('?') {
        Some((p, q)) => (p.to_string(), q.to_string()),
        None => (url.clone(), String::new()),
    };
    let method = req.method().clone();

    let is_api = path == "/api/info" || path == "/api/state" || path == "/api/sync";
    if is_api && check_auth(&req, &store_path).is_err() {
        respond_text(req, 401, "unauthorized: 同步口令不正确");
        return;
    }

    if method == Method::Options {
        let resp = Response::empty(204)
            .with_header(hdr("Access-Control-Allow-Origin", "*"))
            .with_header(hdr("Access-Control-Allow-Methods", "GET,POST,OPTIONS"))
            .with_header(hdr("Access-Control-Allow-Headers", "Content-Type"))
            .with_header(hdr("Access-Control-Max-Age", "86400"));
        let _ = req.respond(resp);
        return;
    }

    match path.as_str() {
        "/api/info" => {
            let store = load_store(&store_path);
            respond_json(
                req,
                200,
                &json!({
                    "ok": true,
                    "app": "timebook",
                    "version": "1.2.11",
                    "serverTime": now_ms(),
                    "records": record_count(&store),
                    "device": store.get("device").and_then(|v| v.as_str()).unwrap_or("")
                }),
            );
        }
        "/api/state" => {
            let since = query_param(&query, "since")
                .and_then(|s| s.parse::<i64>().ok())
                .unwrap_or(0);
            let store = load_store(&store_path);
            let mut out: Vec<Value> = Vec::new();
            if let Some(map) = store.get("records").and_then(|v| v.as_object()) {
                for (_id, rec) in map {
                    let ts = rec.get("updatedAt").and_then(|v| v.as_i64()).unwrap_or(0);
                    if ts > since {
                        out.push(rec.clone());
                    }
                }
            }
            respond_json(
                req,
                200,
                &json!({ "serverTime": now_ms(), "records": out, "total": record_count(&store) }),
            );
        }
        "/api/sync" => {
            if method != Method::Post {
                respond_text(req, 405, "method not allowed");
                return;
            }
            let mut body = String::new();
            if req.as_reader().read_to_string(&mut body).is_err() {
                respond_text(req, 400, "bad body");
                return;
            }
            let payload: Value = match serde_json::from_str(&body) {
                Ok(v) => v,
                Err(_) => {
                    respond_text(req, 400, "invalid json");
                    return;
                }
            };
            let since = payload.get("since").and_then(|v| v.as_i64()).unwrap_or(0);
            // 分批上传时前面几批只推不拉，避免每批都回传一遍增量
            let pull = payload.get("pull").and_then(|v| v.as_bool()).unwrap_or(true);
            // paged 只有新客户端才会带；老客户端不带时行为保持全量返回
            let paged = payload.get("paged").and_then(|v| v.as_bool()).unwrap_or(false);
            let cursor_ts = payload.get("cursorTs").and_then(|v| v.as_i64()).unwrap_or(0);
            let cursor_id = payload
                .get("cursorId")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .to_string();
            let limit = payload
                .get("limit")
                .and_then(|v| v.as_i64())
                .unwrap_or(40)
                .clamp(1, 200) as usize;
            let incoming = payload
                .get("records")
                .and_then(|v| v.as_array())
                .cloned()
                .unwrap_or_default();

            let mut store = load_store(&store_path);
            if let Some(dev) = payload.get("device").and_then(|v| v.as_str()) {
                if !dev.is_empty() {
                    store["device"] = json!(dev);
                }
            }
            let mut applied = 0usize;
            // 没有上行记录时不必重写整个存档（照片多时这一步很贵）
            if !incoming.is_empty() {
                {
                    let map = store
                        .as_object_mut()
                        .map(|o| {
                            o.entry("records")
                                .or_insert_with(|| json!({}))
                                .as_object_mut()
                                .unwrap()
                        });
                    if let Some(map) = map {
                        for rec in incoming.iter() {
                            let id = match rec.get("id").and_then(|v| v.as_str()) {
                                Some(v) if !v.is_empty() => v.to_string(),
                                _ => continue,
                            };
                            let inc_ts = rec.get("updatedAt").and_then(|v| v.as_i64()).unwrap_or(0);
                            let keep_existing = map
                                .get(&id)
                                .and_then(|v| v.get("updatedAt"))
                                .and_then(|v| v.as_i64())
                                .map(|ts| ts >= inc_ts)
                                .unwrap_or(false);
                            if !keep_existing {
                                map.insert(id, rec.clone());
                                applied += 1;
                            }
                        }
                    }
                }
                save_store(&store_path, &store);
            }

            let (out, next) = if pull {
                page_slice(&store, since, paged, cursor_ts, &cursor_id, limit)
            } else {
                (Vec::new(), None)
            };
            let next_json = match next {
                Some((ts, id)) => json!({ "ts": ts, "id": id }),
                None => Value::Null,
            };
            respond_json(
                req,
                200,
                &json!({
                    "serverTime": now_ms(),
                    "records": out,
                    "applied": applied,
                    "total": record_count(&store),
                    "nextCursor": next_json
                }),
            );
        }
        _ => {
            let (body, ctype): (&str, &str) = match path.as_str() {
                "/" | "/index.html" => (INDEX_HTML, "text/html; charset=utf-8"),
                "/css/app.css" => (APP_CSS, "text/css; charset=utf-8"),
                "/js/util.js" => (UTIL_JS, "application/javascript; charset=utf-8"),
                "/js/store.js" => (STORE_JS, "application/javascript; charset=utf-8"),
                "/js/lunar.js" => (LUNAR_JS, "application/javascript; charset=utf-8"),
                "/js/cal-data.js" => (CALDATA_JS, "application/javascript; charset=utf-8"),
                "/js/ui.js" => (UI_JS, "application/javascript; charset=utf-8"),
                "/js/views.js" => (VIEWS_JS, "application/javascript; charset=utf-8"),
                "/js/record.js" => (RECORD_JS, "application/javascript; charset=utf-8"),
                "/js/app.js" => (APP_JS, "application/javascript; charset=utf-8"),
                "/assets/vine.png" => {
                    let resp = Response::from_data(VINE_PNG.to_vec())
                        .with_header(hdr("Content-Type", "image/png"))
                        .with_header(hdr("Cache-Control", "no-cache"))
                        .with_header(hdr("Access-Control-Allow-Origin", "*"));
                    let _ = req.respond(resp);
                    return;
                }
                "/assets/bg-summer.png" => {
                    let resp = Response::from_data(BG_SUMMER_PNG.to_vec())
                        .with_header(hdr("Content-Type", "image/png"))
                        .with_header(hdr("Cache-Control", "no-cache"))
                        .with_header(hdr("Access-Control-Allow-Origin", "*"));
                    let _ = req.respond(resp);
                    return;
                }
                "/assets/bg-autumn.png" => {
                    let resp = Response::from_data(BG_AUTUMN_PNG.to_vec())
                        .with_header(hdr("Content-Type", "image/png"))
                        .with_header(hdr("Cache-Control", "no-cache"))
                        .with_header(hdr("Access-Control-Allow-Origin", "*"));
                    let _ = req.respond(resp);
                    return;
                }
                "/assets/bg-winter.png" => {
                    let resp = Response::from_data(BG_WINTER_PNG.to_vec())
                        .with_header(hdr("Content-Type", "image/png"))
                        .with_header(hdr("Cache-Control", "no-cache"))
                        .with_header(hdr("Access-Control-Allow-Origin", "*"));
                    let _ = req.respond(resp);
                    return;
                }
                _ => ("", ""),
            };
            if body.is_empty() {
                respond_text(req, 404, "not found");
                return;
            }
            let resp = Response::from_string(body)
                .with_header(hdr("Content-Type", ctype))
                .with_header(hdr("Cache-Control", "no-cache"))
                .with_header(hdr("Access-Control-Allow-Origin", "*"));
            let _ = req.respond(resp);
        }
    }
}

impl SyncState {
    fn status(&self) -> Value {
        let running = *self.running.lock().unwrap();
        let port = *self.port.lock().unwrap();
        let ip = lan_ip();
        let url = if running {
            format!("http://{}:{}", ip, port)
        } else {
            String::new()
        };
        let store = load_store(&self.store_path);
        let pass_set = store
            .get("syncPass")
            .and_then(|v| v.as_str())
            .map(|s| !s.is_empty())
            .unwrap_or(false);
        json!({
            "ok": true,
            "running": running,
            "port": port,
            "ip": ip,
            "url": url,
            "localUrl": if running { format!("http://127.0.0.1:{}", port) } else { String::new() },
            "records": record_count(&store),
            "passSet": pass_set,
            "dataPath": self.store_path.to_string_lossy(),
        })
    }

    fn start(&self) -> Value {
        if self.thread.lock().unwrap().is_some() {
            return self.status();
        }
        let mut server: Option<Server> = None;
        let mut chosen: u16 = 0;
        for p in 8770u16..8780u16 {
            if let Ok(s) = Server::http(format!("0.0.0.0:{}", p)) {
                chosen = p;
                server = Some(s);
                break;
            }
        }
        let server = match server {
            Some(s) => s,
            None => return json!({ "ok": false, "error": "端口 8770-8779 均被占用" }),
        };
        *self.running.lock().unwrap() = true;
        *self.port.lock().unwrap() = chosen;

        let running = self.running.clone();
        let path = self.store_path.clone();
        let handle = thread::spawn(move || {
            loop {
                if !*running.lock().unwrap() {
                    break;
                }
                match server.recv_timeout(Duration::from_millis(600)) {
                    Ok(Some(req)) => handle_request(req, path.clone()),
                    Ok(None) => {}
                    Err(_) => break,
                }
            }
            if let Ok(mut flag) = running.lock() {
                *flag = false;
            }
        });
        let mut slot = self.thread.lock().unwrap();
        if let Some(old) = slot.replace(handle) {
            let _ = old.join();
        }
        drop(slot);
        self.status()
    }

    fn stop(&self) -> Value {
        *self.running.lock().unwrap() = false;
        let handle = self.thread.lock().unwrap().take();
        if let Some(h) = handle {
            let _ = h.join();
        }
        self.status()
    }
}

#[tauri::command]
fn sync_status(state: State<'_, SyncState>) -> Value {
    state.status()
}

#[tauri::command]
fn sync_start(state: State<'_, SyncState>) -> Value {
    state.start()
}

#[tauri::command]
fn sync_stop(state: State<'_, SyncState>) -> Value {
    state.stop()
}

#[tauri::command]
fn sync_set_pass(state: State<'_, SyncState>, pass: String) -> Value {
    let mut store = load_store(&state.store_path);
    store["syncPass"] = json!(pass.trim());
    save_store(&state.store_path, &store);
    state.status()
}

#[tauri::command]
fn sync_discover() -> Vec<Value> {
    discover()
}

/// 由 Rust 直连探测对方 `/api/info`，结果不依赖 WebView 网络策略。
#[tauri::command]
fn sync_probe(url: String, pass: String) -> Value {
    match http_request("GET", "/api/info", &url, &pass, None) {
        Ok(resp) => {
            if resp.status == 401 {
                return json!({ "ok": false, "auth": true, "status": 401, "records": 0, "device": "", "error": "口令不正确" });
            }
            if resp.status == 0 {
                return json!({ "ok": false, "auth": false, "status": 0, "records": 0, "device": "", "error": "对方无 HTTP 响应" });
            }
            let info: Value = serde_json::from_str(&resp.body).unwrap_or(json!({}));
            json!({
                "ok": resp.status >= 200 && resp.status < 300,
                "auth": false,
                "status": resp.status,
                "records": info.get("records").and_then(|v| v.as_i64()).unwrap_or(0),
                "device": info.get("device").and_then(|v| v.as_str()).unwrap_or(""),
                "error": ""
            })
        }
        Err(e) => json!({ "ok": false, "auth": false, "status": 0, "records": 0, "device": "", "error": e }),
    }
}

/// 由 Rust 直连把本地记录推送到对方 `/api/sync`。
/// pull 为 true 时才要求对方回传增量记录（分批上传时前面几批用 false）。
/// paged/cursor 用于把首次同步的大批量下行切成多页。
#[tauri::command]
fn sync_push(
    url: String,
    pass: String,
    device: String,
    since: i64,
    pull: Option<bool>,
    paged: Option<bool>,
    cursor_ts: Option<i64>,
    cursor_id: Option<String>,
    records: Vec<Value>,
) -> Value {
    let want = pull.unwrap_or(true);
    let payload = json!({
        "since": since,
        "pull": want,
        "paged": paged.unwrap_or(false),
        "cursorTs": cursor_ts.unwrap_or(0),
        "cursorId": cursor_id.unwrap_or_default(),
        "device": device,
        "records": records
    });
    let body = serde_json::to_string(&payload).unwrap_or_default();
    match http_request("POST", "/api/sync", &url, &pass, Some(&body)) {
        Ok(resp) => {
            if resp.status == 401 {
                return json!({ "ok": false, "auth": true, "error": "口令不正确" });
            }
            let info: Value = serde_json::from_str(&resp.body).unwrap_or(json!({}));
            json!({
                "ok": resp.status >= 200 && resp.status < 300,
                "auth": false,
                "serverTime": info.get("serverTime").cloned().unwrap_or(json!(0)),
                "records": info.get("records").cloned().unwrap_or(json!([])),
                "applied": info.get("applied").cloned().unwrap_or(json!(0)),
                "total": info.get("total").cloned().unwrap_or(json!(0)),
                "nextCursor": info.get("nextCursor").cloned().unwrap_or(Value::Null),
                "error": ""
            })
        }
        Err(e) => json!({ "ok": false, "auth": false, "error": e }),
    }
}

/// 把本机前端的全量记录写入本机后端副本（按 updatedAt 较新覆盖）。
/// 解决“前端新增只进 localStorage、后端副本仍旧，对端拉不到本机最新数据”的问题。
#[tauri::command]
fn sync_upload(state: State<'_, SyncState>, records: Vec<Value>, device: String) -> Value {
    let mut store = load_store(&state.store_path);
    if !device.is_empty() {
        store["device"] = json!(device);
    }
    let mut applied = 0usize;
    let total = {
        let records_map = store
            .as_object_mut()
            .map(|o| {
                o.entry("records")
                    .or_insert_with(|| json!({}))
                    .as_object_mut()
                    .unwrap()
            });
        if let Some(records_map) = records_map {
            for rec in records.iter() {
                let id = match rec.get("id").and_then(|v| v.as_str()) {
                    Some(v) if !v.is_empty() => v.to_string(),
                    _ => continue,
                };
                let inc_ts = rec.get("updatedAt").and_then(|v| v.as_i64()).unwrap_or(0);
                let keep_existing = records_map
                    .get(&id)
                    .and_then(|v| v.get("updatedAt"))
                    .and_then(|v| v.as_i64())
                    .map(|ts| ts >= inc_ts)
                    .unwrap_or(false);
                if !keep_existing {
                    records_map.insert(id, rec.clone());
                    applied += 1;
                }
            }
            records_map.len()
        } else {
            0
        }
    };
    save_store(&state.store_path, &store);
    json!({ "ok": true, "applied": applied, "total": total })
}

/* ---------- 本机备份（桌面版） ---------- */
/* 文件放 app_data_dir/backup，和安卓那边同一个思路：目录归应用自己，
   不要任何授权，卸载数据时跟着走，用户还能在资源管理器里直接看到。
   文件名用毫秒时间戳，界面上的时间由前端按 mtime 格式化。 */

fn backup_dir_of(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    let dir = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("拿不到数据目录：{}", e))?
        .join("backup");
    fs::create_dir_all(&dir).map_err(|e| format!("建不了备份目录：{}", e))?;
    Ok(dir)
}

fn check_name(name: &str) -> Result<&str, String> {
    if name.is_empty() || name.contains('/') || name.contains('\\') || name.contains("..") {
        return Err("文件名不合法".into());
    }
    Ok(name)
}

fn millis_of(t: SystemTime) -> i64 {
    t.duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

/// 列出备份目录里的 json：一行一条「文件名|字节|毫秒」，按时间新到旧。
#[tauri::command]
fn backup_list(app: tauri::AppHandle) -> Result<String, String> {
    let dir = backup_dir_of(&app)?;
    let mut rows: Vec<(i64, String, u64)> = Vec::new();
    if let Ok(rd) = fs::read_dir(&dir) {
        for item in rd.flatten() {
            let p = item.path();
            if !p.is_file() || p.extension().and_then(|e| e.to_str()) != Some("json") {
                continue;
            }
            let name = match p.file_name().and_then(|n| n.to_str()) {
                Some(n) => n.to_string(),
                None => continue,
            };
            let meta = match item.metadata() {
                Ok(m) => m,
                Err(_) => continue,
            };
            let at = meta.modified().map(millis_of).unwrap_or(0);
            rows.push((at, name, meta.len()));
        }
    }
    rows.sort_by(|a, b| b.0.cmp(&a.0));
    Ok(rows
        .iter()
        .map(|(at, name, len)| format!("{}|{}|{}", name, len, at))
        .collect::<Vec<_>>()
        .join("\n"))
}

#[tauri::command]
fn backup_save(app: tauri::AppHandle, text: String) -> Result<String, String> {
    let dir = backup_dir_of(&app)?;
    let path = dir.join(format!("timebook-{}.json", millis_of(SystemTime::now())));
    fs::write(&path, text.as_bytes()).map_err(|e| format!("写入失败：{}", e))?;
    Ok(path.to_string_lossy().to_string())
}

#[tauri::command]
fn backup_read(app: tauri::AppHandle, name: String) -> Result<String, String> {
    let n = check_name(&name)?;
    let path = backup_dir_of(&app)?.join(n);
    fs::read_to_string(&path).map_err(|e| format!("读不出来：{}", e))
}

/// 只留最近 keep 份，返回删掉几个。
#[tauri::command]
fn backup_prune(app: tauri::AppHandle, keep: usize) -> Result<usize, String> {
    let dir = backup_dir_of(&app)?;
    let mut rows: Vec<(i64, PathBuf)> = Vec::new();
    if let Ok(rd) = fs::read_dir(&dir) {
        for item in rd.flatten() {
            let p = item.path();
            if !p.is_file() || p.extension().and_then(|e| e.to_str()) != Some("json") {
                continue;
            }
            let at = item
                .metadata()
                .ok()
                .and_then(|m| m.modified().ok())
                .map(millis_of)
                .unwrap_or(0);
            rows.push((at, p));
        }
    }
    rows.sort_by(|a, b| b.0.cmp(&a.0));
    let mut removed = 0usize;
    for (_, p) in rows.into_iter().skip(keep.max(1)) {
        if fs::remove_file(&p).is_ok() {
            removed += 1;
        }
    }
    Ok(removed)
}

/// 在资源管理器里打开备份目录，方便手动拷走。
#[tauri::command]
fn backup_open(app: tauri::AppHandle) -> Result<String, String> {
    let dir = backup_dir_of(&app)?;
    #[cfg(target_os = "windows")]
    {
        std::process::Command::new("explorer")
            .arg(dir.to_string_lossy().to_string())
            .spawn()
            .map_err(|e| format!("打不开目录：{}", e))?;
    }
    #[cfg(target_os = "macos")]
    {
        std::process::Command::new("open")
            .arg(&dir)
            .spawn()
            .map_err(|e| format!("打不开目录：{}", e))?;
    }
    #[cfg(all(unix, not(target_os = "macos")))]
    {
        std::process::Command::new("xdg-open")
            .arg(&dir)
            .spawn()
            .map_err(|e| format!("打不开目录：{}", e))?;
    }
    Ok(dir.to_string_lossy().to_string())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .setup(|app| {
            let dir = app
                .path()
                .app_data_dir()
                .unwrap_or_else(|_| PathBuf::from("."));
            let _ = fs::create_dir_all(&dir);
            let state = SyncState {
                store_path: dir.join("sync-store.json"),
                running: Arc::new(Mutex::new(false)),
                port: Arc::new(Mutex::new(0)),
                thread: Mutex::new(None),
            };
            app.manage(state);
            let handle = app.handle().clone();
            let st = handle.state::<SyncState>();
            let _ = st.start();
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![sync_status, sync_start, sync_stop, sync_set_pass, sync_discover, sync_probe, sync_push, sync_upload, backup_list, backup_save, backup_read, backup_prune, backup_open])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}

#[cfg(test)]
mod page_tests {
    use super::*;

    fn store_of(pairs: &[(&str, i64)]) -> Value {
        let mut map = serde_json::Map::new();
        for (id, ts) in pairs {
            map.insert(
                id.to_string(),
                json!({ "id": id, "kind": "task", "updatedAt": ts, "title": "x" }),
            );
        }
        json!({ "records": Value::Object(map) })
    }

    #[test]
    fn walks_every_record_exactly_once() {
        let store = store_of(&[("a", 1), ("b", 2), ("c", 3), ("d", 5), ("e", 8)]);
        let mut seen: Vec<String> = Vec::new();
        let (mut cts, mut cid) = (0i64, String::new());
        let mut pages = 0;
        loop {
            let (out, next) = page_slice(&store, 0, true, cts, &cid, 2);
            pages += 1;
            for r in out {
                seen.push(r["id"].as_str().unwrap().to_string());
            }
            match next {
                Some((ts, id)) => {
                    cts = ts;
                    cid = id;
                }
                None => break,
            }
            assert!(pages < 50, "翻页没有收敛");
        }
        assert_eq!(seen, vec!["a", "b", "c", "d", "e"]);
        assert_eq!(pages, 3);
    }

    #[test]
    fn same_timestamp_does_not_skip() {
        let store = store_of(&[("r01", 10), ("r02", 10), ("r03", 10), ("r04", 11)]);
        let (page1, next1) = page_slice(&store, 0, true, 0, "", 2);
        assert_eq!(page1.len(), 2);
        assert_eq!(page1[1]["id"].as_str().unwrap(), "r02");
        let (ts, id) = next1.unwrap();
        assert_eq!((ts, id.as_str()), (10, "r02"));
        let (page2, _) = page_slice(&store, 0, true, ts, &id, 2);
        let ids: Vec<&str> = page2.iter().map(|r| r["id"].as_str().unwrap()).collect();
        assert_eq!(ids, vec!["r03", "r04"]);
    }

    #[test]
    fn since_filters_old_records() {
        let store = store_of(&[("a", 5), ("b", 9), ("c", 12)]);
        let (out, next) = page_slice(&store, 9, true, 0, "", 10);
        assert_eq!(out.len(), 1);
        assert_eq!(out[0]["id"].as_str().unwrap(), "c");
        assert!(next.is_none());
    }

    #[test]
    fn full_mode_ignores_limit() {
        let store = store_of(&[("a", 1), ("b", 2), ("c", 3)]);
        let (out, next) = page_slice(&store, 0, false, 0, "", 1);
        assert_eq!(out.len(), 3);
        assert!(next.is_none());
    }

    #[test]
    fn huge_record_still_pages_one_by_one() {
        let mut map = serde_json::Map::new();
        let big = "z".repeat(1_300_000);
        map.insert("big".to_string(), json!({ "id": "big", "updatedAt": 1, "body": big }));
        map.insert("small".to_string(), json!({ "id": "small", "updatedAt": 2, "body": "s" }));
        let store = json!({ "records": Value::Object(map) });
        // 单条就超过 1.2MB 预算，也必须单独成页并给出游标，不能死循环
        let (p1, next1) = page_slice(&store, 0, true, 0, "", 40);
        assert_eq!(p1.len(), 1);
        assert_eq!(p1[0]["id"].as_str().unwrap(), "big");
        let (ts, id) = next1.unwrap();
        let (p2, next2) = page_slice(&store, 0, true, ts, &id, 40);
        assert_eq!(p2.len(), 1);
        assert_eq!(p2[0]["id"].as_str().unwrap(), "small");
        assert!(next2.is_none());
    }
}
