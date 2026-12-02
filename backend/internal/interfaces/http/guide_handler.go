package http

import (
	"encoding/json"
	"net/http"
	"strconv"

	appguide "github.com/yangsijie666/spotway/backend/internal/application/guide"
)

type GuideHandler struct {
	service *appguide.Service
}

func NewGuideHandler(service *appguide.Service) *GuideHandler {
	return &GuideHandler{service: service}
}

type createGuideRequest struct {
	Title       string `json:"title"`
	Destination string `json:"destination"`
	Summary     string `json:"summary"`
	DaysCount   int    `json:"days_count"`
	Visibility  string `json:"visibility"`
}

type addSpotRequest struct {
	DayIndex  int      `json:"day_index"`
	Name      string   `json:"name"`
	Category  string   `json:"category"`
	Address   string   `json:"address"`
	Latitude  *float64 `json:"latitude"`
	Longitude *float64 `json:"longitude"`
	Notes     string   `json:"notes"`
}

func (h *GuideHandler) Create(w http.ResponseWriter, r *http.Request) {
	var req createGuideRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeError(w, http.StatusBadRequest, "INVALID_JSON", "invalid request body")
		return
	}

	dto, err := h.service.CreateGuide(r.Context(), appguide.CreateGuideCommand{
		Title:       req.Title,
		Destination: req.Destination,
		Summary:     req.Summary,
		DaysCount:   req.DaysCount,
		Visibility:  req.Visibility,
	})
	if err != nil {
		writeDomainError(w, err)
		return
	}

	writeJSON(w, http.StatusCreated, dto)
}

func (h *GuideHandler) List(w http.ResponseWriter, r *http.Request) {
	limit, _ := strconv.Atoi(r.URL.Query().Get("limit"))
	offset, _ := strconv.Atoi(r.URL.Query().Get("offset"))

	dtos, err := h.service.ListGuides(r.Context(), limit, offset)
	if err != nil {
		writeDomainError(w, err)
		return
	}

	writeJSON(w, http.StatusOK, dtos)
}

func (h *GuideHandler) GetByID(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	dto, err := h.service.GetGuide(r.Context(), id)
	if err != nil {
		writeDomainError(w, err)
		return
	}

	writeJSON(w, http.StatusOK, dto)
}

func (h *GuideHandler) AddSpot(w http.ResponseWriter, r *http.Request) {
	guideID := r.PathValue("id")
	var req addSpotRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeError(w, http.StatusBadRequest, "INVALID_JSON", "invalid request body")
		return
	}

	dto, err := h.service.AddSpot(r.Context(), appguide.AddSpotCommand{
		GuideID:   guideID,
		DayIndex:  req.DayIndex,
		Name:      req.Name,
		Category:  req.Category,
		Address:   req.Address,
		Latitude:  req.Latitude,
		Longitude: req.Longitude,
		Notes:     req.Notes,
	})
	if err != nil {
		writeDomainError(w, err)
		return
	}

	writeJSON(w, http.StatusCreated, dto)
}
