package api

import (
	"database/sql"
	"strconv"

	"github.com/gin-gonic/gin"
)

func (s *Server) gradingInputs(c *gin.Context, tx *sql.Tx) (int, any, error) {
	if err := s.platform(c, true); err != nil {
		return 0, nil, err
	}
	id := c.Param("id")
	if !isUUID(id) {
		return 0, nil, missing()
	}
	out, err := rowJSON(c.Request.Context(), tx, `SELECT jsonb_build_object('graderPackageSha256',p.package_sha256,'checkerRuntimeDigest',p.checker_runtime_digest,
'publicCases',convert_from(pub.contents,'UTF8')::jsonb,'finalCases',convert_from(sealed.contents,'UTF8')::jsonb,
'entries',coalesce((SELECT jsonb_agg(jsonb_build_object('artifactId',e.artifact_id,'walletAddress',e.wallet_address,'revision',e.revision,
'sourceSha256',a.source_sha256,'source',convert_from(a.source_bytes,'UTF8')) ORDER BY e.registration_seq)
FROM (SELECT DISTINCT ON(wallet_address) * FROM entries WHERE bounty_id=b.id ORDER BY wallet_address,revision DESC) e
JOIN entry_artifacts a ON a.id=e.artifact_id),'[]'))
FROM bounties b JOIN approval_jobs job ON job.id=b.approval_job_id JOIN grader_packages p ON p.id=job.grader_package_id
JOIN grader_suites pub ON pub.id=p.public_suite_id JOIN grader_suites sealed ON sealed.id=p.private_bundle_ref
WHERE b.id=$1 AND b.state='open' AND b.cutoff_at<=now() AND b.grading_at>now()`, id)
	return 200, out, err
}

func (s *Server) verdictIntent(c *gin.Context, tx *sql.Tx) (int, any, error) {
	if err := s.platform(c, false); err != nil {
		return 0, nil, err
	}
	id := c.Param("id")
	if !isUUID(id) {
		return 0, nil, missing()
	}
	ctx := c.Request.Context()
	var round, pkg string
	var grading bool
	err := tx.QueryRowContext(ctx, `SELECT b.onchain_bounty_id,p.package_sha256,b.state='open' AND b.cutoff_at<=now() AND b.grading_at>now()
FROM bounties b JOIN approval_jobs a ON a.id=b.approval_job_id JOIN grader_packages p ON p.id=a.grader_package_id WHERE b.id=$1 FOR UPDATE OF b`, id).Scan(&round, &pkg, &grading)
	if err != nil {
		return 0, nil, err
	}
	if !grading {
		return 0, nil, conflict("GRADING_CLOSED", "Bounty is outside its grading window")
	}
	result, err := finalResult(ctx, tx, id, pkg)
	if err != nil {
		return 0, nil, err
	}
	return 200, gin.H{"verdictIntent": s.verdictCall(round, result)}, nil
}

func (s *Server) verdictCall(round string, result gradingResult) gin.H {
	return intent(s.arena, "PublishVerdict", round, result.Winner.Wallet, strconv.Itoa(result.Winner.Revision), result.Winner.Source, result.Digest)
}
