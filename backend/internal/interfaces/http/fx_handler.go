package http

import (
	"net/http"

	appfx "github.com/yangsijie666/spotway/backend/internal/application/fx"
)

type FxHandler struct {
	svc *appfx.Service
}

func NewFxHandler(svc *appfx.Service) *FxHandler {
	return &FxHandler{svc: svc}
}

func (h *FxHandler) GetRates(w http.ResponseWriter, r *http.Request) {
	rates := h.svc.GetLatestRates(r.Context())
	writeJSON(w, http.StatusOK, map[string]any{
		"rates_to_cny": rates,
	})
}
