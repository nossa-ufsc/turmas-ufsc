#!/usr/bin/env bash
# Runner do VPS (cagr.sistemas.ufsc.br, como os outros sites da UFSC, recusa os runners do
# GitHub Actions). Instalação: copiar para /opt/turmas-runner/run.sh; cron diário em
# /etc/cron.d/turmas chamando `run.sh --agenda` (o pipeline decide se hoje é dia de coleta).
# Recomenda-se rodar como um usuário dedicado sem privilégios (ex.: `turmas`) dono de
# /opt/turmas-ufsc, com deploy key em $HOME/.ssh/turmas_deploy (ou TURMAS_DEPLOY_KEY),
# known_hosts preenchido (ou TURMAS_KNOWN_HOSTS) e permissão de leitura em /opt/secrets/turmas.env.
# Fluxo igual ao do calendário: git reset na origin/main, coleta + envio e commit dos
# snapshots data/<semestre>/<campus>.json via deploy key. Com argumentos além de --agenda,
# não commita.
set -uo pipefail
umask 077
export PATH="$HOME/.bun/bin:$PATH"
DEPLOY_KEY="${TURMAS_DEPLOY_KEY:-$HOME/.ssh/turmas_deploy}"
printf -v DEPLOY_KEY_Q '%q' "$DEPLOY_KEY"
KNOWN_HOSTS_OPT=""
if [ -n "${TURMAS_KNOWN_HOSTS:-}" ]; then
  printf -v KNOWN_HOSTS_Q '%q' "$TURMAS_KNOWN_HOSTS"
  KNOWN_HOSTS_OPT=" -o UserKnownHostsFile=${KNOWN_HOSTS_Q}"
fi
export GIT_SSH_COMMAND="ssh -i ${DEPLOY_KEY_Q} -o IdentitiesOnly=yes -o StrictHostKeyChecking=yes${KNOWN_HOSTS_OPT}"
REPO="${TURMAS_REPO:-/opt/turmas-ufsc}"
LOCKFILE="${TURMAS_LOCKFILE:-$HOME/.turmas.lock}"
SECRETS_ENV="${TURMAS_SECRETS_ENV:-/opt/secrets/turmas.env}"

tmp=""
trap 'rm -rf "${tmp:-}"' EXIT

mkdir -p "$(dirname "$LOCKFILE")"
exec 9>"$LOCKFILE"; flock -n 9 || { echo "já rodando"; exit 0; }
cd "$REPO" && git fetch -q origin main && git reset -q --hard origin/main \
  && bun install --frozen-lockfile >/dev/null 2>&1 || { echo "falha ao atualizar o repo"; exit 1; }
echo "=== $(date -u +%FT%TZ) commit $(git rev-parse --short HEAD)"
(
  set -a
  # shellcheck disable=SC1090
  . "$SECRETS_ENV" || { echo "env ilegível"; exit 1; }
  set +a
  exec timeout 3600 bun src/index.ts "$@"
)
status=$?
extra=$(printf '%s\n' "$@" | grep -vx -- '--agenda' || true)
# Só commita snapshot de coleta que foi validada e enviada (exit 0).
if [ "$status" -eq 0 ] && [ -z "$extra" ] && [ -n "$(git status --porcelain data/)" ]; then
  pushed=0
  tmp=$(mktemp -d); cp -R data "$tmp"/
  for i in 1 2 3; do
    git fetch -q origin main && git checkout -q -B main origin/main
    cp -R "$tmp"/data/. data/
    date -u +"%Y-%m-%dT%H:%M:%SZ" > data/last-run.txt
    git add data/
    git diff --cached --quiet && { echo "snapshot sem mudança"; pushed=1; break; }
    git -c user.name="turmas-ufsc-bot" -c user.email="turmas-ufsc-bot@users.noreply.github.com" \
      commit -q -m "chore: atualiza turmas ($(date -u +%F), VPS)"
    git push -q origin main && { echo "snapshot commitado"; pushed=1; break; }
    echo "push falhou (tentativa $i/3)"
  done
  rm -rf "$tmp"
  tmp=""
  [ "$pushed" -eq 1 ] || status=1
fi
echo "=== fim: exit $status"
exit $status
