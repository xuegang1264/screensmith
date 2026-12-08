package backend

import (
	"bytes"
	"context"
	"database/sql"
	"errors"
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

const avatarPrefix = "/api/auth/avatars/"

var avatarName = regexp.MustCompile(`^[a-f0-9]{32}\.png$`)

func (a *App) removeAvatar(key string) {
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	_ = a.Objects.RemoveObject(ctx, a.Config.Bucket, key, minio.RemoveObjectOptions{})
}

func (a *App) uploadAvatar(c *gin.Context) {
	const maxSize int64 = 5 << 20
	c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, maxSize+(1<<20))
	if c.Request.ParseMultipartForm(1<<20) != nil {
		fail(c, 413, "头像最大 5MB，请选择图片文件")
		return
	}
	defer c.Request.MultipartForm.RemoveAll()
	files := c.Request.MultipartForm.File["file"]
	if len(files) != 1 || files[0].Size <= 0 || files[0].Size > maxSize {
		fail(c, 400, "请选择一张不超过 5MB 的头像")
		return
	}
	file, err := files[0].Open()
	if err != nil {
		fail(c, 400, "无法读取头像")
		return
	}
	defer file.Close()
	cfg, format, err := image.DecodeConfig(file)
	if err != nil || cfg.Width <= 0 || cfg.Height <= 0 || int64(cfg.Width)*int64(cfg.Height) > 20000000 || (format != "png" && format != "jpeg" && format != "gif" && format != "webp") {
		fail(c, 400, "头像须为 PNG/JPEG/GIF/WebP，最多两千万像素")
		return
	}
	if _, err = file.Seek(0, io.SeekStart); err != nil {
		fail(c, 400, "无法读取头像")
		return
	}
	src, _, err := image.Decode(file)
	if err != nil {
		fail(c, 400, "头像图片损坏")
		return
	}
	bounds := src.Bounds()
	side := min(bounds.Dx(), bounds.Dy())
	x := bounds.Min.X + (bounds.Dx()-side)/2
	y := bounds.Min.Y + (bounds.Dy()-side)/2
	dst := image.NewRGBA(image.Rect(0, 0, 256, 256))
	draw.ApproxBiLinear.Scale(dst, dst.Bounds(), src, image.Rect(x, y, x+side, y+side), draw.Src, nil)
	var body bytes.Buffer
	if png.Encode(&body, dst) != nil {
		fail(c, 500, "头像处理失败")
		return
	}
	id, err := randomID(16)
	if err != nil {
		fail(c, 500, "生成头像地址失败")
		return
	}
	name := id + ".png"
	key := "avatars/" + name
	address := avatarPrefix + name
	if _, err = a.Objects.PutObject(c.Request.Context(), a.Config.Bucket, key, bytes.NewReader(body.Bytes()), int64(body.Len()), minio.PutObjectOptions{ContentType: "image/png"}); err != nil {
		fail(c, 502, "头像上传失败，请检查 MinIO")
		return
	}
	tx, err := a.DB.BeginTx(c.Request.Context(), nil)
	if err != nil {
		a.removeAvatar(key)
		fail(c, 503, "保存头像失败")
		return
	}
	defer tx.Rollback()
	var old string
	if err = tx.QueryRowContext(c.Request.Context(), "SELECT avatar_url FROM auth_users WHERE id=? FOR UPDATE", c.GetUint64("user_id")).Scan(&old); err != nil {
		a.removeAvatar(key)
		fail(c, 503, "读取用户头像失败")
		return
	}
	if _, err = tx.ExecContext(c.Request.Context(), "UPDATE auth_users SET avatar_url=? WHERE id=?", address, c.GetUint64("user_id")); err != nil {
		a.removeAvatar(key)
		fail(c, 503, "保存头像失败")
		return
	}
	if err = tx.Commit(); err != nil {
		// 提交结果未知时保留对象，避免数据库已提交却删除了新头像。
		fail(c, 503, "头像保存结果待确认，请刷新后检查")
		return
	}
	if strings.HasPrefix(old, avatarPrefix) && avatarName.MatchString(strings.TrimPrefix(old, avatarPrefix)) {
		a.removeAvatar("avatars/" + strings.TrimPrefix(old, avatarPrefix))
	}
	c.JSON(200, gin.H{"avatar_url": address})
}

// 稳定的头像地址，仅公开用户当前引用的随机头像，不公开 MinIO 桶。
func (a *App) serveAvatar(c *gin.Context) {
	name := c.Param("name")
	if !avatarName.MatchString(name) {
		fail(c, 404, "头像不存在")
		return
	}
	var id uint64
	err := a.DB.QueryRowContext(c.Request.Context(), "SELECT id FROM auth_users WHERE avatar_url=? LIMIT 1", avatarPrefix+name).Scan(&id)
	if errors.Is(err, sql.ErrNoRows) {
		fail(c, 404, "头像不存在")
		return
	}
	if err != nil {
		fail(c, 503, "头像服务暂不可用")
		return
	}
	object, err := a.Objects.GetObject(c.Request.Context(), a.Config.Bucket, "avatars/"+name, minio.GetObjectOptions{})
	if err != nil {
		fail(c, 502, "头像读取失败")
		return
	}
	defer object.Close()
	stat, err := object.Stat()
	if err != nil {
		if minio.ToErrorResponse(err).Code == "NoSuchKey" {
			fail(c, 404, "头像不存在")
		} else {
			fail(c, 502, "头像读取失败")
		}
		return
	}
	c.Header("Cache-Control", "public, max-age=300")
	c.DataFromReader(200, stat.Size, "image/png", object, nil)
}
