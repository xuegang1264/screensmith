package config

import (
	"fmt"
	"net/url"
	"os"
	"strconv"
	"strings"
	"time"

	"github.com/joho/godotenv"
)

type Config struct {
	Addr, DBHost, DBPort, DBUser, DBPassword, DBName            string
	PublicBaseURL                                               string
	MinioEndpoint, PublicEndpoint, AccessKey, SecretKey, Bucket string
	Origins                                                     []string
	SessionTTL                                                  time.Duration
	MaxUpload                                                   int64
}

func Load() (Config, error) {
	if err := godotenv.Load(); err != nil && !os.IsNotExist(err) {
		return Config{}, fmt.Errorf("读取 .env 失败")
	}
	c := Config{PublicBaseURL: strings.TrimRight(value("PUBLIC_BASE_URL", "http://localhost:8080"), "/"), Addr: value("HTTP_ADDR", ":8080"), DBHost: os.Getenv("MYSQL_HOST"), DBPort: value("MYSQL_PORT", "3306"), DBUser: os.Getenv("MYSQL_USER"), DBPassword: os.Getenv("MYSQL_PASSWORD"), DBName: os.Getenv("MYSQL_DATABASE"), MinioEndpoint: os.Getenv("MINIO_ENDPOINT"), PublicEndpoint: value("MINIO_PUBLIC_ENDPOINT", os.Getenv("MINIO_ENDPOINT")), AccessKey: os.Getenv("MINIO_ACCESS_KEY"), SecretKey: os.Getenv("MINIO_SECRET_KEY"), Bucket: os.Getenv("MINIO_BUCKET"), Origins: strings.Split(value("CORS_ORIGINS", "http://localhost:5173"), ",")}
	if _, err := Endpoint(c.PublicBaseURL); err != nil {
		return c, fmt.Errorf("PUBLIC_BASE_URL 必须是不带路径、凭证或查询参数的公开 HTTP(S) 后端地址")
	}
	for key, v := range map[string]string{"MYSQL_HOST": c.DBHost, "MYSQL_USER": c.DBUser, "MYSQL_PASSWORD": c.DBPassword, "MYSQL_DATABASE": c.DBName, "MINIO_ACCESS_KEY": c.AccessKey, "MINIO_SECRET_KEY": c.SecretKey, "MINIO_BUCKET": c.Bucket} {
		if strings.TrimSpace(v) == "" {
			return c, fmt.Errorf("缺少配置 %s", key)
		}
	}
	for _, endpoint := range []string{c.MinioEndpoint, c.PublicEndpoint} {
		if _, err := Endpoint(endpoint); err != nil {
			return c, err
		}
	}
	port, err := strconv.Atoi(c.DBPort)
	if err != nil || port < 1 || port > 65535 {
		return c, fmt.Errorf("MYSQL_PORT 必须为有效端口")
	}
	hours, err := strconv.Atoi(value("SESSION_HOURS", "24"))
	if err != nil || hours < 1 || hours > 168 {
		return c, fmt.Errorf("SESSION_HOURS 必须为 1 到 168")
	}
	c.SessionTTL = time.Duration(hours) * time.Hour
	size, err := strconv.Atoi(value("MAX_UPLOAD_MB", "20"))
	if err != nil || size < 1 || size > 100 {
		return c, fmt.Errorf("MAX_UPLOAD_MB 必须为 1 到 100")
	}
	c.MaxUpload = int64(size) << 20
	for i, origin := range c.Origins {
		origin = strings.TrimSpace(origin)
		u, e := url.Parse(origin)
		if e != nil || u.Host == "" || (u.Scheme != "http" && u.Scheme != "https") || u.Path != "" || u.User != nil || u.RawQuery != "" || u.Fragment != "" {
			return c, fmt.Errorf("CORS_ORIGINS 必须是逗号分隔的明确来源")
		}
		c.Origins[i] = origin
	}
	return c, nil
}
func Endpoint(raw string) (*url.URL, error) {
	u, err := url.Parse(raw)
	if err != nil || u.Host == "" || (u.Scheme != "http" && u.Scheme != "https") || u.User != nil || (u.Path != "" && u.Path != "/") || u.RawQuery != "" || u.Fragment != "" {
		return nil, fmt.Errorf("MinIO endpoint 必须为不带路径的 HTTP(S) API 地址")
	}
	return u, nil
}
func value(key, fallback string) string {
	if v := os.Getenv(key); v != "" {
		return v
	}
	return fallback
}
