#!/usr/bin/env bash
# Start a Postgres for development.
# Uses docker compose when a Docker daemon is reachable, otherwise a local
# cluster in .data/pg built with the system's Postgres binaries.
set -euo pipefail
cd "$(dirname "$0")/.."
PORT="${PGPORT:-5433}"
if docker info >/dev/null 2>&1; then
  docker compose up -d db
  echo "DATABASE_URL=postgres://behave:behave@localhost:5433/behave"
  exit 0
fi
BIN="$(ls -d /usr/lib/postgresql/*/bin 2>/dev/null | sort -V | tail -1 || true)"
[ -z "$BIN" ] && BIN="$(dirname "$(command -v pg_ctl)")"
DATA=.data/pg
RUN_AS=""
if [ "$(id -u)" = "0" ]; then
  id postgres >/dev/null 2>&1 || useradd -r postgres
  RUN_AS="runuser -u postgres --"
  mkdir -p .data && chown -R postgres .data
fi
if [ ! -f "$DATA/PG_VERSION" ]; then
  $RUN_AS "$BIN/initdb" -D "$DATA" -U behave --auth=trust >/dev/null
fi
if ! $RUN_AS "$BIN/pg_ctl" -D "$DATA" status >/dev/null 2>&1; then
  $RUN_AS "$BIN/pg_ctl" -D "$DATA" -o "-p $PORT -k /tmp" -l "$DATA/server.log" start >/dev/null
fi
psql "postgres://behave@localhost:$PORT/postgres" -tc "select 1 from pg_database where datname='behave'" | grep -q 1 \
  || psql "postgres://behave@localhost:$PORT/postgres" -c "create database behave" >/dev/null
psql "postgres://behave@localhost:$PORT/postgres" -tc "select 1 from pg_database where datname='behave_test'" | grep -q 1 \
  || psql "postgres://behave@localhost:$PORT/postgres" -c "create database behave_test" >/dev/null
echo "DATABASE_URL=postgres://behave@localhost:$PORT/behave"
