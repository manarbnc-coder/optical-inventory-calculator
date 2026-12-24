#!/bin/sh
# Applique le schéma tel qu'il est en production (version git donnée, par défaut main), ajoute des données,
# puis applique la migration et vérifie que rien n'a changé. Usage : tests/sql/run-migration.sh <options psql>
set -e
DIR=$(dirname "$0"); ROOT="$DIR/../.."
OLD=${OLD_REV:-main}
psql "$@" -q -v ON_ERROR_STOP=1 -f "$DIR/supabase-stub.sql"
git -C "$ROOT" show "$OLD:supabase/schema.sql" | psql "$@" -q -v ON_ERROR_STOP=1
psql "$@" -q -v ON_ERROR_STOP=1 -f "$DIR/migration-test.sql"
for f in "$ROOT"/supabase/migrations/*.sql; do psql "$@" -q -v ON_ERROR_STOP=1 -f "$f"; psql "$@" -q -v ON_ERROR_STOP=1 -f "$f"; done
psql "$@" -q -v ON_ERROR_STOP=1 -f "$DIR/migration-check.sql" 2>&1 | sed 's/^psql:[^ ]* NOTICE:  //'
