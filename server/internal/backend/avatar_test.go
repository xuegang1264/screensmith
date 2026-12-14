package backend

import (
	"bytes"
	"context"
	"errors"
	"image"
	"image/png"
	"io"
	"mime/multipart"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/DATA-DOG/go-sqlmock"
	"github.com/go-sql-driver/mysql"
	"github.com/minio/minio-go/v7"
	"github.com/minio/minio-go/v7/pkg/credentials"
)

type avatarTransport func(*http.Request) (*http.Response, error)

func (f avatarTransport) RoundTrip(r *http.Request) (*http.Response, error) { return f(r) }
func avatarRequest(a *App, data []byte) *httptest.ResponseRecorder {
	var body bytes.Buffer
	w := multipart.NewWriter(&body)
	part, _ := w.CreateFormFile("file", "avatar.png")
	_, _ = part.Write(data)
	_ = w.Close()
	r := httptest.NewRequest("POST", "/api/auth/avatar", &body)
	r.Header.Set("Authorization", "Bearer "+strings.Repeat("a", 64))
	r.Header.Set("Content-Type", w.FormDataContentType())
	out := httptest.NewRecorder()
	a.Router().ServeHTTP(out, r)
	return out
}
func avatarObjects(t *testing.T, a *App, methods *[]string) {
	t.Helper()
	client, err := minio.New("minio.test", &minio.Options{Region: "us-east-1", Creds: credentials.NewStaticV4("test", "test-secret", ""), Transport: avatarTransport(func(r *http.Request) (*http.Response, error) {
		*methods = append(*methods, r.Method)
		if r.Body != nil {
			_, _ = io.Copy(io.Discard, r.Body)
		}
		code := 200
		if r.Method == "DELETE" {
			code = 204
		}
		return &http.Response{StatusCode: code, Header: http.Header{"Etag": []string{`"test-etag"`}}, Body: io.NopCloser(strings.NewReader("")), Request: r}, nil
	})})
	if err != nil {
		t.Fatal(err)
	}
	a.Objects = client
	a.Config.Bucket = "test-bucket"
}
func TestAvatarUploadStoresStableAddressAndNormalizesImage(t *testing.T) {
	a, m := testApp(t)
	var methods []string
	avatarObjects(t, a, &methods)
	expectAuth(m, strings.Repeat("a", 64))
	m.ExpectBegin()
	m.ExpectQuery("SELECT avatar_url").WithArgs(uint64(7)).WillReturnRows(sqlmock.NewRows([]string{"avatar_url"}).AddRow(""))
	var stored string
	m.ExpectExec("UPDATE auth_users SET avatar_url").WithArgs(capturedString{&stored}, uint64(7)).WillReturnResult(sqlmock.NewResult(0, 1))
	m.ExpectCommit()
	var data bytes.Buffer
	_ = png.Encode(&data, image.NewRGBA(image.Rect(0, 0, 80, 40)))
	w := avatarRequest(a, data.Bytes())
	if w.Code != 200 {
		t.Fatalf("status=%d body=%s", w.Code, w.Body.String())
	}
	if !strings.HasPrefix(stored, avatarPrefix) || !avatarName.MatchString(strings.TrimPrefix(stored, avatarPrefix)) {
		t.Fatal("invalid stable avatar URL")
	}
	if !strings.Contains(w.Body.String(), stored) {
		t.Fatal("saved URL not returned")
	}
	if len(methods) != 1 || methods[0] != "PUT" {
		t.Fatalf("unexpected object requests %v", methods)
	}
}
func TestAvatarRejectsFakeImageWithoutUpdatingDatabase(t *testing.T) {
	a, m := testApp(t)
	expectAuth(m, strings.Repeat("a", 64))
	if avatarRequest(a, []byte("fake png")).Code != 400 {
		t.Fatal("fake image accepted")
	}
}
func TestAvatarDatabaseFailureRemovesNewObject(t *testing.T) {
	a, m := testApp(t)
	var methods []string
	avatarObjects(t, a, &methods)
	expectAuth(m, strings.Repeat("a", 64))
	m.ExpectBegin()
	m.ExpectQuery("SELECT avatar_url").WithArgs(uint64(7)).WillReturnRows(sqlmock.NewRows([]string{"avatar_url"}).AddRow(""))
	m.ExpectExec("UPDATE auth_users SET avatar_url").WithArgs(sqlmock.AnyArg(), uint64(7)).WillReturnError(errors.New("db unavailable"))
	m.ExpectRollback()
	var data bytes.Buffer
	_ = png.Encode(&data, image.NewRGBA(image.Rect(0, 0, 20, 20)))
	if avatarRequest(a, data.Bytes()).Code != 503 {
		t.Fatal("DB failure ignored")
	}
	if strings.Join(methods, ",") != "PUT,DELETE" {
		t.Fatalf("orphan not cleaned up: %v", methods)
	}
}
func TestAvatarReadRejectsUnregisteredObjectAndInvalidNames(t *testing.T) {
	a, m := testApp(t)
	if request(a, "GET", "/api/auth/avatars/bad.png", "", "").Code != 404 {
		t.Fatal("bad path accepted")
	}
	name := strings.Repeat("a", 32) + ".png"
	m.ExpectQuery("SELECT id FROM auth_users WHERE avatar_url").WithArgs(avatarPrefix + name).WillReturnRows(sqlmock.NewRows([]string{"id"}))
	if request(a, "GET", avatarPrefix+name, "", "").Code != 404 {
		t.Fatal("unregistered avatar exposed")
	}
}
func TestAvatarMigrationIsRepeatable(t *testing.T) {
	a, m := testApp(t)
	m.ExpectExec("CREATE TABLE IF NOT EXISTS shared_image_assets").WillReturnResult(sqlmock.NewResult(0, 0))
	m.ExpectExec("CREATE TABLE IF NOT EXISTS shared_image_options").WillReturnResult(sqlmock.NewResult(0, 0))
	m.ExpectExec("INSERT IGNORE INTO shared_image_options").WillReturnResult(sqlmock.NewResult(0, 0))
	for i := 0; i < 7; i++ {
		m.ExpectExec("CREATE TABLE IF NOT EXISTS").WillReturnResult(sqlmock.NewResult(0, 0))
	}
	m.ExpectExec("ALTER TABLE auth_users ADD COLUMN avatar_url").WillReturnError(&mysql.MySQLError{Number: 1060})
	m.ExpectExec("ALTER TABLE shared_image_assets ADD COLUMN bucket_name").WillReturnError(&mysql.MySQLError{Number: 1060})
	m.ExpectExec("ALTER TABLE chat_messages ADD COLUMN seq").WillReturnError(&mysql.MySQLError{Number: 1060})
	m.ExpectExec("ALTER TABLE chat_messages ADD COLUMN duration_ms").WillReturnError(&mysql.MySQLError{Number: 1060})
	m.ExpectExec("UPDATE shared_image_assets SET bucket_name").WithArgs(a.Config.Bucket).WillReturnResult(sqlmock.NewResult(0, 0))
	if a.Migrate(context.Background()) != nil {
		t.Fatal("existing column breaks migration")
	}
}
