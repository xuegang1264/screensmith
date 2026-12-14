package backend

import (
	"bytes"
	"context"
	"database/sql"
	"encoding/base64"
	"encoding/json"
	"errors"
	"image"
	_ "image/jpeg"
	_ "image/png"
	"net/http"
	"regexp"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/go-sql-driver/mysql"
	"github.com/minio/minio-go/v7"
	_ "golang.org/x/image/webp"
)

const chatConversationsDDL = `CREATE TABLE IF NOT EXISTS chat_conversations (
 id CHAR(32) PRIMARY KEY, user_id BIGINT UNSIGNED NOT NULL,
 project_id VARCHAR(100) NOT NULL, page_id VARCHAR(100) NOT NULL, title VARCHAR(200) NOT NULL DEFAULT '',
 created_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
 updated_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
 UNIQUE KEY uq_chat_conversation_page (user_id, project_id, page_id),
 INDEX(user_id, updated_at),
 FOREIGN KEY (user_id) REFERENCES auth_users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`

const chatMessagesDDL = `CREATE TABLE IF NOT EXISTS chat_messages (
 seq BIGINT UNSIGNED NOT NULL AUTO_INCREMENT UNIQUE,
 id CHAR(32) PRIMARY KEY, conversation_id CHAR(32) NOT NULL,
 turn_id VARCHAR(100) NOT NULL DEFAULT '', role VARCHAR(16) NOT NULL,
 content MEDIUMTEXT NOT NULL, model VARCHAR(200) NOT NULL DEFAULT '',
 status VARCHAR(500) NOT NULL DEFAULT '', task_id VARCHAR(100) NOT NULL DEFAULT '',
 task_status VARCHAR(32) NOT NULL DEFAULT '', steps JSON NULL, notices JSON NULL, usage_json JSON NULL,
 duration_ms BIGINT NOT NULL DEFAULT 0,
 created_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
 INDEX(conversation_id, created_at),
 FOREIGN KEY (conversation_id) REFERENCES chat_conversations(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`

const chatMessageImagesDDL = `CREATE TABLE IF NOT EXISTS chat_message_images (
 id CHAR(32) PRIMARY KEY, message_id CHAR(32) NOT NULL, position INT NOT NULL,
 object_key VARCHAR(255) NOT NULL, public_name VARCHAR(64) NOT NULL UNIQUE,
 name VARCHAR(200) NOT NULL, content_type VARCHAR(64) NOT NULL, size_bytes BIGINT NOT NULL,
 created_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
 UNIQUE KEY uq_chat_image_position (message_id, position),
 FOREIGN KEY (message_id) REFERENCES chat_messages(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`

var (
	chatIDPattern        = regexp.MustCompile(`^[a-f0-9]{32}$`)
	chatPageIDPattern    = regexp.MustCompile(`^[A-Za-z0-9_-]{1,100}$`)
	chatImageNamePattern = regexp.MustCompile(`^[a-f0-9]{32}\.(png|jpg|webp)$`)
)

type chatConversation struct {
	ID        string    `json:"id"`
	ProjectID string    `json:"project_id"`
	PageID    string    `json:"page_id"`
	Title     string    `json:"title"`
	CreatedAt time.Time `json:"created_at"`
	UpdatedAt time.Time `json:"updated_at"`
}

type chatImage struct {
	Name        string `json:"name"`
	URL         string `json:"url"`
	ContentType string `json:"-"`
	SizeBytes   int64  `json:"-"`
}

type chatMessage struct {
	ID         string          `json:"id"`
	TurnID     string          `json:"turn_id"`
	Role       string          `json:"role"`
	Content    string          `json:"content"`
	Model      string          `json:"model"`
	Status     string          `json:"status"`
	TaskID     string          `json:"task_id"`
	TaskStatus string          `json:"task_status"`
	Steps      []string        `json:"steps"`
	Notices    []string        `json:"notices"`
	Usage      json.RawMessage `json:"usage"`
	DurationMS int64           `json:"duration_ms"`
	Images     []chatImage     `json:"images"`
	CreatedAt  time.Time       `json:"created_at"`
}

type chatImageInput struct {
	Name    string `json:"name"`
	DataURL string `json:"data_url"`
}

type chatMessageInput struct {
	Role       string           `json:"role"`
	Content    string           `json:"content"`
	Model      string           `json:"model"`
	Status     string           `json:"status"`
	TaskID     string           `json:"task_id"`
	TaskStatus string           `json:"task_status"`
	Steps      []string         `json:"steps"`
	Notices    []string         `json:"notices"`
	Usage      json.RawMessage  `json:"usage"`
	DurationMS int64            `json:"duration_ms"`
	Images     []chatImageInput `json:"images"`
}

type chatTurnInput struct {
	TurnID   string             `json:"turn_id"`
	Messages []chatMessageInput `json:"messages"`
}

type pendingChatImage struct {
	PublicName  string
	ObjectKey   string
	Name        string
	ContentType string
	Size        int64
}

type pendingChatMessage struct {
	ID     string
	Input  chatMessageInput
	Images []pendingChatImage
}

func chatTitle(value string) string {
	value = strings.TrimSpace(value)
	if value == "" {
		return ""
	}
	runes := []rune(value)
	if len(runes) > 200 {
		value = string(runes[:200])
	}
	return value
}

func normalizeChatList(value []string, limit int) []string {
	if len(value) == 0 {
		return []string{}
	}
	if len(value) > limit {
		value = value[:limit]
	}
	out := make([]string, 0, len(value))
	for _, item := range value {
		item = strings.TrimSpace(item)
		if item == "" {
			continue
		}
		if runes := []rune(item); len(runes) > 4000 {
			item = string(runes[:4000])
		}
		out = append(out, item)
	}
	return out
}

func decodeChatStringList(raw []byte) []string {
	if len(raw) == 0 {
		return []string{}
	}
	var values []string
	if json.Unmarshal(raw, &values) != nil {
		return []string{}
	}
	return normalizeChatList(values, 100)
}

func chatJSON(value any) []byte {
	raw, err := json.Marshal(value)
	if err != nil {
		return []byte("null")
	}
	return raw
}

func chatExtension(contentType string) string {
	switch contentType {
	case "image/png":
		return ".png"
	case "image/jpeg":
		return ".jpg"
	case "image/webp":
		return ".webp"
	}
	return ""
}

func decodeChatImage(dataURL string) ([]byte, string, error) {
	header, body, ok := strings.Cut(dataURL, ",")
	if !ok {
		return nil, "", errors.New("invalid data url")
	}
	var contentType string
	switch header {
	case "data:image/png;base64":
		contentType = "image/png"
	case "data:image/jpeg;base64":
		contentType = "image/jpeg"
	case "data:image/webp;base64":
		contentType = "image/webp"
	default:
		return nil, "", errors.New("unsupported image type")
	}
	data, err := base64.StdEncoding.DecodeString(body)
	if err != nil || len(data) == 0 || len(data) > 2<<20 {
		return nil, "", errors.New("invalid image data")
	}
	switch contentType {
	case "image/png":
		if !bytes.HasPrefix(data, []byte("\x89PNG\r\n\x1a\n")) {
			return nil, "", errors.New("invalid png")
		}
	case "image/jpeg":
		if !bytes.HasPrefix(data, []byte("\xff\xd8\xff")) {
			return nil, "", errors.New("invalid jpeg")
		}
	case "image/webp":
		if len(data) < 12 || !bytes.HasPrefix(data, []byte("RIFF")) || string(data[8:12]) != "WEBP" {
			return nil, "", errors.New("invalid webp")
		}
	}
	cfg, _, err := image.DecodeConfig(bytes.NewReader(data))
	if err != nil || cfg.Width <= 0 || cfg.Height <= 0 || int64(cfg.Width)*int64(cfg.Height) > 20000000 {
		return nil, "", errors.New("invalid image dimensions")
	}
	return data, contentType, nil
}

func validChatMessage(message *chatMessageInput) bool {
	message.Role = strings.TrimSpace(message.Role)
	message.Content = strings.TrimSpace(message.Content)
	message.Model = strings.TrimSpace(message.Model)
	message.Status = strings.TrimSpace(message.Status)
	message.TaskID = strings.TrimSpace(message.TaskID)
	message.TaskStatus = strings.TrimSpace(message.TaskStatus)
	if message.Role != "user" && message.Role != "assistant" {
		return false
	}
	if message.Content == "" || len([]rune(message.Content)) > 20000 {
		return false
	}
	if len([]rune(message.Model)) > 200 || len([]rune(message.Status)) > 500 || len([]rune(message.TaskStatus)) > 32 {
		return false
	}
	if message.TaskID != "" && !chatPageIDPattern.MatchString(message.TaskID) {
		return false
	}
	message.Steps = normalizeChatList(message.Steps, 100)
	message.Notices = normalizeChatList(message.Notices, 100)
	if message.DurationMS < 0 {
		message.DurationMS = 0
	} else if message.DurationMS > 86400000 {
		message.DurationMS = 86400000
	}
	if len(message.Images) > 3 {
		return false
	}
	for i := range message.Images {
		message.Images[i].Name = strings.TrimSpace(message.Images[i].Name)
		if message.Images[i].Name == "" || len([]rune(message.Images[i].Name)) > 200 || message.Images[i].DataURL == "" || len(message.Images[i].DataURL) > 2800000 {
			return false
		}
	}
	return true
}

func (a *App) findChatConversation(ctx context.Context, userID uint64, projectID, pageID string) (*chatConversation, error) {
	var conv chatConversation
	err := a.DB.QueryRowContext(ctx, "SELECT id,project_id,page_id,title,created_at,updated_at FROM chat_conversations WHERE user_id=? AND project_id=? AND page_id=?", userID, projectID, pageID).
		Scan(&conv.ID, &conv.ProjectID, &conv.PageID, &conv.Title, &conv.CreatedAt, &conv.UpdatedAt)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	return &conv, nil
}

func (a *App) createChatConversation(ctx context.Context, userID uint64, projectID, pageID, title string) (*chatConversation, error) {
	id, err := randomID(16)
	if err != nil {
		return nil, err
	}
	now := time.Now().UTC()
	_, err = a.DB.ExecContext(ctx, "INSERT INTO chat_conversations(id,user_id,project_id,page_id,title,created_at,updated_at) VALUES (?,?,?,?,?,?,?)", id, userID, projectID, pageID, title, now, now)
	if err != nil {
		var duplicate *mysql.MySQLError
		if errors.As(err, &duplicate) && duplicate.Number == 1062 {
			return a.findChatConversation(ctx, userID, projectID, pageID)
		}
		return nil, err
	}
	return &chatConversation{ID: id, ProjectID: projectID, PageID: pageID, Title: title, CreatedAt: now, UpdatedAt: now}, nil
}

func (a *App) ownChatConversation(c *gin.Context, id string) bool {
	var exists int
	err := a.DB.QueryRowContext(c.Request.Context(), "SELECT 1 FROM chat_conversations WHERE id=? AND user_id=?", id, c.GetUint64("user_id")).Scan(&exists)
	if errors.Is(err, sql.ErrNoRows) {
		fail(c, 404, "对话不存在")
		return false
	}
	if err != nil {
		fail(c, 503, "读取对话失败")
		return false
	}
	return true
}

func (a *App) loadChatMessages(ctx context.Context, conversationID string) ([]chatMessage, error) {
	rows, err := a.DB.QueryContext(ctx, "SELECT id,turn_id,role,content,model,status,task_id,task_status,steps,notices,usage_json,duration_ms,created_at FROM chat_messages WHERE conversation_id=? ORDER BY seq DESC LIMIT 1000", conversationID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	messages := []chatMessage{}
	for rows.Next() {
		var message chatMessage
		var steps, notices, usage []byte
		if err := rows.Scan(&message.ID, &message.TurnID, &message.Role, &message.Content, &message.Model, &message.Status, &message.TaskID, &message.TaskStatus, &steps, &notices, &usage, &message.DurationMS, &message.CreatedAt); err != nil {
			return nil, err
		}
		message.Steps = decodeChatStringList(steps)
		message.Notices = decodeChatStringList(notices)
		message.Usage = json.RawMessage(usage)
		if len(message.Usage) == 0 {
			message.Usage = json.RawMessage("null")
		}
		message.Images = []chatImage{}
		messages = append(messages, message)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	for i, j := 0, len(messages)-1; i < j; i, j = i+1, j-1 {
		messages[i], messages[j] = messages[j], messages[i]
	}
	byID := make(map[string]int, len(messages))
	for index := range messages {
		byID[messages[index].ID] = index
	}
	imageRows, err := a.DB.QueryContext(ctx, "SELECT i.message_id,i.position,i.public_name,i.name,i.content_type,i.size_bytes FROM chat_message_images i JOIN chat_messages m ON m.id=i.message_id WHERE m.conversation_id=? ORDER BY i.message_id,i.position", conversationID)
	if err != nil {
		return nil, err
	}
	defer imageRows.Close()
	for imageRows.Next() {
		var messageID, publicName, name, contentType string
		var position int
		var size int64
		if err := imageRows.Scan(&messageID, &position, &publicName, &name, &contentType, &size); err != nil {
			return nil, err
		}
		if index, ok := byID[messageID]; ok {
			messages[index].Images = append(messages[index].Images, chatImage{Name: name, URL: "/api/chat/images/" + publicName, ContentType: contentType, SizeBytes: size})
		}
	}
	return messages, imageRows.Err()
}

func (a *App) ensureChatConversation(c *gin.Context) {
	var input struct {
		ProjectID string `json:"project_id"`
		PageID    string `json:"page_id"`
		Title     string `json:"title"`
	}
	if c.ShouldBindJSON(&input) != nil || !chatPageIDPattern.MatchString(input.ProjectID) || !chatPageIDPattern.MatchString(input.PageID) {
		fail(c, 422, "页面参数无效")
		return
	}
	input.Title = chatTitle(input.Title)
	userID := c.GetUint64("user_id")
	conv, err := a.findChatConversation(c.Request.Context(), userID, input.ProjectID, input.PageID)
	if err != nil {
		fail(c, 503, "读取对话失败")
		return
	}
	if conv == nil {
		conv, err = a.createChatConversation(c.Request.Context(), userID, input.ProjectID, input.PageID, input.Title)
		if err != nil {
			fail(c, 503, "创建对话失败")
			return
		}
	} else if input.Title != "" && conv.Title != input.Title {
		if _, err := a.DB.ExecContext(c.Request.Context(), "UPDATE chat_conversations SET title=? WHERE id=? AND user_id=?", input.Title, conv.ID, userID); err == nil {
			conv.Title = input.Title
		}
	}
	messages, err := a.loadChatMessages(c.Request.Context(), conv.ID)
	if err != nil {
		fail(c, 503, "读取对话失败")
		return
	}
	c.JSON(200, gin.H{"conversation": conv, "messages": messages})
}

func (a *App) listChatMessages(c *gin.Context) {
	id := c.Param("id")
	if !chatIDPattern.MatchString(id) {
		fail(c, 404, "对话不存在")
		return
	}
	if !a.ownChatConversation(c, id) {
		return
	}
	messages, err := a.loadChatMessages(c.Request.Context(), id)
	if err != nil {
		fail(c, 503, "读取对话失败")
		return
	}
	c.JSON(200, gin.H{"messages": messages})
}

func (a *App) appendChatMessages(c *gin.Context) {
	c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, 16<<20)
	id := c.Param("id")
	if !chatIDPattern.MatchString(id) {
		fail(c, 404, "对话不存在")
		return
	}
	if !a.ownChatConversation(c, id) {
		return
	}
	var input chatTurnInput
	if c.ShouldBindJSON(&input) != nil {
		fail(c, 422, "对话内容格式无效")
		return
	}
	input.TurnID = strings.TrimSpace(input.TurnID)
	if len(input.TurnID) > 100 || (input.TurnID != "" && !chatPageIDPattern.MatchString(input.TurnID)) {
		fail(c, 422, "轮次标识无效")
		return
	}
	if len(input.Messages) < 1 || len(input.Messages) > 4 {
		fail(c, 422, "每轮需提交 1 到 4 条消息")
		return
	}
	for index := range input.Messages {
		if !validChatMessage(&input.Messages[index]) {
			fail(c, 422, "对话内容格式无效")
			return
		}
	}
	ctx := c.Request.Context()
	pending := make([]pendingChatMessage, 0, len(input.Messages))
	var uploaded []string
	cleanup := func() {
		if a.Objects == nil {
			return
		}
		for _, key := range uploaded {
			removeCtx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
			_ = a.Objects.RemoveObject(removeCtx, a.Config.Bucket, key, minio.RemoveObjectOptions{})
			cancel()
		}
	}
	for _, message := range input.Messages {
		messageID, err := randomID(16)
		if err != nil {
			cleanup()
			fail(c, 500, "保存对话失败")
			return
		}
		entry := pendingChatMessage{ID: messageID, Input: message}
		for _, image := range message.Images {
			data, contentType, err := decodeChatImage(image.DataURL)
			if err != nil {
				cleanup()
				fail(c, 422, "图片格式无效或超过 2MB")
				return
			}
			if a.Objects == nil {
				cleanup()
				fail(c, 503, "对象存储未配置")
				return
			}
			random, err := randomID(16)
			if err != nil {
				cleanup()
				fail(c, 500, "保存对话失败")
				return
			}
			publicName := random + chatExtension(contentType)
			key := "chat-images/" + id + "/" + messageID + "/" + publicName
			if _, err := a.Objects.PutObject(ctx, a.Config.Bucket, key, bytes.NewReader(data), int64(len(data)), minio.PutObjectOptions{ContentType: contentType}); err != nil {
				cleanup()
				fail(c, 502, "图片上传失败，请检查 MinIO")
				return
			}
			uploaded = append(uploaded, key)
			entry.Images = append(entry.Images, pendingChatImage{PublicName: publicName, ObjectKey: key, Name: image.Name, ContentType: contentType, Size: int64(len(data))})
		}
		pending = append(pending, entry)
	}
	now := time.Now().UTC()
	tx, err := a.DB.BeginTx(ctx, nil)
	if err != nil {
		cleanup()
		fail(c, 503, "保存对话失败")
		return
	}
	defer tx.Rollback()
	for _, message := range pending {
		if _, err := tx.ExecContext(ctx, "INSERT INTO chat_messages(id,conversation_id,turn_id,role,content,model,status,task_id,task_status,steps,notices,usage_json,duration_ms,created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
			message.ID, id, input.TurnID, message.Input.Role, message.Input.Content, message.Input.Model, message.Input.Status, message.Input.TaskID, message.Input.TaskStatus,
			chatJSON(message.Input.Steps), chatJSON(message.Input.Notices), chatJSON(message.Input.Usage), message.Input.DurationMS, now); err != nil {
			cleanup()
			fail(c, 503, "保存对话失败")
			return
		}
		for position, image := range message.Images {
			imageID, err := randomID(16)
			if err != nil {
				cleanup()
				fail(c, 500, "保存对话失败")
				return
			}
			if _, err := tx.ExecContext(ctx, "INSERT INTO chat_message_images(id,message_id,position,object_key,public_name,name,content_type,size_bytes,created_at) VALUES (?,?,?,?,?,?,?,?,?)",
				imageID, message.ID, position, image.ObjectKey, image.PublicName, image.Name, image.ContentType, image.Size, now); err != nil {
				cleanup()
				fail(c, 503, "保存对话失败")
				return
			}
		}
	}
	if _, err := tx.ExecContext(ctx, "UPDATE chat_conversations SET updated_at=? WHERE id=?", now, id); err != nil {
		cleanup()
		fail(c, 503, "保存对话失败")
		return
	}
	if err := tx.Commit(); err != nil {
		// 提交结果未知时保留对象，避免数据库已提交却删除了消息引用的图片。
		fail(c, 503, "保存对话失败")
		return
	}
	messages := make([]chatMessage, 0, len(pending))
	for _, message := range pending {
		images := make([]chatImage, 0, len(message.Images))
		for _, image := range message.Images {
			images = append(images, chatImage{Name: image.Name, URL: "/api/chat/images/" + image.PublicName})
		}
		messages = append(messages, chatMessage{ID: message.ID, TurnID: input.TurnID, Role: message.Input.Role, Content: message.Input.Content,
			Model: message.Input.Model, Status: message.Input.Status, TaskID: message.Input.TaskID, TaskStatus: message.Input.TaskStatus, DurationMS: message.Input.DurationMS,
			Steps: message.Input.Steps, Notices: message.Input.Notices, Usage: message.Input.Usage, Images: images, CreatedAt: now})
	}
	c.JSON(200, gin.H{"messages": messages})
}

func (a *App) chatObjectKeys(ctx context.Context, conversationID string) ([]string, error) {
	rows, err := a.DB.QueryContext(ctx, "SELECT i.object_key FROM chat_message_images i JOIN chat_messages m ON m.id=i.message_id WHERE m.conversation_id=?", conversationID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var keys []string
	for rows.Next() {
		var key string
		if err := rows.Scan(&key); err != nil {
			return nil, err
		}
		keys = append(keys, key)
	}
	return keys, rows.Err()
}

func (a *App) removeChatObjects(keys []string) {
	if a.Objects == nil {
		return
	}
	for _, key := range keys {
		ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		_ = a.Objects.RemoveObject(ctx, a.Config.Bucket, key, minio.RemoveObjectOptions{})
		cancel()
	}
}

func (a *App) clearChatConversation(c *gin.Context) {
	id := c.Param("id")
	if !chatIDPattern.MatchString(id) {
		fail(c, 404, "对话不存在")
		return
	}
	var input struct {
		NextID string `json:"next_id"`
	}
	if c.Request.ContentLength != 0 && c.ShouldBindJSON(&input) != nil {
		fail(c, 422, "清空参数无效")
		return
	}
	input.NextID = strings.TrimSpace(input.NextID)
	if input.NextID != "" && !chatIDPattern.MatchString(input.NextID) {
		fail(c, 422, "新对话标识无效")
		return
	}
	if input.NextID == id {
		fail(c, 422, "新对话标识不能与当前对话相同")
		return
	}
	var conv chatConversation
	err := a.DB.QueryRowContext(c.Request.Context(), "SELECT id,project_id,page_id,title,created_at,updated_at FROM chat_conversations WHERE id=? AND user_id=?", id, c.GetUint64("user_id")).
		Scan(&conv.ID, &conv.ProjectID, &conv.PageID, &conv.Title, &conv.CreatedAt, &conv.UpdatedAt)
	if errors.Is(err, sql.ErrNoRows) {
		fail(c, 404, "对话不存在")
		return
	}
	if err != nil {
		fail(c, 503, "读取对话失败")
		return
	}
	keys, err := a.chatObjectKeys(c.Request.Context(), id)
	if err != nil {
		fail(c, 503, "清空对话失败")
		return
	}
	newID := input.NextID
	if newID == "" {
		var err error
		newID, err = randomID(16)
		if err != nil {
			fail(c, 500, "创建对话失败")
			return
		}
	}
	now := time.Now().UTC()
	tx, err := a.DB.BeginTx(c.Request.Context(), nil)
	if err != nil {
		fail(c, 503, "清空对话失败")
		return
	}
	defer tx.Rollback()
	if _, err := tx.ExecContext(c.Request.Context(), "DELETE FROM chat_conversations WHERE id=? AND user_id=?", id, c.GetUint64("user_id")); err != nil {
		fail(c, 503, "清空对话失败")
		return
	}
	if _, err := tx.ExecContext(c.Request.Context(), "INSERT INTO chat_conversations(id,user_id,project_id,page_id,title,created_at,updated_at) VALUES (?,?,?,?,?,?,?)",
		newID, c.GetUint64("user_id"), conv.ProjectID, conv.PageID, conv.Title, now, now); err != nil {
		fail(c, 503, "清空对话失败")
		return
	}
	if err := tx.Commit(); err != nil {
		fail(c, 503, "清空对话失败")
		return
	}
	a.removeChatObjects(keys)
	c.JSON(200, gin.H{"conversation": chatConversation{ID: newID, ProjectID: conv.ProjectID, PageID: conv.PageID, Title: conv.Title, CreatedAt: now, UpdatedAt: now}, "messages": []chatMessage{}})
}

func (a *App) deleteChatConversationByPage(c *gin.Context) {
	projectID := c.Query("project_id")
	pageID := c.Query("page_id")
	if !chatPageIDPattern.MatchString(projectID) || !chatPageIDPattern.MatchString(pageID) {
		fail(c, 422, "页面参数无效")
		return
	}
	conv, err := a.findChatConversation(c.Request.Context(), c.GetUint64("user_id"), projectID, pageID)
	if err != nil {
		fail(c, 503, "删除对话失败")
		return
	}
	if conv == nil {
		c.JSON(200, gin.H{"conversation_id": ""})
		return
	}
	keys, err := a.chatObjectKeys(c.Request.Context(), conv.ID)
	if err != nil {
		fail(c, 503, "删除对话失败")
		return
	}
	if _, err := a.DB.ExecContext(c.Request.Context(), "DELETE FROM chat_conversations WHERE id=? AND user_id=?", conv.ID, c.GetUint64("user_id")); err != nil {
		fail(c, 503, "删除对话失败")
		return
	}
	a.removeChatObjects(keys)
	c.JSON(200, gin.H{"conversation_id": conv.ID})
}

func (a *App) serveChatImage(c *gin.Context) {
	name := c.Param("name")
	if !chatImageNamePattern.MatchString(name) {
		fail(c, 404, "图片不存在")
		return
	}
	var key, contentType string
	err := a.DB.QueryRowContext(c.Request.Context(), "SELECT object_key,content_type FROM chat_message_images WHERE public_name=?", name).Scan(&key, &contentType)
	if errors.Is(err, sql.ErrNoRows) {
		fail(c, 404, "图片不存在")
		return
	}
	if err != nil {
		fail(c, 503, "读取图片失败")
		return
	}
	object, err := a.Objects.GetObject(c.Request.Context(), a.Config.Bucket, key, minio.GetObjectOptions{})
	if err != nil {
		fail(c, 502, "读取图片失败")
		return
	}
	defer object.Close()
	info, err := object.Stat()
	if err != nil {
		fail(c, 502, "读取图片失败")
		return
	}
	if contentType == "" {
		contentType = "application/octet-stream"
	}
	c.Header("Cache-Control", "private, max-age=300")
	c.Header("X-Content-Type-Options", "nosniff")
	c.Header("Content-Security-Policy", "default-src 'none'; style-src 'unsafe-inline'; sandbox")
	c.DataFromReader(200, info.Size, contentType, object, nil)
}
