package backend

import (
	"context"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"regexp"

	"canvas-server/internal/publicassets"
	"github.com/gin-gonic/gin"
	"github.com/minio/minio-go/v7"
)

var collectionSlug = regexp.MustCompile(`^[a-z0-9][a-z0-9-]{0,63}$`)

// 共享素材独立于用户私有 image_assets，避免依赖某个用户账号。
const sharedAssetsDDL = `CREATE TABLE IF NOT EXISTS shared_image_assets (
 collection_slug VARCHAR(64) NOT NULL, asset_id VARCHAR(128) NOT NULL,
 bucket_name VARCHAR(63) NOT NULL DEFAULT '',
 object_key VARCHAR(255) NOT NULL UNIQUE, name VARCHAR(255) NOT NULL,
 category VARCHAR(64) NOT NULL, description TEXT NOT NULL,
 width INT NOT NULL, height INT NOT NULL, size_bytes BIGINT NOT NULL,
 metadata JSON NOT NULL, updated_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
 PRIMARY KEY(collection_slug,asset_id), INDEX(collection_slug,category)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`

type sharedImage struct {
	ID          string `json:"id"`
	Name        string `json:"name"`
	Category    string `json:"category"`
	Description string `json:"description"`
	Path        string `json:"path"`
	Width       int    `json:"width"`
	Height      int    `json:"height"`
}

// ImportCollections 核对本地清单及桶中对象，再以事务幂等登记；不删除已有素材。
func (a *App) ImportCollections(ctx context.Context, root string) (int, error) {
	files, err := publicassets.Plan(root)
	if err != nil {
		return 0, err
	}
	byPath := map[string]publicassets.File{}
	for _, file := range files {
		byPath[file.Path] = file
	}
	type record struct {
		slug     string
		image    sharedImage
		file     publicassets.File
		metadata []byte
	}
	var records []record
	seen := map[string]bool{}
	for _, file := range files {
		if filepath.Base(file.Path) != "manifest.json" {
			continue
		}
		var manifest struct {
			Collection struct {
				Slug string `json:"slug"`
			} `json:"collection"`
			Assets []json.RawMessage `json:"assets"`
		}
		body, err := os.ReadFile(file.Local)
		if err != nil {
			return 0, err
		}
		if err = json.Unmarshal(body, &manifest); err != nil {
			return 0, fmt.Errorf("清单格式错误：%s", file.Path)
		}
		slug := manifest.Collection.Slug
		if !collectionSlug.MatchString(slug) || file.Path != "assets/collections/"+slug+"/manifest.json" {
			return 0, fmt.Errorf("清单目录与素材集标识不一致：%s", file.Path)
		}
		for _, raw := range manifest.Assets {
			var image sharedImage
			if json.Unmarshal(raw, &image) != nil || image.ID == "" || len(image.ID) > 128 || image.Name == "" || len(image.Name) > 255 || len(image.Category) > 64 || image.Width <= 0 || image.Height <= 0 || !publicassets.ValidPath(image.Path) {
				return 0, fmt.Errorf("素材信息无效：%s", file.Path)
			}
			source, ok := byPath["assets/collections/"+slug+"/"+image.Path]
			if !ok {
				return 0, fmt.Errorf("素材文件缺失：%s", image.Path)
			}
			unique := slug + "/" + image.ID
			if seen[unique] {
				return 0, fmt.Errorf("素材 ID 重复：%s", unique)
			}
			seen[unique] = true
			stat, err := a.Objects.StatObject(ctx, a.Config.Bucket, source.Key, minio.StatObjectOptions{})
			if err != nil || stat.Size != source.Size {
				return 0, fmt.Errorf("MinIO 素材不存在或大小不一致，请先上传：%s", source.Key)
			}
			records = append(records, record{slug, image, source, raw})
		}
	}
	if len(records) == 0 {
		return 0, fmt.Errorf("没有可导入的素材")
	}
	tx, err := a.DB.BeginTx(ctx, nil)
	if err != nil {
		return 0, err
	}
	defer tx.Rollback()
	for _, r := range records {
		_, err = tx.ExecContext(ctx, `INSERT INTO shared_image_assets(collection_slug,asset_id,bucket_name,object_key,name,category,description,width,height,size_bytes,metadata) VALUES(?,?,?,?,?,?,?,?,?,?,?) ON DUPLICATE KEY UPDATE bucket_name=VALUES(bucket_name), name=VALUES(name),category=VALUES(category),description=VALUES(description),width=VALUES(width),height=VALUES(height),size_bytes=VALUES(size_bytes),metadata=VALUES(metadata),object_key=VALUES(object_key)`, r.slug, r.image.ID, a.Config.Bucket, r.file.Key, r.image.Name, r.image.Category, r.image.Description, r.image.Width, r.image.Height, r.file.Size, string(r.metadata))
		if err != nil {
			return 0, fmt.Errorf("登记素材失败：%w", err)
		}
	}
	if err = tx.Commit(); err != nil {
		return 0, err
	}
	return len(records), nil
}

func (a *App) listCollectionImages(c *gin.Context) {
	slug := c.Param("slug")
	if !collectionSlug.MatchString(slug) {
		fail(c, 400, "素材集标识无效")
		return
	}
	rows, err := a.DB.QueryContext(c.Request.Context(), `SELECT metadata,object_key,bucket_name FROM shared_image_assets WHERE collection_slug=? ORDER BY asset_id`, slug)
	if err != nil {
		fail(c, 503, "读取素材数据库失败，请确认已执行迁移")
		return
	}
	defer rows.Close()
	assets := []map[string]interface{}{}
	for rows.Next() {
		var raw, key, bucket string
		if rows.Scan(&raw, &key, &bucket) != nil {
			fail(c, 503, "读取素材数据失败")
			return
		}
		asset, err := a.sharedAsset(raw, key, bucket, slug)
		if err != nil {
			fail(c, 503, err.Error())
			return
		}
		assets = append(assets, asset)
	}
	if rows.Err() != nil {
		fail(c, 503, "读取素材数据失败")
		return
	}
	c.JSON(200, gin.H{"assets": assets})
}
