package api

import (
	"bytes"
	"context"
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"errors"
	"io"
	"log"
	"net/http"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/gin-gonic/gin"
)

const (
	Arena   = "gno.land/r/endpx/arena"
	Token   = "gno.land/r/endpx/mockusdc"
	Checker = "code-tests-v1"
)

type Config struct {
	ChainID, Escrow, ACC, Evaluator, Operator, OperatorToken, RunnerToken string
	// Empty preserves the legacy fixture harness. Local gVisor runs pin this digest.
	RuntimeDigest string
	PrivateDemo   bool
	// Server-side Cloudinary credentials (names checked in cmd/arena).
	// All three empty disables creator PNG upload and keeps bundled artwork.
	// CloudinaryUploadURL is a test seam for a local fake endpoint only.
	CloudinaryCloudName, CloudinaryAPIKey, CloudinaryAPISecret string
	CloudinaryUploadURL                                        string
	// CloudinaryAssetFolder is an optional server-side folder for
	// folder-scoped upload roles. In legacy/dynamic mode it is sent as the
	// signed asset_folder parameter; in fixed mode it is sent as the signed
	// folder parameter that Cloudinary prepends to the relative public_id.
	CloudinaryAssetFolder string
	// CloudinaryFolderMode is "" or "dynamic" for the legacy/dynamic
	// behavior, or "fixed" for fixed folder mode with flat relative IDs.
	CloudinaryFolderMode string
}

type Server struct {
	db           *sql.DB
	cfg          Config
	chain        Chain
	arena, token string
	cloudinary   *http.Client
}

type apiError struct {
	status        int
	code, message string
}

func (e apiError) Error() string      { return e.message }
func conflict(code, msg string) error { return apiError{409, code, msg} }
func invalid(msg string) error        { return apiError{422, "INVALID_PROPOSAL", msg} }
func missing() error                  { return apiError{404, "NOT_FOUND", "Resource unavailable"} }

type action func(*gin.Context, *sql.Tx) (int, any, error)

func New(db *sql.DB, cfg Config, chain Chain) *gin.Engine {
	s := &Server{db: db, cfg: cfg, chain: chain, arena: Arena, token: Token, cloudinary: &http.Client{Timeout: artworkCloudinaryTimeout}}
	if cfg.ChainID == "onyx-1" {
		const prefix = "gno.land/r/g1029n6mj9avr3tuzmu2ug7k0yx4rsqa7tg069jj/"
		s.arena, s.token = prefix+"arena", prefix+"mockusdc"
	}
	r := gin.New()
	r.Use(gin.Recovery(), mutationLimit())
	r.GET("/healthz", func(c *gin.Context) {
		if db.PingContext(c.Request.Context()) != nil {
			c.JSON(503, gin.H{"status": "unavailable"})
			return
		}
		c.JSON(200, gin.H{"status": "ok", "chainId": cfg.ChainID, "mode": "local"})
	})
	r.GET("/SKILL.md", func(c *gin.Context) { c.Data(200, "text/markdown; charset=utf-8", skill) })
	r.GET("/v1/challenge-types", func(c *gin.Context) {
		c.JSON(200, gin.H{"items": []gin.H{{"objective": "code-score", "runtimes": []string{"javascript"}, "template": Checker, "maxSourceBytes": 65536, "maxExamples": 20, "exampleSchema": gin.H{"input": "JSON value", "output": "JSON value"}}}, "artworkOptions": artworkOptions, "capabilities": gin.H{"artworkBundled": true, "artworkCloudinaryUpload": s.artworkUploadCapability()}})
	})
	v := r.Group("/v1")
	if cfg.PrivateDemo {
		v.Use(func(c *gin.Context) {
			if s.platform(c, false) != nil && s.platform(c, true) != nil {
				respondError(c, apiError{403, "PLATFORM_ACCESS_DENIED", "Platform credential required"})
				c.Abort()
			}
		})
	}
	v.POST("/bounty-drafts", s.handle(s.createDraft))
	v.GET("/bounty-drafts/:id", s.handle(s.draftStatus))
	v.POST("/bounty-drafts/:id/artwork-upload", s.requireDraftBearer, s.handle(s.uploadArtwork))
	v.POST("/bounty-drafts/:id/revisions", s.handle(s.revise))
	v.POST("/bounty-drafts/:id/revisions/:version/submit-review", s.handle(s.submit))
	v.GET("/bounty-drafts/:id/revisions/:version/revoke-intent", s.handle(s.revokeIntent))
	v.GET("/bounty-drafts/:id/funding-intent", s.handle(s.fundingIntent))
	v.PUT("/internal/draft-revisions/:revisionId/grader-package", s.handle(s.bindPackage))
	v.POST("/internal/draft-revisions/:revisionId/suites", s.handle(s.stageSuite))
	v.GET("/internal/review-queue", s.handle(s.reviewQueue))
	v.POST("/internal/preflight-runs/claim", s.handle(s.takePreflight))
	v.POST("/internal/preflight-runs", s.handle(s.queuePreflight))
	v.PUT("/internal/preflight-runs/:id/result", s.handle(s.finishPreflight))
	v.GET("/internal/approval-jobs", s.handle(s.approvalQueue))
	v.PUT("/internal/approval-jobs/:id/broadcast", s.handle(s.broadcastACC))
	v.GET("/internal/bounties/:id/grading-inputs", s.handle(s.gradingInputs))
	v.GET("/internal/bounties/:id/verdict-intent", s.handle(s.verdictIntent))
	v.POST("/internal/bounties/:id/evaluation", s.handle(s.evaluate))
	v.POST("/receipts", s.handle(s.receipt))
	v.GET("/receipts/:txHash", s.handle(s.receiptStatus))
	v.GET("/bounties", s.handle(s.bounties))
	v.GET("/bounties/:id", s.handle(s.bounty))
	v.POST("/bounties/:id/entry-artifacts", s.handle(s.stageEntry))
	v.GET("/bounties/:id/report", s.handle(s.report))
	v.GET("/bounties/:id/report/bundle", s.handle(s.bundle))
	v.GET("/activity", s.handle(s.activity))
	return r
}

func (s *Server) handle(fn action) gin.HandlerFunc {
	return func(c *gin.Context) {
		limit := int64(262144)
		if strings.HasSuffix(c.Request.URL.Path, "/artwork-upload") {
			limit = maxArtworkBytes + artworkMultipartOverhead
		}
		c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, limit)
		ctx, cancel := context.WithTimeout(c.Request.Context(), 12*time.Second)
		defer cancel()
		c.Request = c.Request.WithContext(ctx)
		tx, err := s.db.BeginTx(ctx, nil)
		if err != nil {
			respondError(c, err)
			return
		}
		defer tx.Rollback()
		status, out, err := fn(c, tx)
		if err == nil {
			err = tx.Commit()
		}
		if err != nil {
			respondError(c, err)
			return
		}
		c.JSON(status, out)
	}
}

func respondError(c *gin.Context, err error) {
	var e apiError
	if errors.Is(err, sql.ErrNoRows) {
		err = missing()
	}
	if !errors.As(err, &e) {
		log.Printf("arena request failed: %T", err)
		e = apiError{500, "INTERNAL_ERROR", "Request could not be completed"}
	}
	c.JSON(e.status, gin.H{"error": gin.H{"code": e.code, "message": e.message}})
}

func decode(c *gin.Context, out any) error {
	d := json.NewDecoder(c.Request.Body)
	d.DisallowUnknownFields()
	d.UseNumber()
	if err := d.Decode(out); err != nil {
		return invalid("Invalid JSON or unsupported fields")
	}
	if err := d.Decode(new(any)); err != io.EOF {
		return invalid("Expected one JSON value")
	}
	return nil
}

func hash(b []byte) string { h := sha256.Sum256(b); return hex.EncodeToString(h[:]) }
func randomBytes() []byte  { b := make([]byte, 32); rand.Read(b); return b }
func canonical(v any) []byte {
	b, err := json.Marshal(v)
	if err != nil {
		panic(err)
	}
	return b
}

var (
	isWallet = regexp.MustCompile("^g1[023456789acdefghjklmnpqrstuvwxyz]{38}$").MatchString
	isUUID   = regexp.MustCompile("^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$").MatchString
	isHash   = regexp.MustCompile("^[a-f0-9]{64}$").MatchString
)

func amount(s string) (int64, bool) {
	n, err := strconv.ParseInt(s, 10, 64)
	return n, err == nil && n > 0 && strconv.FormatInt(n, 10) == s
}

func bearer(c *gin.Context) string {
	v, _ := strings.CutPrefix(c.GetHeader("Authorization"), "Bearer ")
	if len(v) > 512 {
		return ""
	}
	return v
}

func equal(a, b string) bool { return b != "" && subtle.ConstantTimeCompare([]byte(a), []byte(b)) == 1 }
func (s *Server) platform(c *gin.Context, runner bool) error {
	token := s.cfg.OperatorToken
	if runner {
		token = s.cfg.RunnerToken
	}
	if !equal(bearer(c), token) {
		return apiError{403, "PLATFORM_ACCESS_DENIED", "Platform credential required"}
	}
	return nil
}

func (s *Server) draftAccess(c *gin.Context, tx *sql.Tx, id string, lock bool) (string, error) {
	if !isUUID(id) {
		return "", missing()
	}
	q := "SELECT creator_address,access_token_digest FROM bounty_drafts WHERE id=$1"
	if lock {
		q += " FOR UPDATE"
	}
	var creator, digest string
	err := tx.QueryRowContext(c.Request.Context(), q, id).Scan(&creator, &digest)
	if err != nil && !errors.Is(err, sql.ErrNoRows) {
		return "", err
	}
	if err != nil || !(equal(hash([]byte(bearer(c))), digest) || equal(bearer(c), s.cfg.OperatorToken)) {
		return "", apiError{403, "DRAFT_ACCESS_DENIED", "Draft credential required"}
	}
	return creator, nil
}

func rowJSON(ctx context.Context, tx *sql.Tx, q string, args ...any) (json.RawMessage, error) {
	var b []byte
	err := tx.QueryRowContext(ctx, q, args...).Scan(&b)
	return json.RawMessage(b), err
}

func normalizeJSON(b []byte) ([]byte, error) {
	d := json.NewDecoder(bytes.NewReader(b))
	d.UseNumber()
	var v any
	if err := d.Decode(&v); err != nil {
		return nil, err
	}
	if d.Decode(new(any)) != io.EOF {
		return nil, errors.New("trailing JSON")
	}
	return canonical(v), nil
}

func mutationLimit() gin.HandlerFunc {
	var lock sync.Mutex
	var window time.Time
	var writes int
	return func(c *gin.Context) {
		if c.Request.Method == http.MethodGet {
			c.Next()
			return
		}
		now := time.Now()
		lock.Lock()
		if now.Sub(window) >= time.Minute {
			window, writes = now, 0
		}
		writes++
		allowed := writes <= 180
		lock.Unlock()
		if !allowed {
			c.AbortWithStatusJSON(429, gin.H{"error": gin.H{"code": "RATE_LIMITED", "message": "Local mutation limit exceeded"}})
			return
		}
		c.Next()
	}
}
