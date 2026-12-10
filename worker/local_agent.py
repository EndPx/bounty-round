"""Trusted local agent/checker adapter. Models supply candidates, never verdicts.

The only enabled model is a labelled deterministic response fixture. DeepSeek is
an explicit disabled boundary; enabling it requires a separately approved stage.
No network client in this module accepts anything except loopback HTTP.
"""
import argparse
import json
import os
from pathlib import Path
import re
import secrets
import urllib.request
from urllib.parse import urlsplit

from local_runner import digest, packed, strict_json

REFERENCE = """export function solve(input) {
  const r = input.receipt;
  if (r == null) return null;
  return {hash:r.hash,height:r.height,index:r.index,status:r.code === 0 ? 'success' : 'failed'};
}"""
PARTIAL = """export function solve(input) {
  const r = input.receipt;
  if (r == null) return null;
  return {hash:r.hash,height:r.height,index:r.index,status:'success'};
}"""
NEGATIVE = "export function solve() { return {wrong:true}; }"
PUBLIC = [
    {'input': {'receipt': None}, 'output': None},
    {'input': {'receipt': {'hash': 'abc', 'height': '12', 'index': 0, 'code': 0}},
     'output': {'hash': 'abc', 'height': '12', 'index': 0, 'status': 'success'}},
]
FINAL = [
    {'input': {'receipt': {'hash': 'large', 'height': '9007199254740993', 'index': 1, 'code': 0}},
     'output': {'hash': 'large', 'height': '9007199254740993', 'index': 1, 'status': 'success'}},
    {'input': {'receipt': {'hash': 'failed', 'height': '8', 'index': 0, 'code': 1}},
     'output': {'hash': 'failed', 'height': '8', 'index': 0, 'status': 'failed'}},
    {'input': {'receipt': None}, 'output': None},
    {'input': {'receipt': {'hash': 'failure2', 'height': '0', 'index': 2, 'code': 9}},
     'output': {'hash': 'failure2', 'height': '0', 'index': 2, 'status': 'failed'}},
]


def challenge(proposal):
    return {key: proposal[key] for key in ['title', 'brief', 'inputSpec', 'outputSpec']} | {
        'examples': proposal['scoring']['examples']}


class FixtureModel:
    label = 'deterministic-model-response-fixture:receipt-summary-v1'

    def __init__(self, variant='valid'):
        if variant not in ['valid', 'wrong-reference', 'wrong-tester', 'invalid-composer', 'timeout-reference']:
            raise ValueError('unknown deterministic model fixture')
        self.variant = variant
        self.sessions = []

    def respond(self, role, public):
        # New stateless session per role. Neither role receives private cases in its request.
        if set(public) != {'title', 'brief', 'inputSpec', 'outputSpec', 'examples'}:
            raise ValueError('model input must contain public challenge only')
        if public['examples'] != PUBLIC or 'receipt' not in public['inputSpec']:
            raise ValueError('fixture only supports the documented receipt-summary-v1 task')
        self.sessions.append({'role': role, 'sessionId': secrets.token_hex(16),
                              'publicChallengeSha256': digest(packed(public)), 'adapter': self.label})
        if role == 'composer':
            if self.variant == 'invalid-composer':
                return b'{"cases":[],"reference":true,"checks":{"solver":"passed"}}'
            cases = strict_json(packed(FINAL))
            # Fresh deterministic model-response data for each task title; the API rejects
            # reusing an identical final suite across rounds, even in local fixture mode.
            cases[0]['input']['receipt']['hash'] += ':' + public['title']
            cases[0]['output']['hash'] += ':' + public['title']
            reference = REFERENCE
            if self.variant == 'wrong-reference':
                reference = NEGATIVE
            if self.variant == 'timeout-reference':
                reference = 'export async function solve(){await new Promise(r=>setTimeout(r,10000));return null;}'
            return packed({'cases': cases, 'reference': reference})
        if role == 'tester':
            return packed({'solution': NEGATIVE if self.variant == 'wrong-tester' else REFERENCE})
        raise ValueError('unknown role')


class DeepSeekModel:
    label = 'deepseek-disabled-local-stage'

    def respond(self, role, public):
        raise RuntimeError('DeepSeek is disabled in this local stage; no credential is loaded and no provider request is sent')


def candidate(value):
    if not isinstance(value, str) or not 0 < len(value.encode()) <= 65536:
        raise ValueError('invalid JavaScript candidate size')
    return value


def composer_response(raw):
    result = strict_json(raw)
    if not isinstance(result, dict) or set(result) != {'cases', 'reference'}:
        raise ValueError('composer must return cases and reference only')
    cases = result['cases']
    if not isinstance(cases, list) or not 1 <= len(cases) <= 20 or len(packed(cases)) > 131072:
        raise ValueError('invalid final suite size')
    for case in cases:
        if not isinstance(case, dict) or set(case) != {'input', 'output'}:
            raise ValueError('invalid structured final case')
    return cases, candidate(result['reference'])


def tester_response(raw):
    result = strict_json(raw)
    if not isinstance(result, dict) or set(result) != {'solution'}:
        raise ValueError('tester must return solution only')
    return candidate(result['solution'])


def json_equal(a, b):
    # JSON booleans must not match Python's numerically equal integers.
    if isinstance(a, bool) or isinstance(b, bool) or a is None or b is None:
        return type(a) is type(b) and a == b
    if isinstance(a, (int, float)) and isinstance(b, (int, float)):
        return a == b
    if type(a) is not type(b):
        return False
    if isinstance(a, dict):
        return a.keys() == b.keys() and all(json_equal(a[k], b[k]) for k in a)
    if isinstance(a, list):
        return len(a) == len(b) and all(json_equal(x, y) for x, y in zip(a, b))
    return a == b


class LocalHTTP:
    def __init__(self, origin, token):
        url = urlsplit(origin)
        if (url.scheme != 'http' or url.hostname != '127.0.0.1' or not url.port or url.username
                or url.password or url.path or url.query or url.fragment or len(token) < 32):
            raise ValueError('authenticated loopback origin required')
        self.origin, self.token = origin, token
        self.client = urllib.request.build_opener(urllib.request.ProxyHandler({}), NoRedirect())

    def request(self, method, path, body=None):
        if not path.startswith('/v1/') or path.startswith('//'):
            raise ValueError('local v1 path required')
        req = urllib.request.Request(self.origin + path, method=method,
                                     data=None if body is None else packed(body),
                                     headers={'Authorization': 'Bearer ' + self.token, 'Content-Type': 'application/json'})
        with self.client.open(req, timeout=12) as response:
            data = response.read(1048577)
            if len(data) > 1048576:
                raise ValueError('oversized trusted response')
            return strict_json(data)


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *_):
        raise ValueError('redirects are forbidden')


class AgentWorker:
    def __init__(self, operator, runner_api, execution, runtime, state, model):
        if not re.fullmatch('[a-f0-9]{64}', runtime):
            raise ValueError('pinned runtime required')
        self.operator, self.api, self.execution = operator, runner_api, execution
        self.runtime, self.state, self.model = runtime, Path(state), model
        self.state.mkdir(mode=0o700, parents=True, exist_ok=True)

    def review(self):
        results = []
        for item in self.operator.request('GET', '/v1/internal/review-queue')['items']:
            public = challenge(item['proposal'])
            cases, reference = composer_response(self.model.respond('composer', public))
            base = '/v1/internal/draft-revisions/' + item['revisionId']
            suites = {}
            for key, visibility, values in [('privateFinalSuiteId', 'private', cases),
                                            ('publicSuiteId', 'public', public['examples'])]:
                suites[key] = self.operator.request('POST', base + '/suites', {'visibility': visibility, 'cases': values})['suiteId']
            package = self.operator.request('PUT', base + '/grader-package', {'proposalSha256': item['proposalSha256'], **suites})
            if package['checkerRuntimeDigest'] != self.runtime:
                raise ValueError('API selected a different runtime')
            cached = {**package, 'reference': reference, 'referenceSha256': digest(reference.encode()),
                      'adapter': self.model.label, 'composerSession': self.model.sessions[-1]}
            path = self.state / (package['graderPackageSha256'] + '.json')
            with path.open('x', encoding='utf-8') as file:
                os.chmod(path, 0o600)
                file.write(packed(cached).decode())
            results.append(self.operator.request('POST', '/v1/internal/preflight-runs',
                                                {'graderPackageId': package['graderPackageId'], 'attempt': 1}))
        return results

    def execute(self, source, cases):
        result = self.execution.request('POST', '/v1/execute', {'runtimeDigest': self.runtime, 'source': source,
                                                              'inputs': [case['input'] for case in cases]})
        if result.get('runtimeDigest') != self.runtime or result.get('sourceSha256') != digest(source.encode()):
            raise ValueError('runner identity/source mismatch')
        if result.get('status') != 'completed':
            raise RuntimeError('runner failed closed: ' + str(result.get('status')))
        outputs = result.get('outputs')
        if not isinstance(outputs, list) or len(outputs) != len(cases):
            raise ValueError('runner output shape mismatch')
        return result, [json_equal(output, case['output']) for output, case in zip(outputs, cases)]

    def preflight(self):
        job = self.api.request('POST', '/v1/internal/preflight-runs/claim')['job']
        if job is None:
            return None
        request = {key: job[key] for key in ['leaseId', 'manifestSha256', 'graderPackageSha256']}
        request['checkerRuntimeDigest'] = self.runtime
        request['checks'] = {'solver': '', 'negative': '', 'replay': ''}
        evidence = {'adapter': self.model.label, 'executions': []}
        try:
            if job['checkerRuntimeDigest'] != self.runtime:
                raise ValueError('job runtime mismatch')
            cached = strict_json((self.state / (job['graderPackageSha256'] + '.json')).read_bytes())
            if (cached['manifestSha256'] != job['manifestSha256'] or cached['checkerRuntimeDigest'] != self.runtime
                    or digest(cached['reference'].encode()) != cached['referenceSha256']):
                raise ValueError('cached composer candidate is stale')
            public = challenge(job['publicChallenge'])
            solution = tester_response(self.model.respond('tester', public))
            evidence['composerSession'] = cached['composerSession']
            evidence['testerSession'] = self.model.sessions[-1]
            if evidence['composerSession']['sessionId'] == evidence['testerSession']['sessionId']:
                raise ValueError('model sessions must be separate')
            cases = job['publicCases'] + job['finalCases']
            observations = []
            for source in [cached['reference'], solution, NEGATIVE, solution]:
                execution, matches = self.execute(source, cases)
                evidence['executions'].append({k: v for k, v in execution.items() if k != 'outputs'})
                observations.append((execution['outputs'], matches))
            reference, solver, negative, replay = observations
            request['checks'] = {'solver': 'passed' if all(reference[1]) and all(solver[1]) else 'failed',
                                 'negative': 'passed' if not any(negative[1]) else 'failed',
                                 'replay': 'passed' if json_equal(solver[0], replay[0]) else 'failed'}
        except (ValueError, RuntimeError, OSError, KeyError, TypeError) as error:
            request['infrastructureFailure'] = True
            evidence['failure'] = type(error).__name__ + ': ' + str(error)
        result = self.api.request('PUT', '/v1/internal/preflight-runs/' + job['preflightRunId'] + '/result', request)
        evidence.update({'result': result, 'request': request})
        path = self.state / (job['preflightRunId'] + '-preflight.json')
        path.write_bytes(packed(evidence))
        path.chmod(0o600)
        return evidence

    def grade(self, bounty):
        base = '/v1/internal/bounties/' + bounty
        job = self.api.request('GET', base + '/grading-inputs')
        if job['checkerRuntimeDigest'] != self.runtime:
            raise ValueError('grading runtime mismatch')
        results = []
        for entry in job['entries']:
            if digest(entry['source'].encode()) != entry['sourceSha256']:
                raise ValueError('registered source hash mismatch')
            cases = job['publicCases'] + job['finalCases']
            execution, matches = self.execute(entry['source'], cases)
            n = len(job['publicCases'])
            results.append({'graderPackageSha256': job['graderPackageSha256'], 'artifactId': entry['artifactId'],
                            'checkerRuntimeDigest': self.runtime, 'sourceSha256': entry['sourceSha256'],
                            'publicPassed': all(matches[:n]), 'finalMatches': sum(matches[n:]),
                            'execution': {k: v for k, v in execution.items() if k != 'outputs'}})
        # Publish scores only after all active sources executed successfully. An infrastructure
        # failure or invalid output leaves grading incomplete and no verdict/payout authorized.
        responses = []
        for result in results:
            body = {k: v for k, v in result.items() if k != 'execution'}
            responses.append(self.api.request('POST', base + '/evaluation', body))
        report = {'runtimeDigest': self.runtime, 'scores': results, 'responses': responses}
        path = self.state / (bounty + '-grading.json')
        path.write_bytes(packed(report))
        path.chmod(0o600)
        return report


def from_env(model):
    origin = os.environ['ARENA_API_ORIGIN']
    return AgentWorker(LocalHTTP(origin, os.environ['ARENA_OPERATOR_TOKEN']),
                       LocalHTTP(origin, os.environ['ARENA_RUNNER_TOKEN']),
                       LocalHTTP(os.environ['ARENA_EXECUTION_ORIGIN'], os.environ['ARENA_EXECUTION_TOKEN']),
                       os.environ['ARENA_RUNTIME_DIGEST'], os.environ['ARENA_AGENT_STATE'], model)


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('command', choices=['review', 'preflight', 'grade'])
    parser.add_argument('--model', choices=['fixture', 'deepseek'], default='fixture')
    parser.add_argument('--bounty')
    args = parser.parse_args()
    model = FixtureModel() if args.model == 'fixture' else DeepSeekModel()
    if args.model == 'deepseek':
        model.respond('', {})  # Fail before loading credentials or contacting even the local API.
    worker = from_env(model)
    result = worker.grade(args.bounty) if args.command == 'grade' else getattr(worker, args.command)()
    print(json.dumps({'modelAdapter': model.label, 'result': result}))
