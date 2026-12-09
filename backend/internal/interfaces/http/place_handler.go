package http

import (
	"net/http"
	"strconv"
	"strings"

	appplace "github.com/yangsijie666/spotway/backend/internal/application/place"
	domainPlace "github.com/yangsijie666/spotway/backend/internal/domain/place"
)

type PlaceHandler struct {
	svc *appplace.Service
}

func NewPlaceHandler(svc *appplace.Service) *PlaceHandler {
	return &PlaceHandler{svc: svc}
}

func (h *PlaceHandler) Search(w http.ResponseWriter, r *http.Request) {
	q := strings.TrimSpace(r.URL.Query().Get("q"))
	provider := r.URL.Query().Get("provider")

	var biasLat, biasLng *float64
	rawLat := strings.TrimSpace(r.URL.Query().Get("lat"))
	rawLng := strings.TrimSpace(r.URL.Query().Get("lng"))
	if rawLat != "" || rawLng != "" {
		if rawLat == "" || rawLng == "" {
			writeBusinessError(w, CodeInvalidCoordinate, "both lat and lng must be provided together")
			return
		}
		lat, err1 := strconv.ParseFloat(rawLat, 64)
		lng, err2 := strconv.ParseFloat(rawLng, 64)
		if err1 != nil || err2 != nil {
			writeBusinessError(w, CodeInvalidCoordinate, "lat and lng must be valid numbers")
			return
		}
		biasLat, biasLng = &lat, &lng
	}

	res, err := h.svc.SearchPlaces(r.Context(), q, biasLat, biasLng, provider)
	if err != nil {
		writeDomainError(w, err)
		return
	}
	if res.Candidates == nil {
		res.Candidates = []domainPlace.Candidate{}
	}
	writeJSON(w, http.StatusOK, res)
}

func (h *PlaceHandler) Reverse(w http.ResponseWriter, r *http.Request) {
	rawLat := strings.TrimSpace(r.URL.Query().Get("lat"))
	rawLng := strings.TrimSpace(r.URL.Query().Get("lng"))
	if rawLat == "" || rawLng == "" {
		writeBusinessError(w, CodeInvalidCoordinate, "lat and lng are required")
		return
	}
	lat, err1 := strconv.ParseFloat(rawLat, 64)
	lng, err2 := strconv.ParseFloat(rawLng, 64)
	if err1 != nil || err2 != nil {
		writeBusinessError(w, CodeInvalidCoordinate, "lat and lng must be valid numbers")
		return
	}
	provider := r.URL.Query().Get("provider")

	res, err := h.svc.ReverseGeocode(r.Context(), lat, lng, provider)
	if err != nil {
		writeDomainError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, res)
}
