"""Keep disposable Gin/Gno/Postgres alive for frontend review. No external services.

Reuses the existing signed local acceptance driver without changing its assertions.
The grading/composer observations remain fixtures; transactions are real arena-local.
"""
import ast
import json
import os
from pathlib import Path
import signal
import subprocess
import time
import urllib.error

source = Path('scripts/test_e2e.py').read_text()
tree = ast.parse(source)
# Load definitions and local fixture configuration; omit the driver's final Popen block.
tree.body = [node for node in tree.body if not isinstance(node, ast.With)]
scope = {'__name__': 'frontend_review'}
exec(compile(tree, 'scripts/test_e2e.py', 'exec'), scope)
server = subprocess.Popen([os.environ['ARENA_BINARY']], env=scope['env'])
def stop(*_):
    raise KeyboardInterrupt
signal.signal(signal.SIGTERM, stop)
try:
    for _ in range(100):
        try:
            scope['request']('GET', '/healthz')
            break
        except urllib.error.URLError:
            assert server.poll() is None
            time.sleep(0.1)
    scope['scenario']()
    # One additional long-lived open round for normal discovery and sealed report views.
    scope['FINAL'] = [{**case, 'input': {**case['input'], 'round': 'open-review'}} for case in scope['FINAL']]
    path, auth, package, approval = scope['draft'](int(time.time()) + 7*24*3600, True)
    jobs = scope['request']('GET', '/v1/internal/approval-jobs', auth=scope['OP'])['items']
    job = next(j for j in jobs if j['approvalId'] == approval)
    tx = scope['sign'](1, job['intent'])
    scope['request']('PUT', '/v1/internal/approval-jobs/'+approval+'/broadcast', {'txHash': tx}, scope['OP'])
    scope['observe']('approval', approval, tx, auth)
    funding = scope['request']('GET', path+'/funding-intent', auth=auth)['fundingIntent']
    scope['sign'](3, funding['tokenAllowance'])
    scope['observe']('funding', approval, scope['sign'](3, funding['fund']), auth)
    public = scope['request']('GET', '/v1/bounties')['items']
    print(json.dumps({'review': 'LOCAL_API_READY', 'api': scope['API'], 'chain': 'arena-local', 'rounds': [{'id':r['id'], 'state':r['state'], 'wallet':r['winnerWallet']} for r in public]}), flush=True)
    while server.poll() is None:
        time.sleep(1)
except KeyboardInterrupt:
    pass
finally:
    server.terminate()
    server.wait(timeout=10)
