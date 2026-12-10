package api

import (
	"database/sql"
	"encoding/json"
	"errors"
	"strconv"
	"time"

	"github.com/gin-gonic/gin"
)

var eventKinds = map[string]string{"approval": "Approval", "revocation": "Revocation", "funding": "Funding", "registration": "Registration", "verdict": "Verdict", "claim": "Claim", "refund": "Refund"}

func mismatch() error {
	return conflict("RECEIPT_MISMATCH", "Receipt does not match the expected chain action")
}

type approvalRecord struct {
	job, revision, manifestSHA, reportSHA, state string
	manifest                                     manifest
}

func (s *Server) receipt(c *gin.Context, tx *sql.Tx) (int, any, error) {
	var req struct {
		TxHash     string `json:"txHash"`
		Kind       string `json:"kind"`
		ApprovalID string `json:"approvalId"`
	}
	if err := decode(c, &req); err != nil {
		return 0, nil, err
	}
	if !isHash(req.TxHash) || eventKinds[req.Kind] == "" || len(req.ApprovalID) > 64 {
		return 0, nil, invalid("Invalid receipt reference")
	}
	ctx := c.Request.Context()
	var a approvalRecord
	var raw []byte
	var broadcast sql.NullString
	var roundID sql.NullString
	err := tx.QueryRowContext(ctx, `SELECT a.id,r.id,a.manifest_sha256,a.report_sha256,a.state,r.frozen_manifest,b.id,a.tx_hash
FROM approval_jobs a JOIN draft_revisions r ON r.id=a.draft_revision_id JOIN bounty_drafts d ON d.id=r.draft_id
LEFT JOIN bounties b ON b.approval_job_id=a.id
WHERE a.approval_onchain_id=$1 FOR UPDATE OF d,r,a`, req.ApprovalID).Scan(&a.job, &a.revision, &a.manifestSHA, &a.reportSHA, &a.state, &raw, &roundID, &broadcast)
	if err != nil {
		return 0, nil, err
	}
	if err = json.Unmarshal(raw, &a.manifest); err != nil {
		return 0, nil, err
	}
	if !roundID.Valid {
		if _, err = s.draftAccess(c, tx, a.manifest.Draft, false); err != nil {
			return 0, nil, err
		}
	}
	var storedJob, kind, status string
	err = tx.QueryRowContext(ctx, "SELECT approval_job_id,action,status FROM chain_receipts WHERE chain_id=$1 AND tx_hash=$2", s.cfg.ChainID, req.TxHash).Scan(&storedJob, &kind, &status)
	if err == nil {
		if storedJob != a.job || kind != req.Kind {
			return 0, nil, mismatch()
		}
		if status == "confirmed" {
			return s.receiptStatusByHash(c, tx, req.TxHash)
		}
	} else if !errors.Is(err, sql.ErrNoRows) {
		return 0, nil, err
	}
	proof, err := s.chain.Receipt(ctx, req.TxHash)
	if errors.Is(err, ErrPending) {
		return 202, gin.H{"txHash": req.TxHash, "kind": req.Kind, "state": "pending"}, nil
	}
	if err != nil {
		return 0, nil, apiError{503, "CHAIN_UNAVAILABLE", "Receipt lookup unavailable"}
	}
	if !proof.Success || proof.ChainID != s.cfg.ChainID {
		return 0, nil, mismatch()
	}
	var event map[string]string
	for _, e := range proof.Events {
		if e.Path == s.arena && e.Kind == eventKinds[req.Kind] && e.Fields["id"] == req.ApprovalID {
			if event != nil {
				return 0, nil, mismatch()
			}
			event = e.Fields
		}
	}
	if event == nil {
		return 0, nil, mismatch()
	}
	var entryID *string
	switch req.Kind {
	case "approval":
		m := a.manifest
		if (a.state != "queued" && a.state != "broadcast") || (broadcast.Valid && broadcast.String != req.TxHash) {
			return 0, nil, mismatch()
		}
		if !matches(event, map[string]string{"draftId": m.Draft, "revision": strconv.Itoa(m.Version), "creator": m.Creator, "manifestSha256": a.manifestSHA, "reportSha256": a.reportSHA, "tokenPath": s.token, "amountAtomic": m.Amount, "cutoff": decimal(m.Cutoff), "grading": decimal(m.Grading), "claim": decimal(m.Claim), "expires": decimal(m.Expires), "signer": s.cfg.ACC}) || proof.Time.Unix() >= m.Expires {
			return 0, nil, mismatch()
		}
		_, err = tx.ExecContext(ctx, "UPDATE approval_jobs SET state='confirmed',tx_hash=$2 WHERE id=$1", a.job, req.TxHash)
		if err == nil {
			_, err = tx.ExecContext(ctx, "UPDATE draft_revisions SET state='approved' WHERE id=$1", a.revision)
		}
	case "revocation":
		if a.state != "confirmed" || event["manifestSha256"] != a.manifestSHA || (event["signer"] != a.manifest.Creator && event["signer"] != s.cfg.Operator) {
			return 0, nil, mismatch()
		}
		_, err = tx.ExecContext(ctx, "UPDATE approval_jobs SET state='revoked' WHERE id=$1", a.job)
		if err == nil {
			_, err = tx.ExecContext(ctx, "UPDATE draft_revisions SET state='revoked' WHERE id=$1", a.revision)
		}
	case "funding":
		m := a.manifest
		if a.state != "confirmed" || proof.Time.Unix() >= m.Expires || !s.transfer(a, proof, event, m.Creator, s.cfg.Escrow) {
			return 0, nil, mismatch()
		}
		n, _ := amount(m.Amount)
		err = tx.QueryRowContext(ctx, `INSERT INTO bounties(approval_job_id,chain_id,realm_path,onchain_bounty_id,state,prize_token_path,prize_amount_atomic,cutoff_at,grading_at,claim_at)
VALUES($1,$2,$3,$4,'open',$5,$6,$7,$8,$9) RETURNING id`, a.job, s.cfg.ChainID, s.arena, req.ApprovalID, s.token, n, time.Unix(m.Cutoff, 0), time.Unix(m.Grading, 0), time.Unix(m.Claim, 0)).Scan(&roundID)
		if err == nil {
			_, err = tx.ExecContext(ctx, "UPDATE approval_jobs SET state='funded' WHERE id=$1", a.job)
		}
		if err == nil {
			_, err = tx.ExecContext(ctx, "UPDATE draft_revisions SET state='funded' WHERE id=$1", a.revision)
		}
	default:
		if !roundID.Valid {
			return 0, nil, mismatch()
		}
		entryID, err = s.applyRoundReceipt(c, tx, a, roundID.String, req.Kind, req.TxHash, proof, event)
	}
	if err != nil {
		return 0, nil, err
	}
	_, err = tx.ExecContext(ctx, `INSERT INTO chain_receipts(draft_revision_id,approval_job_id,bounty_id,entry_id,chain_id,tx_hash,action,status,block_height,evidence)
VALUES($1,$2,$3,$4,$5,$6,$7,'confirmed',$8,$9)`, a.revision, a.job, roundID, entryID, proof.ChainID, req.TxHash, req.Kind, proof.Height, canonical(event))
	if err != nil {
		return 0, nil, err
	}
	return s.receiptStatusByHash(c, tx, req.TxHash)
}

func decimal(n int64) string { return strconv.FormatInt(n, 10) }

func matches(event, want map[string]string) bool {
	for k, v := range want {
		if got, ok := event[k]; !ok || got != v {
			return false
		}
	}
	return true
}

func (s *Server) transfer(a approvalRecord, proof Receipt, event map[string]string, from, to string) bool {
	if !matches(event, map[string]string{"manifestSha256": a.manifestSHA, "tokenPath": s.token, "amountAtomic": a.manifest.Amount, "from": from, "to": to}) {
		return false
	}
	for _, e := range proof.Events {
		if e.Kind == "Transfer" && e.Path == "gno.land/p/nt/grc20/v0" && matches(e.Fields, map[string]string{"token": s.token + ".USDCm.0000000", "from": from, "to": to, "value": a.manifest.Amount}) {
			return true
		}
	}
	return false
}

func (s *Server) applyRoundReceipt(c *gin.Context, tx *sql.Tx, a approvalRecord, id, kind, hash string, proof Receipt, e map[string]string) (*string, error) {
	ctx := c.Request.Context()
	m := a.manifest
	var state, winner, verdict string
	err := tx.QueryRowContext(ctx, "SELECT state,coalesce(winner_address,''),coalesce(verdict_report_sha256,'') FROM bounties WHERE id=$1 FOR UPDATE", id).Scan(&state, &winner, &verdict)
	if err != nil {
		return nil, err
	}
	now := proof.Time.Unix()
	switch kind {
	case "registration":
		rev, err1 := strconv.Atoi(e["revision"])
		seq, err2 := strconv.ParseInt(e["sequence"], 10, 64)
		artifact := e["artifactId"]
		if state != "open" || now >= m.Cutoff || err1 != nil || err2 != nil || rev < 1 || seq < 1 || !isUUID(artifact) || !isWallet(e["wallet"]) {
			return nil, mismatch()
		}
		var entry string
		err = tx.QueryRowContext(ctx, `INSERT INTO entries(bounty_id,artifact_id,wallet_address,revision,registration_seq,register_tx_hash)
SELECT bounty_id,id,declared_wallet,$5,$6,$7 FROM entry_artifacts WHERE id=$1 AND bounty_id=$2 AND declared_wallet=$3 AND source_sha256=$4 AND expires_at>$8
ON CONFLICT DO NOTHING RETURNING id`, artifact, id, e["wallet"], e["sourceSha256"], rev, seq, hash, proof.Time).Scan(&entry)
		if errors.Is(err, sql.ErrNoRows) {
			return nil, mismatch()
		}
		return &entry, err
	case "verdict":
		if state != "open" || now < m.Cutoff || now >= m.Grading || e["signer"] != s.cfg.Evaluator {
			return nil, mismatch()
		}
		result, err := finalResult(ctx, tx, id, m.Package)
		if err != nil {
			return nil, err
		}
		if !matches(e, map[string]string{"reportSha256": result.Digest, "wallet": result.Winner.Wallet, "sourceSha256": result.Winner.Source, "revision": strconv.Itoa(result.Winner.Revision)}) {
			return nil, mismatch()
		}
		newState := "claimable"
		if result.Winner.Wallet == "" {
			newState = "refundable"
		}
		_, err = tx.ExecContext(ctx, "UPDATE bounties SET state=$2,winner_address=nullif($3,''),verdict_report_sha256=$4 WHERE id=$1", id, newState, result.Winner.Wallet, result.Digest)
		return nil, err
	case "claim":
		if state != "claimable" || winner == "" || now >= m.Claim || !s.transfer(a, proof, e, s.cfg.Escrow, winner) {
			return nil, mismatch()
		}
		_, err = tx.ExecContext(ctx, "UPDATE bounties SET state='paid' WHERE id=$1", id)
	case "refund":
		eligible := state == "refundable" || (state == "open" && now >= m.Grading) || (state == "claimable" && now >= m.Claim)
		if !eligible || !s.transfer(a, proof, e, s.cfg.Escrow, m.Creator) {
			return nil, mismatch()
		}
		_, err = tx.ExecContext(ctx, "UPDATE bounties SET state='refunded' WHERE id=$1", id)
	}
	return nil, err
}

func (s *Server) receiptStatus(c *gin.Context, tx *sql.Tx) (int, any, error) {
	return s.receiptStatusByHash(c, tx, c.Param("txHash"))
}

func (s *Server) receiptStatusByHash(c *gin.Context, tx *sql.Tx, digest string) (int, any, error) {
	ctx := c.Request.Context()
	if !isHash(digest) {
		return 0, nil, missing()
	}
	var draft string
	var public bool
	err := tx.QueryRowContext(ctx, `SELECT r.draft_id,EXISTS(SELECT FROM bounties b WHERE b.approval_job_id=x.approval_job_id)
FROM chain_receipts x JOIN draft_revisions r ON r.id=x.draft_revision_id WHERE x.chain_id=$1 AND x.tx_hash=$2`, s.cfg.ChainID, digest).Scan(&draft, &public)
	if err != nil {
		return 0, nil, err
	}
	if !public {
		if _, err = s.draftAccess(c, tx, draft, false); err != nil {
			return 0, nil, err
		}
	}
	out, err := rowJSON(ctx, tx, `SELECT jsonb_build_object('kind',action,'txHash',tx_hash,'state',status,'chainId',chain_id,'blockHeight',block_height::text,'evidence',evidence)
FROM chain_receipts WHERE chain_id=$1 AND tx_hash=$2`, s.cfg.ChainID, digest)
	return 200, out, err
}
