package api

import (
	"bytes"
	"context"
	"crypto/sha1"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"errors"
	"image"
	"image/png"
	"io"
	"mime/multipart"
	"net/http"
	"net/textproto"
	"net/url"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
)

const (
	maxArtworkBytes          = 5 << 20
	minArtworkDimension      = 16
	maxArtworkDimension      = 4096
	maxArtworkPixels         = 4096 * 4096
	artworkMultipartOverhead = 1 << 20
	artworkCloudinaryTimeout = 10 * time.Second
	artworkPublicIDNamespace = "bounty-artwork/v1"
)

var (
	pngSignature             = []byte{0x89, 'P', 'N', 'G', '\r', '\n', 0x1a, '\n'}
	cloudinaryCloudPattern   = regexp.MustCompile(`^[a-z0-9][a-z0-9_-]*$`)
	cloudinarySegmentPattern = regexp.MustCompile(`^[A-Za-z0-9_-]+$`)
	cloudinaryVersionPattern = regexp.MustCompile(`^[1-9][0-9]*$`)
)

func invalidArtwork(msg string) error {
	return apiError{422, "INVALID_ARTWORK", msg}
}

func (c Config) cloudinaryConfigured() bool {
	return c.CloudinaryCloudName != "" && c.CloudinaryAPIKey != "" && c.CloudinaryAPISecret != ""
}

func (s *Server) artworkUploadCapability() gin.H {
	return gin.H{
		"enabled":         s.cfg.cloudinaryConfigured(),
		"accept":          "image/png",
		"field":           "file",
		"endpoint":        "/v1/bounty-drafts/{id}/artwork-upload",
		"maxBytes":        maxArtworkBytes,
		"minWidth":        minArtworkDimension,
		"minHeight":       minArtworkDimension,
		"maxWidth":        maxArtworkDimension,
		"maxHeight":       maxArtworkDimension,
		"maxPixels":       maxArtworkPixels,
		"overwrite":       false,
		"bundledFallback": true,
	}
}

// requireDraftBearer rejects credential-less requests before a transaction
// opens or any multipart body is read. The full draft credential check still
// runs inside uploadArtwork, before any Cloudinary call.
func (s *Server) requireDraftBearer(c *gin.Context) {
	if bearer(c) == "" {
		respondError(c, apiError{403, "DRAFT_ACCESS_DENIED", "Draft credential required"})
		c.Abort()
		return
	}
	c.Next()
}

type artworkImage struct {
	Width, Height int
}

// validatePNG trusts only the uploaded bytes: signature, a real PNG decode,
// bounded dimensions and pixel count. Filenames and client media types are
// ignored by the caller.
func validatePNG(b []byte) (artworkImage, error) {
	if len(b) == 0 || len(b) > maxArtworkBytes {
		return artworkImage{}, invalidArtwork("PNG artwork exceeds the size limit")
	}
	if len(b) < len(pngSignature) || !bytes.Equal(b[:len(pngSignature)], pngSignature) {
		return artworkImage{}, invalidArtwork("Artwork file must be a PNG image")
	}
	cfg, format, err := image.DecodeConfig(bytes.NewReader(b))
	if err != nil || format != "png" {
		return artworkImage{}, invalidArtwork("Artwork file must be a PNG image")
	}
	if cfg.Width < minArtworkDimension || cfg.Height < minArtworkDimension ||
		cfg.Width > maxArtworkDimension || cfg.Height > maxArtworkDimension ||
		int64(cfg.Width)*int64(cfg.Height) > maxArtworkPixels {
		return artworkImage{}, invalidArtwork("PNG artwork dimensions are outside the allowed range")
	}
	img, err := png.Decode(bytes.NewReader(b))
	if err != nil {
		return artworkImage{}, invalidArtwork("Artwork file must be a valid PNG image")
	}
	bounds := img.Bounds()
	if bounds.Dx() != cfg.Width || bounds.Dy() != cfg.Height {
		return artworkImage{}, invalidArtwork("Artwork file must be a valid PNG image")
	}
	return artworkImage{Width: cfg.Width, Height: cfg.Height}, nil
}

// artworkPublicID is server-derived and bound to one draft and one exact PNG
// byte string. A replay computes the same ID; another draft never collides.
func artworkPublicID(draftID, contentHash string) string {
	return artworkPublicIDNamespace + "/" + draftID + "/" + contentHash
}

// fixedArtworkRelativeID is the flat public_id sent in fixed folder mode.
// Cloudinary prepends the signed folder, so the returned/stored public_id
// is fixedArtworkPublicID: <folder>/v1-<draft>-<sha256>, with no nested
// per-draft folder beyond the single permitted folder.
func fixedArtworkRelativeID(draftID, contentHash string) string {
	return "v1-" + draftID + "-" + contentHash
}

func fixedArtworkPublicID(folder, draftID, contentHash string) string {
	return folder + "/" + fixedArtworkRelativeID(draftID, contentHash)
}

// ValidCloudinaryFolderMode accepts the legacy/dynamic default (empty or
// "dynamic") and explicit "fixed". Anything else is a startup/config error.
func ValidCloudinaryFolderMode(s string) bool {
	return s == "" || s == "dynamic" || s == "fixed"
}

func (c Config) cloudinaryFixedMode() bool { return c.CloudinaryFolderMode == "fixed" }

// ValidCloudinaryAssetFolder accepts only a conservative relative folder
// path: lowercase segments joined by single slashes, with no leading or
// trailing slash, empty segment, dot segment, traversal, backslash, space,
// or percent encoding. The operator configures it server-side; clients
// never supply it.
func ValidCloudinaryAssetFolder(s string) bool {
	if len(s) == 0 || len(s) > 128 {
		return false
	}
	for _, segment := range strings.Split(s, "/") {
		if segment == "" || segment == "." || segment == ".." || !cloudinaryCloudPattern.MatchString(segment) {
			return false
		}
	}
	return true
}

// cloudinarySignature implements Cloudinary's signed-upload digest: sorted
// key=value pairs joined with &, with the API secret appended, SHA-1 hex.
func cloudinarySignature(params map[string]string, secret string) string {
	keys := make([]string, 0, len(params))
	for k := range params {
		keys = append(keys, k)
	}
	sort.Strings(keys)
	parts := make([]string, 0, len(keys))
	for _, k := range keys {
		parts = append(parts, k+"="+params[k])
	}
	sum := sha1.Sum([]byte(strings.Join(parts, "&") + secret))
	return hex.EncodeToString(sum[:])
}

type cloudinaryRef struct {
	Cloud    string
	Version  int64
	PublicID string
}

// parseCloudinaryArtworkURL accepts only the versioned HTTPS CDN form
// https://res.cloudinary.com/<cloud>/image/upload/v<version>/<public_id>.png
// with no userinfo, query, fragment or encoded separators.
func parseCloudinaryArtworkURL(raw string) (cloudinaryRef, bool) {
	u, err := url.Parse(raw)
	if err != nil || u.Scheme != "https" || u.Host != "res.cloudinary.com" || u.User != nil ||
		u.RawQuery != "" || u.Fragment != "" || u.EscapedPath() != u.Path {
		return cloudinaryRef{}, false
	}
	parts := strings.Split(strings.TrimPrefix(u.Path, "/"), "/")
	if len(parts) < 5 || !cloudinaryCloudPattern.MatchString(parts[0]) ||
		parts[1] != "image" || parts[2] != "upload" || !strings.HasPrefix(parts[3], "v") ||
		!cloudinaryVersionPattern.MatchString(strings.TrimPrefix(parts[3], "v")) {
		return cloudinaryRef{}, false
	}
	version, err := strconv.ParseInt(strings.TrimPrefix(parts[3], "v"), 10, 64)
	if err != nil || version <= 0 {
		return cloudinaryRef{}, false
	}
	segments := append([]string{}, parts[4:]...)
	last := segments[len(segments)-1]
	if !strings.HasSuffix(last, ".png") {
		return cloudinaryRef{}, false
	}
	segments[len(segments)-1] = strings.TrimSuffix(last, ".png")
	for _, segment := range segments {
		if !cloudinarySegmentPattern.MatchString(segment) {
			return cloudinaryRef{}, false
		}
	}
	return cloudinaryRef{Cloud: parts[0], Version: version, PublicID: strings.Join(segments, "/")}, true
}

type cloudinaryResult struct {
	SecureURL    string `json:"secure_url"`
	PublicID     string `json:"public_id"`
	Version      int64  `json:"version"`
	Width        int    `json:"width"`
	Height       int    `json:"height"`
	Bytes        int    `json:"bytes"`
	Format       string `json:"format"`
	ResourceType string `json:"resource_type"`
}

// uploadToCloudinary performs one fixed-parameter signed image/upload call.
// The secret is used only to sign and is never returned or logged.
func (s *Server) uploadToCloudinary(ctx context.Context, publicID string, pngBytes []byte, img artworkImage) (cloudinaryResult, error) {
	var out cloudinaryResult
	endpoint := s.cfg.CloudinaryUploadURL
	if endpoint == "" {
		endpoint = "https://api.cloudinary.com/v1_1/" + s.cfg.CloudinaryCloudName + "/image/upload"
	}
	if !ValidCloudinaryFolderMode(s.cfg.CloudinaryFolderMode) {
		return out, errors.New("cloudinary upload failed")
	}
	// publicID is the ID sent to Cloudinary: the full legacy ID in
	// dynamic/legacy mode, or the flat relative ID in fixed mode where the
	// signed folder is prepended by Cloudinary to form the returned ID.
	expectedID := publicID
	timestamp := strconv.FormatInt(time.Now().Unix(), 10)
	params := map[string]string{
		"overwrite": "false",
		"public_id": publicID,
		"timestamp": timestamp,
	}
	if s.cfg.cloudinaryFixedMode() {
		if !ValidCloudinaryAssetFolder(s.cfg.CloudinaryAssetFolder) {
			return out, errors.New("cloudinary upload failed")
		}
		params["folder"] = s.cfg.CloudinaryAssetFolder
		expectedID = s.cfg.CloudinaryAssetFolder + "/" + publicID
	} else if s.cfg.CloudinaryAssetFolder != "" {
		if !ValidCloudinaryAssetFolder(s.cfg.CloudinaryAssetFolder) {
			return out, errors.New("cloudinary upload failed")
		}
		params["asset_folder"] = s.cfg.CloudinaryAssetFolder
	}
	signature := cloudinarySignature(params, s.cfg.CloudinaryAPISecret)

	var body bytes.Buffer
	writer := multipart.NewWriter(&body)
	if err := writer.WriteField("api_key", s.cfg.CloudinaryAPIKey); err != nil {
		return out, err
	}
	fieldNames := []string{"overwrite", "public_id", "signature", "timestamp"}
	if _, ok := params["asset_folder"]; ok {
		fieldNames = append([]string{"asset_folder"}, fieldNames...)
	}
	if _, ok := params["folder"]; ok {
		fieldNames = append([]string{"folder"}, fieldNames...)
	}
	for _, key := range fieldNames {
		value := params[key]
		if key == "signature" {
			value = signature
		}
		if err := writer.WriteField(key, value); err != nil {
			return out, err
		}
	}
	header := make(textproto.MIMEHeader)
	header.Set("Content-Disposition", `form-data; name="file"; filename="artwork.png"`)
	header.Set("Content-Type", "image/png")
	part, err := writer.CreatePart(header)
	if err != nil {
		return out, err
	}
	if _, err := part.Write(pngBytes); err != nil {
		return out, err
	}
	if err := writer.Close(); err != nil {
		return out, err
	}

	req, err := http.NewRequestWithContext(ctx, http.MethodPost, endpoint, &body)
	if err != nil {
		return out, err
	}
	req.Header.Set("Content-Type", writer.FormDataContentType())
	client := s.cloudinary
	if client == nil {
		client = &http.Client{Timeout: artworkCloudinaryTimeout}
	}
	resp, err := client.Do(req)
	if err != nil {
		return out, err
	}
	defer resp.Body.Close()
	raw, err := io.ReadAll(io.LimitReader(resp.Body, 1<<20))
	if err != nil || resp.StatusCode != http.StatusOK {
		return out, errors.New("cloudinary upload failed")
	}
	if err := json.Unmarshal(raw, &out); err != nil {
		return out, errors.New("cloudinary upload failed")
	}
	ref, ok := parseCloudinaryArtworkURL(out.SecureURL)
	if out.PublicID != expectedID || out.Format != "png" ||
		(out.ResourceType != "" && out.ResourceType != "image") ||
		out.Width != img.Width || out.Height != img.Height || out.Bytes != len(pngBytes) ||
		out.Version <= 0 || !ok || ref.Cloud != s.cfg.CloudinaryCloudName ||
		ref.PublicID != expectedID || ref.Version != out.Version {
		return out, errors.New("cloudinary upload failed")
	}
	return out, nil
}

func artworkResponse(draftID, id, secureURL, publicID, contentHash string, version int64, width, height, bytes int, replay bool) gin.H {
	return gin.H{
		"artworkId": id, "draftId": draftID, "publicId": publicID,
		"artworkUrl": secureURL, "version": version,
		"width": width, "height": height, "bytes": bytes,
		"contentSha256": contentHash, "status": "uploaded", "idempotent": replay,
	}
}

// uploadArtwork is the operator-side creator flow: authorize the draft first,
// then read and validate the PNG, then make one signed Cloudinary upload.
// The validated CDN reference is stored bound to that draft; a byte-identical
// replay returns the stored row without another upload.
func (s *Server) uploadArtwork(c *gin.Context, tx *sql.Tx) (int, any, error) {
	ctx := c.Request.Context()
	draft := c.Param("id")
	creator, err := s.draftAccess(c, tx, draft, true)
	if err != nil {
		return 0, nil, err
	}
	if !s.cfg.cloudinaryConfigured() {
		return 0, nil, apiError{503, "ARTWORK_UPLOAD_UNAVAILABLE", "Creator artwork upload is not configured"}
	}
	if err := c.Request.ParseMultipartForm(artworkMultipartOverhead); err != nil {
		return 0, nil, invalidArtwork("Expected multipart PNG artwork upload")
	}
	file, _, err := c.Request.FormFile("file")
	if err != nil {
		return 0, nil, invalidArtwork("Expected one multipart file field named file")
	}
	defer file.Close()
	pngBytes, err := io.ReadAll(io.LimitReader(file, maxArtworkBytes+1))
	if err != nil {
		return 0, nil, invalidArtwork("Artwork file could not be read")
	}
	img, err := validatePNG(pngBytes)
	if err != nil {
		return 0, nil, err
	}
	contentHash := hash(pngBytes)
	// sentPublicID goes to Cloudinary as public_id; storedPublicID is the
	// full returned ID persisted and replayed. They differ only in fixed
	// mode, where Cloudinary prepends the signed folder to the flat
	// relative ID. Both remain bound to this draft and exact PNG bytes.
	sentPublicID := artworkPublicID(draft, contentHash)
	storedPublicID := sentPublicID
	if s.cfg.cloudinaryFixedMode() {
		sentPublicID = fixedArtworkRelativeID(draft, contentHash)
		storedPublicID = fixedArtworkPublicID(s.cfg.CloudinaryAssetFolder, draft, contentHash)
	}

	var id, secureURL string
	var version int64
	var width, height, nbytes int
	err = tx.QueryRowContext(ctx, "SELECT id,secure_url,version,width,height,bytes FROM draft_artworks WHERE draft_id=$1 AND content_sha256=$2", draft, contentHash).Scan(&id, &secureURL, &version, &width, &height, &nbytes)
	if err == nil {
		ref, ok := parseCloudinaryArtworkURL(secureURL)
		if !ok || ref.Cloud != s.cfg.CloudinaryCloudName || ref.PublicID != storedPublicID || ref.Version != version ||
			width != img.Width || height != img.Height || nbytes != len(pngBytes) {
			return 0, nil, apiError{502, "ARTWORK_UPLOAD_FAILED", "Stored artwork reference is invalid"}
		}
		return 200, artworkResponse(draft, id, secureURL, storedPublicID, contentHash, version, width, height, nbytes, true), nil
	}
	if !errors.Is(err, sql.ErrNoRows) {
		return 0, nil, err
	}

	result, err := s.uploadToCloudinary(ctx, sentPublicID, pngBytes, img)
	if err != nil {
		return 0, nil, apiError{502, "ARTWORK_UPLOAD_FAILED", "Creator artwork upload failed"}
	}
	err = tx.QueryRowContext(ctx, `INSERT INTO draft_artworks(draft_id,creator_address,content_sha256,public_id,secure_url,version,width,height,bytes)
VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id`,
		draft, creator, contentHash, storedPublicID, result.SecureURL, result.Version, result.Width, result.Height, result.Bytes).Scan(&id)
	if err != nil {
		return 0, nil, err
	}
	return 201, artworkResponse(draft, id, result.SecureURL, storedPublicID, contentHash, result.Version, result.Width, result.Height, result.Bytes, false), nil
}
