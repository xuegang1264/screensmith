package publicassets

import (
	"crypto/sha256"
	"encoding/hex"
	"fmt"
	"io"
	"io/fs"
	"mime"
	"os"
	"path/filepath"
	"sort"
	"strings"
)

type File struct {
	Local, Path, Key, Hash, ContentType string
	Size                                int64
}

func ValidPath(path string) bool {
	if path == "" || strings.ContainsAny(path, "\\\x00\r\n") || strings.HasPrefix(path, "/") {
		return false
	}
	for _, part := range strings.Split(path, "/") {
		if part == "" || strings.HasPrefix(part, ".") {
			return false
		}
	}
	return true
}

// SourceKey 按业务归档；站点图标等非素材集文件归入 common 套装。
func SourceKey(source string) string {
	if !ValidPath(source) {
		return ""
	}
	if tail, ok := strings.CutPrefix(source, "assets/collections/"); ok && strings.Contains(tail, "/") {
		return "collections/" + tail
	}
	return "collections/common/site/" + source
}

// ResourceKey 只公开共享素材，禁止通过公共接口访问 users/projects/generated。
func ResourceKey(resource string) string {
	if !ValidPath(resource) {
		return ""
	}
	if strings.HasPrefix(resource, "collections/") && len(strings.Split(resource, "/")) >= 3 {
		return resource
	}
	if strings.HasPrefix(resource, "assets/") || resource == "favicon.svg" || resource == "icons.svg" {
		return SourceKey(resource)
	}
	return ""
}

func Plan(root string) ([]File, error) {
	root, err := filepath.Abs(root)
	if err != nil {
		return nil, err
	}
	info, err := os.Stat(root)
	if err != nil || !info.IsDir() {
		return nil, fmt.Errorf("public 目录不存在或不是目录")
	}
	var files []File
	keys := make(map[string]bool)
	err = filepath.WalkDir(root, func(local string, entry fs.DirEntry, walkErr error) error {
		if walkErr != nil {
			return walkErr
		}
		if local == root {
			return nil
		}
		if strings.HasPrefix(entry.Name(), ".") {
			if entry.IsDir() {
				return filepath.SkipDir
			}
			return nil
		}
		if entry.Type()&os.ModeSymlink != 0 {
			return fmt.Errorf("不上传符号链接：%s", local)
		}
		if entry.IsDir() {
			return nil
		}
		if !entry.Type().IsRegular() {
			return fmt.Errorf("不支持的文件：%s", local)
		}
		rel, err := filepath.Rel(root, local)
		if err != nil {
			return err
		}
		rel = filepath.ToSlash(rel)
		if !ValidPath(rel) {
			return fmt.Errorf("资源路径无效：%s", rel)
		}
		f, err := os.Open(local)
		if err != nil {
			return err
		}
		defer f.Close()
		hash := sha256.New()
		size, err := io.Copy(hash, f)
		if err != nil {
			return err
		}
		kind := mime.TypeByExtension(strings.ToLower(filepath.Ext(rel)))
		if kind == "" {
			kind = "application/octet-stream"
		}
		key := SourceKey(rel)
		if keys[key] {
			return fmt.Errorf("业务路径冲突：%s", key)
		}
		keys[key] = true
		files = append(files, File{Local: local, Path: rel, Key: key, Hash: hex.EncodeToString(hash.Sum(nil)), ContentType: kind, Size: size})
		return nil
	})
	if err != nil {
		return nil, err
	}
	// 图片先到位，再更新目录清单；原 public 文件和清单内容不改写。
	sort.Slice(files, func(i, j int) bool {
		mi := strings.HasSuffix(files[i].Path, "/manifest.json")
		mj := strings.HasSuffix(files[j].Path, "/manifest.json")
		if mi != mj {
			return !mi
		}
		return files[i].Path < files[j].Path
	})
	return files, nil
}
