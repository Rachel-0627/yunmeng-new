set -euo pipefail
cd /opt/yunmeng-next
SRC=$(grep ^YUNMENG_DATABASE_URL= .env | cut -d= -f2- | sed 's#/yunmeng_next$#/newapi_snapshot#')
sudo docker run --rm --network deploy_backend --env-file .env -e YUNMENG_DEPLOY_MODE=production -e NEWAPI_DATABASE_URL="$SRC" \
  -v /opt/yunmeng-next/migrate-newapi.cjs:/app/ops/run-migrate.cjs:ro --entrypoint node yunmeng-next:$(grep ^YUNMENG_NEXT_TAG= .env | cut -d= -f2) ops/run-migrate.cjs "$@" </dev/null > /tmp/mig.log 2>&1 || { tail -5 /tmp/mig.log; exit 1; }
python3 - <<'PY'
import json
s=open('/tmp/mig.log').read(); j=json.loads(s[s.index('{',s.index('：')):])
print(j['users']); k=j['keys']; k.pop('byGroup'); print(k); print('cards', j.get('cards'))
PY
rm -f /tmp/mig.log
