"""Local Gno v1.8.1 transaction fixture. Uses disposable development wallets."""
import base64
import os
import re
import subprocess
import time

ARENA = "gno.land/r/endpx/arena"
TOKEN = "gno.land/r/endpx/mockusdc"
RPC = os.environ["ARENA_RPC"]
HOME = os.environ["ARENA_GNO_HOME"]

keys = subprocess.check_output(["gnokey", "list", "-home", HOME], text=True)
wallets = dict(re.findall(r"(fixture-\d+) \(local\) - addr: (g1\w+)", keys))
operator, acc, evaluator, creator, bob, carol = [wallets[f"fixture-{i}"] for i in range(6)]


def query(path, expression):
    return subprocess.check_output(
        ["gnokey", "query", "-remote", RPC, "-data", path + "." + expression, "vm/qeval"],
        text=True, stderr=subprocess.STDOUT,
    )


escrow = re.search(r'"(g1\w+)"', query(ARENA, "EscrowAddress()"))[1]


def call(key, method, *args, realm=ARENA, fail=None):
    command = [
        "gnokey", "maketx", "call", "-home", HOME, "-insecure-password-stdin",
        "-remote", RPC, "-chainid", "arena-local", "-gas-wanted", "30000000",
        "-gas-fee", "3000000ugnot", "-max-deposit", "100000000ugnot",
        "-pkgpath", realm, "-func", method,
    ]
    for arg in args:
        command.extend(["-args", str(arg)])
    result = subprocess.run(
        command + [f"fixture-{key}"], input="fixture-only\n",
        stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, timeout=35,
    )
    if fail is not None:
        assert result.returncode and fail in result.stdout, (method, fail, result.stdout)
        return None
    assert result.returncode == 0, (method, result.stdout)
    tx = re.search(r"(?m)^TX HASH:\s+(\S+)", result.stdout)
    assert tx, (method, result.stdout)
    return base64.b64decode(tx[1]).hex()


def balance(wallet):
    response = query(TOKEN, f'BalanceOf("{wallet}")')
    return int(re.search(r"\((\d+) int64\)", response)[1])


def configure():
    call(0, "Configure", acc, evaluator)
    call(0, "Mint", creator, 5_000_000, realm=TOKEN)
    call(0, "Mint", bob, 2_000_000, realm=TOKEN)


def wait_until(target):
    while time.time() < target:
        time.sleep(min(1, target-time.time()))
