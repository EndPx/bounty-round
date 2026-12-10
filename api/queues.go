package api

import (
	"database/sql"
	"errors"

	"github.com/gin-gonic/gin"
)

func (s *Server) reviewQueue(c *gin.Context, tx *sql.Tx) (int, any, error) {
	if err := s.platform(c, false); err != nil {
		return 0, nil, err
	}
	rows, err := rowJSON(c.Request.Context(), tx, `SELECT coalesce(jsonb_agg(item),'[]') FROM (
SELECT jsonb_build_object('draftId',r.draft_id,'revisionId',r.id,'revision',r.version,'proposalSha256',r.proposal_sha256,'proposal',r.proposal_json) item
FROM draft_revisions r WHERE state='grader_setup'
AND version=(SELECT max(other.version) FROM draft_revisions other WHERE other.draft_id=r.draft_id)
ORDER BY r.id LIMIT 30) next`)
	return 200, gin.H{"items": rows}, err
}

func (s *Server) takePreflight(c *gin.Context, tx *sql.Tx) (int, any, error) {
	if err := s.platform(c, true); err != nil {
		return 0, nil, err
	}
	ctx := c.Request.Context()
	// The MVP runner has one slot. An expired lease can be recovered on restart.
	if _, err := tx.ExecContext(ctx, "SELECT pg_advisory_xact_lock(86206402)"); err != nil {
		return 0, nil, err
	}
	var active bool
	if err := tx.QueryRowContext(ctx, `SELECT EXISTS(SELECT FROM preflight_runs WHERE state='running' AND lease_expires_at>now())`).Scan(&active); err != nil {
		return 0, nil, err
	}
	if active {
		return 200, gin.H{"job": nil}, nil
	}
	var id string
	err := tx.QueryRowContext(ctx, `SELECT f.id FROM preflight_runs f JOIN grader_packages p ON p.id=f.grader_package_id
JOIN draft_revisions r ON r.id=p.draft_revision_id
WHERE (f.state='queued' OR (f.state='running' AND f.lease_expires_at<=now()))
AND r.state='under_review' AND (r.frozen_manifest->>'expires')::bigint>extract(epoch FROM now())
AND r.version=(SELECT max(latest.version) FROM draft_revisions latest WHERE latest.draft_id=r.draft_id)
ORDER BY f.id LIMIT 1 FOR UPDATE OF f,r SKIP LOCKED`).Scan(&id)
	if errors.Is(err, sql.ErrNoRows) {
		return 200, gin.H{"job": nil}, nil
	}
	if err != nil {
		return 0, nil, err
	}
	var lease string
	err = tx.QueryRowContext(ctx, "UPDATE preflight_runs SET state='running',lease_expires_at=now()+interval '10 minutes',lease_id=gen_random_uuid() WHERE id=$1 RETURNING lease_id", id).Scan(&lease)
	if err != nil {
		return 0, nil, err
	}
	job, err := rowJSON(ctx, tx, `SELECT jsonb_build_object('preflightRunId',f.id,'leaseId',f.lease_id,'leaseExpiresAt',f.lease_expires_at,
'manifestSha256',r.manifest_sha256,'graderPackageSha256',p.package_sha256,'checkerRuntimeDigest',p.checker_runtime_digest,'publicChallenge',r.proposal_json,
'publicCases',convert_from(pub.contents,'UTF8')::jsonb,'finalCases',convert_from(sealed.contents,'UTF8')::jsonb)
FROM preflight_runs f JOIN grader_packages p ON p.id=f.grader_package_id JOIN draft_revisions r ON r.id=p.draft_revision_id
JOIN grader_suites pub ON pub.id=p.public_suite_id JOIN grader_suites sealed ON sealed.id=p.private_bundle_ref
WHERE f.id=$1`, id)
	return 200, gin.H{"job": job}, err
}

func (s *Server) broadcastACC(c *gin.Context, tx *sql.Tx) (int, any, error) {
	if err := s.platform(c, false); err != nil {
		return 0, nil, err
	}
	var req struct {
		TxHash string `json:"txHash"`
	}
	if err := decode(c, &req); err != nil {
		return 0, nil, err
	}
	if !isHash(req.TxHash) {
		return 0, nil, invalid("Expected transaction hash")
	}
	var hash sql.NullString
	var state string
	id := c.Param("id")
	ctx := c.Request.Context()
	err := tx.QueryRowContext(ctx, "SELECT tx_hash,state FROM approval_jobs WHERE approval_onchain_id=$1 FOR UPDATE", id).Scan(&hash, &state)
	if err != nil {
		return 0, nil, err
	}
	if hash.Valid && hash.String == req.TxHash {
		return 200, gin.H{"state": state, "txHash": hash.String}, nil
	}
	if state != "queued" {
		return 0, nil, conflict("APPROVAL_UNRESOLVED", "Reconcile the existing transaction before sending another")
	}
	_, err = tx.ExecContext(ctx, "UPDATE approval_jobs SET tx_hash=$2,state='broadcast' WHERE approval_onchain_id=$1", id, req.TxHash)
	return 200, gin.H{"state": "broadcast", "txHash": req.TxHash}, err
}
