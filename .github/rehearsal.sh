#!/usr/bin/env bash
# The CI rehearsal of the deploy that moves the design board from vet_erp to this app, on the bench of the erp CI.
#
#   rehearsal.sh before     vet_erp at .github/erp-before-ref and this app at OLD_APP (default v0.0.1, no DocType of
#                           the board): the state before the deploy. Rows in every board table, then their counts.
#   rehearsal.sh upgrade    vet_erp at .github/erp-ref and this checkout, `bench migrate`: the same counts, and every
#                           board DocType in the module VET Design Board.
#   rehearsal.sh rollback   vet_erp and this app back to the state before, `bench migrate`: the counts of the upgrade,
#                           and every board DocType back in the module VET Design.
#
# Run from the folder that holds the checkouts app (this repository, with its tags), erp (at erp-ref) and erp-before
# (at erp-before-ref), next to the job's MariaDB and Redis. `before` starts the bench, the others reuse it.
set -euo pipefail

CONTAINER=vet-ci-bench
SITE=test_site
OLD_APP="${OLD_APP:-v0.0.1}"

in_bench() {
  docker exec -e CI=Yes "$CONTAINER" bash -c "set -euo pipefail; $1"
}

# Replace apps/NAME of the bench with the folder DIR, as `bench.sh start` copies vet_erp in.
put() {
  local name=$1 dir=$2
  in_bench "rm -rf apps/$name && mkdir -p apps/$name"
  tar -C "$dir" --exclude=./.git --exclude=./frontend --exclude=./plans --exclude=./docs --exclude=./tools \
    --exclude='__pycache__' -cf - . | docker exec -i "$CONTAINER" tar -xf - -C "apps/$name"
  in_bench "uv pip install --quiet -e apps/$name --python env/bin/python"
}

snapshot() {
  in_bench "bench --site $SITE execute vet_design_board.rehearsal.snapshot --kwargs '{\"path\": \"/tmp/$1.json\"}'"
}

compare() {
  in_bench "bench --site $SITE execute vet_design_board.rehearsal.compare \
    --kwargs '{\"before\": \"/tmp/$1.json\", \"after\": \"/tmp/$2.json\", \"module\": \"$3\"}'"
}

migrate() {
  in_bench "bench --site $SITE migrate"
}

case "${1:-}" in
  before)
    # Both erp refs must run on one bench image (same Frappe and ERPNext pins), as the deploy changes only the apps.
    if [ "$(erp/infra/ci-bench/image.sh ref)" != "$(erp-before/infra/ci-bench/image.sh ref)" ]; then
      echo "::error::erp-ref and erp-before-ref need different bench images; the rehearsal moves only the apps"
      exit 1
    fi
    erp-before/infra/ci-bench/bench.sh start
    # The tests step left test_site's database in the job's MariaDB; `bench.sh install` restores it afresh.
    db="$(docker exec "$CONTAINER" python3 -c \
      'import json; print(json.load(open("sites/test_site/site_config.json"))["db_name"])')"
    docker exec "$CONTAINER" mariadb --protocol=tcp -h 127.0.0.1 -P 3306 -u root -proot \
      -e "DROP DATABASE IF EXISTS \`$db\`"
    erp-before/infra/ci-bench/bench.sh install
    # The old app has no rehearsal.py of its own: the counts come from this checkout.
    rm -rf app-old && mkdir app-old
    git -C app archive "$OLD_APP" | tar -x -C app-old
    cp app/vet_design_board/rehearsal.py app-old/vet_design_board/
    put vet_design_board app-old
    in_bench "grep -qx vet_design_board sites/apps.txt || echo vet_design_board >> sites/apps.txt"
    in_bench "bench --site $SITE install-app vet_design_board"
    in_bench "bench --site $SITE execute vet_design_board.rehearsal.seed"
    snapshot before
    compare before before "VET Design"
    ;;
  upgrade)
    put vet_erp erp
    put vet_design_board app
    migrate
    snapshot upgraded
    compare before upgraded "VET Design Board"
    ;;
  rollback)
    put vet_erp erp-before
    put vet_design_board app-old
    migrate
    snapshot rolled-back
    compare upgraded rolled-back "VET Design"
    ;;
  *)
    echo "usage: rehearsal.sh before|upgrade|rollback" >&2
    exit 64
    ;;
esac
