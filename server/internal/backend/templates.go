package backend

import (
	"bytes"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"image"
	"image/png"
	"io"
	"net/http"
	"regexp"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/minio/minio-go/v7"
	"golang.org/x/image/draw"
)

const templatesDDL = `CREATE TABLE IF NOT EXISTS canvas_templates (
 id CHAR(32) PRIMARY KEY, user_id BIGINT UNSIGNED NOT NULL,
 name VARCHAR(80) NOT NULL, description TEXT NOT NULL, tags JSON NOT NULL,
 canvas_json JSON NOT NULL, bucket_name VARCHAR(63) NOT NULL, thumbnail_key VARCHAR(255) NOT NULL,
 created_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6), INDEX(user_id,created_at),
 FOREIGN KEY(user_id) REFERENCES auth_users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`

func validateTemplateDocument(raw string) error {
	if len(raw) > 8<<20 {
		return fmt.Errorf("画布 JSON 最大8MB")
	}
	var doc struct {
		Version int               `json:"version"`
		Modules []json.RawMessage `json:"modules"`
		Groups  []json.RawMessage `json:"groups"`
	}
	if json.Unmarshal([]byte(raw), &doc) != nil || doc.Version != 1 || doc.Modules == nil || doc.Groups == nil || len(doc.Modules) > 1000 || len(doc.Groups) > 1000 {
		return fmt.Errorf("画布格式无效或组件超过1000个")
	}
	var value interface{}
	if json.Unmarshal([]byte(raw), &value) != nil {
		return fmt.Errorf("画布 JSON 无效")
	}
	var safe func(interface{}, int) bool
	safe = func(v interface{}, depth int) bool {
		if depth > 40 {
			return false
		}
		switch n := v.(type) {
		case map[string]interface{}:
			for k, item := range n {
				if k == "__proto__" || k == "constructor" || k == "prototype" || !safe(item, depth+1) {
					return false
				}
			}
		case []interface{}:
			for _, item := range n {
				if !safe(item, depth+1) {
					return false
				}
			}
		}
		return true
	}
	if !safe(value, 0) {
		return fmt.Errorf("画布包含不支持的数据结构")
	}
	ids := map[string]bool{}
	for _, raw := range doc.Modules {
		var m struct {
			ID       string                       `json:"instanceId"`
			Type     string                       `json:"componentType"`
			Layout   struct{ X, Y, W, H float64 } `json:"layout"`
			Children []json.RawMessage            `json:"children"`
		}
		if json.Unmarshal(raw, &m) != nil || m.ID == "" || ids[m.ID] || m.Type == "" || len(m.Children) != 1 || m.Layout.X < 0 || m.Layout.Y < 0 || m.Layout.W < 0.1 || m.Layout.H < 0.1 || m.Layout.X+m.Layout.W > 60.001 || m.Layout.Y+m.Layout.H > 100.001 {
			return fmt.Errorf("画布组件结构、ID 或坐标无效")
		}
		ids[m.ID] = true
	}
	return nil
}

func (a *App) createTemplate(c *gin.Context) {
	c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, 15<<20)
	if c.Request.ParseMultipartForm(1<<20) != nil {
		fail(c, 400, "模板请求无效或超过15MB")
		return
	}
	defer c.Request.MultipartForm.RemoveAll()
	name, description := strings.TrimSpace(c.PostForm("name")), strings.TrimSpace(c.PostForm("description"))
	var tags []string
	if name == "" || len([]rune(name)) > 80 || len([]rune(description)) > 2000 || json.Unmarshal([]byte(c.PostForm("tags")), &tags) != nil || len(tags) > 10 {
		fail(c, 400, "名称1–80字，描述最多2000字，标签最多10个")
		return
	}
	for _, tag := range tags {
		if strings.TrimSpace(tag) == "" || len([]rune(tag)) > 30 {
			fail(c, 400, "每个标签1–30字")
			return
		}
	}
	document := c.PostForm("canvas_json")
	if err := validateTemplateDocument(document); err != nil {
		fail(c, 400, err.Error())
		return
	}
	files := c.Request.MultipartForm.File["thumbnail"]
	if len(files) != 1 || files[0].Size <= 0 || files[0].Size > 5<<20 {
		fail(c, 400, "请选择一张不超过5MB的缩略图")
		return
	}
	file, err := files[0].Open()
	if err != nil {
		fail(c, 400, "无法读取缩略图")
		return
	}
	defer file.Close()
	cfg, _, err := image.DecodeConfig(file)
	if err != nil || cfg.Width <= 0 || cfg.Height <= 0 || int64(cfg.Width)*int64(cfg.Height) > 20000000 {
		fail(c, 400, "缩略图无效或超过两千万像素")
		return
	}
	if _, err = file.Seek(0, io.SeekStart); err != nil {
		fail(c, 400, "无法读取缩略图")
		return
	}
	src, _, err := image.Decode(file)
	if err != nil {
		fail(c, 400, "缩略图解码失败")
		return
	}
	scale := min(1.0, min(960.0/float64(cfg.Width), 540.0/float64(cfg.Height)))
	dst := image.NewRGBA(image.Rect(0, 0, max(1, int(float64(cfg.Width)*scale)), max(1, int(float64(cfg.Height)*scale))))
	draw.ApproxBiLinear.Scale(dst, dst.Bounds(), src, src.Bounds(), draw.Src, nil)
	var body bytes.Buffer
	if png.Encode(&body, dst) != nil {
		fail(c, 500, "生成缩略图失败")
		return
	}
	id, err := randomID(16)
	if err != nil {
		fail(c, 500, "创建模板失败")
		return
	}
	key := fmt.Sprintf("templates/%d/%s/thumbnail.png", c.GetUint64("user_id"), id)
	if _, err = a.Objects.PutObject(c.Request.Context(), a.Config.Bucket, key, bytes.NewReader(body.Bytes()), int64(body.Len()), minio.PutObjectOptions{ContentType: "image/png"}); err != nil {
		fail(c, 502, "缩略图上传 MinIO 失败")
		return
	}
	encodedTags, _ := json.Marshal(tags)
	tx, err := a.DB.BeginTx(c.Request.Context(), nil)
	if err != nil {
		a.removeAvatar(key)
		fail(c, 503, "模板保存失败，请重试")
		return
	}
	defer tx.Rollback()
	_, err = tx.ExecContext(c.Request.Context(), `INSERT INTO canvas_templates(id,user_id,name,description,tags,canvas_json,bucket_name,thumbnail_key) VALUES(?,?,?,?,?,?,?,?)`, id, c.GetUint64("user_id"), name, description, string(encodedTags), document, a.Config.Bucket, key)
	if err != nil {
		a.removeAvatar(key)
		fail(c, 503, "模板保存失败，请确认已执行数据库迁移")
		return
	}
	if err = tx.Commit(); err != nil {
		fail(c, 503, "模板保存结果待确认，请刷新模板列表核对")
		return
	}
	c.JSON(201, gin.H{"id": id, "name": name})
}

func (a *App) listTemplates(c *gin.Context) {
	statement := `SELECT id,name,description,tags,created_at FROM canvas_templates WHERE user_id=?`
	args := []any{c.GetUint64("user_id")}
	if c.Request.URL.Query().Has("q") {
		query := c.Query("q")
		if len([]rune(query)) > 100 {
			fail(c, 400, "模板关键词最长100字")
			return
		}
		for _, word := range strings.Fields(query) {
			pattern := "%" + strings.NewReplacer("!", "!!", "%", "!%", "_", "!_").Replace(word) + "%"
			statement += ` AND (name LIKE ? ESCAPE '!' OR description LIKE ? ESCAPE '!' OR CAST(tags AS CHAR) LIKE ? ESCAPE '!')`
			args = append(args, pattern, pattern, pattern)
		}
		statement += ` ORDER BY (name=?) DESC,created_at DESC,id DESC LIMIT 8`
		args = append(args, strings.TrimSpace(query))
	} else {
		statement += ` ORDER BY created_at DESC,id DESC LIMIT 200`
	}
	rows, err := a.DB.QueryContext(c.Request.Context(), statement, args...)
	if err != nil {
		fail(c, 503, "读取模板失败，请确认已执行数据库迁移")
		return
	}
	defer rows.Close()
	items := []gin.H{}
	for rows.Next() {
		var id, name, description, tags string
		var created time.Time
		if rows.Scan(&id, &name, &description, &tags, &created) != nil {
			fail(c, 503, "读取模板失败")
			return
		}
		var labels []string
		if json.Unmarshal([]byte(tags), &labels) != nil {
			fail(c, 503, "模板标签无效")
			return
		}
		items = append(items, gin.H{"id": id, "name": name, "description": description, "tags": labels, "thumbnail_url": strings.TrimRight(a.Config.PublicBaseURL, "/") + "/api/template-thumbnails/" + id + ".png", "created_at": created})
	}
	if rows.Err() != nil {
		fail(c, 503, "读取模板失败")
		return
	}
	c.JSON(200, gin.H{"templates": items})
}

var templateID = regexp.MustCompile(`^[a-f0-9]{32}$`)

func (a *App) getTemplate(c *gin.Context) {
	id := c.Param("id")
	if !templateID.MatchString(id) {
		fail(c, 404, "模板不存在")
		return
	}
	var name, raw string
	err := a.DB.QueryRowContext(c.Request.Context(), `SELECT name,canvas_json FROM canvas_templates WHERE id=? AND user_id=?`, id, c.GetUint64("user_id")).Scan(&name, &raw)
	if errors.Is(err, sql.ErrNoRows) {
		fail(c, 404, "模板不存在")
		return
	}
	if err != nil {
		fail(c, 503, "读取模板失败")
		return
	}
	c.JSON(200, gin.H{"id": id, "name": name, "canvas_json": json.RawMessage(raw)})
}

func (a *App) templateThumbnail(c *gin.Context) {
	id := strings.TrimSuffix(c.Param("name"), ".png")
	if !strings.HasSuffix(c.Param("name"), ".png") || !templateID.MatchString(id) {
		fail(c, 404, "缩略图不存在")
		return
	}
	var key, bucket string
	err := a.DB.QueryRowContext(c.Request.Context(), `SELECT thumbnail_key,bucket_name FROM canvas_templates WHERE id=?`, id).Scan(&key, &bucket)
	if errors.Is(err, sql.ErrNoRows) {
		fail(c, 404, "缩略图不存在")
		return
	}
	if err != nil {
		fail(c, 503, "缩略图读取失败")
		return
	}
	if bucket != a.Config.Bucket || !strings.HasPrefix(key, "templates/") {
		fail(c, 503, "缩略图配置无效")
		return
	}
	obj, err := a.Objects.GetObject(c.Request.Context(), bucket, key, minio.GetObjectOptions{})
	if err != nil {
		fail(c, 502, "缩略图读取失败")
		return
	}
	defer obj.Close()
	stat, err := obj.Stat()
	if err != nil {
		fail(c, 502, "缩略图读取失败")
		return
	}
	c.Header("Cache-Control", "public, max-age=300")
	c.DataFromReader(200, stat.Size, "image/png", obj, nil)
}
