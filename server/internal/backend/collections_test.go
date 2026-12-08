package backend

import (
	"context"
	"encoding/json"
	"errors"
	"github.com/minio/minio-go/v7"
	"github.com/minio/minio-go/v7/pkg/credentials"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/DATA-DOG/go-sqlmock"
)

func TestCollectionListUsesDatabaseObjectPath(t *testing.T) {
	a, m := testApp(t)
	a.Config.PublicBaseURL = "https://api.example.com"
	a.Config.Bucket = "test-bucket"
	m.ExpectQuery("SELECT metadata,object_key,bucket_name FROM shared_image_assets").WithArgs("agriculture-teal").WillReturnRows(sqlmock.NewRows([]string{"metadata", "object_key", "bucket_name"}).AddRow(`{"id":"image-1","name":"背景","url":"https://stale.example/image.png","tags":["农业"]}`, "collections/agriculture-teal/backgrounds/image.png", "test-bucket"))
	w := request(a, "GET", "/api/collections/agriculture-teal/images", "", "")
	var result struct {
		Assets []struct {
			URL  string `json:"url"`
			Name string `json:"name"`
		} `json:"assets"`
	}
	if w.Code != 200 || json.Unmarshal(w.Body.Bytes(), &result) != nil || len(result.Assets) != 1 || result.Assets[0].URL != "https://api.example.com/api/resources/collections/agriculture-teal/backgrounds/image.png" || result.Assets[0].Name != "背景" {
		t.Fatalf("unexpected response: %d %s", w.Code, w.Body.String())
	}
	if err := m.ExpectationsWereMet(); err != nil {
		t.Fatal(err)
	}
}

func TestCollectionDatabaseFailureDoesNotFallBackToManifest(t *testing.T) {
	a, m := testApp(t)
	a.Config.PublicBaseURL = "https://api.example.com"
	a.Config.Bucket = "test-bucket"
	m.ExpectQuery("SELECT metadata,object_key,bucket_name FROM shared_image_assets").WithArgs("agriculture-teal").WillReturnError(errors.New("offline"))
	if w := request(a, "GET", "/api/collections/agriculture-teal/images", "", ""); w.Code != 503 {
		t.Fatalf("status %d", w.Code)
	}
}

func TestCollectionImportRegistersExistingObjectsInTransaction(t *testing.T) {
	a, m := testApp(t)
	a.Config.PublicBaseURL = "https://api.example.com"
	a.Config.Bucket = "test-bucket"
	root := t.TempDir()
	dir := filepath.Join(root, "assets", "collections", "test")
	if err := os.MkdirAll(dir, 0755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, "image.png"), []byte("png"), 0600); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, "manifest.json"), []byte(`{"collection":{"slug":"test"},"assets":[{"id":"test-1","name":"背景","category":"background","description":"示例","path":"image.png","width":10,"height":10}]}`), 0600); err != nil {
		t.Fatal(err)
	}
	a.Config.Bucket = "test-bucket"
	client, err := minio.New("minio.test", &minio.Options{Region: "us-east-1", Creds: credentials.NewStaticV4("test", "secret", ""), Transport: avatarTransport(func(r *http.Request) (*http.Response, error) {
		if r.Method != "HEAD" || r.URL.Path != "/test-bucket/collections/test/image.png" {
			t.Fatalf("unexpected request %s %s", r.Method, r.URL.Path)
		}
		return &http.Response{StatusCode: 200, Header: http.Header{"Content-Length": []string{"3"}, "Content-Type": []string{"image/png"}, "Last-Modified": []string{"Mon, 02 Jan 2006 15:04:05 GMT"}, "Etag": []string{`"test-etag"`}}, Body: io.NopCloser(strings.NewReader("")), Request: r}, nil
	})})
	if err != nil {
		t.Fatal(err)
	}
	a.Objects = client
	for i := 0; i < 2; i++ {
		m.ExpectBegin()
		m.ExpectExec("INSERT INTO shared_image_assets.*ON DUPLICATE KEY UPDATE").WillReturnResult(sqlmock.NewResult(0, 1))
		m.ExpectCommit()
		count, err := a.ImportCollections(context.Background(), root)
		if err != nil || count != 1 {
			t.Fatalf("import: %d %v", count, err)
		}
	}
}
