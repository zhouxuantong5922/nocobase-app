#!/usr/bin/env bash
set -euo pipefail

# 用法: bash bootstrap-standard-platform.sh [目标项目路径，默认 ../ironman-platform]
SRC_DIR="$(pwd)"
TARGET_DIR="${1:-../ironman-platform}"

if [[ -e "$TARGET_DIR" ]]; then
  echo "❌ 错误：目标目录 '$TARGET_DIR' 已存在，为防止误覆盖已终止。"
  echo "   请指定新路径，例如: bash $0 ../ironman-platform-v2"
  exit 1
fi

echo "🚀 开始从 [$SRC_DIR] 导出资产并创建标准前后端分离项目 [$TARGET_DIR]..."

# 1. 创建目标目录结构
mkdir -p "$TARGET_DIR"/{api/app/{core,db,routers,sync},api/alembic,web/src/{api,components,pages,legacy-pages},deploy,docs/legacy-migrations,.agents/rules}
TARGET_ABS="$(cd "$TARGET_DIR" && pwd)"

# 2. 导出可复用资产（只拷贝，不修改原项目）
echo "📦 [1/5] 正在导出文档、配置与前端复用资产..."

copy_if_exists() {
  local src="$1"
  local dst="$2"
  if [[ -e "$src" ]]; then
    mkdir -p "$(dirname "$dst")"
    cp -a "$src" "$dst"
    echo "   ✓ 已导出: $src -> ${dst#$TARGET_ABS/}"
  fi
}

# 文档与历史迁移脚本（供 Alembic 参考）
copy_if_exists "$SRC_DIR/docs" "$TARGET_ABS/docs"
copy_if_exists "$SRC_DIR/database/main/migrations" "$TARGET_ABS/docs/legacy-migrations"

# 环境变量与通用 Agent 规则
copy_if_exists "$SRC_DIR/.env" "$TARGET_ABS/.env"
copy_if_exists "$SRC_DIR/.env.example" "$TARGET_ABS/.env.example"
copy_if_exists "$SRC_DIR/.agents/rules/token-efficiency.md" "$TARGET_ABS/.agents/rules/token-efficiency.md"
copy_if_exists "$SRC_DIR/.agents/rules/devlogs.md" "$TARGET_ABS/.agents/rules/devlogs.md"

# 前端 UI 基础组件与主题样式
copy_if_exists "$SRC_DIR/client/components/ui" "$TARGET_ABS/web/src/components/ui"
copy_if_exists "$SRC_DIR/client/components/data-table" "$TARGET_ABS/web/src/components/data-table"
copy_if_exists "$SRC_DIR/client/components/flow-diagram.tsx" "$TARGET_ABS/web/src/components/flow-diagram.tsx"
copy_if_exists "$SRC_DIR/client/components/flow-layout.ts" "$TARGET_ABS/web/src/components/flow-layout.ts"
copy_if_exists "$SRC_DIR/client/styles.css" "$TARGET_ABS/web/src/styles.css"
copy_if_exists "$SRC_DIR/client/theme" "$TARGET_ABS/web/src/theme"
copy_if_exists "$SRC_DIR/components.json" "$TARGET_ABS/web/components.json"

# 核心业务页面（先放入 legacy-pages，逐页剥离 @nocobase 依赖后移入 pages）
for page in analytics cockpit gross-margin mrp sync digital-human eng flow assets home; do
  copy_if_exists "$SRC_DIR/client/pages/$page" "$TARGET_ABS/web/src/legacy-pages/$page"
done

# 3. 生成 FastAPI 后端最小启动骨架
echo "🐍 [2/5] 正在生成 api/ (FastAPI 双库 + DB_YS_MIRROR 同步模板)..."

cat <<'EOF' > "$TARGET_ABS/api/pyproject.toml"
[project]
name = "ironman-platform-api"
version = "0.1.0"
description = "Enterprise Unified Platform API (FastAPI + PostgreSQL Dual-DB)"
requires-python = ">=3.12"
dependencies = [
    "fastapi>=0.115.0",
    "uvicorn[standard]>=0.32.0",
    "sqlalchemy[asyncio]>=2.0.36",
    "asyncpg>=0.30.0",
    "pydantic-settings>=2.6.0",
    "httpx>=0.28.0",
    "alembic>=1.14.0",
    "pyjwt>=2.10.0",
]

[tool.ruff]
line-length = 100
target-version = "py312"
EOF

touch "$TARGET_ABS/api/app/__init__.py" \
      "$TARGET_ABS/api/app/core/__init__.py" \
      "$TARGET_ABS/api/app/db/__init__.py" \
      "$TARGET_ABS/api/app/routers/__init__.py" \
      "$TARGET_ABS/api/app/sync/__init__.py"

cat <<'EOF' > "$TARGET_ABS/api/app/core/config.py"
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file="../.env",
        env_file_encoding="utf-8",
        extra="ignore",
    )

    NODE_ENV: str = "development"
    API_PORT: int = 8000

    # 主业务库 (PostgreSQL 16)
    DB_HOST: str = "127.0.0.1"
    DB_PORT: int = 5432
    DB_DATABASE: str = "ironman"
    DB_USERNAME: str = "postgres"
    DB_PASSWORD: str = ""

    # 用友 YonSuite 独立镜像库 (只读查询 / 独立同步写入)
    DB_YS_MIRROR_HOST: str = "127.0.0.1"
    DB_YS_MIRROR_PORT: int = 5432
    DB_YS_MIRROR_DATABASE: str = "ys_mirror"
    DB_YS_MIRROR_USERNAME: str = "postgres"
    DB_YS_MIRROR_PASSWORD: str = ""

    # 同步任务控制参数
    YS_SYNC_ENABLED: bool = False
    YS_SYNC_MODE: str = "mock"  # mock | live
    YS_SYNC_QPS_LIMIT: int = 5
    YS_SYNC_MAX_PAGES: int = 50

    # AI 服务底座
    OLLAMA_BASE_URL: str = "http://127.0.0.1:11434"
    WEKNORA_BASE_URL: str = "http://127.0.0.1:8080"

    # Casdoor OIDC 统一认证
    OIDC_ISSUER: str = ""
    OIDC_CLIENT_ID: str = ""
    AUTH_DEV_BYPASS: bool = True

    @property
    def main_db_url(self) -> str:
        return (
            f"postgresql+asyncpg://{self.DB_USERNAME}:{self.DB_PASSWORD}"
            f"@{self.DB_HOST}:{self.DB_PORT}/{self.DB_DATABASE}"
        )

    @property
    def ys_mirror_db_url(self) -> str:
        return (
            f"postgresql+asyncpg://{self.DB_YS_MIRROR_USERNAME}:{self.DB_YS_MIRROR_PASSWORD}"
            f"@{self.DB_YS_MIRROR_HOST}:{self.DB_YS_MIRROR_PORT}/{self.DB_YS_MIRROR_DATABASE}"
        )


settings = Settings()
EOF

cat <<'EOF' > "$TARGET_ABS/api/app/core/auth.py"
from fastapi import Depends, HTTPException, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from app.core.config import settings

security = HTTPBearer(auto_error=False)


async def get_current_user(
    credentials: HTTPAuthorizationCredentials | None = Depends(security),
) -> dict:
    """统一认证入口：生产环境对接 Casdoor OIDC JWT 验签，开发环境支持开关跳过。"""
    if settings.AUTH_DEV_BYPASS and settings.NODE_ENV != "production":
        return {"sub": "dev-admin", "name": "Dev Admin", "roles": ["admin"]}

    if not credentials:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Missing Bearer Token",
        )

    # TODO: 接入 Casdoor JWKS 公钥验签 (PyJWT + PyJWKClient)
    return {"sub": "authenticated-user", "token_preview": credentials.credentials[:8]}
EOF

cat <<'EOF' > "$TARGET_ABS/api/app/db/database.py"
from collections.abc import AsyncGenerator
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine
from app.core.config import settings

# 1. 主业务库引擎
main_engine = create_async_engine(
    settings.main_db_url,
    pool_size=10,
    max_overflow=20,
    pool_pre_ping=True,
)
MainSessionLocal = async_sessionmaker(main_engine, expire_on_commit=False)

# 2. 用友镜像库引擎（独立连接池，隔离大查询与主业务）
ys_mirror_engine = create_async_engine(
    settings.ys_mirror_db_url,
    pool_size=10,
    max_overflow=10,
    pool_pre_ping=True,
)
YsMirrorSessionLocal = async_sessionmaker(ys_mirror_engine, expire_on_commit=False)


async def get_main_db() -> AsyncGenerator[AsyncSession, None]:
    async with MainSessionLocal() as session:
        yield session


async def get_ys_mirror_db() -> AsyncGenerator[AsyncSession, None]:
    async with YsMirrorSessionLocal() as session:
        yield session
EOF

cat <<'EOF' > "$TARGET_ABS/api/app/sync/ys_sync.py"
import asyncio
import time
from typing import Any
import httpx
from app.core.config import settings


class YsMirrorSyncRunner:
    """用友 YonSuite -> DB_YS_MIRROR 同步模板（带并发限流、分页熔断与 Mock/Live 双模式）"""

    def __init__(self) -> None:
        self.mode = settings.YS_SYNC_MODE
        self.qps_limit = max(1, settings.YS_SYNC_QPS_LIMIT)
        self.max_pages = settings.YS_SYNC_MAX_PAGES
        self._semaphore = asyncio.Semaphore(self.qps_limit)

    async def fetch_page(self, client: httpx.AsyncClient, endpoint: str, page: int) -> dict[str, Any]:
        if self.mode == "mock":
            await asyncio.sleep(0.05)
            return {"page": page, "records": [], "has_more": False, "mode": "mock"}

        async with self._semaphore:
            start = time.monotonic()
            resp = await client.get(endpoint, params={"pageIndex": page, "pageSize": 100})
            resp.raise_for_status()
            elapsed = time.monotonic() - start
            min_interval = 1.0 / self.qps_limit
            if elapsed < min_interval:
                await asyncio.sleep(min_interval - elapsed)
            return resp.json()

    async def run(self, domain: str) -> dict[str, Any]:
        synced_pages = 0
        async with httpx.AsyncClient(timeout=30.0) as client:
            for page in range(1, self.max_pages + 1):
                data = await self.fetch_page(client, f"/mock/{domain}", page)
                synced_pages += 1
                if not data.get("has_more"):
                    break
        return {
            "domain": domain,
            "mode": self.mode,
            "synced_pages": synced_pages,
            "status": "completed",
        }
EOF

cat <<'EOF' > "$TARGET_ABS/api/app/routers/health.py"
from fastapi import APIRouter
from sqlalchemy import text
from app.db.database import main_engine, ys_mirror_engine

router = APIRouter(prefix="/api", tags=["system"])


async def _check_engine(engine) -> str:
    try:
        async with engine.connect() as conn:
            await conn.execute(text("SELECT 1"))
        return "ok"
    except Exception as exc:
        return f"error: {type(exc).__name__}"


@router.get("/health")
async def health_check():
    main_status = await _check_engine(main_engine)
    mirror_status = await _check_engine(ys_mirror_engine)
    return {
        "status": "ok" if main_status == "ok" and mirror_status == "ok" else "degraded",
        "databases": {
            "main": main_status,
            "ys_mirror": mirror_status,
        },
    }
EOF

cat <<'EOF' > "$TARGET_ABS/api/app/routers/sync.py"
from fastapi import APIRouter, Depends
from app.core.auth import get_current_user
from app.core.config import settings
from app.sync.ys_sync import YsMirrorSyncRunner

router = APIRouter(prefix="/api/sync", tags=["ys-sync"])


@router.get("/status")
async def get_sync_status(_user: dict = Depends(get_current_user)):
    return {
        "enabled": settings.YS_SYNC_ENABLED,
        "mode": settings.YS_SYNC_MODE,
        "qps_limit": settings.YS_SYNC_QPS_LIMIT,
        "max_pages": settings.YS_SYNC_MAX_PAGES,
    }


@router.post("/trigger/{domain}")
async def trigger_sync(domain: str, _user: dict = Depends(get_current_user)):
    runner = YsMirrorSyncRunner()
    return await runner.run(domain=domain)
EOF

cat <<'EOF' > "$TARGET_ABS/api/app/main.py"
from contextlib import asynccontextmanager
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from app.db.database import main_engine, ys_mirror_engine
from app.routers import health, sync


@asynccontextmanager
async def lifespan(_app: FastAPI):
    yield
    await main_engine.dispose()
    await ys_mirror_engine.dispose()


app = FastAPI(
    title="Ironman Enterprise Unified Platform API",
    version="0.1.0",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(health.router)
app.include_router(sync.router)
EOF

cat <<'EOF' > "$TARGET_ABS/api/Dockerfile"
FROM python:3.12-slim
WORKDIR /app
RUN pip install --no-cache-dir uv
COPY pyproject.toml ./
RUN uv pip install --system --no-cache -r pyproject.toml
COPY app ./app
EXPOSE 8000
CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000"]
EOF

# 4. 生成干净的 web/ 最小启动骨架
echo "⚛️  [3/5] 正在生成 web/ (React 19 + Vite 6 + Tailwind 4 最小骨架)..."

cat <<'EOF' > "$TARGET_ABS/web/package.json"
{
  "name": "ironman-platform-web",
  "private": true,
  "version": "0.1.0",
  "type": "module",
  "scripts": {
    "dev": "vite",
    "build": "tsc -b && vite build",
    "preview": "vite preview"
  },
  "dependencies": {
    "@tanstack/react-query": "^5.62.0",
    "echarts": "^5.6.0",
    "lucide-react": "^0.468.0",
    "react": "^19.0.0",
    "react-dom": "^19.0.0",
    "react-router": "^7.1.0"
  },
  "devDependencies": {
    "@tailwindcss/vite": "^4.0.0",
    "@types/react": "^19.0.0",
    "@types/react-dom": "^19.0.0",
    "@vitejs/plugin-react": "^4.3.4",
    "tailwindcss": "^4.0.0",
    "typescript": "^5.7.0",
    "vite": "^6.0.0"
  }
}
EOF

cat <<'EOF' > "$TARGET_ABS/web/vite.config.ts"
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    host: "0.0.0.0",
    port: 5173,
    proxy: {
      "/api": {
        target: "http://127.0.0.1:8000",
        changeOrigin: true,
      },
    },
  },
});
EOF

cat <<'EOF' > "$TARGET_ABS/web/index.html"
<!doctype html>
<html lang="zh-CN">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>企业统一数智平台</title>
  </head>
  <body>
    <div id="root"></div>
    <script type="module" src="/src/main.tsx"></script>
  </body>
</html>
EOF

cat <<'EOF' > "$TARGET_ABS/web/src/main.tsx"
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import App from "./App";

const queryClient = new QueryClient();

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <App />
    </QueryClientProvider>
  </StrictMode>
);
EOF

cat <<'EOF' > "$TARGET_ABS/web/src/App.tsx"
import { useQuery } from "@tanstack/react-query";

export default function App() {
  const { data, isLoading } = useQuery({
    queryKey: ["health"],
    queryFn: async () => (await fetch("/api/health")).json(),
  });

  return (
    <main style={{ padding: "2rem", fontFamily: "system-ui, sans-serif" }}>
      <h1>企业统一数智平台（标准前后端分离骨架）</h1>
      <p>后端健康状态：{isLoading ? "检测中..." : JSON.stringify(data)}</p>
      <p>待迁移业务页面已归档至 <code>web/src/legacy-pages/</code>。</p>
    </main>
  );
}
EOF

cat <<'EOF' > "$TARGET_ABS/web/Dockerfile"
FROM node:24-alpine AS builder
WORKDIR /app
RUN corepack enable
COPY package.json ./
RUN pnpm install
COPY . .
RUN pnpm build

FROM nginx:alpine
COPY --from=builder /app/dist /usr/share/nginx/html
EXPOSE 80
EOF

# 5. 生成 Nginx 配置与 docker-compose.yml
echo "🐳 [4/5] 正在生成 deploy/nginx.conf 与 docker-compose.yml..."

cat <<'EOF' > "$TARGET_ABS/deploy/nginx.conf"
server {
    listen 80;
    server_name _;

    location /api/ {
        proxy_pass http://api:8000/api/;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    }

    location / {
        proxy_pass http://web:80;
        proxy_set_header Host $host;
    }
}
EOF

cat <<'EOF' > "$TARGET_ABS/docker-compose.yml"
services:
  api:
    build: ./api
    container_name: ironman-api
    env_file:
      - .env
    extra_hosts:
      - "host.docker.internal:host-gateway"
    restart: unless-stopped

  web:
    build: ./web
    container_name: ironman-web
    restart: unless-stopped

  gateway:
    image: nginx:alpine
    container_name: ironman-gateway
    ports:
      - "8080:80"
    volumes:
      - ./deploy/nginx.conf:/etc/nginx/conf.d/default.conf:ro
    depends_on:
      - api
      - web
    restart: unless-stopped
EOF

# 6. 生成新版 AGENTS.md 与 CLAUDE.md
echo "📝 [5/5] 正在生成新版 AGENTS.md 与 CLAUDE.md..."

cat <<'EOF' > "$TARGET_ABS/AGENTS.md"
# AGENTS.md — 企业统一数智平台开发规范

## 1. 架构红线（强约束）
- 本项目采用**标准前后端分离 Monorepo 架构**：
  - `web/`: React 19 + TypeScript + Vite 6 + Tailwind CSS 4 + shadcn/ui + TanStack Query + ECharts 5 + React Flow。
  - `api/`: Python 3.12 + FastAPI + SQLAlchemy 2.0 (Async) + Pydantic v2 + Alembic。
  - 数据层：PostgreSQL 16 主业务库（`DB_*`）+ 用友 YonSuite 独立镜像库（`DB_YS_MIRROR_*`）。
- **严禁引入任何 `@nocobase/*` 依赖或私有插件 API**。
- `web/src/legacy-pages/` 仅作为原页面迁移参考，迁移完成并验证通过的模块应移入 `web/src/pages/` 并删除旧文件。

## 2. 数据与同步安全规范
- 驾驶舱与统计查询访问 `DB_YS_MIRROR` 时，必须保持**只读隔离**，严禁在查询路由中修改镜像表数据。
- 所有外部 ERP 同步任务必须通过 `YS_SYNC_MODE=mock|live` 开关控制，本地开发默认 `mock`，且必须保留 QPS 限流与分页上限保护。
- 生产环境认证统一收口至 Casdoor OIDC（`api/app/core/auth.py`），禁止私自维护多套账号密码表。

## 3. AI 编程与 Token 效率规范
- 遵循 `.agents/rules/token-efficiency.md` 与 `.agents/rules/devlogs.md`。
- 后端新增接口必须声明完整的 Pydantic Request/Response Schema，确保 `/openapi.json` 可直接作为前后端契约。
- 每次完成核心模块迁移后，必须在 `docs/devlogs/` 记录变更摘要与验证结果。
EOF

echo "@AGENTS.md" > "$TARGET_ABS/CLAUDE.md"

cat <<'EOF' > "$TARGET_ABS/.gitignore"
.env
.env.*
!.env.example
__pycache__/
.venv/
node_modules/
dist/
.pytest_cache/
EOF

# 初始化 Git 仓库
(cd "$TARGET_ABS" && git init -q && git add . && git commit -q -m "chore: bootstrap standard React + FastAPI platform skeleton")

echo ""
echo "✅ 新项目已创建完成：$TARGET_ABS"
echo "👉 下一步启动验证："
echo "   1. cd $TARGET_DIR/api && uv sync && uv run uvicorn app.main:app --reload"
echo "   2. cd $TARGET_DIR/web && pnpm install && pnpm dev"
echo "   3. 浏览器访问 http://localhost:5173 查看双库健康状态，或访问 http://localhost:8000/docs 查看 OpenAPI 文档。"