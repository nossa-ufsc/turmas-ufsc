#!/usr/bin/env bash
# Runner do VPS (cagr.sistemas.ufsc.br, como os outros sites da UFSC, recusa os runners do
# GitHub Actions). Instalação: copiar para /opt/turmas-runner/run.sh; cron diário em
# /etc/cron.d/turmas chamando `run.sh --agenda` (o pipeline decide se hoje é dia de coleta).
# Fluxo igual ao do calendário: git reset na origin/main, coleta + envio e commit dos
# snapshots data/<semestre>/<campus>.json via deploy key. Com argumentos além de --agenda,
# não commita.
set -uo pipefail
export PATH="$HOME/.bun/bin:$PATH"
export GIT_SSH_COMMAND="ssh -i /root/.ssh/turmas_deploy -o IdentitiesOnly=yes"
REPO=/opt/turmas-ufsc
set -a; . /opt/secrets/turmas.env; set +a
exec 9>/tmp/turmas.lock; flock -n 9 || { echo "já rodando"; exit 0; }
cd "$REPO" && git fetch -q origin main && git reset -q --hard origin/main && bun install --frozen-lockfile >/dev/null 2>&1
echo "=== $(date -u +%FT%TZ) commit $(git rev-parse --short HEAD)"
timeout 3600 bun src/index.ts "$@"
status=$?
extra=$(printf '%s\n' "$@" | grep -vx -- '--agenda' || true)
if [ -z "$extra" ] && [ -n "$(git status --porcelain data/)" ]; then
  tmp=$(mktemp -d); cp -R data "$tmp"/
  for i in 1 2 3; do
    git fetch -q origin main && git checkout -q -B main origin/main
    cp -R "$tmp"/data/. data/
    date -u +"%Y-%m-%dT%H:%M:%SZ" > data/last-run.txt
    git add data/
    git diff --cached --quiet && { echo "snapshot sem mudança"; break; }
    git -c user.name="turmas-ufsc-bot" -c user.email="turmas-ufsc-bot@users.noreply.github.com" \
      commit -q -m "chore: atualiza turmas ($(date -u +%F), VPS)"
    git push -q origin main && { echo "snapshot commitado"; break; }
    echo "push falhou (tentativa $i/3)"
  done
  rm -rf "$tmp"
fi
echo "=== fim: exit $status"
exit $status
