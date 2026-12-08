package backend

import (
	"bytes"
	"io"
	"net/http"
	"strings"
	"testing"
	"time"

	"github.com/minio/minio-go/v7"
	"github.com/minio/minio-go/v7/pkg/credentials"
)

func resourceApp(t *testing.T) *App {
	t.Helper()
	a, _ := testApp(t)
	a.Config.Bucket = "test-bucket"
	data := []byte(`{"assets":[]}`)
	client, err := minio.New("minio.test", &minio.Options{Region: "us-east-1", Creds: credentials.NewStaticV4("test", "test-secret", ""), Transport: avatarTransport(func(r *http.Request) (*http.Response, error) {
		if r.URL.Path != "/test-bucket/collections/test/manifest.json" {
			t.Fatalf("unexpected object access: %s", r.URL.Path)
		}
		return &http.Response{StatusCode: 200, Header: http.Header{"Content-Length": []string{"13"}, "Content-Type": []string{"application/json"}, "Last-Modified": []string{time.Now().UTC().Format(http.TimeFormat)}, "Etag": []string{`"test-etag"`}}, Body: io.NopCloser(bytes.NewReader(data)), ContentLength: int64(len(data)), Request: r}, nil
	})})
	if err != nil {
		t.Fatal(err)
	}
	a.Objects = client
	return a
}
func TestPublicResourceStreamsPrivateObjectThroughStableEndpoint(t *testing.T) {
	a := resourceApp(t)
	for _, endpoint := range []string{"/api/resources/collections/test/manifest.json", "/api/resources/assets/collections/test/manifest.json", "/assets/collections/test/manifest.json"} {
		w := request(a, "GET", endpoint, "", "")
		if w.Code != 200 || !strings.Contains(w.Body.String(), `"assets"`) {
			t.Fatalf("status=%d body=%s", w.Code, w.Body.String())
		}
		if !strings.Contains(w.Header().Get("Content-Type"), "application/json") {
			t.Fatal("wrong content type")
		}
	}
}
func TestPublicResourceRejectsTraversalWithoutObjectRequest(t *testing.T) {
	a, _ := testApp(t)
	for _, endpoint := range []string{"/api/resources/../avatars/x", "/api/resources/assets/.env", "/api/resources/assets%5Cx"} {
		w := request(a, "GET", endpoint, "", "")
		if w.Code != 400 {
			t.Fatalf("invalid path %s got %d", endpoint, w.Code)
		}
	}
}
