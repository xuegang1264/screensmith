package backend

import (
	"github.com/DATA-DOG/go-sqlmock"
	"strings"
	"testing"
)

func TestSharedAssetSearchFiltersDatabaseAndReturnsRealURL(t *testing.T) {
	a, m := testApp(t)
	a.Config.Bucket = "test"
	a.Config.PublicBaseURL = "https://api.example.com"
	m.ExpectQuery("SELECT collection_slug,metadata,object_key,bucket_name FROM shared_image_assets WHERE").WithArgs("test", "mushroom-blue", "icon", "%告警%", "%告警%", "%告警%", 3).WillReturnRows(sqlmock.NewRows([]string{"collection_slug", "metadata", "object_key", "bucket_name"}).AddRow("mushroom-blue", `{"id":"alert","name":"告警"}`, "collections/mushroom-blue/icons/alert.png", "test"))
	w := request(a, "GET", "/api/collections/search?query=告警&category=icon&collection_slug=mushroom-blue&limit=3", "", "")
	if w.Code != 200 || !strings.Contains(w.Body.String(), "https://api.example.com/api/resources/collections/mushroom-blue/icons/alert.png") {
		t.Fatalf("%d %s", w.Code, w.Body.String())
	}
}

func TestSharedAssetDetailMissingAndInvalidLimit(t *testing.T) {
	a, m := testApp(t)
	m.ExpectQuery("SELECT collection_slug,metadata,object_key,bucket_name FROM shared_image_assets WHERE").WithArgs(a.Config.Bucket, "mushroom-blue", "missing", 1).WillReturnRows(sqlmock.NewRows([]string{"collection_slug", "metadata", "object_key", "bucket_name"}))
	if w := request(a, "GET", "/api/collections/mushroom-blue/images/missing", "", ""); w.Code != 404 {
		t.Fatalf("status %d", w.Code)
	}
	if w := request(a, "GET", "/api/collections/search?limit=100", "", ""); w.Code != 400 {
		t.Fatalf("status %d", w.Code)
	}
}
