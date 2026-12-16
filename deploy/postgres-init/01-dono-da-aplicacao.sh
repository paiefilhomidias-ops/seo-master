#!/bin/bash
# Roda UMA vez, na criação do volume do Postgres da homologação (docker-entrypoint-initdb.d).
# Cria o dono do banco da aplicação SEM superusuário, com CREATEROLE — o mesmo perfil de um
# Postgres gerenciado (as migrações criam o papel app_user do RLS; ver migração 0061).
set -euo pipefail
: "${APP_DB_PASSWORD:?defina APP_DB_PASSWORD}"
psql -v ON_ERROR_STOP=1 -v pw="$APP_DB_PASSWORD" --username "$POSTGRES_USER" --dbname postgres <<'SQL'
CREATE ROLE seomaster LOGIN CREATEROLE NOSUPERUSER NOCREATEDB PASSWORD :'pw';
CREATE DATABASE seomaster_homolog OWNER seomaster;
REVOKE CONNECT ON DATABASE seomaster_homolog FROM PUBLIC;
GRANT CONNECT ON DATABASE seomaster_homolog TO seomaster;
SQL
echo "dono da aplicação (seomaster) e banco seomaster_homolog criados"
