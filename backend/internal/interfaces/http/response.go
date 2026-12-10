package http

import (
	"encoding/json"
	"errors"
	"log/slog"
	"net/http"

	domainAuth "github.com/yangsijie666/spotway/backend/internal/domain/auth"
	domainMedia "github.com/yangsijie666/spotway/backend/internal/domain/media"
	domainPlace "github.com/yangsijie666/spotway/backend/internal/domain/place"
	domainTrip "github.com/yangsijie666/spotway/backend/internal/domain/trip"
)

const (
	CodeInvalidArgument       = 10001
	CodeRateLimited           = 10002
	CodeInternalError         = 10500
	CodeUnauthorized          = 20001
	CodeInvalidOAuthState     = 20002
	CodeForbidden             = 20003
	CodeVerifiedEmailRequired = 20004
	CodeInviteRequired        = 20005
	CodeInviteCodeInvalid            = 20006
	CodeInviteCodeUnavailable        = 20007
	CodeOAuthProviderUnavailable     = 20008
	CodeCLIAuthRequestExpired        = 20009
	CodeCLIAuthRequestAlreadyHandled = 20010
	CodeCLIAuthGrantInvalid          = 20011
	CodeNotFound                     = 30001
	CodeVersionConflict       = 30002
	CodeCategoryImmutable     = 30003
	CodeDomainValidation      = 30004
	CodeItemIDConflict        = 30005
	CodeMediaNotFound         = 40001
	CodeMediaTooLarge         = 40002
	CodeInvalidMediaType      = 40003
	CodePlaceUpstreamDown     = 50001
	CodeInvalidCoordinate     = 50002
)

type errorSpec struct {
	httpStatus int
	defaultMsg string
}

var errorSpecs = map[int]errorSpec{
	CodeInvalidArgument:       {http.StatusBadRequest, "invalid request parameters"},
	CodeRateLimited:           {http.StatusTooManyRequests, "rate limit exceeded"},
	CodeInternalError:         {http.StatusInternalServerError, "internal server error"},
	CodeUnauthorized:          {http.StatusUnauthorized, "authentication required"},
	CodeInvalidOAuthState:     {http.StatusBadRequest, "invalid or expired oauth state"},
	CodeForbidden:             {http.StatusForbidden, "access forbidden"},
	CodeVerifiedEmailRequired: {http.StatusBadRequest, "verified email address is required"},
	CodeInviteRequired:        {http.StatusForbidden, "invite code required to access workspace"},
	CodeInviteCodeInvalid:        {http.StatusBadRequest, "invite code is invalid"},
	CodeInviteCodeUnavailable:    {http.StatusBadRequest, "invite code is expired, revoked, or exhausted"},
	CodeOAuthProviderUnavailable:     {http.StatusServiceUnavailable, "oauth provider is not configured"},
	CodeCLIAuthRequestExpired:        {http.StatusGone, "cli authorization request expired"},
	CodeCLIAuthRequestAlreadyHandled: {http.StatusConflict, "cli authorization request already handled"},
	CodeCLIAuthGrantInvalid:          {http.StatusBadRequest, "invalid or expired cli authorization grant"},
	CodeNotFound:                     {http.StatusNotFound, "resource not found"},
	CodeVersionConflict:       {http.StatusConflict, "version conflict, please refresh and retry"},
	CodeCategoryImmutable:     {http.StatusBadRequest, "item category cannot be changed after creation"},
	CodeDomainValidation:      {http.StatusBadRequest, "domain validation failed"},
	CodeItemIDConflict:        {http.StatusConflict, "item id already exists in another trip"},
	CodeMediaNotFound:         {http.StatusNotFound, "media asset not found"},
	CodeMediaTooLarge:         {http.StatusRequestEntityTooLarge, "media file exceeds 10 MB limit"},
	CodeInvalidMediaType:      {http.StatusBadRequest, "unsupported or invalid image file type"},
	CodePlaceUpstreamDown:     {http.StatusServiceUnavailable, "place search service temporarily unavailable"},
	CodeInvalidCoordinate:     {http.StatusBadRequest, "coordinates out of valid range"},
}

type apiResponse struct {
	Code int    `json:"code"`
	Msg  string `json:"msg"`
	Data any    `json:"data"`
}

func writeJSON(w http.ResponseWriter, status int, data any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(apiResponse{
		Code: 0,
		Msg:  "",
		Data: data,
	})
}

func writeError(w http.ResponseWriter, status int, code int, message string) {
	if message == "" {
		if spec, ok := errorSpecs[code]; ok {
			message = spec.defaultMsg
		} else {
			message = "internal server error"
		}
	}
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(apiResponse{
		Code: code,
		Msg:  message,
		Data: nil,
	})
}

func writeBusinessError(w http.ResponseWriter, code int, message string) {
	spec, ok := errorSpecs[code]
	if !ok {
		spec = errorSpecs[CodeInternalError]
		code = CodeInternalError
	}
	if message == "" {
		message = spec.defaultMsg
	}
	writeError(w, spec.httpStatus, code, message)
}

func writeDomainError(w http.ResponseWriter, err error) {
	if err == nil {
		writeBusinessError(w, CodeInternalError, "")
		return
	}
	switch {
	case errors.Is(err, domainAuth.ErrUnauthorized),
		errors.Is(err, domainAuth.ErrSessionExpired),
		errors.Is(err, domainAuth.ErrSessionRevoked):
		writeBusinessError(w, CodeUnauthorized, "")
	case errors.Is(err, domainAuth.ErrInvalidOAuthState):
		writeBusinessError(w, CodeInvalidOAuthState, "")
	case errors.Is(err, domainAuth.ErrForbidden),
		errors.Is(err, domainAuth.ErrBrowserSessionRequired),
		errors.Is(err, domainMedia.ErrMediaForbidden):
		writeBusinessError(w, CodeForbidden, "")
	case errors.Is(err, domainAuth.ErrVerifiedEmailRequired):
		writeBusinessError(w, CodeVerifiedEmailRequired, "")
	case errors.Is(err, domainAuth.ErrInviteCodeInvalid):
		writeBusinessError(w, CodeInviteCodeInvalid, "")
	case errors.Is(err, domainAuth.ErrInviteCodeUnavailable):
		writeBusinessError(w, CodeInviteCodeUnavailable, "")
	case errors.Is(err, domainAuth.ErrOAuthProviderNotConfigured):
		writeBusinessError(w, CodeOAuthProviderUnavailable, "")
	case errors.Is(err, domainAuth.ErrCLIAuthRequestExpired):
		writeBusinessError(w, CodeCLIAuthRequestExpired, "")
	case errors.Is(err, domainAuth.ErrCLIAuthRequestAlreadyHandled):
		writeBusinessError(w, CodeCLIAuthRequestAlreadyHandled, "")
	case errors.Is(err, domainAuth.ErrCLIAuthGrantInvalid):
		writeBusinessError(w, CodeCLIAuthGrantInvalid, "")
	case errors.Is(err, domainAuth.ErrCLIAuthRequestNotFound),
		errors.Is(err, domainAuth.ErrCLISessionNotFound):
		writeBusinessError(w, CodeNotFound, err.Error())
	case errors.Is(err, domainAuth.ErrCLIAuthRequestInvalid):
		writeBusinessError(w, CodeInvalidArgument, err.Error())
	case errors.Is(err, domainMedia.ErrMediaNotFound):
		writeBusinessError(w, CodeMediaNotFound, "")
	case errors.Is(err, domainMedia.ErrMediaTooLarge):
		writeBusinessError(w, CodeMediaTooLarge, "")
	case errors.Is(err, domainMedia.ErrInvalidMediaType):
		writeBusinessError(w, CodeInvalidMediaType, "")
	case errors.Is(err, domainTrip.ErrTripNotFound),
		errors.Is(err, domainTrip.ErrDayNotFound),
		errors.Is(err, domainTrip.ErrItemNotFound):
		writeBusinessError(w, CodeNotFound, err.Error())
	case errors.Is(err, domainTrip.ErrVersionConflict):
		writeBusinessError(w, CodeVersionConflict, "")
	case errors.Is(err, domainTrip.ErrCategoryImmutable):
		writeBusinessError(w, CodeCategoryImmutable, "")
	case errors.Is(err, domainTrip.ErrItemIDConflict):
		writeBusinessError(w, CodeItemIDConflict, "")
	case errors.Is(err, domainTrip.ErrInvalidTitle),
		errors.Is(err, domainTrip.ErrInvalidCurrency),
		errors.Is(err, domainTrip.ErrInvalidBudgetAmount),
		errors.Is(err, domainTrip.ErrInvalidStartDate),
		errors.Is(err, domainTrip.ErrInvalidDaysCount),
		errors.Is(err, domainTrip.ErrMinDaysRequired),
		errors.Is(err, domainTrip.ErrInvalidCategory),
		errors.Is(err, domainTrip.ErrInvalidItemName),
		errors.Is(err, domainTrip.ErrInvalidLocation),
		errors.Is(err, domainTrip.ErrInvalidTimeFormat),
		errors.Is(err, domainTrip.ErrInvalidOpenSlots),
		errors.Is(err, domainTrip.ErrInvalidClosedDays),
		errors.Is(err, domainTrip.ErrInvalidDuration),
		errors.Is(err, domainTrip.ErrInvalidRating),
		errors.Is(err, domainTrip.ErrInvalidSpend),
		errors.Is(err, domainTrip.ErrInvalidPerCapita),
		errors.Is(err, domainTrip.ErrInvalidBackupLocs),
		errors.Is(err, domainTrip.ErrCategoryFieldInvalid),
		errors.Is(err, domainTrip.ErrInvalidStayRange),
		errors.Is(err, domainTrip.ErrInvalidThemeTitle):
		writeBusinessError(w, CodeDomainValidation, err.Error())
	case errors.Is(err, domainAuth.ErrInvalidIdentity),
		errors.Is(err, domainPlace.ErrInvalidProvider),
		errors.Is(err, domainPlace.ErrEmptyQuery):
		writeBusinessError(w, CodeInvalidArgument, err.Error())
	case errors.Is(err, domainPlace.ErrPlaceUpstreamDown):
		writeBusinessError(w, CodePlaceUpstreamDown, "")
	case errors.Is(err, domainPlace.ErrInvalidCoordinate):
		writeBusinessError(w, CodeInvalidCoordinate, "")
	default:
		slog.Error("unhandled domain/internal error", "error", err)
		writeBusinessError(w, CodeInternalError, "")
	}
}
