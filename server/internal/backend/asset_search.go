package backend

import (
	"encoding/json"
	"fmt"
	"net/url"
	"strconv"
	"strings"

	"canvas-server/internal/publicassets"
	"github.com/gin-gonic/gin"
)

func (a *App) sharedAsset(raw, key, bucket, slug string) (map[string]interface{}, error) {
	var asset map[string]interface{}
	if json.Unmarshal([]byte(raw), &asset) != nil || asset == nil || bucket != a.Config.Bucket || publicassets.ResourceKey(key) != key || !strings.HasPrefix(key, "collections/"+slug+"/") {
		return nil, fmt.Errorf("素材记录无效")
	}
	endpoint, err := url.Parse(a.Config.PublicBaseURL)
	if err != nil || endpoint.Host == "" {
		return nil, fmt.Errorf("后端公开地址配置无效")
	}
	endpoint.Path = "/api/resources/" + key
	asset["url"] = endpoint.String()
	asset["collection_slug"] = slug
	return asset, nil
}

// 搜索和详情只暴露共享素材，不接受任意 SQL、桶名或对象路径。
func (a *App) searchImageAssets(c *gin.Context) {
	limit := 8
	if v := c.Query("limit"); v != "" {
		n, err := strconv.Atoi(v)
		if err != nil || n < 1 || n > 20 {
			fail(c, 400, "limit 必须为 1–20")
			return
		}
		limit = n
	}
	query := strings.TrimSpace(c.Query("query"))
	slug, category, id := c.Query("collection_slug"), c.Query("category"), c.Param("id")
	if id != "" {
		slug = c.Param("slug")
		limit = 1
	}
	if len(query) > 200 || len(category) > 64 || len(id) > 128 || (slug != "" && !collectionSlug.MatchString(slug)) {
		fail(c, 400, "素材搜索参数无效")
		return
	}
	conditions := []string{"bucket_name=?"}
	args := []interface{}{a.Config.Bucket}
	for _, field := range []struct{ column, value string }{{"collection_slug", slug}, {"category", category}, {"asset_id", id}} {
		if field.value != "" {
			conditions = append(conditions, field.column+"=?")
			args = append(args, field.value)
		}
	}
	for _, word := range strings.Fields(query) {
		// 使用 ! 转义 LIKE 通配符，避免用户输入 %/_ 改变搜索含义。
		escaped := strings.NewReplacer("!", "!!", "%", "!%", "_", "!_").Replace(word)
		conditions = append(conditions, "(name LIKE ? ESCAPE '!' OR description LIKE ? ESCAPE '!' OR CAST(metadata AS CHAR) LIKE ? ESCAPE '!')")
		for i := 0; i < 3; i++ {
			args = append(args, "%"+escaped+"%")
		}
	}
	args = append(args, limit)
	rows, err := a.DB.QueryContext(c.Request.Context(), "SELECT collection_slug,metadata,object_key,bucket_name FROM shared_image_assets WHERE "+strings.Join(conditions, " AND ")+" ORDER BY collection_slug,asset_id LIMIT ?", args...)
	if err != nil {
		fail(c, 503, "素材数据库查询失败，请检查服务和迁移状态")
		return
	}
	defer rows.Close()
	assets := []map[string]interface{}{}
	for rows.Next() {
		var slug, raw, key, bucket string
		if rows.Scan(&slug, &raw, &key, &bucket) != nil {
			fail(c, 503, "读取素材失败")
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
		fail(c, 503, "读取素材失败")
		return
	}
	if id != "" {
		if len(assets) == 0 {
			fail(c, 404, "共享素材不存在")
			return
		}
		c.JSON(200, gin.H{"asset": assets[0]})
		return
	}
	c.JSON(200, gin.H{"assets": assets, "limit": limit})
}
