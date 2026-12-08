package backend

import (
	"bytes"
	"errors"
	"image"
	"image/png"
	"mime/multipart"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/DATA-DOG/go-sqlmock"
	"github.com/go-sql-driver/mysql"
)

func TestCreateImageOption(t *testing.T) {
	app, mock := testApp(t)
	const path = "/api/collections/catalog"
	token := strings.Repeat("a", 64)
	for _, kind := range []string{"collection", "category"} {
		body := `{"kind":"` + kind + `","name":" 水墨 "}`
		if request(app, "POST", path, body, "").Code != 401 {
			t.Fatal("anonymous write accepted")
		}
		expectAuth(mock, token)
		mock.ExpectExec("INSERT INTO shared_image_options").WithArgs(kind, sqlmock.AnyArg(), "水墨").WillReturnResult(sqlmock.NewResult(0, 1))
		if request(app, "POST", path, body, token).Code != 201 {
			t.Fatal("valid option rejected")
		}
		expectAuth(mock, token)
		mock.ExpectExec("INSERT INTO shared_image_options").WillReturnError(&mysql.MySQLError{Number: 1062})
		if request(app, "POST", path, body, token).Code != 409 {
			t.Fatal("duplicate name accepted")
		}
	}
}

func TestSharedImageUpload(t *testing.T) {
	for _, scenario := range []string{"success", "missing description", "invalid file", "database unavailable"} {
		t.Run(scenario, func(t *testing.T) {
			app, mock := testApp(t)
			var methods []string
			avatarObjects(t, app, &methods)
			app.Config.PublicBaseURL = "https://assets.example.com"
			token := strings.Repeat("a", 64)
			expectAuth(mock, token)
			var body bytes.Buffer
			writer := multipart.NewWriter(&body)
			writer.WriteField("name", "山水")
			writer.WriteField("category", "background")
			if scenario != "missing description" {
				writer.WriteField("description", "画布底图")
			}
			part, _ := writer.CreateFormFile("file", "user-name.png")
			if scenario == "invalid file" {
				part.Write([]byte("not an image"))
			} else if err := png.Encode(part, image.NewRGBA(image.Rect(0, 0, 5, 7))); err != nil {
				t.Fatal(err)
			}
			writer.Close()
			status, stored := 400, ""
			if scenario == "success" || scenario == "database unavailable" {
				mock.ExpectQuery("SELECT pack.name,purpose.name").WithArgs("background", "ink").WillReturnRows(sqlmock.NewRows([]string{"name", "name"}).AddRow("水墨", "整屏背景"))
				insert := mock.ExpectExec("INSERT INTO shared_image_assets").WithArgs("ink", sqlmock.AnyArg(), app.Config.Bucket, sqlmock.AnyArg(), "山水", "background", "画布底图", 5, 7, sqlmock.AnyArg(), sqlmock.AnyArg())
				if scenario == "success" {
					insert.WillReturnResult(sqlmock.NewResult(0, 1))
					status, stored = 201, "PUT"
				} else {
					insert.WillReturnError(errors.New("db unavailable"))
					status, stored = 503, "PUT,DELETE"
				}
			}
			req := httptest.NewRequest("POST", "/api/collections/ink/images", &body)
			req.Header.Set("Authorization", "Bearer "+token)
			req.Header.Set("Content-Type", writer.FormDataContentType())
			out := httptest.NewRecorder()
			app.Router().ServeHTTP(out, req)
			if out.Code != status || strings.Join(methods, ",") != stored {
				t.Fatalf("status %d, object requests %v: %s", out.Code, methods, out.Body.String())
			}
			if scenario == "success" && !strings.Contains(out.Body.String(), "https://assets.example.com/api/resources/collections/ink/uploads/") {
				t.Fatal("missing shared image URL")
			}
		})
	}
}
