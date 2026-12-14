package backend

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"net"
	"time"

	"canvas-server/internal/config"
	"github.com/go-sql-driver/mysql"
	"github.com/minio/minio-go/v7"
	"github.com/minio/minio-go/v7/pkg/credentials"
	"golang.org/x/crypto/bcrypt"
)

type App struct {
	DB                     *sql.DB
	Objects, PublicObjects *minio.Client
	Config                 config.Config
}

func Open(c config.Config) (*App, error) {
	d := mysql.NewConfig()
	d.User = c.DBUser
	d.Passwd = c.DBPassword
	d.Net = "tcp"
	d.Addr = net.JoinHostPort(c.DBHost, c.DBPort)
	d.DBName = c.DBName
	d.ParseTime = true
	d.Loc = time.UTC
	d.Timeout = 5 * time.Second
	d.ReadTimeout = 15 * time.Second
	d.WriteTimeout = 15 * time.Second
	d.Params = map[string]string{"charset": "utf8mb4"}
	db, err := sql.Open("mysql", d.FormatDSN())
	if err != nil {
		return nil, fmt.Errorf("初始化 MySQL 失败")
	}
	db.SetMaxOpenConns(20)
	db.SetMaxIdleConns(5)
	db.SetConnMaxLifetime(5 * time.Minute)
	makeClient := func(raw string) (*minio.Client, error) {
		u, err := config.Endpoint(raw)
		if err != nil {
			return nil, err
		}
		return minio.New(u.Host, &minio.Options{Creds: credentials.NewStaticV4(c.AccessKey, c.SecretKey, ""), Secure: u.Scheme == "https", Region: "us-east-1"})
	}
	objects, err := makeClient(c.MinioEndpoint)
	if err != nil {
		db.Close()
		return nil, err
	}
	public, err := makeClient(c.PublicEndpoint)
	if err != nil {
		db.Close()
		return nil, err
	}
	return &App{DB: db, Objects: objects, PublicObjects: public, Config: c}, nil
}
func (a *App) Check(ctx context.Context) error {
	if err := a.DB.PingContext(ctx); err != nil {
		return fmt.Errorf("MySQL 连接失败，请检查网络、凭证和库名")
	}
	exists, err := a.Objects.BucketExists(ctx, a.Config.Bucket)
	if err != nil {
		return fmt.Errorf("MinIO 连接失败，请检查 API 地址、证书及凭证")
	}
	if !exists {
		return fmt.Errorf("MinIO 桶不存在：%s", a.Config.Bucket)
	}
	return nil
}
func (a *App) Migrate(ctx context.Context) error {
	for _, q := range []string{
		sharedAssetsDDL,
		`CREATE TABLE IF NOT EXISTS shared_image_options (kind VARCHAR(16) NOT NULL, code VARCHAR(64) NOT NULL, name VARCHAR(80) NOT NULL, PRIMARY KEY(kind,code), UNIQUE(kind,name)) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,
		`INSERT IGNORE INTO shared_image_options(kind,code,name) VALUES ('collection','agriculture-teal','农业 · 青绿科技'),('collection','mushroom-blue','菌菇种植 · 蓝色科技'),('category','background','整屏背景'),('category','title-background','标题背景'),('category','module-background','模块底板'),('category','border','边框'),('category','decoration','装饰'),('category','icon','图标'),('category','photo','实景照片')`,
		`CREATE TABLE IF NOT EXISTS auth_users (id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY, username VARCHAR(64) NOT NULL UNIQUE, password_hash VARCHAR(100) NOT NULL, created_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6)) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,
		`CREATE TABLE IF NOT EXISTS auth_sessions (token_hash CHAR(64) PRIMARY KEY, user_id BIGINT UNSIGNED NOT NULL, expires_at DATETIME(6) NOT NULL, INDEX(expires_at), FOREIGN KEY(user_id) REFERENCES auth_users(id) ON DELETE CASCADE) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,
		`CREATE TABLE IF NOT EXISTS image_assets (id CHAR(32) PRIMARY KEY, user_id BIGINT UNSIGNED NOT NULL, object_key VARCHAR(255) NOT NULL UNIQUE, name VARCHAR(255) NOT NULL, description TEXT NOT NULL, content_type VARCHAR(64) NOT NULL, size_bytes BIGINT NOT NULL, created_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6), INDEX(user_id,created_at), FOREIGN KEY(user_id) REFERENCES auth_users(id) ON DELETE CASCADE) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,
		templatesDDL,
		chatConversationsDDL,
		chatMessagesDDL,
		chatMessageImagesDDL,
	} {
		if _, err := a.DB.ExecContext(ctx, q); err != nil {
			return fmt.Errorf("建表失败：%w", err)
		}
	}
	if _, err := a.DB.ExecContext(ctx, "ALTER TABLE auth_users ADD COLUMN avatar_url VARCHAR(512) NOT NULL DEFAULT ''"); err != nil {
		var duplicate *mysql.MySQLError
		if !errors.As(err, &duplicate) || duplicate.Number != 1060 {
			return fmt.Errorf("头像字段迁移失败：%w", err)
		}
	}

	if _, err := a.DB.ExecContext(ctx, "ALTER TABLE shared_image_assets ADD COLUMN bucket_name VARCHAR(63) NOT NULL DEFAULT ''"); err != nil {
		var duplicate *mysql.MySQLError
		if !errors.As(err, &duplicate) || duplicate.Number != 1060 {
			return fmt.Errorf("素材桶字段迁移失败：%w", err)
		}
	}
	if _, err := a.DB.ExecContext(ctx, "ALTER TABLE chat_messages ADD COLUMN seq BIGINT UNSIGNED NOT NULL AUTO_INCREMENT UNIQUE"); err != nil {
		var duplicate *mysql.MySQLError
		if !errors.As(err, &duplicate) || duplicate.Number != 1060 {
			return fmt.Errorf("对话消息顺序字段迁移失败：%w", err)
		}
	}
	if _, err := a.DB.ExecContext(ctx, "ALTER TABLE chat_messages ADD COLUMN duration_ms BIGINT NOT NULL DEFAULT 0"); err != nil {
		var duplicate *mysql.MySQLError
		if !errors.As(err, &duplicate) || duplicate.Number != 1060 {
			return fmt.Errorf("对话耗时字段迁移失败：%w", err)
		}
	}
	if _, err := a.DB.ExecContext(ctx, "UPDATE shared_image_assets SET bucket_name=? WHERE bucket_name=''", a.Config.Bucket); err != nil {
		return fmt.Errorf("回填素材桶名称失败：%w", err)
	}
	return nil
}
func (a *App) CreateUser(ctx context.Context, username, password string) error {
	if !validUsername(username) || len(password) < 10 || len(password) > 72 {
		return fmt.Errorf("用户名须为 3–64 位字母数字、下划线或连字符；密码须为 10–72 字节")
	}
	hash, err := bcrypt.GenerateFromPassword([]byte(password), bcrypt.DefaultCost)
	if err != nil {
		return err
	}
	_, err = a.DB.ExecContext(ctx, "INSERT INTO auth_users(username,password_hash) VALUES (?,?)", username, string(hash))
	if err != nil {
		return fmt.Errorf("创建用户失败，请检查用户名是否已存在及表是否初始化")
	}
	return nil
}
