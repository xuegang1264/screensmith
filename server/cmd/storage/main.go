package main

import (
	"context"
	"flag"
	"fmt"
	"log"
	"os"
	"os/signal"
	"strings"
	"syscall"
	"time"

	"canvas-server/internal/backend"
	"canvas-server/internal/config"
	"canvas-server/internal/publicassets"
	"github.com/joho/godotenv"
	"github.com/minio/minio-go/v7"
	"github.com/minio/minio-go/v7/pkg/credentials"
)

func main() {
	if err := run(); err != nil {
		log.Print(err)
		os.Exit(1)
	}
}
func run() error {
	action := flag.String("action", "plan", "plan/list/upload")
	root := flag.String("root", "../web/public", "本地 public 目录")
	prefix := flag.String("prefix", "collections/", "list 的对象前缀，可设为 avatars/ 等")
	limit := flag.Int("limit", 100, "list 最大显示数量（1–10000）")
	execute := flag.Bool("execute", false, "实际执行上传，默认只预览")
	overwrite := flag.Bool("overwrite", false, "允许替换 collections/ 下内容不同的同名资源")
	flag.Parse()
	if *action != "plan" && *action != "upload" && *action != "list" {
		return fmt.Errorf("action 必须为 plan、upload 或 list")
	}
	if *action == "plan" || (*action == "upload" && !*execute) {
		files, err := publicassets.Plan(*root)
		if err != nil {
			return err
		}
		show(files)
		fmt.Println("仅预览，未连接或修改 MinIO。实际上传追加 -action upload -execute")
		return nil
	}
	if err := godotenv.Load(); err != nil && !os.IsNotExist(err) {
		return fmt.Errorf("读取 .env 失败")
	}
	endpoint, err := config.Endpoint(os.Getenv("MINIO_ENDPOINT"))
	if err != nil {
		return err
	}
	bucket := os.Getenv("MINIO_BUCKET")
	key := os.Getenv("MINIO_ACCESS_KEY")
	secret := os.Getenv("MINIO_SECRET_KEY")
	if bucket == "" || key == "" || secret == "" {
		return fmt.Errorf("缺少 MINIO_BUCKET、MINIO_ACCESS_KEY 或 MINIO_SECRET_KEY")
	}
	client, err := minio.New(endpoint.Host, &minio.Options{Region: "us-east-1", Secure: endpoint.Scheme == "https", Creds: credentials.NewStaticV4(key, secret, "")})
	if err != nil {
		return fmt.Errorf("MinIO 配置无效")
	}
	ctx, cancel := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer cancel()
	ctx, finish := context.WithTimeout(ctx, 30*time.Minute)
	defer finish()
	fmt.Printf("正在连接 MinIO 桶 %s…\n", bucket)
	probe, stopProbe := context.WithTimeout(ctx, 20*time.Second)
	exists, err := client.BucketExists(probe, bucket)
	stopProbe()
	if err != nil {
		return fmt.Errorf("无法访问 MinIO 桶，请检查 API、网络及凭证")
	}
	if !exists {
		return fmt.Errorf("桶 %s 不存在，脚本不会自动创建桶", bucket)
	}
	if *action == "list" {
		if *limit < 1 || *limit > 10000 {
			return fmt.Errorf("limit 必须为 1–10000")
		}
		count := 0
		for item := range client.ListObjects(ctx, bucket, minio.ListObjectsOptions{Prefix: *prefix, Recursive: true}) {
			if item.Err != nil {
				return fmt.Errorf("列举对象失败")
			}
			fmt.Printf("%10d  %s\n", item.Size, item.Key)
			count++
			if count >= *limit {
				break
			}
		}
		fmt.Printf("显示 %d 个对象\n", count)
		return nil
	}
	files, err := publicassets.Plan(*root)
	if err != nil {
		return err
	}
	if len(files) == 0 {
		return fmt.Errorf("没有可上传的文件")
	}
	// 先检查全部冲突，不在发现同名冲突前上传一部分文件。
	var pending []publicassets.File
	skipped := 0
	for index, file := range files {
		fmt.Printf("检查 %d/%d：%s\n", index+1, len(files), file.Key)
		probe, stopProbe := context.WithTimeout(ctx, 20*time.Second)
		stat, err := client.StatObject(probe, bucket, file.Key, minio.StatObjectOptions{})
		stopProbe()
		if err == nil {
			same := false
			for name, value := range stat.UserMetadata {
				if strings.TrimPrefix(strings.ToLower(name), "x-amz-meta-") == "sha256" && value == file.Hash && stat.Size == file.Size {
					same = true
				}
			}
			if same {
				skipped++
				continue
			}
			if !*overwrite {
				return fmt.Errorf("对象 %s 已存在且校验不同；未执行任何上传。确需替换请追加 -overwrite", file.Key)
			}
		} else {
			code := minio.ToErrorResponse(err).Code
			if code != "NoSuchKey" && code != "NoSuchObject" && code != "NotFound" {
				return fmt.Errorf("检查对象 %s 失败，请检查权限与网络", file.Key)
			}
		}
		pending = append(pending, file)
	}
	uploaded := 0
	for _, file := range pending {
		itemContext, stopItem := context.WithTimeout(ctx, 2*time.Minute)
		_, err = client.FPutObject(itemContext, bucket, file.Key, file.Local, minio.PutObjectOptions{ContentType: file.ContentType, UserMetadata: map[string]string{"sha256": file.Hash}})
		stopItem()
		if err != nil {
			return fmt.Errorf("上传 %s 失败；本轮已上传 %d，重跑可跳过相同文件", file.Key, uploaded)
		}
		uploaded++
		fmt.Printf("已上传 %s\n", file.Key)
	}
	fmt.Printf("完成：上传 %d，跳过相同文件 %d，总计 %d。未删除任何对象。\n", uploaded, skipped, len(files))
	cfg, err := config.Load()
	if err != nil {
		return fmt.Errorf("文件已上传，数据库配置失败：%w；配置后运行 go run ./cmd/server -import-assets", err)
	}
	app, err := backend.Open(cfg)
	if err != nil {
		return err
	}
	defer app.DB.Close()
	count, err := app.ImportCollections(ctx, *root)
	if err != nil {
		return fmt.Errorf("文件已上传，但 MySQL 登记失败：%w；迁移后重跑或运行 go run ./cmd/server -import-assets", err)
	}
	fmt.Printf("MySQL 共享素材登记完成：%d 条\n", count)
	return nil
}
func show(files []publicassets.File) {
	var size int64
	for _, f := range files {
		fmt.Printf("%10d  %s\n", f.Size, f.Key)
		size += f.Size
	}
	fmt.Printf("共 %d 个文件，%.2f MiB；忽略隐藏文件及空目录。\n", len(files), float64(size)/(1<<20))
}
