"""Exercise Gin, isolated Postgres and signed Gno transactions over loopback."""
import concurrent.futures
import datetime
import hashlib
import json
import secrets
import subprocess
import urllib.error
import urllib.request
from urllib.parse import urlsplit

from gno_fixture import *

OP = secrets.token_hex(32)
RUNNER = secrets.token_hex(32)
API = "http://127.0.0.1:" + os.environ.get("ARENA_API_PORT", "28083")
PUBLIC = [{"input": {"result": None}, "output": None}]
FINAL = [
    {"input":{"height":"9007199254740993","fixture":"success"},"output":"9007199254740993"},
    {"input":{"height":"1","fixture":"failure"},"output":None},
]


def request(method, path, body=None, auth=None, status=200):
    headers = {"Content-Type": "application/json"}
    if auth:
        headers["Authorization"] = "Bearer " + auth
    req = urllib.request.Request(API+path, data=None if body is None else json.dumps(body).encode(),
                                 headers=headers, method=method)
    try:
        with urllib.request.urlopen(req, timeout=15) as response:
            actual, result = response.status, json.load(response)
    except urllib.error.HTTPError as response:
        actual, result = response.code, json.load(response)
    assert actual == status, (method, path, status, actual, result)
    return result


def sign(key, intent, fail=None):
    return call(key, intent["method"], *intent["args"], realm=intent["realmPath"], fail=fail)


def draft(cutoff, controls_pass):
    response = request("POST", "/v1/bounty-drafts", {"creatorAddress": creator}, status=201)
    draft_id, auth = response["draftId"], response["accessToken"]
    path = f"/v1/bounty-drafts/{draft_id}"
    proposal = {
        "title":"Receipt parser fixture", "brief":"Summarize synthetic Gno transaction receipts",
        "inputSpec":"Object", "outputSpec":"Height string or null",
        "prize":{"amountAtomic":"1000000"}, "cutoffAt": datetime.datetime.fromtimestamp(
            cutoff, datetime.timezone.utc).isoformat(),
        "scoring":{"objective":"code-score","runtimes":["javascript"],"examples":PUBLIC},
    }
    request("GET", path, status=403)
    request("POST", path+"/revisions", {**proposal,"finalCases":FINAL}, auth, 422)
    rev = request("POST", path+"/revisions", proposal, auth, 201)
    request("POST", path+"/revisions/2/submit-review", auth=auth, status=409)
    request("POST", path+"/revisions/1/submit-review", auth=auth, status=202)
    assert request("GET", path, auth=auth)["status"] == "grader_setup"
    # Synthetic composer session. Only the platform stages final cases.
    internal = "/v1/internal/draft-revisions/"+rev["revisionId"]
    bundle = {}
    for key, visibility, cases in [
        ("privateFinalSuiteId","private",FINAL if controls_pass else [{"input":{"fixture":"failed-draft"}, "output":None}]), ("publicSuiteId","public",PUBLIC)
    ]:
        staged = request("POST", internal+"/suites", {"visibility":visibility,"cases":cases}, OP, 201)
        bundle[key] = staged["suiteId"]
    package_req = {**bundle, "proposalSha256":rev["proposalSha256"]}
    package = request("PUT", internal+"/grader-package", package_req, OP, 201)
    assert request("PUT", internal+"/grader-package", package_req, OP) == package
    run = request("POST", "/v1/internal/preflight-runs",
                  {"graderPackageId":package["graderPackageId"],"attempt":1}, OP, 202)
    # Synthetic tester session receives only the public examples. These are
    # deterministic runner observations, with zero participant code execution.
    claimed = request("POST", "/v1/internal/preflight-runs/claim", auth=RUNNER)["job"]
    assert claimed["preflightRunId"] == run["preflightRunId"]
    assert request("POST", "/v1/internal/preflight-runs/claim", auth=RUNNER)["job"] is None
    result = {
        "leaseId":claimed["leaseId"],
        "manifestSha256":package["manifestSha256"],
        "graderPackageSha256":package["graderPackageSha256"],
        "checks":{"solver":"passed","negative":"passed" if controls_pass else "failed","replay":"passed"},
    }
    run_path = "/v1/internal/preflight-runs/"+run["preflightRunId"]+"/result"
    request("PUT", run_path, result, auth, 403)
    request("PUT", run_path, {**result,"manifestSha256":"f"*64}, RUNNER, 409)
    with concurrent.futures.ThreadPoolExecutor(2) as pool:
        results = list(pool.map(lambda _: request("PUT", run_path, result, RUNNER), range(2)))
    assert results[0] == results[1]
    state = "approval_pending" if controls_pass else "changes_requested"
    assert request("GET", path, auth=auth)["status"] == state
    request("GET", path+"/funding-intent", auth=auth, status=409)
    return path, auth, package, f"{draft_id}:1"


def observe(kind, approval, tx, auth=None, status=200):
    return request("POST","/v1/receipts",{"kind":kind,"approvalId":approval,"txHash":tx},auth,status)


def scenario():
    request("GET","/healthz")
    configure()
    cutoff = int(time.time())+32
    failed, failed_auth, _, _ = draft(cutoff, False)
    assert request("GET","/v1/internal/approval-jobs",auth=OP)["items"] == []
    assert request("GET",failed,auth=failed_auth)["preflight"]["status"] == "failed"
    assert request("GET","/v1/bounties")["items"] == []
    print("PASS private failed composer/tester fixture and runner access",flush=True)

    path, auth, package, approval = draft(cutoff, True)
    jobs = request("GET","/v1/internal/approval-jobs", auth=OP)["items"]
    assert len(jobs)==1 and jobs[0]["approvalId"]==approval
    tx = sign(1,jobs[0]["intent"])
    request("PUT","/v1/internal/approval-jobs/"+approval+"/broadcast",{"txHash":tx},OP)
    observe("funding",approval,tx,auth,409)
    observe("approval",approval,"f"*64,auth,202)
    request("GET",path+"/funding-intent",auth=auth,status=409)
    assert observe("approval",approval,tx,auth)["state"]=="confirmed"
    request("GET","/v1/receipts/"+tx,status=403)
    funding = request("GET",path+"/funding-intent",auth=auth)["fundingIntent"]
    sign(3,funding["fund"],fail="allowance")
    sign(4,funding["fund"],fail="funding denied")
    call(3,"FundAndOpen",approval,"e"*64,fail="funding denied")
    allowance_tx = sign(3,funding["tokenAllowance"])
    observe("funding",approval,allowance_tx,auth,409)
    assert request("GET","/v1/bounties")["items"]==[]
    tx=sign(3,funding["fund"])
    with concurrent.futures.ThreadPoolExecutor(2) as pool:
        receipts=list(pool.map(lambda _: observe("funding",approval,tx,auth),range(2)))
    assert receipts[0]==receipts[1] and receipts[0]["evidence"]["amountAtomic"]=="1000000"
    items=request("GET","/v1/bounties?state=open")["items"]
    assert len(items)==1 and items[0]["revision"]==1 and items[0]["manifestSha256"]==package["manifestSha256"]
    bounty="/v1/bounties/"+items[0]["id"]
    assert request("GET",bounty+"/report")["reveal"]=={"state":"sealed","bundleUrl":None}
    request("GET",bounty+"/report/bundle",status=404)
    print("PASS ACC, receipt mismatch, allowance and confirmed funding",flush=True)

    entries=[]
    for key,wallet,solution in [
        (4,bob,"export function solve(input) { return null; }"),
        (5,carol,"export function solve(input) { return input.height; }"),
        (4,bob,"export function solve(input) { return input.fixture === 'success' ? input.height : null; }"),
    ]:
        staged=request("POST",bounty+"/entry-artifacts",{"walletAddress":wallet,"source":solution},status=201)
        observe("registration",approval,sign(key,staged["registrationIntent"]))
        entries.append(staged)
    pending=request("POST",bounty+"/entry-artifacts",
                    {"walletAddress":bob,"source":"export function solve() { return false; }"},status=201)
    public=request("GET",bounty)
    assert public["entryCount"]==2 and [e["status"] for e in public["entries"]]==["superseded","registered","registered"]
    wait_until(cutoff+2)
    sign(4,pending["registrationIntent"],fail="registration closed")
    assert request("GET",bounty)["state"]=="grading"

    internal="/v1/internal"+bounty[3:]
    request("GET",internal+"/grading-inputs",status=403)
    inputs = request("GET",internal+"/grading-inputs",auth=RUNNER)
    assert {row["artifactId"] for row in inputs["entries"]} == {entries[1]["artifactId"],entries[2]["artifactId"]}
    eval_path=internal+"/evaluation"
    def grade(entry,score,status):
        return request("POST",eval_path,{
            "graderPackageSha256":package["graderPackageSha256"], "artifactId":entry["artifactId"],
            "publicPassed":True,"finalMatches":score,
        },RUNNER,status)
    grade(entries[0],0,404)
    assert grade(entries[1],1,200)["verdictIntent"] is None
    result=grade(entries[2],2,200)["verdictIntent"]
    assert result["args"][1:3]==[bob,"2"]
    assert request("GET",internal+"/verdict-intent",auth=OP)["verdictIntent"]==result
    sign(4,result,fail="evaluator signer required")
    tx=sign(2,result)
    assert request("GET",bounty+"/report")["reveal"]["state"]=="sealed"
    observe("verdict",approval,tx)
    report=request("GET",bounty+"/report")
    assert report["leaderboard"][0]["revision"]==2 and report["leaderboard"][0]["walletAddress"]==bob
    bundle=request("GET",report["reveal"]["bundleUrl"])
    import base64
    committed=hashlib.sha256(b"arena-final-v1\x00"+bytes.fromhex(bundle["salt"])+base64.b64decode(bundle["bundleBytes"])).hexdigest()
    assert committed==report["finalCasesCommitment"]
    before=balance(bob)
    payout=call(4,"ClaimPrize",approval)
    assert request("GET",bounty)["state"]=="claimable"
    observe("claim",approval,payout)
    observe("claim",approval,payout)
    call(4,"ClaimPrize",approval,fail="claim denied")
    assert request("GET",bounty)["state"]=="paid" and balance(bob)-before==1_000_000
    assert balance(escrow)==0
    assert len(request("GET","/v1/activity")["items"])==7
    print(f"PASS latest eligible revision, sealed reveal, single local payout {before} -> {balance(bob)} atomic USDCm",flush=True)
    print("PASS Gin + PostgreSQL + signed gnodev receipts; proposer, tester and scores are fixtures",flush=True)


env={**os.environ,"ARENA_OPERATOR":operator,"ARENA_ACC":acc,"ARENA_EVALUATOR":evaluator,
     "ARENA_ESCROW":escrow,"ARENA_OPERATOR_TOKEN":OP,"ARENA_RUNNER_TOKEN":RUNNER,"ARENA_LISTEN":urlsplit(API).netloc,"GIN_MODE":"release"}
with subprocess.Popen([os.environ["ARENA_BINARY"]], env=env) as server:
    try:
        for _ in range(100):
            try:
                request("GET","/healthz")
                break
            except urllib.error.URLError:
                assert server.poll() is None
                time.sleep(0.1)
        scenario()
    finally:
        server.terminate()
