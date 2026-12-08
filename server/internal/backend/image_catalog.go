package backend

import (
	"database/sql"
	"encoding/json"
	"errors"
	"image"
	"io"
	"net/http"
	"strings"
	"unicode/utf8"

	"github.com/gin-gonic/gin"
	"github.com/go-sql-driver/mysql"
	"github.com/minio/minio-go/v7"
)

type imageOption struct {
	Kind string `json:"kind"`
	Code string `json:"code"`
	Name string `json:"name"`
}

func (a *App) imageCatalog(c *gin.Context) {
	rows, err := a.DB.QueryContext(c.Request.Context(), "SELECT kind,code,name FROM shared_image_options ORDER BY kind,code")
	if err != nil {
		fail(c, 503, "读取素材选项失败，请检查数据库迁移")
		return
	}
	defer rows.Close()
	options := []imageOption{}
	for rows.Next() {
		var option imageOption
		if rows.Scan(&option.Kind, &option.Code, &option.Name) != nil {
			fail(c, 503, "读取素材选项失败")
			return
		}
		options = append(options, option)
	}
	if rows.Err() != nil {
		fail(c, 503, "读取素材选项失败")
		return
	}
	c.JSON(200, gin.H{"options": options})
}

func (a *App) createImageOption(c *gin.Context) {
	c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, 2048)
	var option imageOption
	if c.ShouldBindJSON(&option) != nil || (option.Kind != "collection" && option.Kind != "category") {
		fail(c, 400, "请选择素材套装或用途分类")
		return
	}
	option.Name = strings.TrimSpace(option.Name)
	if option.Name == "" || utf8.RuneCountInString(option.Name) > 80 {
		fail(c, 400, "名称须为 1–80 个字符")
		return
	}
	code, err := randomID(16)
	if err != nil {
		fail(c, 500, "生成标识失败")
		return
	}
	option.Code = code
	_, err = a.DB.ExecContext(c.Request.Context(), "INSERT INTO shared_image_options(kind,code,name) VALUES(?,?,?)", option.Kind, code, option.Name)
	if err != nil {
		var dbErr *mysql.MySQLError
		if errors.As(err, &dbErr) && dbErr.Number == 1062 {
			fail(c, 409, "该名称已存在，请直接选择")
		} else {
			fail(c, 503, "保存素材选项失败")
		}
		return
	}
	c.JSON(201, option)
}

func (a *App) uploadSharedImage(c *gin.Context) {
	const maxSize = 8 << 20
	c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, maxSize+(1<<20))
	if c.Request.ParseMultipartForm(1<<20) != nil {
		fail(c, 413, "上传格式无效或文件超过 8 MB")
		return
	}
	defer c.Request.MultipartForm.RemoveAll()
	slug, category := c.Param("slug"), c.PostForm("category")
	name, description := strings.TrimSpace(c.PostForm("name")), strings.TrimSpace(c.PostForm("description"))
	files := c.Request.MultipartForm.File["file"]
	if !collectionSlug.MatchString(slug) || !collectionSlug.MatchString(category) || name == "" || utf8.RuneCountInString(name) > 120 || description == "" || utf8.RuneCountInString(description) > 500 {
		fail(c, 400, "请选择套装、用途分类，填写图片名称（最多120字）和用途描述（最多500字）")
		return
	}
	if len(files) != 1 || files[0].Size <= 0 || files[0].Size > maxSize {
		fail(c, 400, "请选择一张不超过 8 MB 的图片")
		return
	}
	file, err := files[0].Open()
	if err != nil {
		fail(c, 400, "无法读取图片")
		return
	}
	defer file.Close()
	size, format, err := image.DecodeConfig(file)
	mime := map[string]string{"png": "image/png", "jpeg": "image/jpeg", "webp": "image/webp"}[format]
	if err != nil || mime == "" || size.Width <= 0 || size.Height <= 0 || size.Width > 20000000/size.Height {
		fail(c, 400, "请选择 PNG、JPEG 或 WebP 图片，最多两千万像素")
		return
	}
	if _, err = file.Seek(0, io.SeekStart); err == nil {
		_, _, err = image.Decode(file)
	}
	if err != nil {
		fail(c, 400, "图片损坏，无法读取")
		return
	}
	if _, err = file.Seek(0, io.SeekStart); err != nil {
		fail(c, 400, "无法读取图片")
		return
	}
	ctx := c.Request.Context()
	var collectionName, categoryName string
	err = a.DB.QueryRowContext(ctx, `SELECT pack.name,purpose.name FROM shared_image_options pack JOIN shared_image_options purpose ON purpose.kind='category' AND purpose.code=? WHERE pack.kind='collection' AND pack.code=?`, category, slug).Scan(&collectionName, &categoryName)
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			fail(c, 400, "套装或用途分类不存在")
		} else {
			fail(c, 503, "读取素材选项失败")
		}
		return
	}
	id, err := randomID(16)
	if err != nil {
		fail(c, 500, "生成图片标识失败")
		return
	}
	path := "uploads/" + id + "." + format
	key := "collections/" + slug + "/" + path
	raw, err := json.Marshal(gin.H{"id": id, "path": path, "name": name, "description": description, "category": category, "width": size.Width, "height": size.Height, "tags": []string{collectionName, categoryName}})
	if err != nil {
		fail(c, 500, "生成素材信息失败")
		return
	}
	asset, err := a.sharedAsset(string(raw), key, a.Config.Bucket, slug)
	if err != nil {
		fail(c, 503, "生成图片地址失败")
		return
	}
	if _, err = a.Objects.PutObject(ctx, a.Config.Bucket, key, file, files[0].Size, minio.PutObjectOptions{ContentType: mime}); err != nil {
		fail(c, 502, "上传图片失败，请检查存储服务")
		return
	}
	_, err = a.DB.ExecContext(ctx, `INSERT INTO shared_image_assets(collection_slug,asset_id,bucket_name,object_key,name,category,description,width,height,size_bytes,metadata) VALUES(?,?,?,?,?,?,?,?,?,?,?)`, slug, id, a.Config.Bucket, key, name, category, description, size.Width, size.Height, files[0].Size, string(raw))
	if err != nil {
		a.removeAvatar(key)
		fail(c, 503, "保存素材信息失败，请重试")
		return
	}
	c.JSON(201, gin.H{"asset": asset})
}
