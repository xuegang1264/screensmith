package backend

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"errors"
	"image"
	_ "image/gif"
	_ "image/jpeg"
	_ "image/png"
	"io"
	"net/http"
	"net/url"
	"path/filepath"
	"regexp"
	"strings"
	"sync"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/minio/minio-go/v7"
	"golang.org/x/crypto/bcrypt"
	_ "golang.org/x/image/webp"
)

var usernamePattern = regexp.MustCompile(`^[A-Za-z0-9_-]{3,64}$`)

func validUsername(s string) bool { return usernamePattern.MatchString(s) }

var dummyHash, _ = bcrypt.GenerateFromPassword([]byte("not-a-real-account-password"), bcrypt.DefaultCost)

func randomID(n int) (string, error) {
	b := make([]byte, n)
	if _, err := rand.Read(b); err != nil {
		return "", err
	}
	return hex.EncodeToString(b), nil
}
func tokenHash(s string) string { h := sha256.Sum256([]byte(s)); return hex.EncodeToString(h[:]) }
func fail(c *gin.Context, status int, message string) {
	c.AbortWithStatusJSON(status, gin.H{"error": message})
}

func (a *App) Router() *gin.Engine {
	r := gin.New()
	r.Use(gin.Recovery())
	_ = r.SetTrustedProxies(nil)
	allowed := map[string]bool{}
	for _, o := range a.Config.Origins {
		allowed[o] = true
	}
	r.Use(func(c *gin.Context) {
		origin := c.GetHeader("Origin")
		if origin != "" {
			c.Header("Vary", "Origin")
			if !allowed[origin] {
				fail(c, 403, "不允许的请求来源")
				return
			}
			c.Header("Access-Control-Allow-Origin", origin)
			c.Header("Access-Control-Allow-Headers", "Content-Type, Authorization")
			c.Header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
		}
		c.Header("X-Content-Type-Options", "nosniff")
		c.Header("Cache-Control", "no-store")
		if c.Request.Method == http.MethodOptions {
			c.Status(204)
			c.Abort()
			return
		}
		ctx, cancel := context.WithTimeout(c.Request.Context(), 2*time.Minute)
		defer cancel()
		c.Request = c.Request.WithContext(ctx)
		c.Next()
	})
	r.GET("/healthz", func(c *gin.Context) { c.JSON(200, gin.H{"status": "ok"}) })
	r.GET("/readyz", func(c *gin.Context) {
		ctx, cancel := context.WithTimeout(c.Request.Context(), 5*time.Second)
		defer cancel()
		if a.Check(ctx) != nil {
			fail(c, 503, "MySQL 或 MinIO 不可用")
			return
		}
		c.JSON(200, gin.H{"status": "ready"})
	})
	r.GET("/api/auth/avatars/:name", a.serveAvatar)
	r.GET("/api/template-thumbnails/:name", a.templateThumbnail)
	r.GET("/api/resources/*path", a.publicResource)
	r.GET("/api/chat/images/:name", a.serveChatImage)
	r.GET("/api/collections/catalog", a.imageCatalog)
	r.GET("/api/collections/:slug/images", a.listCollectionImages)
	r.GET("/api/collections/search", a.searchImageAssets)
	r.GET("/api/collections/:slug/images/:id", a.searchImageAssets)
	// 兼容已有画布和原始 manifest 中保存的 /assets/... 地址。
	r.GET("/assets/*path", func(c *gin.Context) { a.streamPublicResource(c, "assets/"+strings.TrimPrefix(c.Param("path"), "/")) })
	r.POST("/api/auth/login", loginLimit(), a.login)
	r.POST("/api/auth/register", loginLimit(), a.register)
	auth := r.Group("/api", a.authenticate)
	auth.POST("/collections/catalog", a.createImageOption)
	auth.POST("/collections/:slug/images", a.uploadSharedImage)
	auth.GET("/templates", a.listTemplates)
	auth.POST("/templates", a.createTemplate)
	auth.GET("/templates/:id", a.getTemplate)
	auth.POST("/auth/avatar", a.uploadAvatar)
	auth.POST("/auth/password", loginLimit(), a.changePassword)
	auth.GET("/auth/me", func(c *gin.Context) {
		c.JSON(200, gin.H{"id": c.GetUint64("user_id"), "username": c.GetString("username"), "avatar_url": c.GetString("avatar_url")})
	})
	auth.POST("/auth/logout", func(c *gin.Context) {
		if _, err := a.DB.ExecContext(c.Request.Context(), "DELETE FROM auth_sessions WHERE token_hash=?", c.GetString("token_hash")); err != nil {
			fail(c, 503, "退出失败，请重试")
			return
		}
		c.Status(204)
	})
	auth.POST("/assets", a.upload)
	auth.GET("/assets", a.listAssets)
	auth.GET("/assets/:id/url", a.assetURL)
	auth.POST("/chat/conversations/ensure", a.ensureChatConversation)
	auth.GET("/chat/conversations/:id/messages", a.listChatMessages)
	auth.POST("/chat/conversations/:id/messages", a.appendChatMessages)
	auth.POST("/chat/conversations/:id/clear", a.clearChatConversation)
	auth.DELETE("/chat/page-conversations", a.deleteChatConversationByPage)
	return r
}
func (a *App) login(c *gin.Context) {
	c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, 4096)
	var input struct {
		Username string `json:"username"`
		Password string `json:"password"`
	}
	if c.ShouldBindJSON(&input) != nil || !validUsername(input.Username) || len(input.Password) < 1 || len(input.Password) > 72 {
		fail(c, 400, "账号或密码格式无效")
		return
	}
	var id uint64
	var hash string
	err := a.DB.QueryRowContext(c.Request.Context(), "SELECT id,password_hash FROM auth_users WHERE username=?", input.Username).Scan(&id, &hash)
	if errors.Is(err, sql.ErrNoRows) {
		_ = bcrypt.CompareHashAndPassword(dummyHash, []byte(input.Password))
		fail(c, 401, "账号或密码错误")
		return
	}
	if err != nil {
		fail(c, 503, "登录服务暂不可用")
		return
	}
	if bcrypt.CompareHashAndPassword([]byte(hash), []byte(input.Password)) != nil {
		fail(c, 401, "账号或密码错误")
		return
	}
	token, err := randomID(32)
	if err != nil {
		fail(c, 500, "创建会话失败")
		return
	}
	expires := time.Now().UTC().Add(a.Config.SessionTTL)
	// 与修改密码锁定同一用户行，避免旧密码校验后并发创建出新会话。
	tx, err := a.DB.BeginTx(c.Request.Context(), nil)
	if err != nil {
		fail(c, 503, "创建会话失败")
		return
	}
	defer tx.Rollback()
	var currentHash, avatarURL string
	if err := tx.QueryRowContext(c.Request.Context(), "SELECT password_hash,avatar_url FROM auth_users WHERE id=? FOR UPDATE", id).Scan(&currentHash, &avatarURL); err != nil {
		fail(c, 503, "创建会话失败")
		return
	}
	if currentHash != hash {
		fail(c, 401, "密码已变更，请重新登录")
		return
	}
	if _, err := tx.ExecContext(c.Request.Context(), "INSERT INTO auth_sessions(token_hash,user_id,expires_at) VALUES (?,?,?)", tokenHash(token), id, expires); err != nil {
		fail(c, 503, "创建会话失败")
		return
	}
	if err := tx.Commit(); err != nil {
		fail(c, 503, "创建会话失败")
		return
	}
	c.JSON(200, gin.H{"access_token": token, "token_type": "Bearer", "expires_at": expires, "user": gin.H{"id": id, "username": input.Username, "avatar_url": avatarURL}})
}
func (a *App) authenticate(c *gin.Context) {
	parts := strings.Fields(c.GetHeader("Authorization"))
	if len(parts) != 2 || !strings.EqualFold(parts[0], "Bearer") || len(parts[1]) != 64 {
		fail(c, 401, "请先登录")
		return
	}
	if _, err := hex.DecodeString(parts[1]); err != nil {
		fail(c, 401, "登录凭证无效")
		return
	}
	hash := tokenHash(parts[1])
	var id uint64
	var name, avatar string
	err := a.DB.QueryRowContext(c.Request.Context(), "SELECT u.id,u.username,u.avatar_url FROM auth_sessions s JOIN auth_users u ON u.id=s.user_id WHERE s.token_hash=? AND s.expires_at>UTC_TIMESTAMP(6)", hash).Scan(&id, &name, &avatar)
	if errors.Is(err, sql.ErrNoRows) {
		fail(c, 401, "登录已过期，请重新登录")
		return
	}
	if err != nil {
		fail(c, 503, "鉴权服务暂不可用")
		return
	}
	c.Set("user_id", id)
	c.Set("username", name)
	c.Set("avatar_url", avatar)
	c.Set("token_hash", hash)
	c.Next()
}

// 单实例按真实连接 IP 限制登录频率，不信任客户端伪造的转发头。
func loginLimit() gin.HandlerFunc {
	type entry struct {
		count int
		until time.Time
	}
	var mu sync.Mutex
	entries := map[string]entry{}
	return func(c *gin.Context) {
		mu.Lock()
		now := time.Now()
		for k, v := range entries {
			if now.After(v.until) {
				delete(entries, k)
			}
		}
		key := c.ClientIP()
		v := entries[key]
		if v.count == 0 {
			v.until = now.Add(time.Minute)
		}
		if v.count >= 10 || len(entries) >= 10000 {
			mu.Unlock()
			c.Header("Retry-After", "60")
			fail(c, 429, "登录请求过于频繁，请稍后重试")
			return
		}
		v.count++
		entries[key] = v
		mu.Unlock()
		c.Next()
	}
}
func (a *App) upload(c *gin.Context) {
	c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, a.Config.MaxUpload+(1<<20))
	if err := c.Request.ParseMultipartForm(1 << 20); err != nil {
		fail(c, 413, "文件过大或上传格式无效")
		return
	}
	defer c.Request.MultipartForm.RemoveAll()
	files := c.Request.MultipartForm.File["file"]
	if len(files) != 1 {
		fail(c, 400, "请提供一个 file 图片文件")
		return
	}
	header := files[0]
	if header.Size <= 0 || header.Size > a.Config.MaxUpload {
		fail(c, 413, "图片超过大小限制")
		return
	}
	description := c.PostForm("description")
	if len(description) > 4000 {
		fail(c, 400, "图片描述最长 4000 字节")
		return
	}
	name := filepath.Base(header.Filename)
	if len(name) > 255 || strings.ContainsAny(name, "\r\n\x00") {
		fail(c, 400, "文件名无效")
		return
	}
	file, err := header.Open()
	if err != nil {
		fail(c, 400, "无法读取图片")
		return
	}
	defer file.Close()
	cfg, format, err := image.DecodeConfig(file)
	extensions := map[string]string{"png": ".png", "jpeg": ".jpg", "gif": ".gif", "webp": ".webp"}
	ext, ok := extensions[format]
	if err != nil || !ok || cfg.Width <= 0 || cfg.Height <= 0 || int64(cfg.Width)*int64(cfg.Height) > 100000000 {
		fail(c, 400, "仅支持有效的 PNG/JPEG/GIF/WebP 图片，最多一亿像素")
		return
	}
	if _, err = file.Seek(0, io.SeekStart); err != nil {
		fail(c, 400, "无法读取图片")
		return
	}
	id, err := randomID(16)
	if err != nil {
		fail(c, 500, "生成资源标识失败")
		return
	}
	key := "users/" + uintString(c.GetUint64("user_id")) + "/" + id + ext
	mime := map[string]string{"png": "image/png", "jpeg": "image/jpeg", "gif": "image/gif", "webp": "image/webp"}[format]
	if _, err = a.Objects.PutObject(c.Request.Context(), a.Config.Bucket, key, file, header.Size, minio.PutObjectOptions{ContentType: mime}); err != nil {
		fail(c, 502, "图片存储失败")
		return
	}
	if _, err = a.DB.ExecContext(c.Request.Context(), "INSERT INTO image_assets(id,user_id,object_key,name,description,content_type,size_bytes) VALUES (?,?,?,?,?,?,?)", id, c.GetUint64("user_id"), key, name, description, mime, header.Size); err != nil {
		cleanup, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancel()
		_ = a.Objects.RemoveObject(cleanup, a.Config.Bucket, key, minio.RemoveObjectOptions{})
		fail(c, 503, "保存图片信息失败")
		return
	}
	c.JSON(201, gin.H{"id": id, "name": name, "description": description, "content_type": mime, "size_bytes": header.Size, "url_endpoint": "/api/assets/" + id + "/url"})
}
func (a *App) listAssets(c *gin.Context) {
	rows, err := a.DB.QueryContext(c.Request.Context(), "SELECT id,name,description,content_type,size_bytes,created_at FROM image_assets WHERE user_id=? ORDER BY created_at DESC LIMIT 100", c.GetUint64("user_id"))
	if err != nil {
		fail(c, 503, "获取素材失败")
		return
	}
	defer rows.Close()
	assets := make([]gin.H, 0)
	for rows.Next() {
		var id, name, description, mime string
		var size int64
		var created time.Time
		if rows.Scan(&id, &name, &description, &mime, &size, &created) != nil {
			fail(c, 503, "读取素材失败")
			return
		}
		assets = append(assets, gin.H{"id": id, "name": name, "description": description, "content_type": mime, "size_bytes": size, "created_at": created})
	}
	if rows.Err() != nil {
		fail(c, 503, "读取素材失败")
		return
	}
	c.JSON(200, gin.H{"items": assets, "limit": 100})
}
func (a *App) assetURL(c *gin.Context) {
	var key string
	err := a.DB.QueryRowContext(c.Request.Context(), "SELECT object_key FROM image_assets WHERE id=? AND user_id=?", c.Param("id"), c.GetUint64("user_id")).Scan(&key)
	if errors.Is(err, sql.ErrNoRows) {
		fail(c, 404, "素材不存在")
		return
	}
	if err != nil {
		fail(c, 503, "查询素材失败")
		return
	}
	ttl := 15 * time.Minute
	u, err := a.PublicObjects.PresignedGetObject(c.Request.Context(), a.Config.Bucket, key, ttl, url.Values{})
	if err != nil {
		fail(c, 502, "生成图片地址失败")
		return
	}
	c.JSON(200, gin.H{"url": u.String(), "expires_at": time.Now().UTC().Add(ttl)})
}
