#!/usr/bin/env sh
set -eu
[ -f .env ] || cp .env.example .env
docker compose up -d --build
echo "Services starting. API docs: http://localhost:8000/docs"
echo "Wait for /health to report database=true and qdrant=true."
