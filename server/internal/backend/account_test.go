package backend

import (
	"strings"
	"testing"

	"github.com/DATA-DOG/go-sqlmock"
	"github.com/go-sql-driver/mysql"
	"golang.org/x/crypto/bcrypt"
)

func TestRegistrationHashesPasswordAndRejectsDuplicate(t *testing.T) {
	a, m := testApp(t)
	var stored string
	m.ExpectExec("INSERT INTO auth_users").WithArgs("new-user", capturedString{&stored}).WillReturnResult(sqlmock.NewResult(8, 1))
	w := request(a, "POST", "/api/auth/register", `{"username":"new-user","password":"new-user-password"}`, "")
	if w.Code != 201 || bcrypt.CompareHashAndPassword([]byte(stored), []byte("new-user-password")) != nil {
		t.Fatal("registration failed or stored plaintext")
	}
	m.ExpectExec("INSERT INTO auth_users").WithArgs("new-user", sqlmock.AnyArg()).WillReturnError(&mysql.MySQLError{Number: 1062})
	if request(a, "POST", "/api/auth/register", `{"username":"new-user","password":"new-user-password"}`, "").Code != 409 {
		t.Fatal("duplicate not handled")
	}
}
func TestRegistrationRejectsWeakPassword(t *testing.T) {
	a, _ := testApp(t)
	if request(a, "POST", "/api/auth/register", `{"username":"new-user","password":"short"}`, "").Code != 400 {
		t.Fatal("weak password accepted")
	}
}
func TestChangePasswordAtomicallyRevokesAllSessions(t *testing.T) {
	a, m := testApp(t)
	token := strings.Repeat("a", 64)
	hash, _ := bcrypt.GenerateFromPassword([]byte("old-password"), bcrypt.MinCost)
	expectAuth(m, token)
	m.ExpectBegin()
	m.ExpectQuery("SELECT password_hash FROM auth_users").WithArgs(uint64(7)).WillReturnRows(sqlmock.NewRows([]string{"password_hash"}).AddRow(string(hash)))
	var stored string
	m.ExpectExec("UPDATE auth_users").WithArgs(capturedString{&stored}, uint64(7)).WillReturnResult(sqlmock.NewResult(0, 1))
	m.ExpectExec("DELETE FROM auth_sessions WHERE user_id").WithArgs(uint64(7)).WillReturnResult(sqlmock.NewResult(0, 3))
	m.ExpectCommit()
	w := request(a, "POST", "/api/auth/password", `{"old_password":"old-password","new_password":"new-password"}`, token)
	if w.Code != 200 || bcrypt.CompareHashAndPassword([]byte(stored), []byte("new-password")) != nil {
		t.Fatal("password change failed")
	}
}
func TestChangePasswordWrongOldPasswordRollsBack(t *testing.T) {
	a, m := testApp(t)
	token := strings.Repeat("a", 64)
	hash, _ := bcrypt.GenerateFromPassword([]byte("old-password"), bcrypt.MinCost)
	expectAuth(m, token)
	m.ExpectBegin()
	m.ExpectQuery("SELECT password_hash FROM auth_users").WithArgs(uint64(7)).WillReturnRows(sqlmock.NewRows([]string{"password_hash"}).AddRow(string(hash)))
	m.ExpectRollback()
	if request(a, "POST", "/api/auth/password", `{"old_password":"wrong","new_password":"new-password"}`, token).Code != 400 {
		t.Fatal("incorrect old password accepted")
	}
}
func TestSessionRevocationFailureRollsBackPassword(t *testing.T) {
	a, m := testApp(t)
	token := strings.Repeat("a", 64)
	hash, _ := bcrypt.GenerateFromPassword([]byte("old-password"), bcrypt.MinCost)
	expectAuth(m, token)
	m.ExpectBegin()
	m.ExpectQuery("SELECT password_hash FROM auth_users").WithArgs(uint64(7)).WillReturnRows(sqlmock.NewRows([]string{"password_hash"}).AddRow(string(hash)))
	m.ExpectExec("UPDATE auth_users").WithArgs(sqlmock.AnyArg(), uint64(7)).WillReturnResult(sqlmock.NewResult(0, 1))
	m.ExpectExec("DELETE FROM auth_sessions WHERE user_id").WithArgs(uint64(7)).WillReturnError(&mysql.MySQLError{Number: 1205})
	m.ExpectRollback()
	if request(a, "POST", "/api/auth/password", `{"old_password":"old-password","new_password":"new-password"}`, token).Code != 503 {
		t.Fatal("transaction failure ignored")
	}
}
func TestLoginCannotMintSessionForConcurrentlyChangedPassword(t *testing.T) {
	a, m := testApp(t)
	hash, _ := bcrypt.GenerateFromPassword([]byte("old-password"), bcrypt.MinCost)
	m.ExpectQuery("SELECT id,password_hash").WithArgs("editor").WillReturnRows(sqlmock.NewRows([]string{"id", "password_hash"}).AddRow(7, string(hash)))
	m.ExpectBegin()
	m.ExpectQuery("SELECT password_hash,avatar_url FROM auth_users").WithArgs(uint64(7)).WillReturnRows(sqlmock.NewRows([]string{"password_hash", "avatar_url"}).AddRow("changed-password-hash", ""))
	m.ExpectRollback()
	if request(a, "POST", "/api/auth/login", `{"username":"editor","password":"old-password"}`, "").Code != 401 {
		t.Fatal("stale password minted a new session")
	}
}
