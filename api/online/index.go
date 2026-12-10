package online

import (
	"database/sql"
	"net/http"
	"os"
	"time"

	"github.com/EndPx/gnome-tavern-coding-arena/api"
	"github.com/gin-gonic/gin"
	_ "github.com/jackc/pgx/v5/stdlib"
)

var public = openProjection()

func openProjection() http.Handler {
	gin.SetMode(gin.ReleaseMode)
	dsn := os.Getenv("ARENA_PUBLIC_DATABASE_URL")
	if dsn == "" {
		return api.NewProjection(nil)
	}
	db, err := sql.Open("pgx", dsn)
	if err != nil {
		return api.NewProjection(nil)
	}
	db.SetMaxOpenConns(2)
	db.SetMaxIdleConns(1)
	db.SetConnMaxIdleTime(30 * time.Second)
	return api.NewProjection(db)
}

func Handler(w http.ResponseWriter, r *http.Request) {
	public.ServeHTTP(w, r)
}
