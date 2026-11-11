#!/usr/bin/env bash
# Anylo on the shared VPS. Touches only anylo-named things: user, folder, DB + roles, service, nginx site.
set -euo pipefail
APP=/var/www/anylo
PORT=8030
DOMAIN=anylo.dofida.in

id anylo >/dev/null 2>&1 || useradd --system --home "$APP" --shell /usr/sbin/nologin anylo
mkdir -p "$APP/backend" "$APP/web"
tar -xzf /tmp/backend.tgz -C "$APP"  # archive holds backend/...
rm -rf "$APP/web/dist" && tar -xzf /tmp/web-dist.tgz -C "$APP/web"
mkdir -p "$APP/backend/media"

cd "$APP/backend"
[ -d .venv ] || python3 -m venv .venv
.venv/bin/pip install -q --upgrade pip
.venv/bin/pip install -q -r requirements.txt

# Database + roles, once. Passwords are generated here and live only in .env on this server.
if [ ! -f .env ]; then
  OWNER_PW=$(openssl rand -hex 24); APP_PW=$(openssl rand -hex 24)
  sudo -u postgres psql -v ON_ERROR_STOP=1 -q <<SQL
CREATE ROLE anylo_owner LOGIN PASSWORD '$OWNER_PW';
CREATE ROLE anylo_app LOGIN PASSWORD '$APP_PW' NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE;
CREATE DATABASE anylo OWNER anylo_owner;
\c anylo
CREATE EXTENSION IF NOT EXISTS pgcrypto;
CREATE EXTENSION IF NOT EXISTS citext;
CREATE EXTENSION IF NOT EXISTS pg_trgm;
GRANT CONNECT ON DATABASE anylo TO anylo_app;
SQL
  cat > .env <<ENV
ENV=production
DATABASE_URL=postgresql+psycopg://anylo_app:$APP_PW@localhost:5432/anylo
DATABASE_URL_OWNER=postgresql+psycopg://anylo_owner:$OWNER_PW@localhost:5432/anylo
JWT_SECRET=$(openssl rand -hex 32)
MEDIA_SIGNING_SECRET=$(openssl rand -hex 32)
PUBLIC_WEB_URL=https://$DOMAIN
PUBLIC_API_URL=https://$DOMAIN/api
CORS_ORIGINS=["https://$DOMAIN"]
MEDIA_ROOT=$APP/backend/media
TRIAL_DAYS=30
ENV
fi
chmod 600 .env
.venv/bin/alembic upgrade head
chown -R anylo:anylo "$APP"

cat > /etc/systemd/system/anylo-api.service <<UNIT
[Unit]
Description=Anylo API (FastAPI/uvicorn)
After=network.target postgresql.service

[Service]
User=anylo
Group=anylo
WorkingDirectory=$APP/backend
ExecStart=$APP/backend/.venv/bin/uvicorn app.main:app --host 127.0.0.1 --port $PORT --workers 2 --proxy-headers
Restart=always
RestartSec=5

[Install]
WantedBy=multi-user.target
UNIT
systemctl daemon-reload
systemctl enable -q anylo-api
systemctl restart anylo-api

# nginx: only write the site the first time; certbot edits it afterwards.
if [ ! -f /etc/nginx/sites-available/anylo ]; then
  cat > /etc/nginx/sites-available/anylo <<'NGINX'
server {
    listen 80;
    server_name anylo.dofida.in;

    root /var/www/anylo/web/dist;
    index index.html;
    client_max_body_size 60m;   # above the API's own upload limits, so it answers with a real error

    location /api/media/ {
        alias /var/www/anylo/backend/media/;
        access_log off;
        expires 30d;
    }

    location /api/ {
        proxy_pass http://127.0.0.1:8030/;
        # The refresh cookie is scoped to /v1/auth by the API; the browser sees it under /api.
        proxy_cookie_path /v1/ /api/v1/;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_read_timeout 120s;
    }

    location /assets/ {
        expires 1y;
        add_header Cache-Control "public, immutable";
    }

    location / {
        try_files $uri $uri/ /index.html;
    }

    gzip on;
    gzip_types text/plain text/css application/javascript application/json image/svg+xml;
    access_log /var/log/nginx/anylo_access.log;
    error_log /var/log/nginx/anylo_error.log;
}
NGINX
  ln -sf /etc/nginx/sites-available/anylo /etc/nginx/sites-enabled/anylo
fi
nginx -t || { rm -f /etc/nginx/sites-enabled/anylo; echo "nginx test failed; anylo site disabled, others untouched"; exit 1; }
systemctl reload nginx
sleep 2
systemctl is-active anylo-api
curl -fsS http://127.0.0.1:$PORT/v1/health; echo
