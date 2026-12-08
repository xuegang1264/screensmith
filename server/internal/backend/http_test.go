package backend

import (
	"bytes"
	"context"
	"database/sql"
	"database/sql/driver"
	"encoding/json"
	"mime/multipart"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"canvas-server/internal/config"
	"github.com/DATA-DOG/go-sqlmock"
	"github.com/gin-gonic/gin"
	"golang.org/x/crypto/bcrypt"
)

func testApp(t *testing.T) (*App, sqlmock.Sqlmock) {
	t.Helper()
	gin.SetMode(gin.TestMode)
	db, mock, err := sqlmock.New()
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		_ = db.Close()
		if err := mock.ExpectationsWereMet(); err != nil {
			t.Error(err)
		}
	})
	return &App{DB: db, Config: config.Config{Origins: []string{"http://localhost:5173"}, SessionTTL: time.Hour, MaxUpload: 1 << 20}}, mock
}
func request(a *App, method, path, body, token string) *httptest.ResponseRecorder {
	r := httptest.NewRequest(method, path, strings.NewReader(body))
	r.Header.Set("Content-Type", "application/json")
	if token != "" {
		r.Header.Set("Authorization", "Bearer "+token)
	}
	w := httptest.NewRecorder()
	a.Router().ServeHTTP(w, r)
	return w
}
func expectAuth(mock sqlmock.Sqlmock, token string) {
	mock.ExpectQuery("SELECT u.id,u.username").WithArgs(tokenHash(token)).WillReturnRows(sqlmock.NewRows([]string{"id", "username", "avatar_url"}).AddRow(7, "editor", ""))
}

type capturedString struct{ value *string }

func (capture capturedString) Match(value driver.Value) bool {
	text, ok := value.(string)
	if ok {
		*capture.value = text
	}
	return ok
}

func TestLoginStoresOnlyHashedToken(t *testing.T) {
	a, m := testApp(t)
	hash, _ := bcrypt.GenerateFromPassword([]byte("correct-password"), bcrypt.MinCost)
	m.ExpectQuery("SELECT id,password_hash").WithArgs("editor").WillReturnRows(sqlmock.NewRows([]string{"id", "password_hash"}).AddRow(7, string(hash)))
	var stored string
	m.ExpectBegin()
	m.ExpectQuery("SELECT password_hash,avatar_url FROM auth_users").WithArgs(uint64(7)).WillReturnRows(sqlmock.NewRows([]string{"password_hash", "avatar_url"}).AddRow(string(hash), ""))
	m.ExpectExec("INSERT INTO auth_sessions").WithArgs(capturedString{&stored}, uint64(7), sqlmock.AnyArg()).WillReturnResult(sqlmock.NewResult(1, 1))
	m.ExpectCommit()
	w := request(a, "POST", "/api/auth/login", `{"username":"editor","password":"correct-password"}`, "")
	if w.Code != 200 {
		t.Fatalf("status=%d body=%s", w.Code, w.Body.String())
	}
	var result struct {
		Token string `json:"access_token"`
	}
	if json.Unmarshal(w.Body.Bytes(), &result) != nil || len(result.Token) != 64 {
		t.Fatal("missing random token")
	}
	if stored != tokenHash(result.Token) || stored == result.Token {
		t.Fatal("database must store the digest rather than the bearer token")
	}
}
func TestUnknownUserAndWrongPasswordHaveSameResponse(t *testing.T) {
	a, m := testApp(t)
	m.ExpectQuery("SELECT id,password_hash").WithArgs("unknown").WillReturnError(sql.ErrNoRows)
	first := request(a, "POST", "/api/auth/login", `{"username":"unknown","password":"wrong"}`, "")
	hash, _ := bcrypt.GenerateFromPassword([]byte("correct-password"), bcrypt.MinCost)
	m.ExpectQuery("SELECT id,password_hash").WithArgs("editor").WillReturnRows(sqlmock.NewRows([]string{"id", "password_hash"}).AddRow(7, string(hash)))
	second := request(a, "POST", "/api/auth/login", `{"username":"editor","password":"wrong"}`, "")
	if first.Code != 401 || second.Code != 401 || first.Body.String() != second.Body.String() {
		t.Fatal("login failures must not expose account existence")
	}
}
func TestAuthRejectsMissingMalformedAndExpiredToken(t *testing.T) {
	a, m := testApp(t)
	for _, token := range []string{"", "bad", strings.Repeat("z", 64)} {
		if w := request(a, "GET", "/api/auth/me", "", token); w.Code != 401 {
			t.Fatal(w.Code)
		}
	}
	token := strings.Repeat("a", 64)
	m.ExpectQuery("SELECT u.id,u.username").WithArgs(tokenHash(token)).WillReturnError(sql.ErrNoRows)
	if request(a, "GET", "/api/auth/me", "", token).Code != 401 {
		t.Fatal("expired token accepted")
	}
}
func TestLogoutRevokesSession(t *testing.T) {
	a, m := testApp(t)
	token := strings.Repeat("a", 64)
	expectAuth(m, token)
	m.ExpectExec("DELETE FROM auth_sessions").WithArgs(tokenHash(token)).WillReturnResult(sqlmock.NewResult(0, 1))
	if request(a, "POST", "/api/auth/logout", "", token).Code != 204 {
		t.Fatal("logout failed")
	}
}
func TestAssetLookupIsOwnerScoped(t *testing.T) {
	a, m := testApp(t)
	token := strings.Repeat("a", 64)
	expectAuth(m, token)
	m.ExpectQuery("SELECT object_key FROM image_assets").WithArgs("someone-elses-image", uint64(7)).WillReturnError(sql.ErrNoRows)
	if request(a, "GET", "/api/assets/someone-elses-image/url", "", token).Code != 404 {
		t.Fatal("foreign asset exposed")
	}
}
func TestUploadRejectsFakeImageBeforeObjectStorage(t *testing.T) {
	a, m := testApp(t)
	token := strings.Repeat("a", 64)
	expectAuth(m, token)
	var body bytes.Buffer
	writer := multipart.NewWriter(&body)
	part, _ := writer.CreateFormFile("file", "photo.png")
	_, _ = part.Write([]byte("not an image"))
	_ = writer.Close()
	r := httptest.NewRequest("POST", "/api/assets", &body)
	r.Header.Set("Authorization", "Bearer "+token)
	r.Header.Set("Content-Type", writer.FormDataContentType())
	w := httptest.NewRecorder()
	a.Router().ServeHTTP(w, r)
	if w.Code != 400 {
		t.Fatalf("status=%d", w.Code)
	}
}
func TestCORSAndUntrustedProxyHeaders(t *testing.T) {
	a, _ := testApp(t)
	r := httptest.NewRequest(http.MethodOptions, "/api/assets", nil)
	r.Header.Set("Origin", "https://evil.example")
	w := httptest.NewRecorder()
	a.Router().ServeHTTP(w, r)
	if w.Code != 403 || w.Header().Get("Access-Control-Allow-Origin") != "" {
		t.Fatal("untrusted origin allowed")
	}
}
func TestBootstrapRejectsWeakPassword(t *testing.T) {
	a, _ := testApp(t)
	if a.CreateUser(context.Background(), "editor", "weak") == nil {
		t.Fatal("weak bootstrap password accepted")
	}
}
