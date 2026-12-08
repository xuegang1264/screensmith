package backend

import (
	"errors"
	"net/http"

	"github.com/gin-gonic/gin"
	"github.com/go-sql-driver/mysql"
	"golang.org/x/crypto/bcrypt"
)

func (a *App) register(c *gin.Context) {
	c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, 4096)
	var input struct {
		Username string `json:"username"`
		Password string `json:"password"`
	}
	if c.ShouldBindJSON(&input) != nil || !validUsername(input.Username) || len(input.Password) < 10 || len(input.Password) > 72 {
		fail(c, 400, "用户名须为 3–64 位字母数字、下划线或连字符；密码须为 10–72 字节")
		return
	}
	hash, err := bcrypt.GenerateFromPassword([]byte(input.Password), bcrypt.DefaultCost)
	if err != nil {
		fail(c, 500, "注册失败")
		return
	}
	_, err = a.DB.ExecContext(c.Request.Context(), "INSERT INTO auth_users(username,password_hash) VALUES (?,?)", input.Username, string(hash))
	if err != nil {
		var duplicate *mysql.MySQLError
		if errors.As(err, &duplicate) && duplicate.Number == 1062 {
			fail(c, 409, "用户名已被使用")
			return
		}
		fail(c, 503, "注册服务暂不可用")
		return
	}
	c.JSON(201, gin.H{"message": "注册成功，请登录"})
}

func (a *App) changePassword(c *gin.Context) {
	c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, 4096)
	var input struct {
		OldPassword string `json:"old_password"`
		NewPassword string `json:"new_password"`
	}
	if c.ShouldBindJSON(&input) != nil || len(input.OldPassword) < 1 || len(input.OldPassword) > 72 || len(input.NewPassword) < 10 || len(input.NewPassword) > 72 {
		fail(c, 400, "原密码格式无效或新密码不是 10–72 字节")
		return
	}
	if input.NewPassword == input.OldPassword {
		fail(c, 400, "新密码不能与原密码相同")
		return
	}
	tx, err := a.DB.BeginTx(c.Request.Context(), nil)
	if err != nil {
		fail(c, 503, "密码服务暂不可用")
		return
	}
	defer tx.Rollback()
	var hash string
	if tx.QueryRowContext(c.Request.Context(), "SELECT password_hash FROM auth_users WHERE id=? FOR UPDATE", c.GetUint64("user_id")).Scan(&hash) != nil {
		fail(c, 503, "读取账号失败")
		return
	}
	if bcrypt.CompareHashAndPassword([]byte(hash), []byte(input.OldPassword)) != nil {
		fail(c, 400, "原密码错误")
		return
	}
	next, err := bcrypt.GenerateFromPassword([]byte(input.NewPassword), bcrypt.DefaultCost)
	if err != nil {
		fail(c, 500, "修改密码失败")
		return
	}
	if _, err = tx.ExecContext(c.Request.Context(), "UPDATE auth_users SET password_hash=? WHERE id=?", string(next), c.GetUint64("user_id")); err != nil {
		fail(c, 503, "修改密码失败")
		return
	}
	if _, err = tx.ExecContext(c.Request.Context(), "DELETE FROM auth_sessions WHERE user_id=?", c.GetUint64("user_id")); err != nil {
		fail(c, 503, "撤销登录会话失败")
		return
	}
	if tx.Commit() != nil {
		fail(c, 503, "修改密码失败，请重新登录确认")
		return
	}
	c.JSON(200, gin.H{"message": "密码修改成功，请重新登录"})
}
