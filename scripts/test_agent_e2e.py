"""Signed arena-local acceptance using model responses as fixtures and real gVisor scores."""
import concurrent.futures
import datetime
import hashlib
import json
import os
from pathlib import Path
import secrets
import subprocess
import sys
import time
import urllib.error
import urllib.request

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'worker'))
from local_agent import (AgentWorker, FixtureModel, DeepSeekModel, LocalHTTP, PUBLIC,
                         REFERENCE, PARTIAL, NEGATIVE, challenge)
from gno_fixture import *

OP, RUNNER = secrets.token_hex(32), secrets.token_hex(32)
API = 'http://127.0.0.1:' + os.environ.get('ARENA_API_PORT', '28183')
RUNTIME = os.environ['ARENA_RUNTIME_DIGEST']
STATE = Path(os.environ['ARENA_AGENT_STATE'])
evidence = {'chainId': 'arena-local', 'model': FixtureModel.label, 'runtimeDigest': RUNTIME, 'receipts': {}}


def request(method, path, body=None, auth=None, status=200, origin=API):
    headers = {'Content-Type': 'application/json'}
    if auth:
        headers['Authorization'] = 'Bearer ' + auth
    req = urllib.request.Request(origin + path, data=None if body is None else json.dumps(body).encode(), method=method, headers=headers)
    try:
        with urllib.request.urlopen(req, timeout=15) as response:
            code, raw = response.status, response.read()
    except urllib.error.HTTPError as response:
        code, raw = response.code, response.read()
    assert code == status, (method, path, code, status, raw)
    return json.loads(raw) if raw.startswith(b'{') else raw


def worker(variant='valid', execution=None):
    return AgentWorker(LocalHTTP(API, OP), LocalHTTP(API, RUNNER),
                       execution or LocalHTTP(os.environ['ARENA_EXECUTION_ORIGIN'], os.environ['ARENA_EXECUTION_TOKEN']),
                       RUNTIME, STATE, FixtureModel(variant))


def draft(title, cutoff):
    data = request('POST', '/v1/bounty-drafts', {'creatorAddress': creator}, status=201)
    path, auth = '/v1/bounty-drafts/' + data['draftId'], data['accessToken']
    proposal = {
        'title': title, 'brief': 'Summarize a receipt. Return null when receipt is absent or null. Otherwise preserve hash, height and index; status is success when code is zero and failed otherwise. Export solve(input) from solution.mjs.',
        'inputSpec': 'JSON object with receipt: null or {hash:string,height:decimal string,index:integer,code:integer}. Heights must stay exact strings.',
        'outputSpec': 'null or {hash:string,height:string,index:integer,status:success|failed}',
        'cutoffAt': datetime.datetime.fromtimestamp(cutoff, datetime.timezone.utc).isoformat(),
        'prize': {'amountAtomic': '1000000'},
        'scoring': {'objective': 'code-score', 'runtimes': ['javascript'], 'examples': PUBLIC},
    }
    request('POST', path + '/revisions', {**proposal, 'finalCases': []}, auth, 422)
    revision = request('POST', path + '/revisions', proposal, auth, 201)
    request('POST', path + '/revisions/1/submit-review', auth=auth, status=202)
    request('GET', path, status=403)
    return path, auth, revision, proposal


def observe(kind, approval, tx, auth=None, status=200):
    result = request('POST', '/v1/receipts', {'kind': kind, 'approvalId': approval, 'txHash': tx}, auth, status)
    if status == 200:
        evidence['receipts'].setdefault(kind, []).append({'txHash': tx, 'receipt': result})
    return result


def sign(key, intent, fail=None):
    return call(key, intent['method'], *intent['args'], realm=intent['realmPath'], fail=fail)


def private_without_acc(path, auth):
    assert request('GET', '/v1/internal/approval-jobs', auth=OP)['items'] == []
    assert request('GET', '/v1/bounties')['items'] == []
    request('GET', path + '/funding-intent', auth=auth, status=409)


def scenario():
    configure()
    # The disabled DeepSeek path never reads keys or sends provider traffic.
    try:
        DeepSeekModel().respond('composer', {})
        raise AssertionError('live adapter unexpectedly enabled')
    except RuntimeError:
        pass
    execution = os.environ['ARENA_EXECUTION_ORIGIN']
    request('POST', '/v1/execute', {}, status=403, origin=execution)
    request('POST', '/v1/execute', {}, auth='x' * 32, status=403, origin=execution)
    request('POST', '/v1/execute', {'source': REFERENCE, 'inputs': [None], 'runtimeDigest': 'f' * 64},
            auth=os.environ['ARENA_EXECUTION_TOKEN'], status=422, origin=execution)
    request('POST', '/v1/internal/preflight-runs/claim', auth=OP, status=403)

    # Invalid model response cannot stage a suite or mint ACC. Revise to leave this
    # malformed draft out of the setup queue before proceeding to the next draft.
    bad, bad_auth, _, proposal = draft('Malformed model response', int(time.time()) + 300)
    try:
        worker('invalid-composer').review()
        raise AssertionError('invalid model response accepted')
    except ValueError:
        pass
    assert request('GET', bad, auth=bad_auth)['status'] == 'grader_setup'
    private_without_acc(bad, bad_auth)
    request('POST', bad + '/revisions', {**proposal, 'title': 'Unsubmitted correction'}, bad_auth, 201)

    failed, failed_auth, _, _ = draft('Wrong tester candidate', int(time.time()) + 300)
    w = worker('wrong-tester')
    w.review()
    failed_report = w.preflight()
    assert failed_report['result']['status'] == 'failed', failed_report
    assert failed_report['request']['checks']['solver'] == 'failed'
    assert request('GET', failed, auth=failed_auth)['status'] == 'changes_requested'
    private_without_acc(failed, failed_auth)
    print('PASS malformed model and genuinely wrong sandboxed candidate remain private without ACC/funding', flush=True)

    timed, timed_auth, _, timed_proposal = draft('Preflight timeout', int(time.time()) + 300)
    timed_worker = worker('timeout-reference')
    timed_worker.review()
    timed_report = timed_worker.preflight()
    assert timed_report['result']['status'] == 'retry' and timed_report['request']['infrastructureFailure'] is True
    assert request('GET', timed, auth=timed_auth)['status'] == 'under_review'
    private_without_acc(timed, timed_auth)
    request('POST', timed + '/revisions', {**timed_proposal, 'title': 'Unsubmitted timeout correction'}, timed_auth, 201)
    print('PASS actual sandbox timeout keeps draft private without ACC/payout', flush=True)

    # Dead runner is a real refused loopback connection, not injected pass/fail scores.
    unavailable, unavailable_auth, _, proposal = draft('Runner unavailable', int(time.time()) + 300)
    w = worker(execution=LocalHTTP('http://127.0.0.1:1', 'x' * 32))
    w.review()
    failure = w.preflight()
    assert failure['result']['status'] == 'retry' and failure['request']['infrastructureFailure'] is True
    private_without_acc(unavailable, unavailable_auth)
    # Once replaced, the old lease/report cannot approve the new revision.
    request('POST', unavailable + '/revisions', {**proposal, 'title': 'Replacement after runner failure'}, unavailable_auth, 201)
    request('PUT', '/v1/internal/preflight-runs/' + next(p.name.removesuffix('-preflight.json') for p in STATE.glob('*-preflight.json') if json.loads(p.read_text())['result'] == failure['result']) + '/result',
            {**failure['request'], 'checks': {'solver': 'passed', 'negative': 'passed', 'replay': 'passed'}, 'infrastructureFailure': False}, RUNNER, 409)
    private_without_acc(unavailable, unavailable_auth)
    print('PASS unavailable runner and stale result fail closed', flush=True)

    cutoff = int(time.time()) + 32
    path, auth, revision, _ = draft('Arena local receipt summary', cutoff)
    w = worker()
    w.review()
    good = w.preflight()
    assert good['result']['status'] == 'passed', good
    assert len(good['executions']) == 4 and all(row['status'] == 'completed' for row in good['executions'])
    assert good['composerSession']['sessionId'] != good['testerSession']['sessionId']
    preflight = next(p for p in STATE.glob('*-preflight.json') if json.loads(p.read_text())['result'] == good['result'])
    result_path = '/v1/internal/preflight-runs/' + preflight.name.removesuffix('-preflight.json') + '/result'
    # Duplicate reports are idempotent; mismatched hashes, runtime or conflicting results are rejected.
    assert request('PUT', result_path, good['request'], RUNNER) == good['result']
    for field in ['manifestSha256', 'graderPackageSha256', 'checkerRuntimeDigest']:
        request('PUT', result_path, {**good['request'], field: 'f' * 64}, RUNNER, 409)
    request('PUT', result_path, {**good['request'], 'checks': {'solver': 'failed', 'negative': 'passed', 'replay': 'passed'}}, RUNNER, 409)
    request('PUT', result_path, good['request'], auth, 403)
    jobs = request('GET', '/v1/internal/approval-jobs', auth=OP)['items']
    assert len(jobs) == 1
    approval = jobs[0]['approvalId']
    evidence['approvalId'] = approval
    evidence['preflight'] = good
    assert request('GET', path, auth=auth)['status'] == 'approval_pending'
    request('GET', path + '/funding-intent', auth=auth, status=409)
    assert request('GET', '/v1/bounties')['items'] == []
    tx = sign(1, jobs[0]['intent'])
    request('PUT', '/v1/internal/approval-jobs/' + approval + '/broadcast', {'txHash': tx}, OP)
    observe('approval', approval, 'f' * 64, auth, 202)
    request('GET', path + '/funding-intent', auth=auth, status=409)
    observe('approval', approval, tx, auth)
    funding = request('GET', path + '/funding-intent', auth=auth)['fundingIntent']
    sign(3, funding['fund'], fail='allowance')
    call(3, 'FundAndOpen', approval, 'e' * 64, fail='funding denied')
    sign(3, funding['tokenAllowance'])
    assert request('GET', '/v1/bounties')['items'] == []
    observe('funding', approval, sign(3, funding['fund']), auth)
    items = request('GET', '/v1/bounties')['items']
    assert len(items) == 1
    bounty_id = items[0]['id']
    bounty = '/v1/bounties/' + bounty_id
    evidence.update({'bountyId': bounty_id, 'manifestSha256': items[0]['manifestSha256'],
                     'graderPackageSha256': items[0]['graderPackageSha256']})
    assert request('GET', bounty + '/report')['reveal']['state'] == 'sealed'
    request('GET', bounty + '/report/bundle', status=404)
    print('PASS real gVisor reference/tester/negative/replay -> one hash-bound ACC -> receipt-confirmed funding', flush=True)

    entries = []
    for key, wallet, source in [(4, bob, NEGATIVE), (5, carol, PARTIAL), (4, bob, REFERENCE)]:
        staged = request('POST', bounty + '/entry-artifacts', {'walletAddress': wallet, 'source': source}, status=201)
        observe('registration', approval, sign(key, staged['registrationIntent']))
        entries.append(staged)
    pending = request('POST', bounty + '/entry-artifacts', {'walletAddress': bob, 'source': PARTIAL}, status=201)
    public = request('GET', bounty)
    assert public['entryCount'] == 2 and [row['status'] for row in public['entries']] == ['superseded', 'registered', 'registered']
    wait_until(cutoff + 2)
    sign(4, pending['registrationIntent'], fail='registration closed')
    base = '/v1/internal/bounties/' + bounty_id
    request('GET', base + '/grading-inputs', status=403)
    inputs = request('GET', base + '/grading-inputs', auth=RUNNER)
    assert {row['artifactId'] for row in inputs['entries']} == {entries[1]['artifactId'], entries[2]['artifactId']}
    assert request('GET', bounty)['state'] == 'grading'
    try:
        worker(execution=LocalHTTP('http://127.0.0.1:1', 'x' * 32)).grade(bounty_id)
        raise AssertionError('grader succeeded without runner')
    except OSError:
        pass
    request('GET', base + '/verdict-intent', auth=OP, status=409)
    request('GET', bounty + '/report/bundle', status=404)
    assert balance(escrow) == 1000000
    call(4, 'ClaimPrize', approval, fail='claim denied')
    grading = w.grade(bounty_id)
    assert sorted(row['finalMatches'] for row in grading['scores']) == [2, 4], grading
    assert all(row['publicPassed'] for row in grading['scores'])
    verdict = grading['responses'][-1]['verdictIntent']
    assert verdict['args'][1:3] == [bob, '2']
    sample = {k: v for k, v in grading['scores'][0].items() if k != 'execution'}
    for field in ['graderPackageSha256', 'checkerRuntimeDigest', 'sourceSha256']:
        request('POST', base + '/evaluation', {**sample, field: 'f' * 64}, RUNNER, 409)
    request('POST', base + '/evaluation', {**sample, 'artifactId': entries[0]['artifactId']}, RUNNER, 404)
    request('POST', base + '/evaluation', sample, RUNNER)
    request('POST', base + '/evaluation', {**sample, 'finalMatches': 0}, RUNNER, 409)
    assert request('GET', bounty + '/report')['reveal']['state'] == 'sealed'
    observe('verdict', approval, sign(2, verdict))
    report = request('GET', bounty + '/report')
    assert [(row['walletAddress'], row['revision'], row['score'], row['rank']) for row in report['leaderboard']] == [(bob, 2, 4, 1), (carol, 1, 2, 2)]
    bundle = request('GET', report['reveal']['bundleUrl'])
    import base64
    assert hashlib.sha256(b'arena-final-v1\x00' + bytes.fromhex(bundle['salt']) + base64.b64decode(bundle['bundleBytes'])).hexdigest() == report['finalCasesCommitment']
    assert bundle['checkerRuntimeDigest'] == RUNTIME and bundle['mode'] == 'gvisor-local-model-fixture'
    before = balance(bob)
    tx = call(4, 'ClaimPrize', approval)
    assert request('GET', bounty)['state'] == 'claimable'
    receipt = observe('claim', approval, tx)
    assert receipt['state'] == 'confirmed'
    assert observe('claim', approval, tx) == receipt
    after = balance(bob)
    assert after - before == 1000000 and balance(escrow) == 0
    call(4, 'ClaimPrize', approval, fail='claim denied')
    assert request('GET', bounty)['state'] == 'paid'
    evidence.update({'winnerWallet': bob, 'tokenPath': TOKEN, 'amountAtomic': '1000000',
                     'balanceBeforeAtomic': str(before), 'balanceAfterAtomic': str(after),
                     'escrowAfterAtomic': str(balance(escrow)), 'leaderboard': report['leaderboard']})
    (STATE / 'acceptance.json').write_text(json.dumps(evidence, indent=2))
    print(f'PASS runner scores Bob revision 2=4/4, Carol revision 1=2/4; Mock USDC {before} -> {after}; claim {tx}', flush=True)
    print('PASS LOCAL ONLY: Gin + disposable PostgreSQL + arena-local + rootless gVisor; model responses are deterministic fixtures', flush=True)


env = {**os.environ, 'ARENA_OPERATOR': operator, 'ARENA_ACC': acc, 'ARENA_EVALUATOR': evaluator,
       'ARENA_ESCROW': escrow, 'ARENA_OPERATOR_TOKEN': OP, 'ARENA_RUNNER_TOKEN': RUNNER,
       'ARENA_LISTEN': API.removeprefix('http://'), 'GIN_MODE': 'release'}
with subprocess.Popen([os.environ['ARENA_BINARY']], env=env) as server:
    try:
        for _ in range(100):
            try:
                request('GET', '/healthz')
                break
            except urllib.error.URLError:
                assert server.poll() is None
                time.sleep(0.1)
        scenario()
    finally:
        server.terminate()
        server.wait(timeout=5)
