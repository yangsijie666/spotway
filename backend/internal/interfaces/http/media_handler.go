package http

import (
	"errors"
	"io"
	"net/http"

	"github.com/google/uuid"
	appmedia "github.com/yangsijie666/spotway/backend/internal/application/media"
	domainMedia "github.com/yangsijie666/spotway/backend/internal/domain/media"
)

const multipartOverheadBytes = 256 * 1024

type MediaHandler struct {
	svc *appmedia.Service
}

func NewMediaHandler(svc *appmedia.Service) *MediaHandler {
	return &MediaHandler{svc: svc}
}

func (h *MediaHandler) Upload(w http.ResponseWriter, r *http.Request) {
	user, ok := CurrentUserFromContext(r.Context())
	if !ok {
		writeBusinessError(w, CodeUnauthorized, "")
		return
	}

	r.Body = http.MaxBytesReader(w, r.Body, domainMedia.MaxImageSizeBytes+multipartOverheadBytes)

	mr, err := r.MultipartReader()
	if err != nil {
		var maxErr *http.MaxBytesError
		if errors.As(err, &maxErr) {
			writeBusinessError(w, CodeMediaTooLarge, "")
			return
		}
		writeBusinessError(w, CodeInvalidArgument, "multipart/form-data body is required")
		return
	}

	for {
		part, err := mr.NextPart()
		if errors.Is(err, io.EOF) {
			writeBusinessError(w, CodeInvalidArgument, "missing file form field")
			return
		}
		if err != nil {
			var maxErr *http.MaxBytesError
			if errors.As(err, &maxErr) {
				writeBusinessError(w, CodeMediaTooLarge, "")
				return
			}
			writeBusinessError(w, CodeInvalidArgument, "failed to read multipart upload")
			return
		}
		if part.FormName() != "file" {
			_ = part.Close()
			continue
		}

		dto, err := h.svc.UploadImageStream(r.Context(), user.ID(), part, -1)
		_ = part.Close()
		if err != nil {
			var maxErr *http.MaxBytesError
			if errors.As(err, &maxErr) {
				writeBusinessError(w, CodeMediaTooLarge, "")
				return
			}
			writeDomainError(w, err)
			return
		}
		writeJSON(w, http.StatusCreated, dto)
		return
	}
}

func (h *MediaHandler) Redirect(w http.ResponseWriter, r *http.Request) {
	user, ok := CurrentUserFromContext(r.Context())
	if !ok {
		writeBusinessError(w, CodeUnauthorized, "")
		return
	}
	mediaID, err := uuid.Parse(r.PathValue("mediaId"))
	if err != nil {
		writeBusinessError(w, CodeInvalidArgument, "invalid mediaId")
		return
	}

	targetURL, err := h.svc.PresignMediaRedirect(r.Context(), user.ID(), mediaID)
	if err != nil {
		writeDomainError(w, err)
		return
	}
	w.Header().Set("Cache-Control", "private, max-age=300")
	http.Redirect(w, r, targetURL, http.StatusFound)
}
