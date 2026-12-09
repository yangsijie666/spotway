package http

import (
	"bytes"
	"encoding/json"
	"net/http"

	"github.com/google/uuid"
	apptrip "github.com/yangsijie666/spotway/backend/internal/application/trip"
	domainTrip "github.com/yangsijie666/spotway/backend/internal/domain/trip"
)

const maxTripJSONBodyBytes = 2 * 1024 * 1024

type TripHandler struct {
	svc *apptrip.Service
}

func NewTripHandler(svc *apptrip.Service) *TripHandler {
	return &TripHandler{svc: svc}
}

func (h *TripHandler) GetTrip(w http.ResponseWriter, r *http.Request) {
	user, ok := CurrentUserFromContext(r.Context())
	if !ok {
		writeBusinessError(w, CodeUnauthorized, "")
		return
	}
	dto, err := h.svc.GetTripAggregate(r.Context(), user.ID())
	if err != nil {
		writeDomainError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, dto)
}

func (h *TripHandler) UpdateTrip(w http.ResponseWriter, r *http.Request) {
	user, ok := CurrentUserFromContext(r.Context())
	if !ok {
		writeBusinessError(w, CodeUnauthorized, "")
		return
	}
	rawMap, ok := decodeJSONMap(w, r)
	if !ok {
		return
	}

	rawVer, hasVer := rawMap["version"]
	if !hasVer {
		writeBusinessError(w, CodeInvalidArgument, "version is required")
		return
	}
	var expectedVersion int
	if err := json.Unmarshal(rawVer, &expectedVersion); err != nil || expectedVersion < 1 {
		writeBusinessError(w, CodeInvalidArgument, "version must be a positive integer")
		return
	}

	var patch domainTrip.TripPatch
	if raw, exists := rawMap["title"]; exists {
		var v string
		if err := json.Unmarshal(raw, &v); err != nil {
			writeBusinessError(w, CodeInvalidArgument, "invalid title")
			return
		}
		patch.Title = domainTrip.Set(v)
	}
	if raw, exists := rawMap["budget_currency"]; exists {
		var v domainTrip.CurrencyCode
		if err := json.Unmarshal(raw, &v); err != nil {
			writeBusinessError(w, CodeInvalidArgument, "invalid budget_currency")
			return
		}
		patch.BudgetCurrency = domainTrip.Set(v)
	}
	if raw, exists := rawMap["budget_amount"]; exists {
		if isJSONNull(raw) {
			patch.BudgetAmount = domainTrip.Set[*float64](nil)
		} else {
			var v float64
			if err := json.Unmarshal(raw, &v); err != nil {
				writeBusinessError(w, CodeInvalidArgument, "invalid budget_amount")
				return
			}
			patch.BudgetAmount = domainTrip.Set(&v)
		}
	}
	if raw, exists := rawMap["start_date"]; exists {
		if isJSONNull(raw) {
			patch.StartDate = domainTrip.Set[*string](nil)
		} else {
			var v string
			if err := json.Unmarshal(raw, &v); err != nil {
				writeBusinessError(w, CodeInvalidArgument, "invalid start_date")
				return
			}
			patch.StartDate = domainTrip.Set(&v)
		}
	}
	if raw, exists := rawMap["days_count"]; exists {
		var v int
		if err := json.Unmarshal(raw, &v); err != nil {
			writeBusinessError(w, CodeInvalidArgument, "invalid days_count")
			return
		}
		patch.DaysCount = domainTrip.Set(v)
	}

	res, err := h.svc.UpdateTrip(r.Context(), user.ID(), expectedVersion, patch)
	if err != nil {
		writeDomainError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, res)
}

func (h *TripHandler) UpdateDayTheme(w http.ResponseWriter, r *http.Request) {
	user, ok := CurrentUserFromContext(r.Context())
	if !ok {
		writeBusinessError(w, CodeUnauthorized, "")
		return
	}
	dayID, err := uuid.Parse(r.PathValue("dayId"))
	if err != nil {
		writeBusinessError(w, CodeInvalidArgument, "invalid dayId")
		return
	}
	r.Body = http.MaxBytesReader(w, r.Body, maxTripJSONBodyBytes)
	var body struct {
		ThemeTitle string `json:"theme_title"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		writeBusinessError(w, CodeInvalidArgument, "invalid json body")
		return
	}

	dto, err := h.svc.UpdateDayTheme(r.Context(), user.ID(), dayID, body.ThemeTitle)
	if err != nil {
		writeDomainError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, dto)
}

func (h *TripHandler) DeleteDay(w http.ResponseWriter, r *http.Request) {
	user, ok := CurrentUserFromContext(r.Context())
	if !ok {
		writeBusinessError(w, CodeUnauthorized, "")
		return
	}
	dayID, err := uuid.Parse(r.PathValue("dayId"))
	if err != nil {
		writeBusinessError(w, CodeInvalidArgument, "invalid dayId")
		return
	}

	res, err := h.svc.DeleteDay(r.Context(), user.ID(), dayID)
	if err != nil {
		writeDomainError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, res)
}

type createItemRequest struct {
	ID                   *string                       `json:"id"`
	Category             domainTrip.Category           `json:"category"`
	Name                 string                        `json:"name"`
	DayID                *string                       `json:"day_id"`
	CheckoutDayID        *string                       `json:"checkout_day_id"`
	MainLocation         *domainTrip.ConfirmedLocation `json:"main_location"`
	DestinationLocation  *domainTrip.ConfirmedLocation `json:"destination_location"`
	OpenSlots            []domainTrip.TimeSlot         `json:"open_slots"`
	ClosedDays           []int16                       `json:"closed_days"`
	PolicyCheckInTime    string                        `json:"policy_check_in_time"`
	PolicyCheckOutTime   string                        `json:"policy_check_out_time"`
	PlannedStartTime     string                        `json:"planned_start_time"`
	PlannedEndTime       string                        `json:"planned_end_time"`
	SuggestedDurationMin *int                          `json:"suggested_duration_min"`
	Rating               *float64                      `json:"rating"`
	PerCapita            *domainTrip.PerCapitaCost     `json:"per_capita"`
	EstimatedSpend       *domainTrip.EstimatedSpend    `json:"estimated_spend"`
	BackupLocations      []domainTrip.BackupLocation   `json:"backup_locations"`
	CoverMediaID         *string                       `json:"cover_media_id"`
	ContentBlocks        json.RawMessage               `json:"content_blocks"`
}

func (h *TripHandler) CreateItem(w http.ResponseWriter, r *http.Request) {
	user, ok := CurrentUserFromContext(r.Context())
	if !ok {
		writeBusinessError(w, CodeUnauthorized, "")
		return
	}
	r.Body = http.MaxBytesReader(w, r.Body, maxTripJSONBodyBytes)
	var req createItemRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeBusinessError(w, CodeInvalidArgument, "invalid json body")
		return
	}

	clientID, err := parseOptionalUUID(req.ID)
	if err != nil {
		writeBusinessError(w, CodeInvalidArgument, "invalid id uuid")
		return
	}
	dayID, err := parseOptionalUUID(req.DayID)
	if err != nil {
		writeBusinessError(w, CodeInvalidArgument, "invalid day_id uuid")
		return
	}
	checkoutDayID, err := parseOptionalUUID(req.CheckoutDayID)
	if err != nil {
		writeBusinessError(w, CodeInvalidArgument, "invalid checkout_day_id uuid")
		return
	}
	coverMediaID, err := parseOptionalUUID(req.CoverMediaID)
	if err != nil {
		writeBusinessError(w, CodeInvalidArgument, "invalid cover_media_id uuid")
		return
	}

	dto, err := h.svc.CreateItem(r.Context(), user.ID(), domainTrip.CreateItemParams{
		ID:                   clientID,
		Category:             req.Category,
		Name:                 req.Name,
		DayID:                dayID,
		CheckoutDayID:        checkoutDayID,
		MainLocation:         req.MainLocation,
		DestinationLocation:  req.DestinationLocation,
		OpenSlots:            req.OpenSlots,
		ClosedDays:           req.ClosedDays,
		PolicyCheckInTime:    req.PolicyCheckInTime,
		PolicyCheckOutTime:   req.PolicyCheckOutTime,
		PlannedStartTime:     req.PlannedStartTime,
		PlannedEndTime:       req.PlannedEndTime,
		SuggestedDurationMin: req.SuggestedDurationMin,
		Rating:               req.Rating,
		PerCapita:            req.PerCapita,
		EstimatedSpend:       req.EstimatedSpend,
		BackupLocations:      req.BackupLocations,
		CoverMediaID:         coverMediaID,
		ContentBlocks:        req.ContentBlocks,
	})
	if err != nil {
		writeDomainError(w, err)
		return
	}
	writeJSON(w, http.StatusCreated, dto)
}

func (h *TripHandler) PatchItem(w http.ResponseWriter, r *http.Request) {
	user, ok := CurrentUserFromContext(r.Context())
	if !ok {
		writeBusinessError(w, CodeUnauthorized, "")
		return
	}
	itemID, err := uuid.Parse(r.PathValue("itemId"))
	if err != nil {
		writeBusinessError(w, CodeInvalidArgument, "invalid itemId")
		return
	}

	rawMap, ok := decodeJSONMap(w, r)
	if !ok {
		return
	}
	rawVer, hasVer := rawMap["version"]
	if !hasVer {
		writeBusinessError(w, CodeInvalidArgument, "version is required")
		return
	}
	var expectedVersion int
	if err := json.Unmarshal(rawVer, &expectedVersion); err != nil || expectedVersion < 1 {
		writeBusinessError(w, CodeInvalidArgument, "version must be a positive integer")
		return
	}

	patch, errMsg := parseItemPatchMap(rawMap)
	if errMsg != "" {
		writeBusinessError(w, CodeInvalidArgument, errMsg)
		return
	}

	dto, err := h.svc.PatchItem(r.Context(), user.ID(), itemID, expectedVersion, patch)
	if err != nil {
		writeDomainError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, dto)
}

func (h *TripHandler) DeleteItem(w http.ResponseWriter, r *http.Request) {
	user, ok := CurrentUserFromContext(r.Context())
	if !ok {
		writeBusinessError(w, CodeUnauthorized, "")
		return
	}
	itemID, err := uuid.Parse(r.PathValue("itemId"))
	if err != nil {
		writeBusinessError(w, CodeInvalidArgument, "invalid itemId")
		return
	}
	if err := h.svc.DeleteItem(r.Context(), user.ID(), itemID); err != nil {
		writeDomainError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]string{
		"deleted_item_id": itemID.String(),
	})
}

func (h *TripHandler) BatchSchedule(w http.ResponseWriter, r *http.Request) {
	user, ok := CurrentUserFromContext(r.Context())
	if !ok {
		writeBusinessError(w, CodeUnauthorized, "")
		return
	}
	r.Body = http.MaxBytesReader(w, r.Body, maxTripJSONBodyBytes)
	var body struct {
		TargetDayID *string  `json:"target_day_id"`
		ItemIDs     []string `json:"item_ids"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		writeBusinessError(w, CodeInvalidArgument, "invalid json body")
		return
	}
	if len(body.ItemIDs) == 0 || len(body.ItemIDs) > 100 {
		writeBusinessError(w, CodeInvalidArgument, "item_ids must contain 1 to 100 items")
		return
	}

	targetDayID, err := parseOptionalUUID(body.TargetDayID)
	if err != nil {
		writeBusinessError(w, CodeInvalidArgument, "invalid target_day_id")
		return
	}
	itemUUIDs := make([]uuid.UUID, len(body.ItemIDs))
	for i, s := range body.ItemIDs {
		id, err := uuid.Parse(s)
		if err != nil {
			writeBusinessError(w, CodeInvalidArgument, "invalid uuid in item_ids")
			return
		}
		itemUUIDs[i] = id
	}

	res, err := h.svc.BatchScheduleItems(r.Context(), user.ID(), targetDayID, itemUUIDs)
	if err != nil {
		writeDomainError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, res)
}

// --- JSON 3-state decoding helpers ---

func decodeJSONMap(w http.ResponseWriter, r *http.Request) (map[string]json.RawMessage, bool) {
	r.Body = http.MaxBytesReader(w, r.Body, maxTripJSONBodyBytes)
	var m map[string]json.RawMessage
	if err := json.NewDecoder(r.Body).Decode(&m); err != nil || m == nil {
		writeBusinessError(w, CodeInvalidArgument, "invalid json object body")
		return nil, false
	}
	return m, true
}

func isJSONNull(raw json.RawMessage) bool {
	return bytes.Equal(bytes.TrimSpace(raw), []byte("null"))
}

func parseOptionalUUID(s *string) (*uuid.UUID, error) {
	if s == nil || *s == "" {
		return nil, nil
	}
	id, err := uuid.Parse(*s)
	if err != nil {
		return nil, err
	}
	return &id, nil
}

func parseItemPatchMap(m map[string]json.RawMessage) (domainTrip.ItemPatch, string) {
	var p domainTrip.ItemPatch

	if raw, ok := m["category"]; ok {
		var v domainTrip.Category
		if err := json.Unmarshal(raw, &v); err != nil {
			return p, "invalid category"
		}
		p.Category = domainTrip.Set(v)
	}
	if raw, ok := m["name"]; ok {
		var v string
		if err := json.Unmarshal(raw, &v); err != nil {
			return p, "invalid name"
		}
		p.Name = domainTrip.Set(v)
	}
	if raw, ok := m["day_id"]; ok {
		if isJSONNull(raw) {
			p.DayID = domainTrip.Set[*uuid.UUID](nil)
		} else {
			var s string
			if err := json.Unmarshal(raw, &s); err != nil {
				return p, "invalid day_id"
			}
			id, err := uuid.Parse(s)
			if err != nil {
				return p, "invalid day_id uuid"
			}
			p.DayID = domainTrip.Set(&id)
		}
	}
	if raw, ok := m["checkout_day_id"]; ok {
		if isJSONNull(raw) {
			p.CheckoutDayID = domainTrip.Set[*uuid.UUID](nil)
		} else {
			var s string
			if err := json.Unmarshal(raw, &s); err != nil {
				return p, "invalid checkout_day_id"
			}
			id, err := uuid.Parse(s)
			if err != nil {
				return p, "invalid checkout_day_id uuid"
			}
			p.CheckoutDayID = domainTrip.Set(&id)
		}
	}
	if raw, ok := m["main_location"]; ok {
		if isJSONNull(raw) {
			p.MainLocation = domainTrip.Set[*domainTrip.ConfirmedLocation](nil)
		} else {
			var v domainTrip.ConfirmedLocation
			if err := json.Unmarshal(raw, &v); err != nil {
				return p, "invalid main_location"
			}
			p.MainLocation = domainTrip.Set(&v)
		}
	}
	if raw, ok := m["destination_location"]; ok {
		if isJSONNull(raw) {
			p.DestinationLocation = domainTrip.Set[*domainTrip.ConfirmedLocation](nil)
		} else {
			var v domainTrip.ConfirmedLocation
			if err := json.Unmarshal(raw, &v); err != nil {
				return p, "invalid destination_location"
			}
			p.DestinationLocation = domainTrip.Set(&v)
		}
	}
	if raw, ok := m["open_slots"]; ok {
		var v []domainTrip.TimeSlot
		if !isJSONNull(raw) {
			if err := json.Unmarshal(raw, &v); err != nil {
				return p, "invalid open_slots"
			}
		}
		p.OpenSlots = domainTrip.Set(v)
	}
	if raw, ok := m["closed_days"]; ok {
		var v []int16
		if !isJSONNull(raw) {
			if err := json.Unmarshal(raw, &v); err != nil {
				return p, "invalid closed_days"
			}
		}
		p.ClosedDays = domainTrip.Set(v)
	}
	if raw, ok := m["policy_check_in_time"]; ok {
		var v string
		if !isJSONNull(raw) {
			if err := json.Unmarshal(raw, &v); err != nil {
				return p, "invalid policy_check_in_time"
			}
		}
		p.PolicyCheckInTime = domainTrip.Set(v)
	}
	if raw, ok := m["policy_check_out_time"]; ok {
		var v string
		if !isJSONNull(raw) {
			if err := json.Unmarshal(raw, &v); err != nil {
				return p, "invalid policy_check_out_time"
			}
		}
		p.PolicyCheckOutTime = domainTrip.Set(v)
	}
	if raw, ok := m["planned_start_time"]; ok {
		var v string
		if !isJSONNull(raw) {
			if err := json.Unmarshal(raw, &v); err != nil {
				return p, "invalid planned_start_time"
			}
		}
		p.PlannedStartTime = domainTrip.Set(v)
	}
	if raw, ok := m["planned_end_time"]; ok {
		var v string
		if !isJSONNull(raw) {
			if err := json.Unmarshal(raw, &v); err != nil {
				return p, "invalid planned_end_time"
			}
		}
		p.PlannedEndTime = domainTrip.Set(v)
	}
	if raw, ok := m["suggested_duration_min"]; ok {
		if isJSONNull(raw) {
			p.SuggestedDurationMin = domainTrip.Set[*int](nil)
		} else {
			var v int
			if err := json.Unmarshal(raw, &v); err != nil {
				return p, "invalid suggested_duration_min"
			}
			p.SuggestedDurationMin = domainTrip.Set(&v)
		}
	}
	if raw, ok := m["rating"]; ok {
		if isJSONNull(raw) {
			p.Rating = domainTrip.Set[*float64](nil)
		} else {
			var v float64
			if err := json.Unmarshal(raw, &v); err != nil {
				return p, "invalid rating"
			}
			p.Rating = domainTrip.Set(&v)
		}
	}
	if raw, ok := m["per_capita"]; ok {
		if isJSONNull(raw) {
			p.PerCapita = domainTrip.Set[*domainTrip.PerCapitaCost](nil)
		} else {
			var v domainTrip.PerCapitaCost
			if err := json.Unmarshal(raw, &v); err != nil {
				return p, "invalid per_capita"
			}
			p.PerCapita = domainTrip.Set(&v)
		}
	}
	if raw, ok := m["estimated_spend"]; ok {
		if isJSONNull(raw) {
			p.EstimatedSpend = domainTrip.Set[*domainTrip.EstimatedSpend](nil)
		} else {
			var v domainTrip.EstimatedSpend
			if err := json.Unmarshal(raw, &v); err != nil {
				return p, "invalid estimated_spend"
			}
			p.EstimatedSpend = domainTrip.Set(&v)
		}
	}
	if raw, ok := m["backup_locations"]; ok {
		var v []domainTrip.BackupLocation
		if !isJSONNull(raw) {
			if err := json.Unmarshal(raw, &v); err != nil {
				return p, "invalid backup_locations"
			}
		}
		p.BackupLocations = domainTrip.Set(v)
	}
	if raw, ok := m["cover_media_id"]; ok {
		if isJSONNull(raw) {
			p.CoverMediaID = domainTrip.Set[*uuid.UUID](nil)
		} else {
			var s string
			if err := json.Unmarshal(raw, &s); err != nil {
				return p, "invalid cover_media_id"
			}
			id, err := uuid.Parse(s)
			if err != nil {
				return p, "invalid cover_media_id uuid"
			}
			p.CoverMediaID = domainTrip.Set(&id)
		}
	}
	if raw, ok := m["content_blocks"]; ok {
		p.ContentBlocks = domainTrip.Set(raw)
	}

	return p, ""
}
