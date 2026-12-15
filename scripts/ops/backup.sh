#!/usr/bin/env bash
# Cópia de segurança do SEO Master: banco Postgres (pg_dump, formato custom) + arquivos/mídias (DATA_DIR).
#
#   DATABASE_URL=postgres://... DATA_DIR=/data BACKUP_DIR=/backups scripts/ops/backup.sh
#
# Gera BACKUP_DIR/<data>/{db.dump,files.tar.gz,SHA256SUMS} e mantém as últimas KEEP (padrão 14) cópias.
# Restaure com scripts/ops/restore.sh. Teste a restauração periodicamente (docs/OPERACAO.md).
# As cópias contêm dados pessoais e tokens criptografados: guarde-as com acesso restrito e criptografia.
set -euo pipefail

: "${DATABASE_URL:?defina DATABASE_URL}"
: "${DATA_DIR:?defina DATA_DIR (pasta de arquivos da API)}"
: "${BACKUP_DIR:?defina BACKUP_DIR}"
KEEP="${KEEP:-14}"

stamp="$(date -u +%Y-%m-%dT%H-%M-%SZ)"
dest="$BACKUP_DIR/$stamp"
mkdir -p "$dest"
umask 077

echo "→ banco: pg_dump"
# As permissões (GRANT ... TO app_user) fazem parte do isolamento por RLS: precisam ir na cópia.
pg_dump --format=custom --no-owner --dbname="$DATABASE_URL" --file="$dest/db.dump"

echo "→ arquivos: $DATA_DIR (sem o banco embarcado, backups antigos e temporários)"
tar --create --gzip --file="$dest/files.tar.gz" --directory="$DATA_DIR" \
  --exclude=./pg --exclude=./backups --exclude=./tmp .

(cd "$dest" && sha256sum db.dump files.tar.gz > SHA256SUMS)
pg_restore --list "$dest/db.dump" > /dev/null # valida que o arquivo do banco é legível
echo "✓ cópia em $dest ($(du -sh "$dest" | cut -f1))"

# Retenção: remove as cópias mais antigas além de KEEP.
ls -1d "$BACKUP_DIR"/*/ 2>/dev/null | sort | head -n "-$KEEP" | while read -r old; do
  echo "→ removendo cópia antiga $old"
  rm -rf -- "$old"
done
