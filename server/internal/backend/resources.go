package backend

import (
	"net/http"
	"path"
	"strings"

	"canvas-server/internal/publicassets"
	"github.com/gin-gonic/gin"
	"github.com/minio/minio-go/v7"
)

// 只公开 collections/，旧前端路径通过业务映射兼容。
func (a *App) publicResource(c *gin.Context) {
	resource := strings.TrimPrefix(c.Param("path"), "/")
	a.streamPublicResource(c, resource)
}

func (a *App) streamPublicResource(c *gin.Context, resource string) {
	key := publicassets.ResourceKey(resource)
	if key == "" {
		fail(c, 400, "资源路径无效")
		return
	}
	object, err := a.Objects.GetObject(c.Request.Context(), a.Config.Bucket, key, minio.GetObjectOptions{})
	if err != nil {
		fail(c, 502, "读取资源失败")
		return
	}
	defer object.Close()
	info, err := object.Stat()
	if err != nil {
		code := minio.ToErrorResponse(err).Code
		if code == "NoSuchKey" || code == "NoSuchObject" || code == "NotFound" {
			fail(c, 404, "资源不存在，请先上传业务素材")
		} else {
			fail(c, 502, "资源服务暂不可用")
		}
		return
	}
	c.Header("Cache-Control", "public, max-age=300")
	c.Header("Content-Security-Policy", "default-src 'none'; style-src 'unsafe-inline'; sandbox")
	c.Header("Last-Modified", info.LastModified.UTC().Format(http.TimeFormat))
	c.Header("ETag", `"`+info.ETag+`"`)
	contentType := info.ContentType
	if contentType == "" {
		contentType = "application/octet-stream"
	}
	// public 可含任意文件；HTML/JS 等不作为本站可执行文档返回。
	switch strings.ToLower(path.Ext(resource)) {
	case ".png", ".jpg", ".jpeg", ".gif", ".webp", ".svg", ".ico", ".avif", ".json", ".txt", ".md":
	default:
		c.Header("Content-Disposition", "attachment")
		contentType = "application/octet-stream"
	}
	if c.GetHeader("If-None-Match") == `"`+info.ETag+`"` {
		c.Status(http.StatusNotModified)
		return
	}
	c.DataFromReader(200, info.Size, contentType, object, nil)
}
