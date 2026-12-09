# Backend（Go DDD + PostgreSQL）

- **依赖方向与装配**：保持单向依赖 `interfaces` → `application` → `domain` ← `infrastructure`；全部依赖在 `cmd/server/main.go` 统一装配。
- **领域层纯粹性**：`internal/domain/<context>/` 仅依赖 Go 标准库与 `github.com/google/uuid`；所有业务不变式在聚合根与值对象的构造或行为方法中强制校验。
- **应用层职责**：`internal/application/<context>/` 仅依赖 `internal/domain/`，负责用例编排与 Command / DTO 转换，向外隔离领域内部结构。
- **持久化**：`internal/infrastructure/persistence/postgres/` 使用 `pgx/v5` 参数化 SQL 实现领域仓储接口，查询重建聚合根通过领域层 `Rehydrate*` 工厂完成。
- **HTTP 接口契约**：`internal/interfaces/http/` 使用标准库 `net/http`，带响应体的接口统一封装为 `{"code": int, "msg": string, "data": ...}`（成功 `code=0, msg=""`，失败非零业务码 `10001`–`50002` + 英文 `msg` + `data=null`），领域错误通过 `writeDomainError`（`response.go`）集中映射状态码。
- **数据库迁移**：表结构变更以成对 `*.up.sql` / `*.down.sql` 落在 `backend/migrations/`，并在 SQL `CHECK` 与外键约束中镜像核心领域不变式。
