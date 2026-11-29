#!/usr/bin/env bash
set -euo pipefail

# Google Cloud Run 一键部署脚本
# 用法：
#   PROJECT_ID="你的GCP项目ID" ./deploy.sh
# 可选启用服务端 AI 截图识别持仓与防刷口令：
#   PROJECT_ID="你的GCP项目ID" GEMINI_API_KEY="AIza..." IMPORT_PASSCODE="你的口令" ./deploy.sh
# 可选覆盖区域：
#   PROJECT_ID="你的GCP项目ID" REGION="asia-northeast1" ./deploy.sh

PROJECT_ID="${PROJECT_ID:-$(gcloud config get-value project 2>/dev/null || true)}"
REGION="${REGION:-asia-east1}"
SERVICE_NAME="${SERVICE_NAME:-fundpulse}"

if [[ -z "${PROJECT_ID}" || "${PROJECT_ID}" == "(unset)" ]]; then
  echo "错误：请先设置 GCP 项目 ID，例如：PROJECT_ID=my-gcp-project ./deploy.sh"
  exit 1
fi

ENV_ARGS=()
ENV_PAIRS=()
if [[ -n "${GEMINI_API_KEY:-}" ]]; then
  ENV_PAIRS+=("GEMINI_API_KEY=${GEMINI_API_KEY}")
fi
if [[ -n "${IMPORT_PASSCODE:-}" ]]; then
  ENV_PAIRS+=("IMPORT_PASSCODE=${IMPORT_PASSCODE}")
fi
if [[ -n "${INVITE_PASSCODE:-}" ]]; then
  ENV_PAIRS+=("INVITE_PASSCODE=${INVITE_PASSCODE}")
fi
if [[ -n "${AUTH_SECRET_KEY:-}" ]]; then
  ENV_PAIRS+=("AUTH_SECRET_KEY=${AUTH_SECRET_KEY}")
fi
if [[ ${#ENV_PAIRS[@]} -gt 0 ]]; then
  ENV_JOINED="$(IFS=,; echo "${ENV_PAIRS[*]}")"
  ENV_ARGS=(--update-env-vars "${ENV_JOINED}")
fi

echo "==> 目标项目: ${PROJECT_ID}"
echo "==> 部署区域: ${REGION}"
echo "==> 服务名称: ${SERVICE_NAME}"

echo "==> 1/2 检查并启用 Cloud Run 与 Cloud Build API..."
gcloud services enable run.googleapis.com cloudbuild.googleapis.com \
  --project="${PROJECT_ID}" \
  --quiet

echo "==> 2/2 从源码构建镜像并部署到 Cloud Run（已启用成本护栏：min=0, max=2）..."
gcloud run deploy "${SERVICE_NAME}" \
  --source . \
  --project="${PROJECT_ID}" \
  --region="${REGION}" \
  --allow-unauthenticated \
  --min-instances=0 \
  --max-instances=2 \
  --cpu=1 \
  --memory=512Mi \
  --concurrency=80 \
  --timeout=300 \
  "${ENV_ARGS[@]}" \
  --quiet

echo "==> 部署完成！建议在 GCP 控制台「结算 -> 预算和提醒」中设置低金额告警以防超额。"
