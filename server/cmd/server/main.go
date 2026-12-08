package main

import (
	"context"
	"flag"
	"log"
	"net/http"
	"os"
	"os/signal"
	"syscall"
	"time"

	"canvas-server/internal/backend"
	"canvas-server/internal/config"
)

func main() {
	importAssets := flag.Bool("import-assets", false, "核对 MinIO 并将共享素材信息登记到 MySQL")
	assetsRoot := flag.String("assets-root", "../web/public", "本地共享素材源目录")
	migrate := flag.Bool("migrate", false, "初始化数据库表（不创建数据库或桶）")
	createUser := flag.Bool("create-user", false, "使用 BOOTSTRAP_USERNAME/PASSWORD 创建用户")
	check := flag.Bool("check", false, "只检查 MySQL 和 MinIO 连接")
	flag.Parse()
	cfg, err := config.Load()
	if err != nil {
		log.Fatal(err)
	}
	app, err := backend.Open(cfg)
	if err != nil {
		log.Fatal(err)
	}
	defer app.DB.Close()
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Minute)
	defer cancel()
	if *migrate {
		if err := app.Migrate(ctx); err != nil {
			log.Fatal(err)
		}
		log.Print("数据库表初始化完成")
		return
	}
	if *importAssets {
		count, err := app.ImportCollections(ctx, *assetsRoot)
		if err != nil {
			log.Fatal(err)
		}
		log.Printf("共享素材登记完成：%d 条", count)
		return
	}
	if *createUser {
		if err := app.CreateUser(ctx, os.Getenv("BOOTSTRAP_USERNAME"), os.Getenv("BOOTSTRAP_PASSWORD")); err != nil {
			log.Fatal(err)
		}
		log.Print("用户创建完成")
		return
	}
	if err := app.Check(ctx); err != nil {
		log.Fatal(err)
	}
	if *check {
		log.Print("MySQL 和 MinIO 连接成功")
		return
	}
	srv := &http.Server{Addr: cfg.Addr, Handler: app.Router(), ReadHeaderTimeout: 5 * time.Second, ReadTimeout: 2 * time.Minute, WriteTimeout: 2 * time.Minute, IdleTimeout: 60 * time.Second, MaxHeaderBytes: 1 << 20}
	stop, done := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer done()
	go func() {
		log.Printf("服务启动：%s", cfg.Addr)
		if err := srv.ListenAndServe(); err != nil && err != http.ErrServerClosed {
			log.Fatal("HTTP 服务启动失败")
		}
	}()
	<-stop.Done()
	shutdown, finish := context.WithTimeout(context.Background(), 10*time.Second)
	defer finish()
	if srv.Shutdown(shutdown) != nil {
		_ = srv.Close()
	}
}
