package backend

import (
	"bytes"
	"database/sql"
	"encoding/json"
	"fmt"
	"image"
	"image/png"
	"io"
	"mime/multipart"
	"net/http"
	"net/http/httptest"
	"os"
	"reflect"
	"strings"
	"testing"
	"time"

	"github.com/DATA-DOG/go-sqlmock"
	"github.com/minio/minio-go/v7"
	"github.com/minio/minio-go/v7/pkg/credentials"
)

func TestTemplateListScopesUserAndOmitsFullDocument(t *testing.T) {
	a, m := testApp(t)
	a.Config.PublicBaseURL = "https://api.example.com"
	expectAuth(m, strings.Repeat("a", 64))
	id := strings.Repeat("a", 32)
	m.ExpectQuery("SELECT id,name,description,tags,created_at FROM canvas_templates WHERE user_id").WithArgs(uint64(7)).WillReturnRows(sqlmock.NewRows([]string{"id", "name", "description", "tags", "created_at"}).AddRow(id, "蓝色监控", "模板描述", `["监控"]`, time.Now()))
	w := request(a, "GET", "/api/templates", "", strings.Repeat("a", 64))
	if w.Code != 200 || !strings.Contains(w.Body.String(), "https://api.example.com/api/template-thumbnails/"+id+".png") || strings.Contains(w.Body.String(), "canvas_json") {
		t.Fatalf("%d %s", w.Code, w.Body.String())
	}
	expectAuth(m, strings.Repeat("a", 64))
	m.ExpectQuery("SELECT name,canvas_json FROM canvas_templates WHERE id=\\? AND user_id=\\?").WithArgs(id, uint64(7)).WillReturnError(sql.ErrNoRows)
	if w := request(a, "GET", "/api/templates/"+id, "", strings.Repeat("a", 64)); w.Code != 404 {
		t.Fatalf("foreign template status %d", w.Code)
	}
}

func TestTemplateSearchFiltersBeforeLimitingAndScopesAccount(t *testing.T) {
	app, mock := testApp(t)
	token := strings.Repeat("b", 64)
	expectAuth(mock, token)
	mock.ExpectQuery(`FROM canvas_templates WHERE user_id=\? AND .*name LIKE .*description LIKE .*CAST\(tags AS CHAR\) LIKE .*LIMIT 8`).WithArgs(uint64(7), "%园区!_%", "%园区!_%", "%园区!_%", "园区_").WillReturnRows(sqlmock.NewRows([]string{"id", "name", "description", "tags", "created_at"}))
	if out := request(app, "GET", "/api/templates?q=园区_", "", token); out.Code != 200 || !strings.Contains(out.Body.String(), `"templates":[]`) {
		t.Fatalf("%d %s", out.Code, out.Body.String())
	}
}

func templateRequest(t *testing.T, a *App, document string) *httptest.ResponseRecorder {
	t.Helper()
	var body bytes.Buffer
	writer := multipart.NewWriter(&body)
	_ = writer.WriteField("name", "测试模板")
	_ = writer.WriteField("description", "测试描述")
	_ = writer.WriteField("tags", `["蓝色"]`)
	_ = writer.WriteField("canvas_json", document)
	file, _ := writer.CreateFormFile("thumbnail", "thumbnail.png")
	if err := png.Encode(file, image.NewRGBA(image.Rect(0, 0, 8, 4))); err != nil {
		t.Fatal(err)
	}
	_ = writer.Close()
	r := httptest.NewRequest("POST", "/api/templates", &body)
	r.Header.Set("Content-Type", writer.FormDataContentType())
	r.Header.Set("Authorization", "Bearer "+strings.Repeat("a", 64))
	w := httptest.NewRecorder()
	a.Router().ServeHTTP(w, r)
	return w
}

func TestTemplateSaveUploadsThumbnailAndCommitsJSON(t *testing.T) {
	a, m := testApp(t)
	a.Config.Bucket = "test-bucket"
	requests := 0
	client, err := minio.New("minio.test", &minio.Options{Region: "us-east-1", Creds: credentials.NewStaticV4("test", "secret", ""), Transport: avatarTransport(func(r *http.Request) (*http.Response, error) {
		if r.Method != "PUT" || !strings.HasPrefix(r.URL.Path, "/test-bucket/templates/7/") || !strings.HasSuffix(r.URL.Path, "/thumbnail.png") {
			t.Fatalf("unexpected upload %s %s", r.Method, r.URL.Path)
		}
		requests++
		_, _ = io.Copy(io.Discard, r.Body)
		return &http.Response{StatusCode: 200, Header: http.Header{"Etag": []string{`"test"`}}, Body: io.NopCloser(strings.NewReader("")), Request: r}, nil
	})})
	if err != nil {
		t.Fatal(err)
	}
	a.Objects = client
	expectAuth(m, strings.Repeat("a", 64))
	m.ExpectBegin()
	document := webTemplateFixtures(t)[8].Document
	m.ExpectExec("INSERT INTO canvas_templates").WithArgs(sqlmock.AnyArg(), uint64(7), "测试模板", "测试描述", `["蓝色"]`, string(document), "test-bucket", sqlmock.AnyArg()).WillReturnResult(sqlmock.NewResult(0, 1))
	m.ExpectCommit()
	w := templateRequest(t, a, string(document))
	if w.Code != 201 || requests != 1 {
		t.Fatalf("%d %s, uploads %d", w.Code, w.Body.String(), requests)
	}
}

func TestTemplateValidationRejectsUnsafeOrInvalidCanvasBeforeUpload(t *testing.T) {
	for i, doc := range []string{`{"version":1,"modules":[]}`, `{"version":1,"modules":[],"groups":null}`, `{"version":2,"modules":[]}`, `{"version":1,"modules":[],"__proto__":{}}`, `{"version":1,"modules":[{"instanceId":"x","componentType":"text","children":[{}],"layout":{"x":59,"y":0,"w":10,"h":10}}]}`} {
		t.Run(fmt.Sprint(i), func(t *testing.T) {
			a, m := testApp(t)
			expectAuth(m, strings.Repeat("a", 64))
			w := templateRequest(t, a, doc)
			if w.Code != 400 {
				t.Fatalf("%d %s", w.Code, w.Body.String())
			}
		})
	}
	a, _ := testApp(t)
	if w := request(a, "GET", "/api/templates", "", ""); w.Code != 401 {
		t.Fatalf("unauth status %d", w.Code)
	}
}

// 样例由 server/scripts/export-web-fixtures.mjs 使用 Web 真实工厂和导出校验生成。
type webTemplateFixture struct {
	Name     string          `json:"name"`
	Document json.RawMessage `json:"document"`
}

func webTemplateFixtures(t *testing.T) []webTemplateFixture {
	t.Helper()
	raw, err := os.ReadFile("testdata/web_templates.json")
	if err != nil {
		t.Fatal(err)
	}
	var fixtures []webTemplateFixture
	if err := json.Unmarshal(raw, &fixtures); err != nil {
		t.Fatal(err)
	}
	if len(fixtures) != 10 {
		t.Fatalf("expected eight layouts plus native/legacy compositions, got %d", len(fixtures))
	}
	return fixtures
}
func TestWebTemplatesValidateAndReadWithoutLosingCompositionMetadata(t *testing.T) {
	for _, fixture := range webTemplateFixtures(t) {
		t.Run(fixture.Name, func(t *testing.T) {
			if err := validateTemplateDocument(string(fixture.Document)); err != nil {
				t.Fatal(err)
			}
			a, m := testApp(t)
			expectAuth(m, strings.Repeat("a", 64))
			id := strings.Repeat("b", 32)
			m.ExpectQuery("SELECT name,canvas_json FROM canvas_templates").WithArgs(id, uint64(7)).WillReturnRows(sqlmock.NewRows([]string{"name", "canvas_json"}).AddRow(fixture.Name, string(fixture.Document)))
			w := request(a, "GET", "/api/templates/"+id, "", strings.Repeat("a", 64))
			if w.Code != 200 {
				t.Fatalf("%d %s", w.Code, w.Body.String())
			}
			var result struct {
				Document json.RawMessage `json:"canvas_json"`
			}
			if err := json.Unmarshal(w.Body.Bytes(), &result); err != nil {
				t.Fatal(err)
			}
			var expected, actual interface{}
			_ = json.Unmarshal(fixture.Document, &expected)
			_ = json.Unmarshal(result.Document, &actual)
			if !reflect.DeepEqual(expected, actual) {
				t.Fatal("template metadata or props changed during API round trip")
			}
		})
	}
}
