package main

import (
	"context"
	"database/sql"
	"encoding/hex"
	"log"
	"net"
	"net/http"
	"net/url"
	"os"
	"regexp"
	"strings"
	"time"

	"github.com/EndPx/gnome-tavern-coding-arena/api"
	_ "github.com/jackc/pgx/v5/stdlib"
)

func env(name string) string {
	v := os.Getenv(name)
	if v == "" {
		log.Fatalf("%s is required", name)
	}
	return v
}

func main() {
	dsn := env("DATABASE_URL")
	rawRPC := env("ARENA_RPC")
	rpc, err := url.Parse(rawRPC)
	if err != nil || rpc.Scheme != "http" || rpc.Hostname() != "127.0.0.1" || rpc.User != nil {
		log.Fatal("ARENA_RPC must target loopback HTTP in local mode")
	}
	cfg := api.Config{
		ChainID: "arena-local", Escrow: env("ARENA_ESCROW"), ACC: env("ARENA_ACC"), Evaluator: env("ARENA_EVALUATOR"), Operator: env("ARENA_OPERATOR"),
		OperatorToken: env("ARENA_OPERATOR_TOKEN"), RunnerToken: env("ARENA_RUNNER_TOKEN"),
		RuntimeDigest: os.Getenv("ARENA_RUNTIME_DIGEST"),
		PrivateDemo:   os.Getenv("ARENA_PRIVATE_DEMO") == "1",
		// Creator PNG upload is optional. Names only are checked here; no
		// Cloudinary call is made at startup and no value is logged.
		CloudinaryCloudName: os.Getenv("CLOUDINARY_CLOUD_NAME"),
		CloudinaryAPIKey:    os.Getenv("CLOUDINARY_API_KEY"),
		CloudinaryAPISecret: os.Getenv("CLOUDINARY_API_SECRET"),
		CloudinaryAssetFolder: os.Getenv("CLOUDINARY_ASSET_FOLDER"),
		CloudinaryFolderMode:  os.Getenv("CLOUDINARY_FOLDER_MODE"),
	}
	cloudinaryNames := []string{cfg.CloudinaryCloudName, cfg.CloudinaryAPIKey, cfg.CloudinaryAPISecret}
	cloudinarySet := 0
	for _, value := range cloudinaryNames {
		if strings.TrimSpace(value) != "" {
			cloudinarySet++
		}
	}
	if cloudinarySet != 0 && cloudinarySet != len(cloudinaryNames) {
		log.Fatal("CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY and CLOUDINARY_API_SECRET must be set together or all left unset")
	}
	if cloudinarySet == len(cloudinaryNames) && !regexp.MustCompile(`^[a-z0-9][a-z0-9_-]*$`).MatchString(cfg.CloudinaryCloudName) {
		log.Fatal("CLOUDINARY_CLOUD_NAME must be a lowercase Cloudinary cloud name")
	}
	if cfg.CloudinaryAssetFolder != "" && !api.ValidCloudinaryAssetFolder(cfg.CloudinaryAssetFolder) {
		log.Fatal("CLOUDINARY_ASSET_FOLDER must be a conservative relative folder path without traversal")
	}
	if !api.ValidCloudinaryFolderMode(cfg.CloudinaryFolderMode) {
		log.Fatal("CLOUDINARY_FOLDER_MODE must be empty, dynamic, or fixed")
	}
	if cfg.CloudinaryFolderMode == "fixed" && !api.ValidCloudinaryAssetFolder(cfg.CloudinaryAssetFolder) {
		log.Fatal("CLOUDINARY_FOLDER_MODE=fixed requires a valid CLOUDINARY_ASSET_FOLDER")
	}
	if chain := os.Getenv("ARENA_DEMO_CHAIN"); chain != "" {
		if chain != "onyx-1" || cfg.RuntimeDigest == "" {
			log.Fatal("ARENA_DEMO_CHAIN requires onyx-1 and a pinned runtime")
		}
		cfg.ChainID = chain
	}
	if cfg.RuntimeDigest != "" {
		digest, err := hex.DecodeString(cfg.RuntimeDigest)
		if err != nil || len(digest) != 32 || hex.EncodeToString(digest) != cfg.RuntimeDigest {
			log.Fatal("ARENA_RUNTIME_DIGEST must be a lowercase pinned SHA256")
		}
	}
	if cfg.OperatorToken == cfg.RunnerToken || len(cfg.OperatorToken) < 32 || len(cfg.RunnerToken) < 32 {
		log.Fatal("Distinct platform credentials of at least 32 bytes are required")
	}
	db, err := sql.Open("pgx", dsn)
	if err != nil {
		log.Fatal("Invalid database configuration")
	}
	defer db.Close()
	db.SetMaxOpenConns(12)
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	err = db.PingContext(ctx)
	cancel()
	if err != nil {
		log.Fatal("Database unavailable")
	}
	addr := env("ARENA_LISTEN")
	host, _, err := net.SplitHostPort(addr)
	if err != nil || host != "127.0.0.1" {
		log.Fatal("ARENA_LISTEN must use IPv4 loopback")
	}
	server := http.Server{Addr: addr, Handler: api.New(db, cfg, api.RPC{BaseURL: rawRPC, Client: &http.Client{Timeout: 6 * time.Second}}), ReadHeaderTimeout: 5 * time.Second, ReadTimeout: 10 * time.Second, WriteTimeout: 15 * time.Second, IdleTimeout: 30 * time.Second}
	log.Printf("Gno Round local API listening on %s", addr)
	log.Fatal(server.ListenAndServe())
}
