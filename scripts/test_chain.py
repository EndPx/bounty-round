from gno_fixture import *

configure()
# One-time configuration: a second Configure by the operator is denied.
call(0, "Configure", acc, evaluator, fail="configuration denied")
now = int(time.time())
cutoff = now + 30
sha = "b" * 64
report = "d" * 64
approval = ["round", 1, creator, sha, report, 1_000_000, cutoff, cutoff+60, cutoff+120, cutoff]
call(0, "ApproveRevision", *approval, fail="ACC signer required")
call(1, "ApproveRevision", *approval)
call(1, "ApproveRevision", *approval, fail="approval already issued")
call(3, "FundAndOpen", "round:1", sha, fail="allowance")
call(4, "RevokeApproval", "round:1", fail="revocation denied")
call(3, "RevokeApproval", "round:1")
call(3, "FundAndOpen", "round:1", sha, fail="funding denied")
approval[1] = 2
call(1, "ApproveRevision", *approval)
call(3, "Approve", escrow, 2_000_000, realm=TOKEN)
call(3, "FundAndOpen", "round:2", report, fail="funding denied")
call(4, "FundAndOpen", "round:2", sha, fail="funding denied")
call(3, "FundAndOpen", "round:2", sha)
assert balance(escrow) == 1_000_000
second = ["refund", 1, creator, sha, report, 1_000_000, cutoff, cutoff+60, cutoff+120, cutoff]
call(1, "ApproveRevision", *second)
call(3, "FundAndOpen", "refund:1", sha)
assert balance(escrow) == 2_000_000
call(4, "RegisterEntry", "round:2", "artifact", sha, 1)
call(4, "RegisterEntry", "round:2", "replacement", report, 2)
call(5, "RegisterEntry", "round:2", "carol", sha, 1)
# Role bounds: the creator cannot enter their own round, and only the
# evaluator signer may publish a verdict. A claim before any verdict fails.
call(3, "RegisterEntry", "round:2", "creator-entry", sha, 1, fail="registration closed")
call(3, "PublishVerdict", "round:2", bob, 2, report, report, fail="evaluator signer required")
call(4, "ClaimPrize", "round:2", fail="claim denied")
call(2, "PublishVerdict", "round:2", bob, 2, report, report, fail="verdict denied")
wait_until(cutoff+2)
call(4, "RegisterEntry", "round:2", "late", sha, 3, fail="registration closed")
call(2, "PublishVerdict", "round:2", bob, 1, sha, report, fail="winner entry mismatch")
call(2, "PublishVerdict", "round:2", bob, 2, report, report)
call(5, "ClaimPrize", "round:2", fail="claim denied")
# Refund is creator-only and unavailable while a winner can still claim.
call(4, "Refund", "round:2", fail="refund denied")
call(3, "Refund", "round:2", fail="refund unavailable")
before = balance(bob)
escrow_before = balance(escrow)
call(4, "ClaimPrize", "round:2")
assert balance(bob) == before+1_000_000 and balance(escrow) == escrow_before-1_000_000
# Idempotent settlement: a duplicate claim fails and moves nothing (rollback
# leaves the settled state and every balance exactly as after the first claim).
call(4, "ClaimPrize", "round:2", fail="claim denied")
assert balance(bob) == before+1_000_000 and balance(escrow) == escrow_before-1_000_000
call(3, "Refund", "round:2", fail="refund unavailable")
before = balance(creator)
call(2, "PublishVerdict", "refund:1", "", 0, "", report)
call(4, "Refund", "refund:1", fail="refund denied")
call(3, "Refund", "refund:1")
assert balance(creator) == before+1_000_000 and balance(escrow) == 0
# Duplicate refund fails atomically: no balance moves on the failed retry.
call(3, "Refund", "refund:1", fail="refund unavailable")
assert balance(creator) == before+1_000_000 and balance(escrow) == 0
print("PASS Gno RPC: signer, duplicate approval, revoke, allowance, revision, cutoff, latest verdict, isolated claim/refund and balances")
