package backend

import (
	"bytes"
	"database/sql"
	"encoding/base64"
	"encoding/json"
	"image"
	"image/png"
	"regexp"
	"strings"
	"testing"
	"time"

	"github.com/DATA-DOG/go-sqlmock"
)

func TestChatEnsureCreatesConversationForPage(t *testing.T) {
	a, m := testApp(t)
	token := strings.Repeat("a", 64)
	expectAuth(m, token)
	m.ExpectQuery(regexp.QuoteMeta("SELECT id,project_id,page_id,title,created_at,updated_at FROM chat_conversations WHERE user_id=? AND project_id=? AND page_id=?")).
		WithArgs(uint64(7), "project-1", "page-1").WillReturnError(sql.ErrNoRows)
	m.ExpectExec("INSERT INTO chat_conversations").
		WithArgs(sqlmock.AnyArg(), uint64(7), "project-1", "page-1", "页面 1", sqlmock.AnyArg(), sqlmock.AnyArg()).
		WillReturnResult(sqlmock.NewResult(1, 1))
	m.ExpectQuery(regexp.QuoteMeta("SELECT id,turn_id,role,content,model,status,task_id,task_status,steps,notices,usage_json,duration_ms,created_at FROM chat_messages WHERE conversation_id=? ORDER BY seq DESC LIMIT 1000")).
		WithArgs(sqlmock.AnyArg()).
		WillReturnRows(sqlmock.NewRows([]string{"id", "turn_id", "role", "content", "model", "status", "task_id", "task_status", "steps", "notices", "usage", "created_at"}))
	m.ExpectQuery(regexp.QuoteMeta("SELECT i.message_id,i.position,i.public_name,i.name,i.content_type,i.size_bytes FROM chat_message_images i JOIN chat_messages m ON m.id=i.message_id WHERE m.conversation_id=? ORDER BY i.message_id,i.position")).
		WithArgs(sqlmock.AnyArg()).
		WillReturnRows(sqlmock.NewRows([]string{"message_id", "position", "public_name", "name", "content_type", "size_bytes"}))
	w := request(a, "POST", "/api/chat/conversations/ensure", `{"project_id":"project-1","page_id":"page-1","title":"页面 1"}`, token)
	if w.Code != 200 || !strings.Contains(w.Body.String(), `"project_id":"project-1"`) || !strings.Contains(w.Body.String(), `"page_id":"page-1"`) {
		t.Fatalf("status=%d body=%s", w.Code, w.Body.String())
	}
	var result struct {
		Conversation struct {
			ID string `json:"id"`
		} `json:"conversation"`
	}
	if json.Unmarshal(w.Body.Bytes(), &result) != nil || !chatIDPattern.MatchString(result.Conversation.ID) {
		t.Fatalf("invalid conversation: %s", w.Body.String())
	}
}

func TestChatAppendRejectsInvalidImageBeforeUpload(t *testing.T) {
	a, m := testApp(t)
	token := strings.Repeat("b", 64)
	expectAuth(m, token)
	id := strings.Repeat("a", 32)
	m.ExpectQuery(regexp.QuoteMeta("SELECT 1 FROM chat_conversations WHERE id=? AND user_id=?")).WithArgs(id, uint64(7)).
		WillReturnRows(sqlmock.NewRows([]string{"1"}).AddRow(1))
	body := `{"turn_id":"turn-1","messages":[{"role":"user","content":"看图","images":[{"name":"fake.png","data_url":"data:image/png;base64,bm90LWFuLWltYWdl"}]}]}`
	if w := request(a, "POST", "/api/chat/conversations/"+id+"/messages", body, token); w.Code != 422 {
		t.Fatalf("status=%d body=%s", w.Code, w.Body.String())
	}
}

func TestChatAppendStoresMessageAndImage(t *testing.T) {
	a, m := testApp(t)
	var methods []string
	avatarObjects(t, a, &methods)
	token := strings.Repeat("c", 64)
	expectAuth(m, token)
	id := strings.Repeat("a", 32)
	m.ExpectQuery(regexp.QuoteMeta("SELECT 1 FROM chat_conversations WHERE id=? AND user_id=?")).WithArgs(id, uint64(7)).
		WillReturnRows(sqlmock.NewRows([]string{"1"}).AddRow(1))
	var data bytes.Buffer
	_ = png.Encode(&data, image.NewRGBA(image.Rect(0, 0, 4, 4)))
	payload, _ := json.Marshal(map[string]any{
		"turn_id": "turn-1",
		"messages": []map[string]any{{
			"role": "user", "content": "看这张图",
			"images": []map[string]string{{"name": "ref.png", "data_url": "data:image/png;base64," + base64.StdEncoding.EncodeToString(data.Bytes())}},
		}},
	})
	m.ExpectBegin()
	m.ExpectExec("INSERT INTO chat_messages").WithArgs(sqlmock.AnyArg(), id, "turn-1", "user", "看这张图", "", "", "", "", sqlmock.AnyArg(), sqlmock.AnyArg(), sqlmock.AnyArg(), int64(0), sqlmock.AnyArg()).
		WillReturnResult(sqlmock.NewResult(1, 1))
	m.ExpectExec("INSERT INTO chat_message_images").WithArgs(sqlmock.AnyArg(), sqlmock.AnyArg(), 0, sqlmock.AnyArg(), sqlmock.AnyArg(), "ref.png", "image/png", int64(len(data.Bytes())), sqlmock.AnyArg()).
		WillReturnResult(sqlmock.NewResult(1, 1))
	m.ExpectExec("UPDATE chat_conversations SET updated_at").WithArgs(sqlmock.AnyArg(), id).WillReturnResult(sqlmock.NewResult(0, 1))
	m.ExpectCommit()
	w := request(a, "POST", "/api/chat/conversations/"+id+"/messages", string(payload), token)
	if w.Code != 200 || !strings.Contains(w.Body.String(), "/api/chat/images/") {
		t.Fatalf("status=%d body=%s", w.Code, w.Body.String())
	}
	if len(methods) != 1 || methods[0] != "PUT" {
		t.Fatalf("unexpected object requests %v", methods)
	}
}

func TestChatImageRequiresRegisteredPublicName(t *testing.T) {
	a, m := testApp(t)
	if w := request(a, "GET", "/api/chat/images/bad.png", "", ""); w.Code != 404 {
		t.Fatalf("invalid name status %d", w.Code)
	}
	name := strings.Repeat("a", 32) + ".png"
	m.ExpectQuery(regexp.QuoteMeta("SELECT object_key,content_type FROM chat_message_images WHERE public_name=?")).WithArgs(name).
		WillReturnError(sql.ErrNoRows)
	if w := request(a, "GET", "/api/chat/images/"+name, "", ""); w.Code != 404 {
		t.Fatalf("unregistered image status %d", w.Code)
	}
}

func TestChatClearUsesRequestedNextIDAndRotatesConversation(t *testing.T) {
	a, m := testApp(t)
	token := strings.Repeat("d", 64)
	expectAuth(m, token)
	id := strings.Repeat("a", 32)
	next := strings.Repeat("b", 32)
	now := time.Now()
	m.ExpectQuery(regexp.QuoteMeta("SELECT id,project_id,page_id,title,created_at,updated_at FROM chat_conversations WHERE id=? AND user_id=?")).
		WithArgs(id, uint64(7)).
		WillReturnRows(sqlmock.NewRows([]string{"id", "project_id", "page_id", "title", "created_at", "updated_at"}).
			AddRow(id, "project-1", "page-1", "页面 1", now, now))
	m.ExpectQuery(regexp.QuoteMeta("SELECT i.object_key FROM chat_message_images i JOIN chat_messages m ON m.id=i.message_id WHERE m.conversation_id=?")).
		WithArgs(id).WillReturnRows(sqlmock.NewRows([]string{"object_key"}))
	m.ExpectBegin()
	m.ExpectExec("DELETE FROM chat_conversations").WithArgs(id, uint64(7)).WillReturnResult(sqlmock.NewResult(0, 1))
	m.ExpectExec("INSERT INTO chat_conversations").
		WithArgs(next, uint64(7), "project-1", "page-1", "页面 1", sqlmock.AnyArg(), sqlmock.AnyArg()).
		WillReturnResult(sqlmock.NewResult(1, 1))
	m.ExpectCommit()
	w := request(a, "POST", "/api/chat/conversations/"+id+"/clear", `{"next_id":"`+next+`"}`, token)
	if w.Code != 200 || !strings.Contains(w.Body.String(), next) {
		t.Fatalf("status=%d body=%s", w.Code, w.Body.String())
	}
}
