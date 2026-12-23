#!/bin/sh
# Runs the schema + security tests on a LOCAL PostgreSQL (test only). Usage: tests/sql/run.sh <psql connection args>
set -e
DIR=$(dirname "$0")
psql "$@" -q -v ON_ERROR_STOP=1 -f "$DIR/supabase-stub.sql"
psql "$@" -q -v ON_ERROR_STOP=1 -f "$DIR/../../supabase/schema.sql"
psql "$@" -q -v ON_ERROR_STOP=1 -f "$DIR/../../supabase/schema.sql"   # must be safe to run twice
psql "$@" -q -v ON_ERROR_STOP=1 -f "$DIR/rls-test.sql" 2>&1 | sed 's/^psql:[^ ]* NOTICE:  //'
