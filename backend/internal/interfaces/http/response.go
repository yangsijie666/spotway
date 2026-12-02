package http

import (
	"encoding/json"
	"errors"
	"net/http"

	domain "github.com/yangsijie666/spotway/backend/internal/domain/guide"
)

type apiEnvelope struct {
	Data  any       `json:"data,omitempty"`
	Error *apiError `json:"error,omitempty"`
}

type apiError struct {
	Code    string `json:"code"`
	Message string `json:"message"`
}

func writeJSON(w http.ResponseWriter, status int, data any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(apiEnvelope{Data: data})
}

func writeError(w http.ResponseWriter, status int, code, message string) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(apiEnvelope{
		Error: &apiError{Code: code, Message: message},
	})
}

func writeDomainError(w http.ResponseWriter, err error) {
	switch {
	case errors.Is(err, domain.ErrGuideNotFound):
		writeError(w, http.StatusNotFound, "GUIDE_NOT_FOUND", err.Error())
	case errors.Is(err, domain.ErrEmptyTitle),
		errors.Is(err, domain.ErrEmptyDestination),
		errors.Is(err, domain.ErrInvalidDaysCount),
		errors.Is(err, domain.ErrInvalidVisibility),
		errors.Is(err, domain.ErrEmptySpotName),
		errors.Is(err, domain.ErrInvalidDayIndex),
		errors.Is(err, domain.ErrInvalidCategory),
		errors.Is(err, domain.ErrInvalidCoordinate):
		writeError(w, http.StatusBadRequest, "INVALID_ARGUMENT", err.Error())
	default:
		writeError(w, http.StatusInternalServerError, "INTERNAL_ERROR", "internal server error")
	}
}
