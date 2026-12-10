package api

import (
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"errors"
	"strconv"
	"time"

	"github.com/gin-gonic/gin"
)

type suiteRequest struct {
	Visibility string    `json:"visibility"`
	Cases      []example `json:"cases"`
}

func (s *Server) stageSuite(c *gin.Context, tx *sql.Tx) (int, any, error) {
	if err := s.platform(c, false); err != nil {
		return 0, nil, err
	}
	id := c.Param("revisionId")
	if !isUUID(id) {
		return 0, nil, missing()
	}
	var req suiteRequest
	if err := decode(c, &req); err != nil {
		return 0, nil, err
	}
	if !validExamples(req.Cases) || (req.Visibility != "public" && req.Visibility != "private") {
		return 0, nil, invalid("Invalid suite")
	}
	b, err := normalizeJSON(canonical(req.Cases))
	if err != nil {
		return 0, nil, err
	}
	var result string
	err = tx.QueryRowContext(c.Request.Context(), `INSERT INTO grader_suites(draft_revision_id,visibility,contents)
SELECT id,$2,$3 FROM draft_revisions WHERE id=$1 AND state='grader_setup' RETURNING id`, id, req.Visibility, b).Scan(&result)
	return 201, gin.H{"suiteId": result}, err
}

func (s *Server) bindPackage(c *gin.Context, tx *sql.Tx) (int, any, error) {
	if err := s.platform(c, false); err != nil {
		return 0, nil, err
	}
	id := c.Param("revisionId")
	ctx := c.Request.Context()
	var req struct {
		Proposal string `json:"proposalSha256"`
		Private  string `json:"privateFinalSuiteId"`
		Public   string `json:"publicSuiteId"`
	}
	if err := decode(c, &req); err != nil {
		return 0, nil, err
	}
	if !isUUID(id) || !isUUID(req.Private) || !isUUID(req.Public) || !isHash(req.Proposal) {
		return 0, nil, invalid("Invalid package references")
	}
	var m manifest
	var raw []byte
	var state string
	err := tx.QueryRowContext(ctx, `SELECT r.draft_id,r.version,d.creator_address,r.proposal_sha256,r.proposal_json,r.state
FROM draft_revisions r JOIN bounty_drafts d ON d.id=r.draft_id WHERE r.id=$1 FOR UPDATE OF d,r`, id).Scan(&m.Draft, &m.Version, &m.Creator, &m.Proposal, &raw, &state)
	if err != nil {
		return 0, nil, err
	}
	if m.Proposal != req.Proposal {
		return 0, nil, conflict("REVISION_MISMATCH", "Proposal digest differs")
	}
	var oldPrivate, oldPublic, pid, manifestDigest string
	runtimeDigest := s.runtimeDigest()
	err = tx.QueryRowContext(ctx, `SELECT p.id,p.private_bundle_ref,p.public_suite_id,p.package_sha256,p.final_cases_commitment,r.manifest_sha256,p.checker_runtime_digest
FROM grader_packages p JOIN draft_revisions r ON r.id=p.draft_revision_id WHERE p.draft_revision_id=$1`, id).Scan(&pid, &oldPrivate, &oldPublic, &m.Package, &m.Commitment, &manifestDigest, &runtimeDigest)
	result := func() gin.H {
		return gin.H{"graderPackageId": pid, "graderPackageSha256": m.Package, "finalCasesCommitment": m.Commitment, "manifestSha256": manifestDigest, "checkerRuntimeDigest": runtimeDigest}
	}
	if err == nil {
		if oldPrivate != req.Private || oldPublic != req.Public {
			return 0, nil, conflict("PACKAGE_LOCKED", "Revision already has a package")
		}
		return 200, result(), nil
	}
	if !errors.Is(err, sql.ErrNoRows) {
		return 0, nil, err
	}
	if state != "grader_setup" {
		return 0, nil, conflict("GRADER_PACKAGE_NOT_READY", "Revision is not awaiting setup")
	}
	var p proposal
	if err = json.Unmarshal(raw, &p); err != nil {
		return 0, nil, err
	}
	var private, public []byte
	err = tx.QueryRowContext(ctx, `SELECT a.contents,b.contents FROM grader_suites a, grader_suites b
WHERE a.id=$1 AND b.id=$2 AND a.draft_revision_id=$3 AND b.draft_revision_id=$3 AND a.visibility='private' AND b.visibility='public'`, req.Private, req.Public, id).Scan(&private, &public)
	if err != nil {
		return 0, nil, err
	}
	published, err := normalizeJSON(canonical(p.Scoring.Examples))
	if err != nil {
		return 0, nil, err
	}
	if hash(published) != hash(public) {
		return 0, nil, invalid("Public suite differs from proposal examples")
	}
	salt := randomBytes()
	m.Commitment = commitment(salt, private)
	publicDigest := hash(public)
	m.Package = hash(canonical([]string{id, Checker, runtimeDigest, publicDigest, m.Commitment}))
	m.Chain, m.Token, m.Amount = s.cfg.ChainID, s.token, p.Prize.Amount
	m.Cutoff = p.Cutoff.Unix()
	if m.Cutoff <= time.Now().Unix() {
		return 0, nil, conflict("REVISION_MISMATCH", "Cutoff has passed")
	}
	m.Expires = m.Cutoff
	m.Grading = m.Cutoff + 3600
	m.Claim = m.Grading + 86400
	m.Ranking = "all public and >=1 final; final matches descending, registration sequence ascending"
	mBytes := canonical(m)
	manifestDigest = hash(mBytes)
	err = tx.QueryRowContext(ctx, `INSERT INTO grader_packages(draft_revision_id,platform_actor_id,checker_version,package_sha256,checker_runtime_digest,public_cases_digest,final_cases_commitment,final_cases_digest,private_bundle_ref,public_suite_id,salt)
VALUES($1,'operator',$2,$3,$4,$5,$6,$7,$8,$9,$10) ON CONFLICT DO NOTHING RETURNING id`, id, Checker, m.Package, runtimeDigest, publicDigest, m.Commitment, hash(private), req.Private, req.Public, salt).Scan(&pid)
	if errors.Is(err, sql.ErrNoRows) {
		return 0, nil, conflict("SUITE_ALREADY_BOUND", "Each revision requires fresh final cases")
	}
	if err != nil {
		return 0, nil, err
	}
	_, err = tx.ExecContext(ctx, "UPDATE draft_revisions SET frozen_manifest=$2,manifest_sha256=$3,state='under_review' WHERE id=$1", id, mBytes, manifestDigest)
	return 201, result(), err
}

func commitment(salt, bundle []byte) string {
	data := append([]byte("arena-final-v1\x00"), salt...)
	return hash(append(data, bundle...))
}

func (s *Server) queuePreflight(c *gin.Context, tx *sql.Tx) (int, any, error) {
	if err := s.platform(c, false); err != nil {
		return 0, nil, err
	}
	var req struct {
		Package string `json:"graderPackageId"`
		Attempt int    `json:"attempt"`
	}
	if err := decode(c, &req); err != nil {
		return 0, nil, err
	}
	if !isUUID(req.Package) || req.Attempt < 1 || req.Attempt > 2 {
		return 0, nil, invalid("Invalid preflight reference")
	}
	ctx := c.Request.Context()
	var state, run string
	err := tx.QueryRowContext(ctx, `SELECT r.state FROM grader_packages p JOIN draft_revisions r ON r.id=p.draft_revision_id WHERE p.id=$1 FOR UPDATE OF r`, req.Package).Scan(&state)
	if err != nil {
		return 0, nil, err
	}
	err = tx.QueryRowContext(ctx, "SELECT id FROM preflight_runs WHERE grader_package_id=$1 AND attempt=$2", req.Package, req.Attempt).Scan(&run)
	if err == nil {
		return 200, gin.H{"preflightRunId": run}, nil
	}
	if !errors.Is(err, sql.ErrNoRows) {
		return 0, nil, err
	}
	if state != "under_review" {
		return 0, nil, conflict("GRADER_PACKAGE_NOT_READY", "Revision is not under review")
	}
	if req.Attempt == 2 {
		var previous string
		if err = tx.QueryRowContext(ctx, "SELECT state FROM preflight_runs WHERE grader_package_id=$1 AND attempt=1", req.Package).Scan(&previous); err != nil || previous != "retry" {
			return 0, nil, conflict("PREFLIGHT_NOT_RETRYABLE", "First attempt must record a retryable failure")
		}
	}
	err = tx.QueryRowContext(ctx, "INSERT INTO preflight_runs(grader_package_id,attempt,state,policy_version) VALUES($1,$2,'queued',$3) RETURNING id", req.Package, req.Attempt, Checker).Scan(&run)
	return 202, gin.H{"preflightRunId": run}, err
}

type preflightChecks struct {
	Solver   string `json:"solver"`
	Negative string `json:"negative"`
	Replay   string `json:"replay"`
}

func (s *Server) finishPreflight(c *gin.Context, tx *sql.Tx) (int, any, error) {
	if err := s.platform(c, true); err != nil {
		return 0, nil, err
	}
	id := c.Param("id")
	if !isUUID(id) {
		return 0, nil, missing()
	}
	var req struct {
		Manifest       string          `json:"manifestSha256"`
		Package        string          `json:"graderPackageSha256"`
		Checks         preflightChecks `json:"checks"`
		Lease          string          `json:"leaseId"`
		Infrastructure bool            `json:"infrastructureFailure"`
		Runtime        string          `json:"checkerRuntimeDigest,omitempty"`
	}
	if err := decode(c, &req); err != nil {
		return 0, nil, err
	}
	for _, check := range []string{req.Checks.Solver, req.Checks.Negative, req.Checks.Replay} {
		if check != "passed" && check != "failed" && !(req.Infrastructure && check == "") {
			return 0, nil, invalid("Invalid preflight checks")
		}
	}
	ctx := c.Request.Context()
	var rid, pid, manifestSHA, pkgSHA, state, previous, reviewState, lease, runtimeDigest string
	var activeLease bool
	var raw []byte
	err := tx.QueryRowContext(ctx, `SELECT r.id,p.id,r.manifest_sha256,p.package_sha256,f.state,coalesce(f.report_sha256,''),r.frozen_manifest,r.state,coalesce(f.lease_id::text,''),coalesce(f.lease_expires_at>now(),false),p.checker_runtime_digest
FROM preflight_runs f JOIN grader_packages p ON p.id=f.grader_package_id
JOIN draft_revisions r ON r.id=p.draft_revision_id JOIN bounty_drafts d ON d.id=r.draft_id
WHERE f.id=$1 FOR UPDATE OF d,r,f`, id).Scan(&rid, &pid, &manifestSHA, &pkgSHA, &state, &previous, &raw, &reviewState, &lease, &activeLease, &runtimeDigest)
	if err != nil {
		return 0, nil, err
	}
	if req.Manifest != manifestSHA || req.Package != pkgSHA {
		return 0, nil, conflict("REVISION_MISMATCH", "Report does not identify the frozen revision")
	}
	if !s.validRuntime(req.Runtime, runtimeDigest) {
		return 0, nil, conflict("REVISION_MISMATCH", "Report runtime differs from the frozen checker")
	}
	report := hash(canonical(req))
	if previous == report {
		return 200, gin.H{"reportSha256": report, "status": state}, nil
	}
	if state != "running" {
		return 0, nil, conflict("PREFLIGHT_FINISHED", "Run already has a result")
	}
	if req.Lease != lease || !activeLease {
		return 0, nil, conflict("PREFLIGHT_LEASE_EXPIRED", "Result requires the active runner lease")
	}
	if reviewState != "under_review" {
		return 0, nil, conflict("REVISION_MISMATCH", "Revision is not under review")
	}
	var m manifest
	if err = json.Unmarshal(raw, &m); err != nil {
		return 0, nil, err
	}
	var latest int
	if err = tx.QueryRowContext(ctx, "SELECT max(version) FROM draft_revisions WHERE draft_id=$1", m.Draft).Scan(&latest); err != nil {
		return 0, nil, err
	}
	if latest != m.Version {
		return 0, nil, conflict("REVISION_MISMATCH", "Result is for a superseded revision")
	}
	passed := !req.Infrastructure && req.Checks == (preflightChecks{"passed", "passed", "passed"})
	state = "failed"
	draftState := "changes_requested"
	if passed {
		var active bool
		err = tx.QueryRowContext(ctx, `SELECT EXISTS(SELECT FROM approval_jobs a JOIN draft_revisions r ON r.id=a.draft_revision_id WHERE r.draft_id=$1 AND r.id<>$2 AND (a.state IN ('queued','broadcast','funded') OR (a.state='confirmed' AND a.approval_expires_at>now())))`, m.Draft, rid).Scan(&active)
		if err != nil {
			return 0, nil, err
		}
		if active || m.Expires <= time.Now().Unix() {
			return 0, nil, conflict("APPROVAL_REQUIRED", "Prior approval is unresolved or cutoff has passed")
		}
		state, draftState = "passed", "approval_pending"
		_, err = tx.ExecContext(ctx, `INSERT INTO approval_jobs(draft_revision_id,grader_package_id,preflight_run_id,manifest_sha256,report_sha256,signer_address,state,approval_onchain_id,approval_expires_at)
VALUES($1,$2,$3,$4,$5,$6,'queued',$7,$8)`, rid, pid, id, manifestSHA, report, s.cfg.ACC, m.Draft+":"+strconv.Itoa(m.Version), time.Unix(m.Expires, 0))
		if err != nil {
			return 0, nil, err
		}
	} else if req.Infrastructure {
		state, draftState = "retry", "under_review"
	}
	_, err = tx.ExecContext(ctx, "UPDATE preflight_runs SET state=$2,report_sha256=$3,checks=$4 WHERE id=$1", id, state, report, canonical(req.Checks))
	if err != nil {
		return 0, nil, err
	}
	_, err = tx.ExecContext(ctx, "UPDATE draft_revisions SET state=$2 WHERE id=$1", rid, draftState)
	return 200, gin.H{"reportSha256": report, "status": state}, err
}

func (s *Server) approvalQueue(c *gin.Context, tx *sql.Tx) (int, any, error) {
	if err := s.platform(c, false); err != nil {
		return 0, nil, err
	}
	rows, err := tx.QueryContext(c.Request.Context(), `SELECT a.approval_onchain_id,a.manifest_sha256,a.report_sha256,r.frozen_manifest
FROM approval_jobs a JOIN draft_revisions r ON r.id=a.draft_revision_id WHERE a.state='queued' AND a.approval_expires_at>now() ORDER BY a.id LIMIT 30`)
	if err != nil {
		return 0, nil, err
	}
	defer rows.Close()
	items := []gin.H{}
	for rows.Next() {
		var id, msha, rsha string
		var raw []byte
		var m manifest
		if err = rows.Scan(&id, &msha, &rsha, &raw); err != nil {
			return 0, nil, err
		}
		if err = json.Unmarshal(raw, &m); err != nil {
			return 0, nil, err
		}
		items = append(items, gin.H{"approvalId": id, "intent": intent(s.arena, "ApproveRevision", m.Draft, strconv.Itoa(m.Version), m.Creator, msha, rsha, m.Amount, strconv.FormatInt(m.Cutoff, 10), strconv.FormatInt(m.Grading, 10), strconv.FormatInt(m.Claim, 10), strconv.FormatInt(m.Expires, 10))})
	}
	return 200, gin.H{"items": items}, rows.Err()
}

func revealBundle(salt, contents []byte) gin.H {
	return gin.H{"salt": hex.EncodeToString(salt), "cases": json.RawMessage(contents), "bundleEncoding": "UTF-8 JSON", "bundleBytes": contents, "checkerVersion": Checker, "runtime": "javascript", "mode": "fixture"}
}

func (s *Server) runtimeDigest() string {
	if s.cfg.RuntimeDigest != "" {
		return s.cfg.RuntimeDigest
	}
	return hash([]byte("fixture:javascript:node22:" + Checker))
}

func (s *Server) validRuntime(reported, frozen string) bool {
	if s.cfg.RuntimeDigest == "" {
		return reported == "" && frozen == s.runtimeDigest()
	}
	return isHash(reported) && reported == frozen && frozen == s.cfg.RuntimeDigest
}
