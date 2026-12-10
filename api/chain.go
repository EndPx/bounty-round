package api

import (
	"context"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/url"
	"strconv"
	"time"
)

var ErrPending = errors.New("receipt pending")

type Chain interface {
	Receipt(context.Context, string) (Receipt, error)
}

type Event struct {
	Kind   string            `json:"kind"`
	Path   string            `json:"path"`
	Fields map[string]string `json:"fields"`
}

type Receipt struct {
	ChainID string
	Height  int64
	Time    time.Time
	Success bool
	Events  []Event
}

type RPC struct {
	BaseURL string
	Client  *http.Client
}

func (r RPC) query(ctx context.Context, path string, params url.Values, target any) error {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, r.BaseURL+path+"?"+params.Encode(), nil)
	if err != nil {
		return err
	}
	res, err := r.Client.Do(req)
	if err != nil {
		return err
	}
	defer res.Body.Close()
	if res.StatusCode != 200 {
		return fmt.Errorf("RPC HTTP %d", res.StatusCode)
	}
	var envelope struct {
		Result json.RawMessage `json:"result"`
		Error  *struct {
			Code          int
			Message, Data string
		} `json:"error"`
	}
	if err = json.NewDecoder(res.Body).Decode(&envelope); err != nil {
		return err
	}
	if envelope.Error != nil {
		if path == "/tx" && envelope.Error.Message == "Internal error" {
			return ErrPending
		}
		return fmt.Errorf("RPC %s error %d", path, envelope.Error.Code)
	}
	return json.Unmarshal(envelope.Result, target)
}

func (r RPC) Receipt(ctx context.Context, hash string) (Receipt, error) {
	digest, err := hex.DecodeString(hash)
	if err != nil || len(digest) != 32 {
		return Receipt{}, errors.New("invalid tx hash")
	}
	var tx struct {
		Hash   []byte
		Height int64 `json:",string"`
		Result struct {
			Base struct {
				Error  json.RawMessage
				Events []struct {
					Kind  string `json:"type"`
					Path  string `json:"pkg_path"`
					Attrs []struct{ Key, Value string }
				}
			} `json:"ResponseBase"`
		} `json:"tx_result"`
	}
	err = r.query(ctx, "/tx", url.Values{"hash": {`"` + base64.StdEncoding.EncodeToString(digest) + `"`}}, &tx)
	if err != nil {
		return Receipt{}, err
	}
	if hex.EncodeToString(tx.Hash) != hash || tx.Height < 1 || len(tx.Result.Base.Error) == 0 {
		return Receipt{}, errors.New("invalid RPC transaction")
	}
	var block struct {
		Block struct {
			Header struct {
				ChainID string `json:"chain_id"`
				Height  int64  `json:",string"`
				Time    time.Time
			}
		}
	}
	if err = r.query(ctx, "/block", url.Values{"height": {strconv.FormatInt(tx.Height, 10)}}, &block); err != nil {
		return Receipt{}, err
	}
	h := block.Block.Header
	if h.Height != tx.Height || h.ChainID == "" || h.Time.IsZero() {
		return Receipt{}, errors.New("invalid RPC block")
	}
	out := Receipt{ChainID: h.ChainID, Height: tx.Height, Time: h.Time, Success: string(tx.Result.Base.Error) == "null"}
	for _, e := range tx.Result.Base.Events {
		fields := map[string]string{}
		for _, a := range e.Attrs {
			if _, exists := fields[a.Key]; exists {
				return Receipt{}, errors.New("duplicate event attribute")
			}
			fields[a.Key] = a.Value
		}
		out.Events = append(out.Events, Event{e.Kind, e.Path, fields})
	}
	return out, nil
}
