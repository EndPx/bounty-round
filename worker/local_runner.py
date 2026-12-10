"""Loopback gVisor execution service. No checker, model, database or signer secrets.

Run prepare first, then serve with a random ARENA_EXECUTION_TOKEN and the pinned
ARENA_RUNTIME_DIGEST. Each execution is a new rootless runsc OCI sandbox in a
systemd user cgroup. There is deliberately no host-process fallback.
"""
import argparse
import hashlib
import hmac
import json
import os
from pathlib import Path
import re
import selectors
import shutil
import subprocess
import tempfile
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

POLICY = {
    'version': 'arena-gvisor-local-v1', 'memoryBytes': 402653184,
    'swapBytes': 0, 'hostTasks': 128, 'guestProcesses': 32,
    'cpuQuota': '100%', 'cpuSeconds': 2, 'wallSeconds': 6,
    'maxOutputBytes': 65536, 'maxSourceBytes': 65536,
    'maxInputBytes': 131072, 'maxCases': 40,
    'network': 'none', 'uid': 65534, 'rootReadonly': True,
}


def digest(data):
    return hashlib.sha256(data).hexdigest()


def packed(value):
    return json.dumps(value, sort_keys=True, separators=(',', ':'), allow_nan=False).encode()


def unique(pairs):
    out = {}
    for key, value in pairs:
        if key in out:
            raise ValueError('duplicate JSON key')
        out[key] = value
    return out


def strict_json(data):
    return json.loads(data, object_pairs_hook=unique,
                      parse_constant=lambda _: (_ for _ in ()).throw(ValueError('invalid JSON number')))


def sidecars(runsc):
    directory = Path(runsc).parent / 'gvisor-bin'
    return {p.name: digest(p.read_bytes()) for p in directory.iterdir()} if directory.is_dir() else {}


def prepare(target):
    target = Path(target).resolve()
    target.mkdir(mode=0o700, parents=True, exist_ok=False)
    fs = target / 'rootfs'
    fs.mkdir()
    node = Path(shutil.which('node')).resolve()
    runsc = Path(shutil.which('runsc')).resolve()
    version = subprocess.check_output([str(node), '--version'], text=True).strip()
    if version != 'v22.23.5':
        raise ValueError('this local artifact requires Node v22.23.5')
    runsc_version = subprocess.check_output([str(runsc), '--version'], text=True).strip()
    if 'release-20261130.0' not in runsc_version:
        raise ValueError('this local artifact requires runsc release-20261130.0')
    ldd = subprocess.check_output(['ldd', str(node)], text=True)
    libraries = sorted(set(re.findall(r'(/[^\s()]+)', ldd)))
    files = {}
    for source, relative in [(node, 'bin/node'), *[(Path(p), p.lstrip('/')) for p in libraries],
                             (Path(__file__).with_name('execute.mjs'), 'execute.mjs')]:
        dest = fs / relative
        dest.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(source, dest)
        dest.chmod(0o555)
        files[relative] = digest(dest.read_bytes())
    for name in ['proc', 'tmp', 'dev']:
        (fs / name).mkdir()
    manifest = {'node': version, 'runscVersion': runsc_version,
                'runscSha256': digest(runsc.read_bytes()), 'sidecars': sidecars(runsc),
                'files': files, 'policy': POLICY,
                'runnerSha256': digest(Path(__file__).read_bytes()),
                'checkerSha256': digest(Path(__file__).with_name('local_agent.py').read_bytes())}
    (target / 'manifest.json').write_bytes(packed(manifest))
    print(json.dumps({'artifact': str(target), 'runtimeDigest': digest(packed(manifest))}))


class Sandbox:
    def __init__(self, artifact, expected):
        self.artifact = Path(artifact).resolve()
        self.expected = expected
        self.runsc = str(Path(shutil.which('runsc')).resolve())
        self.lock = threading.Lock()
        self.verify()

    def verify(self):
        raw = (self.artifact / 'manifest.json').read_bytes()
        m = strict_json(raw)
        if (not re.fullmatch('[a-f0-9]{64}', self.expected) or digest(raw) != self.expected
                or m['policy'] != POLICY or m['runscSha256'] != digest(Path(self.runsc).read_bytes())
                or m['sidecars'] != sidecars(self.runsc)
                or m['runnerSha256'] != digest(Path(__file__).read_bytes())
                or m['checkerSha256'] != digest(Path(__file__).with_name('local_agent.py').read_bytes())):
            raise ValueError('runtime artifact or checker differs from pinned digest')
        fs = self.artifact / 'rootfs'
        actual = {str(p.relative_to(fs)): digest(p.read_bytes()) for p in fs.rglob('*') if p.is_file()}
        if actual != m['files'] or any(p.is_symlink() for p in fs.rglob('*')):
            raise ValueError('rootfs differs from pinned digest')

    def execute(self, req):
        if set(req) != {'source', 'inputs', 'runtimeDigest'} or req['runtimeDigest'] != self.expected:
            raise ValueError('job must identify the pinned runtime')
        if (not isinstance(req['source'], str) or not 0 < len(req['source'].encode()) <= POLICY['maxSourceBytes']
                or not isinstance(req['inputs'], list) or not 0 < len(req['inputs']) <= POLICY['maxCases']
                or len(packed(req['inputs'])) > POLICY['maxInputBytes']):
            raise ValueError('invalid job size')
        if not self.lock.acquire(blocking=False):
            return {'status': 'busy', 'runtimeDigest': self.expected}
        try:
            self.verify()
            return self.run(req)
        finally:
            self.lock.release()

    def run(self, req):
        run_id = 'arena-job-' + os.urandom(8).hex()
        start = time.monotonic()
        with tempfile.TemporaryDirectory(prefix='arena-exec-') as directory:
            root = Path(directory)
            fs = root / 'rootfs'
            # Copy only the pinned runtime and this source, with no bind mounts.
            shutil.copytree(self.artifact / 'rootfs', fs)
            (fs / 'solution.mjs').write_text(req['source'], encoding='utf-8')
            (fs / 'solution.mjs').chmod(0o444)
            config = {
                'ociVersion': '1.0.2', 'root': {'path': str(fs), 'readonly': True}, 'hostname': 'arena',
                'process': {'terminal': False, 'user': {'uid': POLICY['uid'], 'gid': POLICY['uid']},
                            'args': ['/bin/node', '--jitless', '--max-old-space-size=64', '/execute.mjs'],
                            'env': ['PATH=/bin', 'HOME=/tmp', 'LANG=C'], 'cwd': '/', 'noNewPrivileges': True,
                            'capabilities': {k: [] for k in ['bounding', 'effective', 'inheritable', 'permitted', 'ambient']},
                            'rlimits': [{'type': 'RLIMIT_NOFILE', 'soft': 64, 'hard': 64},
                                        {'type': 'RLIMIT_NPROC', 'soft': 32, 'hard': 32},
                                        {'type': 'RLIMIT_CPU', 'soft': 2, 'hard': 2},
                                        {'type': 'RLIMIT_CORE', 'soft': 0, 'hard': 0},
                                        {'type': 'RLIMIT_FSIZE', 'soft': 1048576, 'hard': 1048576}]},
                'linux': {'namespaces': [{'type': t} for t in ['pid', 'ipc', 'uts', 'mount', 'network']]},
                'mounts': [{'destination': '/proc', 'source': 'proc', 'type': 'proc',
                            'options': ['nosuid', 'noexec', 'nodev']},
                           {'destination': '/tmp', 'source': 'tmpfs', 'type': 'tmpfs',
                            'options': ['nosuid', 'noexec', 'nodev', 'size=16m']}],
            }
            (root / 'config.json').write_bytes(packed(config))
            cmd = ['systemd-run', '--user', '--pipe', '--wait', '--quiet', '--unit=' + run_id,
                   '-p', 'MemoryMax=' + str(POLICY['memoryBytes']), '-p', 'MemorySwapMax=0',
                   '-p', 'TasksMax=128', '-p', 'CPUQuota=100%', '-p', 'RuntimeMaxSec=6s',
                   self.runsc, '--root=' + str(root / 'state'), '--rootless=true', '--ignore-cgroups=true',
                   '--platform=systrap', '--network=none', '--directfs=false', '--gvisor-marker-file=true',
                   '--host-uds=none', '--host-fifo=none', 'run', '--bundle=' + str(root), run_id]
            # The wrapper and all descendants are constrained by systemd, because rootless
            # runsc does not itself apply OCI cgroups. Failure to start the scope fails closed.
            env = {k: os.environ[k] for k in ['PATH', 'HOME', 'XDG_RUNTIME_DIR', 'DBUS_SESSION_BUS_ADDRESS'] if k in os.environ}
            proc = subprocess.Popen(cmd, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE, env=env)
            out, err, status = bytearray(), bytearray(), 'completed'
            try:
                # Write on a thread so an unavailable runner cannot block input forever.
                payload = packed({'inputs': req['inputs']})
                def feed():
                    try:
                        proc.stdin.write(payload)
                        proc.stdin.close()
                    except (BrokenPipeError, OSError):
                        pass
                thread = threading.Thread(target=feed, daemon=True)
                thread.start()
                with selectors.DefaultSelector() as selector:
                    selector.register(proc.stdout, selectors.EVENT_READ, out)
                    selector.register(proc.stderr, selectors.EVENT_READ, err)
                    while selector.get_map():
                        if time.monotonic() - start >= POLICY['wallSeconds'] + 1:
                            status = 'timeout'
                            break
                        for key, _ in selector.select(0.05):
                            data = os.read(key.fileobj.fileno(), 8192)
                            if not data:
                                selector.unregister(key.fileobj)
                            else:
                                key.data.extend(data)
                        if len(out) + len(err) > POLICY['maxOutputBytes']:
                            status = 'output_limit'
                            break
                if status != 'completed':
                    subprocess.run(['systemctl', '--user', 'kill', '--kill-whom=all', '--signal=KILL', run_id],
                                   capture_output=True, timeout=3, env=env)
                    proc.kill()
                code = proc.wait(timeout=4)
                thread.join(timeout=1)
                if status == 'completed' and code != 0:
                    status = 'runtime_failure'
                outputs = None
                if status == 'completed':
                    try:
                        result = strict_json(out)
                        if set(result) != {'outputs'} or not isinstance(result['outputs'], list) or len(result['outputs']) != len(req['inputs']):
                            raise ValueError('invalid output shape')
                        outputs = result['outputs']
                    except (ValueError, TypeError, UnicodeError):
                        status = 'invalid_output'
                return {'status': status, 'runtimeDigest': self.expected, 'runId': run_id,
                        'sourceSha256': digest(req['source'].encode()), 'outputs': outputs,
                        'exitCode': code, 'durationMs': round((time.monotonic() - start) * 1000),
                        'stdoutSha256': digest(out), 'outputBytes': len(out) + len(err)}
            finally:
                if proc.poll() is None:
                    subprocess.run(['systemctl', '--user', 'kill', '--kill-whom=all', '--signal=KILL', run_id], capture_output=True, timeout=3, env=env)
                    proc.kill()
                    proc.wait()
                for stream in [proc.stdin, proc.stdout, proc.stderr]:
                    stream.close()
                subprocess.run(['systemctl', '--user', 'reset-failed', run_id], capture_output=True, timeout=3, env=env)


def serve(artifact, port):
    token = os.environ.get('ARENA_EXECUTION_TOKEN', '')
    if len(token) < 32:
        raise ValueError('random local execution credential required')
    sandbox = Sandbox(artifact, os.environ.get('ARENA_RUNTIME_DIGEST', ''))
    class Handler(BaseHTTPRequestHandler):
        def log_message(self, *_):
            pass  # Never log credentials, source, or private inputs.

        def do_GET(self):
            if self.path != '/readyz':
                self.send_error(404)
                return
            data = packed({'status': 'ready', 'runtimeDigest': sandbox.expected, 'slots': 1})
            self.send_response(200)
            self.send_header('Content-Type', 'application/json')
            self.send_header('Cache-Control', 'no-store')
            self.send_header('Content-Length', str(len(data)))
            self.end_headers()
            self.wfile.write(data)

        def do_POST(self):
            if self.path != '/v1/execute' or not hmac.compare_digest(self.headers.get('Authorization', ''), 'Bearer ' + token):
                self.send_error(403)
                return
            self.connection.settimeout(3)
            try:
                size = int(self.headers.get('Content-Length', '0'))
                if not 0 < size <= 262144:
                    raise ValueError('bounded JSON body required')
                result = sandbox.execute(strict_json(self.rfile.read(size)))
                data = packed(result)
                self.send_response(200)
                self.send_header('Content-Type', 'application/json')
                self.send_header('Content-Length', str(len(data)))
                self.end_headers()
                self.wfile.write(data)
            except (ValueError, KeyError, TypeError):
                self.send_error(422)
            except Exception:
                self.send_error(503, 'runner unavailable')
    # The runner has one execution slot; TCP backlog and request-thread count are bounded.
    class BoundedServer(ThreadingHTTPServer):
        request_queue_size = 4
        slots = threading.BoundedSemaphore(4)

        def process_request(self, request, address):
            if not self.slots.acquire(blocking=False):
                request.close()
                return
            super().process_request(request, address)

        def process_request_thread(self, request, address):
            try:
                super().process_request_thread(request, address)
            finally:
                self.slots.release()
    with BoundedServer(('127.0.0.1', port), Handler) as server:
        print('LOCAL_GVISOR_RUNNER_READY ' + sandbox.expected, flush=True)
        server.serve_forever()


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('command', choices=['prepare', 'serve'])
    parser.add_argument('--artifact', required=True)
    parser.add_argument('--port', type=int, default=28184)
    args = parser.parse_args()
    if args.command == 'prepare':
        prepare(args.artifact)
    else:
        serve(args.artifact, args.port)
