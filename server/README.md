# 大屏后端服务

Go + Gin + MySQL + MinIO。该目录独立于 Python Agent，默认监听 `:8080`；web 已接入登录、注册、修改密码和退出；Vite 通过 `/api/auth` 代理到本服务。

## 已具备的能力

- 账号密码登录、查询当前用户、退出登录。密码使用 bcrypt；随机 Bearer token 仅在登录响应中返回，数据库只保存 SHA-256 摘要，默认 24 小时过期，退出后立即失效。
- 登录接口按连接 IP 限流（每分钟 10 次，单实例）；不信任客户端伪造的代理头。多实例部署需改用共享限流器，并按实际反向代理配置可信来源。
- 图片上传到 MinIO，MySQL 保存资源 ID、所属用户、原始名称、描述、大小、类型和对象路径。
- PNG/JPEG/GIF/WebP 文件头及尺寸校验，默认 20MB 上限，资源按用户隔离。
- 素材列表和 15 分钟有效的私有图片签名链接；桶不自动公开。
- 健康检查、依赖就绪检查、超时和优雅停机。

## 配置

从 **server 目录**执行命令，启动时自动读取 `.env`，系统环境变量优先。`.env.example` 为无密钥模板；用户提供的连接配置已写入本地 `.env`，权限为 600，并在本目录 `.gitignore` 中排除。

**数据库名称尚未提供，`MYSQL_DATABASE=editScreen` 为暂定值，启动前确认。** 现有账号需要访问该数据库；建表命令不会自动创建数据库，也不会创建 MinIO 桶或覆盖已有数据。需要已存在的 `xuegang` 桶。

- `MYSQL_HOST/PORT/USER/PASSWORD/DATABASE`：数据库连接。
- `MINIO_ENDPOINT`：服务端连接地址，本地开发使用提供的公网 API；部署内网时可改为 `http://10.30.11.126:9000`。
- `MINIO_PUBLIC_ENDPOINT`：浏览器可访问的公网 API 地址，生成签名链接使用该主机；不使用管理控制台 `/minio/ui/login` 地址。
- `MINIO_ACCESS_KEY/SECRET_KEY/BUCKET`：对象存储凭证和桶名。
- `CORS_ORIGINS`：允许的前端来源，逗号分隔，默认 `http://localhost:5173`。
- `SESSION_HOURS`：1–168 小时；`MAX_UPLOAD_MB`：1–100MB。

公网 HTTPS 正常验证证书，不绕过 TLS 校验。反向代理应保留签名中的 Host、路径和查询参数。MySQL 当前使用 TCP；如部署环境要求 TLS，需按数据库证书配置驱动 TLS 后再上线。

## 首次启动

需要 Go 1.24+，以及可访问的 Go 模块代理。依赖锁文件由 `go mod tidy` 生成，请一并提交。

```sh
cd server
go mod tidy
go test ./...
go run ./cmd/server -migrate
```

在本地 `.env` 中设置 `BOOTSTRAP_USERNAME`、`BOOTSTRAP_PASSWORD`，然后执行：

```sh
go run ./cmd/server -create-user
go run ./cmd/server -check
go run ./cmd/server
```

初始用户名由你指定，须为 3–64 位英文字母、数字、下划线或连字符，密码须为 10–72 字节。这里创建的是 **应用账号**，不是 MySQL/MinIO 账号，没有内置默认登录密码。创建后可清空这两个 BOOTSTRAP 配置。也可以直接在 web 的注册页创建账号，公开注册接口带频率限制。

`-migrate` 创建账号、素材、模板和 AI 对话相关表，并为已有用户表幂等补充头像字段。不删除数据；头像字段迁移需要 ALTER 权限，未来更多结构变更需引入版本化迁移。可定期执行 `DELETE FROM auth_sessions WHERE expires_at <= UTC_TIMESTAMP(6)` 清理过期会话，过期判断无需等待清理。

`make deps/test/build/run/check/migrate/create-user` 提供对应快捷命令。

## 接口

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/healthz` | 进程存活 |
| GET | `/readyz` | 检查 MySQL 和 MinIO 桶 |
| POST | `/api/auth/login` | JSON `username`、`password` |
| POST | `/api/auth/register` | 创建账号；重复用户名返回 409 |
| POST | `/api/auth/password` | 需登录，JSON `old_password`、`new_password`，成功后撤销该用户所有会话 |
| GET | `/api/auth/me` | 当前用户，需要 Bearer token |
| POST | `/api/auth/logout` | 删除当前会话，成功返回 204 |
| POST | `/api/assets` | multipart：`file` 图片，`description` 描述 |
| GET | `/api/assets` | 当前用户最近 100 个素材，不含临时链接 |
| GET | `/api/assets/:id/url` | 当前用户素材的临时地址及到期时间 |
| POST | `/api/chat/conversations/ensure` | 需登录，JSON `project_id`、`page_id`、`title`；按用户、项目、页面返回或创建对话及最近消息 |
| GET | `/api/chat/conversations/:id/messages` | 需登录，返回当前用户该对话的最近 1000 条消息 |
| POST | `/api/chat/conversations/:id/messages` | 需登录，按轮次追加用户与助手消息，图片以 base64 data URL 提交 |
| POST | `/api/chat/conversations/:id/clear` | 需登录，JSON 可选 `next_id`；删除当前对话消息与图片，并为同一页面创建新对话 |
| DELETE | `/api/chat/page-conversations?project_id=&page_id=` | 需登录，删除指定页面的对话及图片，返回被删除的 `conversation_id` 供前端清理 Agent 日志 |
| GET | `/api/chat/images/:name` | 读取对话图片，使用数据库登记的随机名称，不依赖登录头 |

登录请求示例（凭证自行填写）：

```sh
curl http://localhost:8080/api/auth/login \
  -H 'Content-Type: application/json' \
  -d '{"username":"your-user","password":"your-password"}'
```

受保护接口带 `Authorization: Bearer <access_token>`。后端错误返回 `{"error":"中文说明"}`；图片列表/上传返回稳定 `id`，需要显示时再查询 URL。画布应保存资源 ID，由资源层刷新链接，不能把 15 分钟签名 URL 当作永久图片地址。

图片描述目前只保存为元数据，未接入 Agent 检索或向量库；现有 `web/public/assets` 也不会自动迁移。后续可让 Agent 搜索素材元数据，并通过资源 ID 应用到画布。

## 验证说明

测试使用 sqlmock 验证登录、错误密码、过期 token、退出、资源归属、伪图片、CORS 及配置校验，不连接生产数据库或 MinIO。当前执行环境无法解析 Go 模块源域名，依赖尚未下载，尚未完成编译、测试运行及远端连通验证；在网络正常的开发机按上述命令完成验证。


## Web 账号流程

前端访问 `/login` 或 `/register`。未登录访问编辑器会转到登录页，成功后进入 `/home`；注册后回到登录页。编辑器顶部展示用户名，提供修改密码和退出。修改密码核对原密码，新密码不能相同，更新密码与撤销全部会话在一个数据库事务中完成；登录创建会话也锁定同一用户行，避免并发使用旧密码绕过会话撤销。

应用账号密码与数据库/MinIO 管理凭证无关，不能拿基础设施密码直接登录。无需修改表结构，已有环境继续使用原三张表即可；未初始化环境先执行 `go run ./cmd/server -migrate`。

生产部署需将 `/api/auth/`、`/api/assets` 与 `/api/chat/` 代理到 Go 服务，并在 `CORS_ORIGINS` 配置实际网站来源。`web/nginx.conf` 已提供示例。Python Agent 目前仍是独立服务，尚未接入 Go 的会话鉴权；不要把前端路由保护当作 Agent API 的权限校验。


## 用户头像

`auth_users.avatar_url VARCHAR(512) NOT NULL DEFAULT ''` 保存稳定的头像地址，例如 `/api/auth/avatars/<随机ID>.png`。执行 `go run ./cmd/server -migrate` 为已有表添加该字段；重复执行会忽略字段已存在错误，不会覆盖用户资料。更新服务前先迁移，数据库账号需有 ALTER 权限。

- `POST /api/auth/avatar`：需 Bearer token，multipart 字段 `file`，最大 5MB，支持 PNG/JPEG/GIF/WebP。真实解码并限制像素数，中心裁剪为 256×256 PNG 后存入 MinIO 的 `avatars/` 前缀；成功后更新当前用户字段，返回 `avatar_url`。
- `GET /api/auth/avatars/:name`：稳定的头像读取地址，只提供数据库中当前引用的随机头像对象，不依赖登录头，不公开桶或其他素材。
- 登录响应和 `/api/auth/me` 包含 `avatar_url`，无头像时为空字符串。

MySQL 保存的是由本服务解析到 MinIO 的持久地址，不是会过期的签名地址。头像上传成功但数据库写入失败时删除新对象；数据库提交结果不明确时保留对象，避免删除可能已生效的头像。成功替换后尝试清理旧头像，清理失败不影响当前头像。静态访问接口已被 `/api/auth/` 的 Vite/Nginx 代理覆盖。

## AI 对话持久化

对话按“用户 + 项目 + 页面”隔离，每个页面一段对话：

- `chat_conversations`：对话归属，`(user_id, project_id, page_id)` 唯一。
- `chat_messages`：轮次、角色、正文、模型、执行状态、步骤、通知和用量，读取时返回最近 1000 条。
- `chat_message_images`：图片元数据，`public_name` 是随机 32 位十六进制名称，对象存放在 MinIO 的 `chat-images/{对话ID}/{消息ID}/` 下。

前端切换页面时调用 `POST /api/chat/conversations/ensure` 加载该页历史；新建页面首次打开时自动创建对话；删除页面时调用 `DELETE /api/chat/page-conversations` 清理。清空对话会删除消息和 MinIO 对象，并为同一页面生成新的对话 ID。

对话图片通过 `/api/chat/images/{随机名称}` 读取，名称不可猜测，桶本身不公开。上传前校验 MIME、base64、文件头和像素数，单张不超过 2MB。

## 业务素材上传与读取

脚本 `scripts/minio.sh` 可从任意目录执行，读取 server/.env 中的配置；上传完成后连接 MySQL 登记共享素材，需先执行数据库迁移。默认仅预览本地 `web/public` 的上传计划。

```sh
cd server
./scripts/minio.sh
./scripts/minio.sh -action upload -execute
./scripts/minio.sh -action list -prefix collections/ -limit 100
```

桶内使用业务路径，不保留 `public/assets/` 前缀：

```text
avatars/{随机ID}.png
users/{用户ID}/{资源ID}.扩展名
collections/agriculture-teal/{分类目录或manifest.json}
collections/mushroom-blue/{分类目录或manifest.json}
collections/common/site/{其他public文件的相对路径}
projects/{项目ID}/{uploads,thumbnails,exports}/文件名
generated/{用户ID}/{任务ID}/文件名
```

两个素材集保留各自的 backgrounds、title-backgrounds、module-backgrounds、borders、decorations、icons、photos 等分类。例如 `web/public/assets/collections/agriculture-teal/backgrounds/example.png` 上传为 `collections/agriculture-teal/backgrounds/example.png`。站点图标放在 `collections/common/site/favicon.svg`，其他非素材集文件同样归入 common/site。

头像和用户上传沿用现有实现；projects/generated 是预留路径，相关功能尚未实现，不创建空目录占位对象。当前扫描包含 70 个有效文件，约 31.89MiB；跳过隐藏文件和空目录，拒绝符号链接及目标路径冲突。

重复运行通过 SHA-256 跳过相同文件。上传前检查全部同名冲突，发现不同内容时停止；确需覆盖时追加 `-overwrite`。图片先于 manifest 上传，原文件内容不改写。中断可重跑，不删除旧 `public/` 对象或任何其他对象，不触碰 avatars/users。上传期间不要修改源文件；这不是跨文件原子发布。

公共读取接口：

```text
GET /api/resources/collections/agriculture-teal/manifest.json
GET /api/resources/collections/mushroom-blue/backgrounds/dashboard-background.png
GET /api/resources/collections/common/site/favicon.svg
```

接口只读取 collections/，拒绝路径穿越和隐藏文件，不公开 users、avatars、projects、generated。返回原内容类型、ETag 和短期缓存，桶保持私有。HTML/JS 等类型作为附件下载。

旧 `/assets/collections/...`、`/api/resources/assets/collections/...` 仍映射到新 collections/ 对象，兼容原 manifest 和已保存背景；旧 favicon/icons 接口也保留。不回退读取旧 public/ 对象，因此切换前需要重新上传。脚本将共享素材登记到 shared_image_assets 表，不导入用户私有 image_assets 表，也未添加 AI 素材搜索工具。

前端构建不复制 public，JS/CSS 输出到 `_app/`，由静态站点提供。先成功上传，再重启 Go 和 Vite；生产使用更新后的 web/nginx.conf。

## 共享素材数据库登记

共享素材记录保存在 `shared_image_assets`，与用户私有的 `image_assets` 分开。记录包含素材集、素材 ID、MinIO 对象路径、名称、分类、描述、尺寸、大小及完整标签等元数据。

首次升级：

```sh
cd server
go run ./cmd/server -migrate
# 已经上传过文件，只需补录信息：
go run ./cmd/server -import-assets
# 新文件则上传并自动登记：
./scripts/minio.sh -action upload -execute
```

导入先核对清单、重复 ID、本地文件与桶对象大小，再在数据库事务中幂等更新；可重复执行，不删除旧记录。文件上传成功但登记失败时会明确报错，可修复数据库后单独重试导入。MinIO 和 MySQL 不支持跨服务原子事务，登记失败不会删除已上传文件。

`GET /api/collections/:slug/images` 查询 MySQL，返回 `assets`，每项 `url` 由 PUBLIC_BASE_URL 和数据库的对象路径生成完整稳定的 HTTP(S) 地址。菜单不再请求 manifest；没有登记时列表为空，数据库失败返回 503，不回退本地清单。实际图片仍由 Go 从 MinIO 读取。manifest 只作为批量导入源，头像机制保持不变。

## 后端图片 URL 与桶名称

共享素材表使用 bucket_name 与 object_key 保存存储位置。素材接口的 url 由 PUBLIC_BASE_URL 和对象路径生成，例如：

```text
http://localhost:8080/api/resources/collections/mushroom-blue/icons/status/alert-badge.png
```

server/.env 配置 `PUBLIC_BASE_URL=http://localhost:8080`（默认值），生产环境改为浏览器可访问的 HTTPS 后端域名，不带路径。前端缩略图、预览和复制直接使用完整 URL；Go 使用凭证读取 MinIO，桶无需开放匿名读取。该共享素材代理接口允许免登录读取 collections/，不公开其他业务前缀。

MINIO_ENDPOINT 用于后端连接存储；MINIO_PUBLIC_ENDPOINT 不再决定共享素材图片地址。更换后端域名只需改 PUBLIC_BASE_URL 并重启，无需修改数据库或重新上传。已有表升级仍可执行 go run ./cmd/server -migrate 补齐桶名称。

## Agent 共享图片检索接口

- `GET /api/collections/search?query=蓝色&category=background&collection_slug=mushroom-blue&limit=8`：按名称、描述、标签等元数据搜索，空关键词可浏览。空格分隔的关键词同时匹配；建议少量关键词。limit 为1–20，默认8。
- `GET /api/collections/:slug/images/:id`：获取共享素材详情，返回 asset；不存在返回404。

两个接口只查询 shared_image_assets 中当前配置桶的共享记录，返回完整后端图片 URL。SQL 使用参数绑定，LIKE 通配符按字面搜索；不接受用户传入对象路径。无结果返回空数组，数据库故障返回503。无需新增表或迁移；Agent 使用 ASSET_SERVICE_BASE_URL 连接此服务。接口与现有共享素材菜单一样免登录，不开放私有用户素材。

## 画布模板

升级先执行 `go run ./cmd/server -migrate`，新增 canvas_templates 表，保存用户归属、名称、描述、标签、画布 JSON、缩略图桶名和对象路径。缩略图规范化为 PNG，存放 `templates/{用户ID}/{模板ID}/thumbnail.png`，最大960×540，原始请求图片最大5MB；JSON最大8MB，最多1000个组件。

接口：

- `GET /api/templates`：Bearer 登录后列出当前账号最近200个模板的基本信息和完整缩略图 URL，不携带大体积 JSON。
- `GET /api/templates/:id`：Bearer 登录后读取本人模板的 canvas_json，其他账号返回404。
- `POST /api/templates`：Bearer 登录，multipart 字段 name、description、tags（JSON字符串数组）、canvas_json（JSON字符串）、thumbnail（图片文件）。成功201。
- `GET /api/template-thumbnails/:name`：仅读取数据库引用的随机模板缩略图，无需登录头，便于 img 显示；不提供模板 JSON 或目录列表。

模板格式 version=1，包含 modules、groups 及参考 viewport。Go 检查 JSON 结构、组件坐标和请求大小，浏览器应用前进一步按当前组件注册表、样式/内容校验器验证并重建安全组件。非法模板不会创建半成品页面。

缩略图上传后在数据库事务中保存元数据；事务创建或写入失败时尝试清理缩略图，提交结果未知时保留对象并提示核对列表。MySQL 与 MinIO 没有跨服务原子事务。PUBLIC_BASE_URL 必须是浏览器可访问的 Go 公开地址；桶无需公开。

当前模板按账号私有管理（缩略图持有地址可读），尚无模板发布、删除、更新和 AI 模板检索工具；当前项目和页面仍在浏览器持久化。生产代理已加入 /api/templates 和 /api/template-thumbnails/。


### Web 组件与模板兼容

模板外层 `version` 仍为 1，`modules`、`groups` 必须为数组（允许空数组）。基础/高级菜单分类以及布局骨架的简化不要求数据库迁移。服务端原样存储模板 JSON，保留成员样式、图片地址、组合数据、分区与父子关系；不要把组合重新序列化为旧专用组件。排行榜内部 `composition.version=2` 与旧版 version=1 都保留，不能与模板外层版本混淆。

跨服务测试样例位于 `internal/backend/testdata/web_templates.json`，由真实 Web 工厂与模板导出校验生成，覆盖八种基础布局、独立进度条、指标卡及排行等组合、新旧排行结构。更新 Web 协议后，从仓库根目录运行 `node server/scripts/export-web-fixtures.mjs` 重新生成，再在 server 中运行 `go test ./...`。测试使用模拟 MySQL/MinIO，不写入实际服务。
