# SpotWay CLI（Rust）

- **模块分层**：`cli.rs`（`clap` 声明与参数校验）→ `commands/`（用例编排与文本/`--json` 输出）→ `domain/`（纯算法：单日排期投影、6 类单站异常、跨时区冲突、预算与住宿分摊）与 `geo.rs`（GCJ-02 → WGS-84 逆转换）→ `api.rs` / `credentials.rs` / `callback_page.rs`。
- **认证与凭据安全**：凭据按 `SPOTWAY_TOKEN` > `SPOTWAY_CONFIG_DIR` > `XDG_CONFIG_HOME` > `~/.config/spotway/credentials.json`（目录 `0700`、原子写入 `0600`）解析；严禁在 stdout/stderr/回执 HTML 回显令牌明文；5xx 服务端异常必须保留本地凭据；`media download` 获取预签名 `Location` 后须用无 `Authorization` 头的独立 `reqwest::Client` 拉取对象。
- **确定性退出码与接口边界**：退出码固定 `0`（成功）、`1`（通用/服务端错误）、`2`（参数错误）、`3`（未认证 / 401）；后端乐观锁 `version` 仅在内存反序列化并在 `PATCH` 时静默提交，对外 flag 与 `--json` 输出均保持隐藏（`#[serde(skip_serializing)]`）。
- **本机回执页**：`callback_page.rs` 内嵌无外链 HTML/CSS/SVG（跟随 `prefers-color-scheme` 浅/深主题），所有动态文本经 `escape_html` 转义，`server_url` 仅放行 `http://` 与 `https://`。
- **领域对齐**：排期投影、6 类异常、跨时区冲突与预算分摊规则须与 `../frontend/src/domain/helpers.ts` 及 `../GLOSSARY.md` 保持单一语义口径；坐标系边界须与 `../backend/internal/infrastructure/place/coord_transform.go` 一致。
