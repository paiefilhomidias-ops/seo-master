#!/usr/bin/env bash
# Restaura uma cópia feita por scripts/ops/backup.sh num banco VAZIO e numa pasta de dados VAZIA.
#
#   DATABASE_URL=postgres://.../banco_novo DATA_DIR=/data-nova scripts/ops/restore.sh /backups/<data>
#
# Nunca sobrescreve: recusa banco com tabelas ou pasta com conteúdo. Pare a API antes de restaurar.
# Depois, aponte a API para o banco/pasta restaurados e confira /api/ready e o Admin › Recuperação.
set -euo pipefail

src="${1:?informe a pasta da cópia (ex.: /backups/2026-01-01T03-00-00Z)}"
: "${DATABASE_URL:?defina DATABASE_URL (banco vazio de destino)}"
: "${DATA_DIR:?defina DATA_DIR (pasta vazia de destino)}"

(cd "$src" && sha256sum --check --quiet SHA256SUMS)
echo "✓ integridade conferida"

tables="$(psql "$DATABASE_URL" -Atc "select count(*) from information_schema.tables where table_schema='public'")"
if [ "$tables" != "0" ]; then
  echo "✗ o banco de destino já tem $tables tabela(s). Use um banco vazio; nada foi alterado." >&2
  exit 1
fi
mkdir -p "$DATA_DIR"
if [ -n "$(ls -A "$DATA_DIR")" ]; then
  echo "✗ $DATA_DIR não está vazia. Use uma pasta vazia; nada foi alterado." >&2
  exit 1
fi

echo "→ banco"
# O papel das requisições de usuário (RLS) precisa existir no servidor de destino antes das permissões.
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -qc "DO \$\$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_user') THEN CREATE ROLE app_user NOLOGIN; END IF;
  IF NOT pg_has_role(current_user, 'app_user', 'SET') THEN EXECUTE format('GRANT app_user TO %I', current_user); END IF;
END \$\$;"
pg_restore --no-owner --exit-on-error --dbname="$DATABASE_URL" "$src/db.dump"
grants="$(psql "$DATABASE_URL" -Atc "select count(*) from information_schema.role_table_grants where grantee='app_user'")"
if [ "$grants" = "0" ]; then
  echo "✗ o banco foi restaurado sem as permissões do papel app_user; a API recusaria todas as requisições de usuário." >&2
  exit 1
fi
echo "→ arquivos"
tar --extract --gzip --file="$src/files.tar.gz" --directory="$DATA_DIR"
echo "✓ restauração concluída. Inicie a API apontando para este banco e esta pasta."
