"""Real gVisor tests; never mocked or silently skipped if isolation is unavailable."""
import concurrent.futures
import json
import os
from pathlib import Path
import subprocess
import sys
import time

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'worker'))
from local_runner import Sandbox, POLICY
from local_agent import REFERENCE, PUBLIC, FINAL, json_equal

sandbox = Sandbox(os.environ['ARENA_RUNTIME_ARTIFACT'], os.environ['ARENA_RUNTIME_DIGEST'])


def execute(source, inputs=None):
    return sandbox.execute({'source': source, 'inputs': inputs or [None], 'runtimeDigest': sandbox.expected})


result = execute(REFERENCE, [case['input'] for case in PUBLIC + FINAL])
assert result['status'] == 'completed', result
assert json_equal(result['outputs'], [case['output'] for case in PUBLIC + FINAL]), result
evidence = {'policy': POLICY, 'success': result}

# Benign isolation probe. Neither the file nor environment sentinel can enter rootfs.
os.environ['ARENA_HOST_SENTINEL'] = 'host-only-do-not-copy'
sentinel = Path(os.environ['ARENA_AGENT_STATE']) / 'host-sentinel'
sentinel.write_text('host-only-do-not-copy')
source = """import fs from 'node:fs'; import net from 'node:net';
export async function solve(path) {
 const connect = host => new Promise(resolve => {
   const s=net.connect({host,port:28083});
   s.setTimeout(300); s.on('connect',()=>{s.destroy();resolve(true)});
   s.on('error',()=>resolve(false)); s.on('timeout',()=>{s.destroy();resolve(false)});
 });
 let writable=true; try {fs.writeFileSync('/escape','x')} catch {writable=false}
 return {uid:process.getuid(),gvisor:fs.existsSync('/proc/gvisor/kernel_is_gvisor'),
  hostFile:fs.existsSync(path),secret:process.env.ARENA_HOST_SENTINEL ?? null,
  executionToken:process.env.ARENA_EXECUTION_TOKEN ?? null,
  caps:fs.readFileSync('/proc/self/status','utf8').match(/CapEff:\\s+([0-9a-f]+)/)?.[1],
  loopback:await connect('127.0.0.1'),egress:await connect('192.0.2.1'),writable,
  root:fs.readdirSync('/'),limits:fs.readFileSync('/proc/self/limits','utf8')};
}"""
result = execute(source, [str(sentinel)])
assert result['status'] == 'completed', result
probe = result['outputs'][0]
assert probe['uid'] == 65534 and probe['gvisor'] is True, probe
assert all(probe[key] is False for key in ['hostFile', 'loopback', 'egress', 'writable']), probe
assert probe['secret'] is None and probe['executionToken'] is None and probe['caps'] == '0000000000000000', probe
assert not any('final' in p or 'expected' in p for p in probe['root']), probe
assert 'Max processes' in probe['limits'] and '32' in probe['limits'], probe
evidence['isolation'] = probe

# Inspect the actual outer cgroup while a harmless sleeping guest is running.
with concurrent.futures.ThreadPoolExecutor(1) as pool:
    future = pool.submit(execute, "export async function solve(){await new Promise(r=>setTimeout(r,10000));return null;}")
    observed = {}
    for _ in range(40):
        units = json.loads(subprocess.check_output(['systemctl', '--user', 'list-units', '--state=running', '--output=json', 'arena-job-*']))
        for row in units:
            unit = row['unit']
            path = subprocess.check_output(['systemctl', '--user', 'show', unit, '-p', 'ControlGroup', '--value'], text=True).strip()
            if path:
                cg = Path('/sys/fs/cgroup') / path.lstrip('/')
                try:
                    observed[unit] = {name: (cg / name).read_text().strip() for name in ['memory.max', 'memory.swap.max', 'pids.max', 'cpu.max']}
                except FileNotFoundError:
                    continue  # A different short-lived sandbox completed while we sampled it.
        time.sleep(0.05)
    timed = future.result()
    cgroup = observed.get(timed['runId'] + '.service')
    assert cgroup == {'memory.max': str(POLICY['memoryBytes']), 'memory.swap.max': '0', 'pids.max': '128', 'cpu.max': '100000 100000'}, cgroup
    assert timed['status'] in ['runtime_failure', 'timeout'] and timed['durationMs'] < 8500, timed
    evidence['cgroup'] = cgroup
    evidence['wallTimeout'] = timed

for name, source, statuses in [
    ('cpu', 'export function solve(){while(true){}}', ['runtime_failure', 'timeout']),
    ('output', "export function solve(){process.stdout.write('x'.repeat(80000));return null;}", ['output_limit']),
    ('invalid', "export function solve(){console.log('not JSON');return null;}", ['invalid_output']),
    ('syntax', 'not valid javascript', ['runtime_failure']),
    ('memory', 'export function solve(){const a=[];for(let i=0;i<128;i++){const b=Buffer.alloc(8*1024*1024,1);a.push(b)}return null;}', ['runtime_failure', 'timeout']),
]:
    result = execute(source)
    assert result['status'] in statuses, (name, result)
    evidence[name] = result

for body in [
    {'source': REFERENCE, 'inputs': [None], 'runtimeDigest': 'f' * 64},
    {'source': 'x' * 65537, 'inputs': [None], 'runtimeDigest': sandbox.expected},
    {'source': REFERENCE, 'inputs': [None] * 41, 'runtimeDigest': sandbox.expected},
    {'source': REFERENCE, 'inputs': [None], 'runtimeDigest': sandbox.expected, 'expected': [None]},
]:
    try:
        sandbox.execute(body)
        raise AssertionError('invalid job accepted')
    except ValueError:
        pass

destination = Path(os.environ['ARENA_AGENT_STATE']) / 'runner-isolation.json'
destination.write_text(json.dumps(evidence, indent=2))
print('PASS real gVisor, non-root, no egress/host mounts/secrets, readonly rootfs, cgroup CPU/memory/swap/tasks, guest process limits, timeout/output/invalid/syntax/memory failure; ' + str(destination), flush=True)
