package api

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"strconv"

	"github.com/gin-gonic/gin"
)

const publicState = `CASE WHEN b.state='open' AND b.grading_at<=now() THEN 'refundable'
WHEN b.state='open' AND b.cutoff_at<=now() THEN 'grading'
WHEN b.state='claimable' AND b.claim_at<=now() THEN 'refundable' ELSE b.state END`

const roundJSON = `SELECT b.id, ` + publicState + ` AS state,
jsonb_build_object('id',b.id,'onchainBountyId',b.onchain_bounty_id,'revision',r.version,'state',` + publicState + `,
'chainId',b.chain_id,'realmPath',b.realm_path,'title',r.proposal_json->'title','brief',r.proposal_json->'brief',
'inputSpec',r.proposal_json->'inputSpec','outputSpec',r.proposal_json->'outputSpec','artwork',r.proposal_json->'artwork','artworkUrl',r.proposal_json->'artworkUrl','scoring',r.proposal_json->'scoring',
'scoringObjective','code-score','manifestSha256',r.manifest_sha256,'graderPackageSha256',p.package_sha256,
'finalCasesCommitment',p.final_cases_commitment,'cutoffAt',b.cutoff_at,'gradingAt',b.grading_at,'claimAt',b.claim_at,
'prize',jsonb_build_object('tokenPath',b.prize_token_path,'symbol','USDCm','decimals',6,'amountAtomic',b.prize_amount_atomic::text),
'entryCount',(SELECT count(DISTINCT e.wallet_address) FROM entries e WHERE e.bounty_id=b.id),
'winnerWallet',b.winner_address,'receipts',coalesce((SELECT jsonb_agg(jsonb_build_object('kind',x.action,'state',x.status,'txHash',x.tx_hash) ORDER BY x.block_height,x.tx_hash)
FROM chain_receipts x WHERE x.approval_job_id=a.id AND x.status='confirmed'),'[]'::jsonb)) AS item
FROM bounties b JOIN approval_jobs a ON a.id=b.approval_job_id JOIN draft_revisions r ON r.id=a.draft_revision_id
JOIN grader_packages p ON p.draft_revision_id=r.id`

const zeroID = "00000000-0000-0000-0000-000000000000"

func cursor(c *gin.Context) (string, error) {
	value := c.DefaultQuery("cursor", zeroID)
	if !isUUID(value) {
		return "", invalid("Invalid cursor")
	}
	return value, nil
}

func page(ctx context.Context, tx *sql.Tx, q string, args ...any) (gin.H, error) {
	rows, err := tx.QueryContext(ctx, q, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	items := []json.RawMessage{}
	var next any
	var last string
	for rows.Next() {
		var id string
		var item json.RawMessage
		if err = rows.Scan(&id, &item); err != nil {
			return nil, err
		}
		if len(items) == 30 {
			next = last
			break
		}
		items = append(items, item)
		last = id
	}
	return gin.H{"items": items, "nextCursor": next}, rows.Err()
}

func (s *Server) bounties(c *gin.Context, tx *sql.Tx) (int, any, error) {
	cur, err := cursor(c)
	if err != nil {
		return 0, nil, err
	}
	state := c.Query("state")
	switch state {
	case "", "open", "grading", "claimable", "paid", "refundable", "refunded":
	default:
		return 0, nil, invalid("Unknown bounty state")
	}
	out, err := page(c.Request.Context(), tx, `SELECT id,item FROM (`+roundJSON+`) r WHERE id>$1 AND ($2='' OR state=$2) ORDER BY id LIMIT 31`, cur, state)
	return 200, out, err
}

func (s *Server) bounty(c *gin.Context, tx *sql.Tx) (int, any, error) {
	id := c.Param("id")
	if !isUUID(id) {
		return 0, nil, missing()
	}
	ctx := c.Request.Context()
	b, err := rowJSON(ctx, tx, `SELECT item FROM (`+roundJSON+` WHERE b.id=$1) r`, id)
	if err != nil {
		return 0, nil, err
	}
	var result map[string]json.RawMessage
	if err = json.Unmarshal(b, &result); err != nil {
		return 0, nil, err
	}
	result["entries"], err = rowJSON(ctx, tx, `SELECT coalesce(jsonb_agg(jsonb_build_object('walletAddress',wallet,'revision',revision,'sourceSha256',digest,'status',CASE WHEN revision=latest THEN 'registered' ELSE 'superseded' END,'txHash',tx) ORDER BY seq),'[]')
FROM (SELECT e.wallet_address wallet,e.revision,e.registration_seq seq,e.register_tx_hash tx,a.source_sha256 digest,max(e.revision) OVER(PARTITION BY e.wallet_address) latest FROM entries e JOIN entry_artifacts a ON a.id=e.artifact_id WHERE e.bounty_id=$1) entries`, id)
	return 200, result, err
}

func (s *Server) stageEntry(c *gin.Context, tx *sql.Tx) (int, any, error) {
	id := c.Param("id")
	if !isUUID(id) {
		return 0, nil, missing()
	}
	var req struct {
		Wallet string `json:"walletAddress"`
		Source string `json:"source"`
	}
	if err := decode(c, &req); err != nil {
		return 0, nil, err
	}
	if !isWallet(req.Wallet) || len(req.Source) == 0 || len(req.Source) > 65536 {
		return 0, nil, invalid("Invalid wallet or JavaScript source size")
	}
	ctx := c.Request.Context()
	var round, creator string
	var open bool
	err := tx.QueryRowContext(ctx, `SELECT b.onchain_bounty_id,d.creator_address,b.state='open' AND b.cutoff_at>now()
FROM bounties b JOIN approval_jobs a ON a.id=b.approval_job_id JOIN draft_revisions r ON r.id=a.draft_revision_id
JOIN bounty_drafts d ON d.id=r.draft_id WHERE b.id=$1 FOR UPDATE OF b`, id).Scan(&round, &creator, &open)
	if err != nil {
		return 0, nil, err
	}
	if !open || creator == req.Wallet {
		return 0, nil, conflict("REGISTRATION_CLOSED", "Wallet or round is ineligible for registration")
	}
	digest := hash([]byte(req.Source))
	var artifact string
	var revision int
	err = tx.QueryRowContext(ctx, `INSERT INTO entry_artifacts(bounty_id,declared_wallet,source_sha256,source_bytes,expires_at)
SELECT id,$2,$3,$4,cutoff_at FROM bounties WHERE id=$1
ON CONFLICT(bounty_id,declared_wallet,source_sha256) DO UPDATE SET expires_at=entry_artifacts.expires_at RETURNING id`, id, req.Wallet, digest, []byte(req.Source)).Scan(&artifact)
	if err != nil {
		return 0, nil, err
	}
	var reg sql.NullInt64
	err = tx.QueryRowContext(ctx, `SELECT coalesce(max(revision),0)+1,max(revision) FILTER(WHERE artifact_id=$3) FROM entries WHERE bounty_id=$1 AND wallet_address=$2`, id, req.Wallet, artifact).Scan(&revision, &reg)
	if err != nil {
		return 0, nil, err
	}
	if reg.Valid {
		return 200, gin.H{"artifactId": artifact, "sourceSha256": digest, "revision": reg.Int64, "status": "registered"}, nil
	}
	return 201, gin.H{"artifactId": artifact, "sourceSha256": digest, "revision": revision, "status": "pending", "registrationIntent": intent(s.arena, "RegisterEntry", round, artifact, digest, strconv.Itoa(revision))}, nil
}

func (s *Server) activity(c *gin.Context, tx *sql.Tx) (int, any, error) {
	cur, err := cursor(c)
	if err != nil {
		return 0, nil, err
	}
	out, err := page(c.Request.Context(), tx, `SELECT x.id,jsonb_build_object('bountyId',b.id,'kind',x.action,'txHash',x.tx_hash,'chainId',x.chain_id,'blockHeight',x.block_height::text)
FROM chain_receipts x JOIN bounties b ON b.approval_job_id=x.approval_job_id
WHERE x.status='confirmed' AND x.id>$1 ORDER BY x.id LIMIT 31`, cur)
	return 200, out, err
}

type score struct {
	Wallet   string `json:"walletAddress"`
	Revision int    `json:"revision"`
	Source   string `json:"sourceSha256"`
	Eligible bool   `json:"eligible"`
	Score    int    `json:"score"`
	Max      int    `json:"maxScore"`
	Rank     *int   `json:"rank"`
	Reason   string `json:"reasonCode"`
	Report   string `json:"reportSha256"`
}

type gradingResult struct {
	Digest string
	Rows   []score
	Winner score
}

func finalResult(ctx context.Context, tx *sql.Tx, id, pkg string) (gradingResult, error) {
	rows, err := tx.QueryContext(ctx, `SELECT e.wallet_address,e.revision,a.source_sha256,v.eligible,v.score,(v.result->>'maxScore')::int,v.result->>'reasonCode',v.report_sha256
FROM (SELECT DISTINCT ON(wallet_address) * FROM entries WHERE bounty_id=$1 ORDER BY wallet_address,revision DESC) e
JOIN entry_artifacts a ON e.artifact_id=a.id LEFT JOIN evaluations v ON v.entry_id=e.id AND v.attempt=1 AND v.package_sha256=$2
ORDER BY v.eligible DESC,v.score DESC,e.registration_seq`, id, pkg)
	if err != nil {
		return gradingResult{}, err
	}
	defer rows.Close()
	out := gradingResult{Rows: []score{}}
	rank := 0
	for rows.Next() {
		var s score
		var eligible sql.NullBool
		var value, max sql.NullInt64
		var reason, report sql.NullString
		err = rows.Scan(&s.Wallet, &s.Revision, &s.Source, &eligible, &value, &max, &reason, &report)
		if err != nil {
			return out, err
		}
		if !eligible.Valid {
			return out, conflict("GRADING_INCOMPLETE", "Every active entry requires a trusted score")
		}
		s.Eligible, s.Score, s.Max, s.Reason, s.Report = eligible.Bool, int(value.Int64), int(max.Int64), reason.String, report.String
		if s.Eligible {
			rank++
			position := rank
			s.Rank = &position
			if rank == 1 {
				out.Winner = s
			}
		}
		out.Rows = append(out.Rows, s)
	}
	out.Digest = hash(canonical(out.Rows))
	return out, rows.Err()
}

func (s *Server) evaluate(c *gin.Context, tx *sql.Tx) (int, any, error) {
	if err := s.platform(c, true); err != nil {
		return 0, nil, err
	}
	id := c.Param("id")
	if !isUUID(id) {
		return 0, nil, missing()
	}
	var req struct {
		Package      string `json:"graderPackageSha256"`
		Artifact     string `json:"artifactId"`
		PublicPassed bool   `json:"publicPassed"`
		FinalMatches int    `json:"finalMatches"`
		Runtime      string `json:"checkerRuntimeDigest,omitempty"`
		Source       string `json:"sourceSha256,omitempty"`
	}
	if err := decode(c, &req); err != nil {
		return 0, nil, err
	}
	if !isUUID(req.Artifact) || !isHash(req.Package) || req.FinalMatches < 0 {
		return 0, nil, invalid("Invalid grading result")
	}
	ctx := c.Request.Context()
	var entry, pkg, round, runtimeDigest, sourceDigest string
	var grading bool
	var max int
	err := tx.QueryRowContext(ctx, `SELECT e.id,p.package_sha256,b.onchain_bounty_id,b.state='open' AND b.cutoff_at<=now() AND b.grading_at>now(),
jsonb_array_length(convert_from(g.contents,'UTF8')::jsonb),p.checker_runtime_digest,artifact.source_sha256
FROM bounties b JOIN approval_jobs a ON a.id=b.approval_job_id JOIN grader_packages p ON p.id=a.grader_package_id JOIN grader_suites g ON g.id=p.private_bundle_ref
JOIN entries e ON e.bounty_id=b.id
JOIN entry_artifacts artifact ON artifact.id=e.artifact_id
WHERE b.id=$1 AND e.artifact_id=$2 AND e.revision=(SELECT max(n.revision) FROM entries n WHERE n.bounty_id=b.id AND n.wallet_address=e.wallet_address) FOR UPDATE OF b`, id, req.Artifact).Scan(&entry, &pkg, &round, &grading, &max, &runtimeDigest, &sourceDigest)
	if err != nil {
		return 0, nil, err
	}
	if !grading || pkg != req.Package {
		return 0, nil, conflict("REVISION_MISMATCH", "Evaluation must match active entry and frozen suite during grading")
	}
	if !s.validRuntime(req.Runtime, runtimeDigest) || (s.cfg.RuntimeDigest != "" && req.Source != sourceDigest) {
		return 0, nil, conflict("REVISION_MISMATCH", "Score must identify the frozen runtime and registered source")
	}
	if req.FinalMatches > max {
		return 0, nil, invalid("Score exceeds final case count")
	}
	eligible := req.PublicPassed && req.FinalMatches > 0
	reason := "eligible"
	if !req.PublicPassed {
		reason = "public_case_failed"
	} else if !eligible {
		reason = "no_final_matches"
	}
	report := hash(canonical(req))
	var previous string
	err = tx.QueryRowContext(ctx, "SELECT report_sha256 FROM evaluations WHERE entry_id=$1 AND attempt=1", entry).Scan(&previous)
	if err == nil && previous != report {
		return 0, nil, conflict("RESULT_LOCKED", "Entry already has an evaluation")
	}
	if errors.Is(err, sql.ErrNoRows) {
		_, err = tx.ExecContext(ctx, `INSERT INTO evaluations(entry_id,attempt,package_sha256,state,score,eligible,report_sha256,result)
VALUES($1,1,$2,'passed',$3,$4,$5,$6)`, entry, pkg, req.FinalMatches, eligible, report, canonical(gin.H{"maxScore": max, "reasonCode": reason}))
	}
	if err != nil {
		return 0, nil, err
	}
	out := gin.H{"reportSha256": report, "verdictIntent": nil}
	result, err := finalResult(ctx, tx, id, pkg)
	var e apiError
	if errors.As(err, &e) && e.code == "GRADING_INCOMPLETE" {
		return 200, out, nil
	}
	if err != nil {
		return 0, nil, err
	}
	out["verdictIntent"] = s.verdictCall(round, result)
	return 200, out, nil
}

func (s *Server) report(c *gin.Context, tx *sql.Tx) (int, any, error) {
	id := c.Param("id")
	if !isUUID(id) {
		return 0, nil, missing()
	}
	ctx := c.Request.Context()
	var pkg, commitment string
	var verdict sql.NullString
	err := tx.QueryRowContext(ctx, `SELECT p.package_sha256,p.final_cases_commitment,b.verdict_report_sha256 FROM bounties b JOIN approval_jobs a ON a.id=b.approval_job_id JOIN grader_packages p ON p.id=a.grader_package_id WHERE b.id=$1`, id).Scan(&pkg, &commitment, &verdict)
	if err != nil {
		return 0, nil, err
	}
	out := gin.H{"finalCasesCommitment": commitment, "reveal": gin.H{"state": "sealed", "bundleUrl": nil}}
	if !verdict.Valid {
		return 200, out, nil
	}
	result, err := finalResult(ctx, tx, id, pkg)
	if err != nil {
		return 0, nil, err
	}
	if result.Digest != verdict.String {
		return 0, nil, mismatch()
	}
	out["leaderboard"], out["reportSha256"] = result.Rows, result.Digest
	data, err := s.bundleData(c, tx, id)
	if err != nil {
		return 0, nil, err
	}
	if data != nil {
		out["reveal"] = gin.H{"state": "released", "bundleUrl": "/v1/bounties/" + id + "/report/bundle"}
	}
	return 200, out, nil
}

func (s *Server) bundleData(c *gin.Context, tx *sql.Tx, id string) (gin.H, error) {
	var salt, b []byte
	var digest, runtimeDigest string
	err := tx.QueryRowContext(c.Request.Context(), `SELECT p.salt,g.contents,p.final_cases_commitment,p.checker_runtime_digest
FROM bounties b JOIN approval_jobs a ON a.id=b.approval_job_id JOIN grader_packages p ON p.id=a.grader_package_id JOIN grader_suites g ON g.id=p.private_bundle_ref
WHERE b.id=$1 AND b.verdict_report_sha256 IS NOT NULL AND now()>=b.cutoff_at`, id).Scan(&salt, &b, &digest, &runtimeDigest)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	if commitment(salt, b) != digest {
		return nil, nil
	}
	bundle := revealBundle(salt, b)
	bundle["checkerRuntimeDigest"] = runtimeDigest
	if runtimeDigest != hash([]byte("fixture:javascript:node22:"+Checker)) {
		bundle["mode"] = "gvisor-local-model-fixture"
	}
	return bundle, nil
}

func (s *Server) bundle(c *gin.Context, tx *sql.Tx) (int, any, error) {
	id := c.Param("id")
	if !isUUID(id) {
		return 0, nil, missing()
	}
	out, err := s.bundleData(c, tx, id)
	if err != nil {
		return 0, nil, err
	}
	if out == nil {
		return 0, nil, missing()
	}
	return 200, out, nil
}
