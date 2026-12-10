use serde_json::{json, Value};
use std::{
    io::{BufRead, BufReader, Write},
    path::Path,
    process::{Child, ChildStdin, Command, Stdio},
    sync::mpsc,
    time::{Duration, Instant},
};

struct Client {
    child: Child,
    input: Option<ChildStdin>,
    messages: mpsc::Receiver<Value>,
    next: u64,
}

impl Client {
    fn open(mode: &str, data: &Path, root: Option<&Path>) -> Self {
        let mut command = Command::new(env!("CARGO_BIN_EXE_koma-mcp"));
        command.args(["--mode", mode, "--data-dir"]).arg(data);
        if let Some(root) = root {
            command.arg("--root").arg(root);
        }
        let mut child = command
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::inherit())
            .spawn()
            .unwrap();
        let input = child.stdin.take();
        let stdout = child.stdout.take().unwrap();
        let (sender, messages) = mpsc::channel();
        std::thread::spawn(move || {
            for line in BufReader::new(stdout).lines() {
                let value: Value = serde_json::from_str(&line.unwrap())
                    .expect("MCP stdout contains protocol frames only");
                if sender.send(value).is_err() {
                    return;
                }
            }
        });
        let mut client = Self {
            child,
            input,
            messages,
            next: 1,
        };
        let info = client.request(
            "initialize",
            json!({"protocolVersion":"2025-11-25","capabilities":{},
            "clientInfo":{"name":"Koma integration test","version":"1"}}),
        );
        assert!(info.get("capabilities").is_some(), "{info}");
        client.send(json!({"jsonrpc":"2.0","method":"notifications/initialized"}));
        client
    }

    fn send(&mut self, message: Value) {
        let input = self.input.as_mut().unwrap();
        writeln!(input, "{message}").unwrap();
        input.flush().unwrap();
    }

    fn request(&mut self, method: &str, params: Value) -> Value {
        let id = self.next;
        self.next += 1;
        self.send(json!({"jsonrpc":"2.0","id":id,"method":method,"params":params}));
        loop {
            let message = self.messages.recv_timeout(Duration::from_secs(20)).unwrap();
            if message["id"] == id {
                assert!(message.get("error").is_none(), "{message}");
                return message["result"].clone();
            }
        }
    }

    fn call(&mut self, name: &str, arguments: Value) -> Value {
        self.request("tools/call", json!({"name":name,"arguments":arguments}))
    }

    fn finish(&mut self) {
        self.input.take();
        let start = Instant::now();
        loop {
            if let Some(status) = self.child.try_wait().unwrap() {
                assert!(status.success(), "{status}");
                return;
            }
            assert!(
                start.elapsed() < Duration::from_secs(10),
                "companion stayed alive after EOF"
            );
            std::thread::sleep(Duration::from_millis(25));
        }
    }
}

impl Drop for Client {
    fn drop(&mut self) {
        if self.child.try_wait().is_ok_and(|state| state.is_none()) {
            let _ = self.child.kill();
            let _ = self.child.wait();
        }
    }
}

#[test]
fn directory_stdio_exposes_only_read_only_tools_and_local_paths() {
    let folder = tempfile::tempdir().unwrap();
    let root = folder.path().join("images");
    std::fs::create_dir(&root).unwrap();
    let image = image::RgbImage::from_pixel(900, 500, image::Rgb([70, 100, 180]));
    image.save(root.join("A.jpg")).unwrap();
    image.save(root.join("B.jpg")).unwrap();

    let mut client = Client::open("directory", &folder.path().join("data"), Some(&root));
    let tools = client.request("tools/list", json!({}));
    let tool_names: Vec<&str> = tools["tools"]
        .as_array()
        .unwrap()
        .iter()
        .map(|t| t["name"].as_str().unwrap())
        .collect();
    assert_eq!(tool_names.len(), 5);
    assert!(!tool_names.contains(&"request_composite"));

    let info = client.call("get_workspace_info", json!({}));
    assert_eq!(info["structuredContent"]["readOnly"], true);
    assert_eq!(info["structuredContent"]["source"]["count"], 2);
    assert!(info["structuredContent"]["source"]["rootPath"]
        .as_str()
        .is_some());

    let search = client.call("search_photos", json!({"sort":"nameAsc","limit":1}));
    let page = &search["structuredContent"];
    assert_eq!(page["photos"][0]["fileName"], "A");
    assert!(page["photos"][0]["preferredEditPath"]
        .as_str()
        .unwrap()
        .ends_with("A.jpg"));
    let id = &page["photos"][0]["assetId"];

    image.save(root.join("AA.jpg")).unwrap();
    let second = client.call(
        "search_photos",
        json!({"cursor":page["nextCursor"],"limit":1}),
    );
    assert_eq!(second["structuredContent"]["photos"][0]["fileName"], "B");

    let details = client.call("get_photo_details", json!({"assetId":id}));
    assert_eq!(details["structuredContent"]["exif"]["width"], 900);
    assert!(details["structuredContent"]["paths"]["jpg"]
        .as_str()
        .unwrap()
        .ends_with("A.jpg"));

    let preview = client.call("get_photo_preview", json!({"assetId":id}));
    assert_eq!(preview["content"][0]["mimeType"], "image/jpeg");
    use base64::Engine;
    let jpeg = base64::engine::general_purpose::STANDARD
        .decode(preview["content"][0]["data"].as_str().unwrap())
        .unwrap();
    assert_eq!(image::load_from_memory(&jpeg).unwrap().width(), 640);

    client.finish();
}

#[cfg(windows)]
#[test]
fn gallery_stdio_reports_missing_desktop() {
    let folder = tempfile::tempdir().unwrap();
    let mut client = Client::open("gallery", folder.path(), None);
    let info = client.call("get_workspace_info", json!({}));
    assert_eq!(info["structuredContent"]["mode"], "gallery");
    assert_eq!(info["structuredContent"]["galleryLinked"], false);
    assert!(info["structuredContent"]["message"]
        .as_str()
        .unwrap()
        .contains("启动 PhotoView"));
    client.finish();
}
