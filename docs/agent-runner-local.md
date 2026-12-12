# Local gVisor verification

The on-chain demo scores came from local JavaScript execution in rootless gVisor. The model responses in the rehearsal are deterministic fixtures. The trusted host checker compares JSON outputs without giving the guest the hidden expected outputs.

## Reproduce

Use Linux amd64 or WSL with a compatible systemd user cgroup, gVisor runsc, Node.js 22, and the local Gno and PostgreSQL tools described in [local setup](local-handoff.md).

~~~bash
bash scripts/test-agent-runner.sh
~~~

The test uses a disposable chain, database, and wallets. The runner stays on loopback. The guest uses a read-only filesystem, a non-root user, bounded output, and no external network or host bind mounts. The runtime and checker digest bind grading to the tested environment.

Scope limit: this proves the **local** runner/checker path. The settled Groq round executed on the hosted operator runtime after provisioning; a published/pinned remote runner deployment is not part of this candidate tree and remains pre-mainnet work. Scores are produced by this trusted host checker off-chain — the Arena realm stores only the winner binding and report digest.

See [the recorded Onyx result](verification.md) for public settlement evidence.
