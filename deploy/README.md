# Deploying to the shared VPS

The VPS runs other projects. `vps.sh` only touches Anylo's own things: the `anylo` system user, `/var/www/anylo`,
the `anylo` database with `anylo_owner` / `anylo_app` roles, `anylo-api.service` on 127.0.0.1:8030, and the
`anylo` nginx site. Secrets are generated on the server into `/var/www/anylo/backend/.env` (never in git).

Redeploy from Git Bash at the repo root:

```bash
git archive --format=tar.gz -o /tmp/backend.tgz HEAD backend
(cd web && MSYS_NO_PATHCONV=1 VITE_API_BASE_URL=/api/v1 npx vite build && tar --force-local -czf /tmp/web-dist.tgz dist)
scp /tmp/backend.tgz /tmp/web-dist.tgz deploy/vps.sh root@187.127.157.119:/tmp/
ssh root@187.127.157.119 'sed -i "s/\r$//" /tmp/vps.sh && bash /tmp/vps.sh'
```

`MSYS_NO_PATHCONV=1` matters: without it Git Bash rewrites `/api/v1` into a Windows path inside the build.

Admin account (asks for the password on the server):

```bash
ssh -t root@187.127.157.119 'cd /var/www/anylo/backend && sudo -u anylo .venv/bin/python -m scripts.create_admin admin@anylo.in'
```
