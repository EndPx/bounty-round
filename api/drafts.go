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

type example struct {
	Input  json.RawMessage `json:"input"`
	Output json.RawMessage `json:"output"`
}

type artworkOption struct {
	ID      string `json:"id"`
	Label   string `json:"label"`
	Preview string `json:"preview"`
}

// artworkOptions are the bundled, provenanced presentation illustrations a
// creator may choose for a round by ID. A creator PNG instead goes through
// the signed operator upload and is referenced by its validated CDN URL in
// artworkUrl, never by a free-form client URL. With both fields empty the
// public default applies and legacy proposal bytes are unchanged.
var artworkOptions = []artworkOption{
	{"round-hero", "Arena hero", "/art/round-hero.webp"},
	{"receipt-parser", "Receipt parser", "/art/receipt-parser.webp"},
	{"json-keys", "JSON keys", "/art/json-keys.webp"},
	{"bounty-referee", "Referee and arena ring", "/art/bounty-referee.webp"},
}

func validArtwork(id string) bool {
	if id == "" {
		return true
	}
	for _, option := range artworkOptions {
		if option.ID == id {
			return true
		}
	}
	return false
}

type proposal struct {
	Title      string    `json:"title"`
	Brief      string    `json:"brief"`
	InputSpec  string    `json:"inputSpec"`
	OutputSpec string    `json:"outputSpec"`
	Artwork    string    `json:"artwork,omitempty"`
	ArtworkURL string    `json:"artworkUrl,omitempty"`
	Cutoff     time.Time `json:"cutoffAt"`
	Prize      struct {
		Amount string `json:"amountAtomic"`
	} `json:"prize"`
	Scoring struct {
		Objective string    `json:"objective"`
		Runtimes  []string  `json:"runtimes"`
		Examples  []example `json:"examples"`
	} `json:"scoring"`
}

type manifest struct {
	Draft      string `json:"draftId"`
	Version    int    `json:"revision"`
	Creator    string `json:"creator"`
	Proposal   string `json:"proposalSha256"`
	Package    string `json:"graderPackageSha256"`
	Commitment string `json:"finalCasesCommitment"`
	Chain      string `json:"chainId"`
	Token      string `json:"tokenPath"`
	Amount     string `json:"amountAtomic"`
	Cutoff     int64  `json:"cutoff"`
	Grading    int64  `json:"grading"`
	Claim      int64  `json:"claim"`
	Expires    int64  `json:"expires"`
	Ranking    string `json:"ranking"`
}

func (s *Server) createDraft(c *gin.Context, tx *sql.Tx) (int, any, error) {
	var req struct {
		Creator string `json:"creatorAddress"`
	}
	if err := decode(c, &req); err != nil {
		return 0, nil, err
	}
	if !isWallet(req.Creator) {
		return 0, nil, invalid("Expected creatorAddress in Gno wallet format")
	}
	token := hex.EncodeToString(randomBytes())
	var id string
	err := tx.QueryRowContext(c.Request.Context(), "INSERT INTO bounty_drafts(creator_address,access_token_digest) VALUES($1,$2) RETURNING id", req.Creator, hash([]byte(token))).Scan(&id)
	return 201, gin.H{"draftId": id, "accessToken": token, "status": "draft"}, err
}

func (s *Server) revise(c *gin.Context, tx *sql.Tx) (int, any, error) {
	ctx := c.Request.Context()
	draft := c.Param("id")
	if _, err := s.draftAccess(c, tx, draft, true); err != nil {
		return 0, nil, err
	}
	var p proposal
	if err := decode(c, &p); err != nil {
		return 0, nil, err
	}
	if _, ok := amount(p.Prize.Amount); !ok || p.Title == "" || len(p.Title) > 160 || p.Brief == "" || p.InputSpec == "" || p.OutputSpec == "" || !validArtwork(p.Artwork) || (p.Artwork != "" && p.ArtworkURL != "") || !p.Cutoff.After(time.Now()) || p.Cutoff.Nanosecond() != 0 || p.Scoring.Objective != "code-score" || len(p.Scoring.Runtimes) != 1 || p.Scoring.Runtimes[0] != "javascript" || !validExamples(p.Scoring.Examples) {
		return 0, nil, invalid("Expected code-score JavaScript proposal, public examples, atomic prize and future whole-second cutoff; artwork must be omitted, one bundled illustration ID, or the artworkUrl returned by this draft's PNG upload")
	}
	if p.ArtworkURL != "" {
		if _, ok := parseCloudinaryArtworkURL(p.ArtworkURL); !ok {
			return 0, nil, invalid("artworkUrl must be a versioned Cloudinary HTTPS reference returned by the artwork upload")
		}
		var owned bool
		err := tx.QueryRowContext(ctx, "SELECT EXISTS(SELECT 1 FROM draft_artworks WHERE draft_id=$1 AND secure_url=$2)", draft, p.ArtworkURL).Scan(&owned)
		if err != nil {
			return 0, nil, err
		}
		if !owned {
			return 0, nil, invalid("artworkUrl must be returned by this draft's artwork upload")
		}
	}
	p.Cutoff = p.Cutoff.UTC()
	b, err := normalizeJSON(canonical(p))
	if err != nil {
		return 0, nil, err
	}
	var id, oldDigest, state string
	var version int
	err = tx.QueryRowContext(ctx, "SELECT id,version,proposal_sha256,state FROM draft_revisions WHERE draft_id=$1 ORDER BY version DESC LIMIT 1", draft).Scan(&id, &version, &oldDigest, &state)
	if err != nil && !errors.Is(err, sql.ErrNoRows) {
		return 0, nil, err
	}
	digest := hash(b)
	if oldDigest == digest {
		return 200, gin.H{"revisionId": id, "revision": version, "proposalSha256": digest, "status": state}, nil
	}
	if state == "funded" || state == "approval_pending" {
		return 0, nil, conflict("REVISION_MISMATCH", "Resolve the current approval before revising")
	}
	version++
	err = tx.QueryRowContext(ctx, "INSERT INTO draft_revisions(draft_id,version,proposal_json,proposal_sha256,state) VALUES($1,$2,$3,$4,'draft') RETURNING id", draft, version, b, digest).Scan(&id)
	return 201, gin.H{"draftId": draft, "revisionId": id, "revision": version, "proposalSha256": digest, "status": "draft"}, err
}

func validExamples(ex []example) bool {
	if len(ex) == 0 || len(ex) > 20 {
		return false
	}
	for _, e := range ex {
		if len(e.Input) == 0 || len(e.Output) == 0 {
			return false
		}
	}
	return true
}

func (s *Server) submit(c *gin.Context, tx *sql.Tx) (int, any, error) {
	ctx := c.Request.Context()
	draft := c.Param("id")
	if _, err := s.draftAccess(c, tx, draft, true); err != nil {
		return 0, nil, err
	}
	version, err := strconv.Atoi(c.Param("version"))
	if err != nil || version < 1 {
		return 0, nil, invalid("Invalid revision")
	}
	var id, state string
	var current int
	err = tx.QueryRowContext(ctx, "SELECT id,version,state FROM draft_revisions WHERE draft_id=$1 ORDER BY version DESC LIMIT 1", draft).Scan(&id, &current, &state)
	if err != nil {
		return 0, nil, err
	}
	if current != version {
		return 0, nil, conflict("REVISION_MISMATCH", "Submit the latest revision")
	}
	if state == "draft" {
		_, err = tx.ExecContext(ctx, "UPDATE draft_revisions SET state='grader_setup' WHERE id=$1", id)
		state = "grader_setup"
	}
	return 202, gin.H{"draftId": draft, "revisionId": id, "revision": version, "status": state}, err
}

const draftStatusQuery = `SELECT jsonb_build_object('draftId',r.draft_id,'revisionId',r.id,'revision',r.version,'proposalSha256',r.proposal_sha256,'manifestSha256',r.manifest_sha256,'graderPackageSha256',p.package_sha256,'status',r.state,'fundingIntent',NULL,'preflight',CASE WHEN f.id IS NULL THEN NULL ELSE jsonb_build_object('status',f.state,'checks',f.checks,'reportSha256',f.report_sha256) END,'approval',CASE WHEN a.id IS NULL THEN NULL ELSE jsonb_build_object('mode','automatic','state',a.state,'txHash',a.tx_hash) END)
FROM draft_revisions r LEFT JOIN grader_packages p ON p.draft_revision_id=r.id
LEFT JOIN LATERAL (SELECT * FROM preflight_runs WHERE grader_package_id=p.id ORDER BY attempt DESC LIMIT 1) f ON true
LEFT JOIN approval_jobs a ON a.draft_revision_id=r.id WHERE r.draft_id=$1 ORDER BY r.version DESC LIMIT 1`

func (s *Server) draftStatus(c *gin.Context, tx *sql.Tx) (int, any, error) {
	id := c.Param("id")
	if _, err := s.draftAccess(c, tx, id, false); err != nil {
		return 0, nil, err
	}
	out, err := rowJSON(c.Request.Context(), tx, draftStatusQuery, id)
	if errors.Is(err, sql.ErrNoRows) {
		return 200, gin.H{"draftId": id, "status": "draft", "fundingIntent": nil}, nil
	}
	if err != nil {
		return 0, nil, err
	}
	result := map[string]any{}
	if err = json.Unmarshal(out, &result); err != nil {
		return 0, nil, err
	}
	if result["status"] == "approved" {
		f, err := s.funding(c, tx, id)
		if err == nil {
			result["fundingIntent"] = f["fundingIntent"]
		}
	}
	return 200, result, nil
}

func (s *Server) funding(c *gin.Context, tx *sql.Tx, id string) (gin.H, error) {
	var approvalID, txHash, manifest, prize string
	var version int
	err := tx.QueryRowContext(c.Request.Context(), `SELECT a.approval_onchain_id,a.tx_hash,a.manifest_sha256,r.frozen_manifest->>'amountAtomic',r.version
FROM approval_jobs a JOIN draft_revisions r ON r.id=a.draft_revision_id
WHERE r.draft_id=$1 AND a.state='confirmed' AND a.approval_expires_at>now()
AND r.version=(SELECT max(version) FROM draft_revisions WHERE draft_id=$1)`, id).Scan(&approvalID, &txHash, &manifest, &prize, &version)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, conflict("APPROVAL_REQUIRED", "Current revision requires active confirmed ACC")
	}
	if err != nil {
		return nil, err
	}
	return gin.H{"draftId": id, "revision": version, "status": "approved", "chainId": s.cfg.ChainID, "approvalId": approvalID, "approvalTxHash": txHash, "fundingIntent": gin.H{"tokenAllowance": intent(s.token, "Approve", s.cfg.Escrow, prize), "fund": intent(s.arena, "FundAndOpen", approvalID, manifest)}}, nil
}

func intent(realm, method string, args ...string) gin.H {
	return gin.H{"realmPath": realm, "method": method, "args": args}
}

func (s *Server) fundingIntent(c *gin.Context, tx *sql.Tx) (int, any, error) {
	id := c.Param("id")
	if _, err := s.draftAccess(c, tx, id, false); err != nil {
		return 0, nil, err
	}
	out, err := s.funding(c, tx, id)
	return 200, out, err
}

func (s *Server) revokeIntent(c *gin.Context, tx *sql.Tx) (int, any, error) {
	id := c.Param("id")
	if _, err := s.draftAccess(c, tx, id, false); err != nil {
		return 0, nil, err
	}
	version, err := strconv.Atoi(c.Param("version"))
	if err != nil {
		return 0, nil, invalid("Invalid revision")
	}
	var approvalID string
	err = tx.QueryRowContext(c.Request.Context(), `SELECT a.approval_onchain_id FROM approval_jobs a JOIN draft_revisions r ON r.id=a.draft_revision_id WHERE r.draft_id=$1 AND r.version=$2 AND a.state='confirmed'`, id, version).Scan(&approvalID)
	if errors.Is(err, sql.ErrNoRows) {
		return 0, nil, conflict("APPROVAL_REQUIRED", "No unused confirmed approval for revision")
	}
	return 200, gin.H{"chainId": s.cfg.ChainID, "revoke": intent(s.arena, "RevokeApproval", approvalID)}, err
}
