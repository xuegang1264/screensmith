package publicassets

import (
	"os"
	"path/filepath"
	"testing"
)

func TestPlanPreservesPathsAndSkipsHiddenFiles(t *testing.T) {
	root := t.TempDir()
	_ = os.MkdirAll(filepath.Join(root, "assets", "collections", "test"), 0755)
	_ = os.WriteFile(filepath.Join(root, ".DS_Store"), []byte("private"), 0600)
	_ = os.WriteFile(filepath.Join(root, "assets", "collections", "test", "photo.png"), []byte("image"), 0600)
	_ = os.WriteFile(filepath.Join(root, "assets", "collections", "test", "manifest.json"), []byte(`{"assets":[]}`), 0600)
	files, err := Plan(root)
	if err != nil {
		t.Fatal(err)
	}
	if len(files) != 2 || files[0].Key != "collections/test/photo.png" || files[1].Path != "assets/collections/test/manifest.json" {
		t.Fatalf("bad plan: %+v", files)
	}
	if len(files[0].Hash) != 64 || files[1].ContentType != "application/json" {
		t.Fatal("missing checksum or content type")
	}
}
func TestPlanRejectsSymlinks(t *testing.T) {
	root := t.TempDir()
	if err := os.Symlink("/etc/passwd", filepath.Join(root, "outside")); err != nil {
		t.Skip(err)
	}
	if _, err := Plan(root); err == nil {
		t.Fatal("symlink accepted")
	}
}
func TestPublicPathsCannotEscapePrefix(t *testing.T) {
	for _, s := range []string{"../avatars/a.png", "assets/../../secret", "assets\\x", "/avatars/x", "assets/.env", "assets//x", "assets/./x", ""} {
		if ValidPath(s) {
			t.Fatalf("invalid path accepted: %q", s)
		}
	}
	if !ValidPath("assets/collections/example/test.png") {
		t.Fatal("valid path rejected")
	}
}

func TestResourceMappingKeepsPrivatePrefixesClosed(t *testing.T) {
	for _, input := range []string{"collections/test/photo.png", "assets/collections/test/photo.png"} {
		if got := ResourceKey(input); got != "collections/test/photo.png" {
			t.Fatalf("unexpected mapping for %s: %s", input, got)
		}
	}
	if SourceKey("favicon.svg") != "collections/common/site/favicon.svg" || ResourceKey("favicon.svg") != SourceKey("favicon.svg") {
		t.Fatal("site asset mapping differs")
	}
	for _, input := range []string{"users/1/photo.png", "avatars/photo.png", "projects/1/uploads/photo.png", "generated/1/task/photo.png", "collections/test/../photo.png"} {
		if ResourceKey(input) != "" {
			t.Fatalf("private or invalid path exposed: %s", input)
		}
	}
}

func TestPlanRejectsBusinessPathCollision(t *testing.T) {
	root := t.TempDir()
	_ = os.MkdirAll(filepath.Join(root, "assets", "collections", "common", "site"), 0755)
	_ = os.WriteFile(filepath.Join(root, "favicon.svg"), []byte("site"), 0600)
	_ = os.WriteFile(filepath.Join(root, "assets", "collections", "common", "site", "favicon.svg"), []byte("collection"), 0600)
	if _, err := Plan(root); err == nil {
		t.Fatal("conflicting object paths accepted")
	}
}
