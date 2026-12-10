package http

import (
	"encoding/json"
	"net/http"
	"strings"

	"github.com/google/uuid"
	appauth "github.com/yangsijie666/spotway/backend/internal/application/auth"
)

const cliAuthMaxBodyBytes = 4096

type cliStartRequest struct {
	DeviceName          string `json:"device_name"`
	CallbackURL         string `json:"callback_url"`
	State               string `json:"state"`
	CodeChallenge       string `json:"code_challenge"`
	CodeChallengeMethod string `json:"code_challenge_method"`
}

type cliTokenRequest struct {
	RequestID    string `json:"request_id"`
	Code         string `json:"code"`
	CodeVerifier string `json:"code_verifier"`
}

func (h *AuthHandler) CLIStart(w http.ResponseWriter, r *http.Request) {
	if h.cliSvc == nil {
		writeBusinessError(w, CodeInternalError, "")
		return
	}
	r.Body = http.MaxBytesReader(w, r.Body, cliAuthMaxBodyBytes)
	var req cliStartRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeBusinessError(w, CodeInvalidArgument, "invalid json payload")
		return
	}
	res, err := h.cliSvc.Start(r.Context(), appauth.StartCLIAuthInput{
		DeviceName:          req.DeviceName,
		CallbackURL:         req.CallbackURL,
		State:               req.State,
		CodeChallenge:       req.CodeChallenge,
		CodeChallengeMethod: req.CodeChallengeMethod,
	})
	if err != nil {
		writeDomainError(w, err)
		return
	}
	writeJSON(w, http.StatusCreated, res)
}

func (h *AuthHandler) CLIGetRequest(w http.ResponseWriter, r *http.Request) {
	if h.cliSvc == nil {
		writeBusinessError(w, CodeInternalError, "")
		return
	}
	view, err := h.cliSvc.GetRequestStatus(r.Context(), r.PathValue("requestId"))
	if err != nil {
		writeDomainError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, view)
}

func (h *AuthHandler) CLIApprove(w http.ResponseWriter, r *http.Request) {
	user, ok := CurrentUserFromContext(r.Context())
	if !ok {
		writeBusinessError(w, CodeUnauthorized, "")
		return
	}
	res, err := h.cliSvc.Approve(r.Context(), user, r.PathValue("requestId"))
	if err != nil {
		writeDomainError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, res)
}

func (h *AuthHandler) CLIDeny(w http.ResponseWriter, r *http.Request) {
	user, ok := CurrentUserFromContext(r.Context())
	if !ok {
		writeBusinessError(w, CodeUnauthorized, "")
		return
	}
	if err := h.cliSvc.Deny(r.Context(), user, r.PathValue("requestId")); err != nil {
		writeDomainError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]string{
		"status": "denied",
	})
}

func (h *AuthHandler) CLIExchangeToken(w http.ResponseWriter, r *http.Request) {
	if h.cliSvc == nil {
		writeBusinessError(w, CodeInternalError, "")
		return
	}
	r.Body = http.MaxBytesReader(w, r.Body, cliAuthMaxBodyBytes)
	var req cliTokenRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeBusinessError(w, CodeInvalidArgument, "invalid json payload")
		return
	}
	res, err := h.cliSvc.ExchangeToken(r.Context(), appauth.ExchangeCLITokenInput{
		RequestID:    req.RequestID,
		Code:         req.Code,
		CodeVerifier: req.CodeVerifier,
	})
	if err != nil {
		writeDomainError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, res)
}

func (h *AuthHandler) CLIListSessions(w http.ResponseWriter, r *http.Request) {
	user, ok := CurrentUserFromContext(r.Context())
	if !ok {
		writeBusinessError(w, CodeUnauthorized, "")
		return
	}
	var currentTokenID *uuid.UUID
	if principal, ok := AuthPrincipalFromContext(r.Context()); ok && principal.Method == AuthMethodCLIToken {
		currentTokenID = principal.CLITokenID
	}
	sessions, err := h.cliSvc.ListSessions(r.Context(), user.ID(), currentTokenID)
	if err != nil {
		writeDomainError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"sessions": sessions,
	})
}

func (h *AuthHandler) CLIRevokeSession(w http.ResponseWriter, r *http.Request) {
	user, ok := CurrentUserFromContext(r.Context())
	if !ok {
		writeBusinessError(w, CodeUnauthorized, "")
		return
	}
	sessionID, err := uuid.Parse(strings.TrimSpace(r.PathValue("sessionId")))
	if err != nil {
		writeBusinessError(w, CodeInvalidArgument, "invalid sessionId")
		return
	}
	if err := h.cliSvc.RevokeSession(r.Context(), user.ID(), sessionID); err != nil {
		writeDomainError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]bool{
		"revoked": true,
	})
}
