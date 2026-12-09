package storage

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"io"
	"os"
	"strings"
	"time"

	"github.com/aws/aws-sdk-go-v2/aws"
	v4 "github.com/aws/aws-sdk-go-v2/aws/signer/v4"
	"github.com/aws/aws-sdk-go-v2/credentials"
	"github.com/aws/aws-sdk-go-v2/service/s3"
	"github.com/aws/aws-sdk-go-v2/service/s3/types"
	"github.com/aws/smithy-go"
)

type S3Config struct {
	Endpoint        string
	PublicEndpoint  string
	UsePathStyle    bool
	Region          string
	Bucket          string
	AccessKeyID     string
	SecretAccessKey string
}

type S3ObjectStore struct {
	bucket        string
	uploadClient  *s3.Client
	presignClient *s3.PresignClient
}

func NewS3ObjectStore(cfg S3Config) (*S3ObjectStore, error) {
	region := strings.TrimSpace(cfg.Region)
	if region == "" {
		region = "us-east-1"
	}
	bucket := strings.TrimSpace(cfg.Bucket)
	if bucket == "" {
		return nil, errors.New("s3 bucket is required")
	}

	creds := aws.NewCredentialsCache(credentials.NewStaticCredentialsProvider(
		cfg.AccessKeyID,
		cfg.SecretAccessKey,
		"",
	))

	endpoint := strings.TrimRight(strings.TrimSpace(cfg.Endpoint), "/")
	publicEndpoint := strings.TrimRight(strings.TrimSpace(cfg.PublicEndpoint), "/")
	if publicEndpoint == "" {
		publicEndpoint = endpoint
	}

	buildClient := func(ep string) *s3.Client {
		opts := s3.Options{
			Region:       region,
			Credentials:  creds,
			UsePathStyle: cfg.UsePathStyle,
			// Disable strict default checksum calculation on non-seekable streams for OSS/COS/MinIO/RustFS compatibility
			RequestChecksumCalculation: aws.RequestChecksumCalculationWhenRequired,
		}
		if ep != "" {
			opts.BaseEndpoint = aws.String(ep)
		}
		return s3.New(opts)
	}

	uploadClient := buildClient(endpoint)
	presignSource := uploadClient
	if publicEndpoint != endpoint {
		presignSource = buildClient(publicEndpoint)
	}

	return &S3ObjectStore{
		bucket:        bucket,
		uploadClient:  uploadClient,
		presignClient: s3.NewPresignClient(presignSource),
	}, nil
}

func (s *S3ObjectStore) EnsureBucket(ctx context.Context) error {
	_, err := s.uploadClient.HeadBucket(ctx, &s3.HeadBucketInput{
		Bucket: aws.String(s.bucket),
	})
	if err == nil {
		return nil
	}
	_, err = s.uploadClient.CreateBucket(ctx, &s3.CreateBucketInput{
		Bucket: aws.String(s.bucket),
	})
	if err != nil {
		var owned *types.BucketAlreadyOwnedByYou
		var exists *types.BucketAlreadyExists
		if errors.As(err, &owned) || errors.As(err, &exists) {
			return nil
		}
		var apiErr smithy.APIError
		if errors.As(err, &apiErr) && (apiErr.ErrorCode() == "BucketAlreadyOwnedByYou" || apiErr.ErrorCode() == "BucketAlreadyExists") {
			return nil
		}
		return fmt.Errorf("create s3 bucket %s: %w", s.bucket, err)
	}
	return nil
}

func (s *S3ObjectStore) PutStream(ctx context.Context, key string, body io.Reader, sizeHint int64, contentType string) error {
	var uploadBody io.Reader = body
	contentLength := sizeHint

	// S3/OSS/COS/RustFS PutObject requires Content-Length.
	// When sizeHint is unknown (e.g. multipart part), peek up to 64 KiB in memory;
	// if larger, spool to a temporary file so heap usage stays bounded at ~64 KiB.
	if contentLength <= 0 {
		const memCap = 64 * 1024
		buf := make([]byte, memCap+1)
		n, readErr := io.ReadFull(body, buf)
		if readErr != nil && !errors.Is(readErr, io.EOF) && !errors.Is(readErr, io.ErrUnexpectedEOF) {
			return readErr
		}
		if n <= memCap {
			uploadBody = bytes.NewReader(buf[:n])
			contentLength = int64(n)
		} else {
			tmp, err := os.CreateTemp("", "spotway-upload-*")
			if err != nil {
				return fmt.Errorf("create upload spool file: %w", err)
			}
			tmpPath := tmp.Name()
			defer func() {
				_ = tmp.Close()
				_ = os.Remove(tmpPath)
			}()
			if _, err := tmp.Write(buf[:n]); err != nil {
				return fmt.Errorf("write upload spool header: %w", err)
			}
			copied, err := io.Copy(tmp, body)
			if err != nil {
				return err
			}
			if _, err := tmp.Seek(0, io.SeekStart); err != nil {
				return fmt.Errorf("rewind upload spool file: %w", err)
			}
			uploadBody = tmp
			contentLength = int64(n) + copied
		}
	}

	input := &s3.PutObjectInput{
		Bucket:        aws.String(s.bucket),
		Key:           aws.String(key),
		Body:          uploadBody,
		ContentLength: aws.Int64(contentLength),
		ContentType:   aws.String(contentType),
	}

	_, err := s.uploadClient.PutObject(ctx, input, s3.WithAPIOptions(
		v4.SwapComputePayloadSHA256ForUnsignedPayloadMiddleware,
	))
	if err != nil {
		return fmt.Errorf("s3 put object %s: %w", key, err)
	}
	return nil
}

func (s *S3ObjectStore) PresignGetURL(ctx context.Context, key string, ttl time.Duration) (string, error) {
	if ttl <= 0 {
		ttl = 15 * time.Minute
	}
	req, err := s.presignClient.PresignGetObject(ctx, &s3.GetObjectInput{
		Bucket: aws.String(s.bucket),
		Key:    aws.String(key),
	}, s3.WithPresignExpires(ttl))
	if err != nil {
		return "", fmt.Errorf("s3 presign get %s: %w", key, err)
	}
	return req.URL, nil
}

func (s *S3ObjectStore) Delete(ctx context.Context, key string) error {
	_, err := s.uploadClient.DeleteObject(ctx, &s3.DeleteObjectInput{
		Bucket: aws.String(s.bucket),
		Key:    aws.String(key),
	})
	if err != nil {
		var noSuchKey *types.NoSuchKey
		if errors.As(err, &noSuchKey) {
			return nil
		}
		var apiErr smithy.APIError
		if errors.As(err, &apiErr) && (apiErr.ErrorCode() == "NoSuchKey" || apiErr.ErrorCode() == "NotFound") {
			return nil
		}
		return fmt.Errorf("s3 delete object %s: %w", key, err)
	}
	return nil
}
