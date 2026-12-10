package api

import (
	"context"
	"database/sql"
	"net/http"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
)

// NewProjection exposes only the verified public Onyx projection. It never
// constructs the API that handles drafts, graders, receipts writes or signers.
func NewProjection(db *sql.DB) http.Handler {
	r := gin.New()
	r.RedirectTrailingSlash = false
	r.NoRoute(func(c *gin.Context) { respondError(c, missing()) })
	r.Use(gin.Recovery(), func(c *gin.Context) {
		c.Header("Cache-Control", "no-store")
		c.Next()
	})
	read := func(fn action) gin.HandlerFunc {
		return func(c *gin.Context) {
			unavailable := apiError{503, "PROJECTION_UNAVAILABLE", "Public Onyx evidence is temporarily unavailable"}
			if db == nil {
				respondError(c, unavailable)
				return
			}
			ctx, cancel := context.WithTimeout(c.Request.Context(), 5*time.Second)
			defer cancel()
			c.Request = c.Request.WithContext(ctx)
			tx, err := db.BeginTx(ctx, &sql.TxOptions{ReadOnly: true})
			if err != nil {
				respondError(c, unavailable)
				return
			}
			defer tx.Rollback()
			status, value, err := fn(c, tx)
			if err != nil {
				respondError(c, err)
				return
			}
			c.JSON(status, value)
		}
	}
	r.GET("/healthz", read(func(c *gin.Context, tx *sql.Tx) (int, any, error) {
		var ready bool
		if err := tx.QueryRowContext(c.Request.Context(), "SELECT EXISTS (SELECT FROM public.onyx_round_projections)").Scan(&ready); err != nil || !ready {
			return 0, nil, apiError{503, "PROJECTION_UNAVAILABLE", "Public Onyx evidence is temporarily unavailable"}
		}
		return 200, gin.H{"status": "ok", "mode": "read-only", "chainId": "onyx-1"}, nil
	}))
	r.GET("/bounties", read(func(c *gin.Context, tx *sql.Tx) (int, any, error) {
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
		value, err := page(c.Request.Context(), tx, `SELECT id, (payload->'round') - 'entries'
FROM public.onyx_round_projections WHERE id>$1 AND ($2='' OR $2='paid') ORDER BY id LIMIT 31`, cur, state)
		return 200, value, err
	}))
	for path, query := range map[string]string{
		"/bounties/:id":          "SELECT payload->'round' FROM public.onyx_round_projections WHERE id=$1",
		"/bounties/:id/report":   "SELECT payload->'report' FROM public.onyx_round_projections WHERE id=$1",
		"/bounties/:id/evidence": "SELECT payload FROM public.onyx_round_projections WHERE id=$1",
	} {
		r.GET(path, read(func(c *gin.Context, tx *sql.Tx) (int, any, error) {
			id := c.Param("id")
			if !isUUID(id) {
				return 0, nil, missing()
			}
			value, err := rowJSON(c.Request.Context(), tx, query, id)
			return 200, value, err
		}))
	}
	const receipts = ` FROM public.onyx_round_projections p
CROSS JOIN LATERAL jsonb_array_elements(p.payload->'receipts') x`
	r.GET("/receipts/:hash", read(func(c *gin.Context, tx *sql.Tx) (int, any, error) {
		digest := c.Param("hash")
		if !isHash(digest) {
			return 0, nil, missing()
		}
		value, err := rowJSON(c.Request.Context(), tx, "SELECT x"+receipts+" WHERE x->>'txHash'=$1", digest)
		return 200, value, err
	}))
	r.GET("/activity", read(func(c *gin.Context, tx *sql.Tx) (int, any, error) {
		cur, err := cursor(c)
		if err != nil {
			return 0, nil, err
		}
		// The receipt hash prefix is a stable activity cursor for this imported round.
		const key = "(left(x->>'txHash',32)::uuid)"
		value, err := page(c.Request.Context(), tx, "SELECT "+key+", x - 'evidence' - 'state'"+receipts+
			" WHERE "+key+">$1 ORDER BY "+key+" LIMIT 31", cur)
		return 200, value, err
	}))
	return http.HandlerFunc(func(w http.ResponseWriter, req *http.Request) {
		path, direct := strings.CutPrefix(req.URL.Path, "/api/public/")
		if !direct {
			path, direct = strings.CutPrefix(req.URL.Path, "/v1/")
		}
		if !direct {
			path = req.URL.Query().Get("arenaRoute")
		}
		req.URL.Path = "/" + path
		req.URL.RawPath = ""
		r.ServeHTTP(w, req)
	})
}
