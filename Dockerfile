# 阶段一：构建 React 前端静态产物
FROM node:22-alpine AS frontend-builder
WORKDIR /app/frontend

COPY frontend/package.json frontend/package-lock.json* ./
RUN npm ci || npm install

COPY frontend/ ./
RUN npm run build

# 阶段二：运行 FastAPI 单容器服务（托管静态前端与 API/SSE）
FROM python:3.13-slim AS runtime
WORKDIR /app

# 安装 uv
COPY --from=ghcr.io/astral-sh/uv:latest /uv /uvx /bin/

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    UV_COMPILE_BYTECODE=1 \
    UV_LINK_MODE=copy \
    FRONTEND_DIST_DIR=/app/frontend/dist

COPY pyproject.toml uv.lock* ./
RUN uv sync --no-dev --no-install-project

COPY backend/ ./backend/
COPY --from=frontend-builder /app/frontend/dist ./frontend/dist

EXPOSE 8080

# Cloud Run 强制要求监听 0.0.0.0 与 $PORT 环境变量
CMD ["sh", "-c", "exec uv run --no-dev fastapi run backend/app/main.py --host 0.0.0.0 --port ${PORT:-8080}"]
